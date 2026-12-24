use super::*;
use crate::commands::disk::get_disk_info;
use crate::models::*;
use crate::scanner::*;
use crate::tree::*;
use std::cmp::Ordering;
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering as AtomicOrdering};
use std::sync::Mutex;
use tempfile::tempdir;

fn file_node(size: u64) -> DiskNode {
    DiskNode {
        name: "f".into(),
        size,
        is_dir: false,
        modified_secs: 0,
        parent_id: 0,
        first_child: u32::MAX,
        next_sibling: u32::MAX,
        is_tombstoned: false,
    }
}

#[test]
fn test_hardlink_ids_send_sync() {
    fn assert_send_sync<T: Send + Sync>() {}
    assert_send_sync::<HardlinkIds>();
}

#[test]
fn test_file_identity_is_twelve_bytes() {
    // The per-file cost of exact hardlink detection: 8-byte id + 4-byte node index, no padding.
    assert_eq!(std::mem::size_of::<FileIdentity>(), 12);
}

#[test]
fn test_hardlink_ids_resolve_keeps_lowest_index_per_identity() {
    // Nodes 1..=7. Identity 5 is shared by nodes 2, 4 and 6; identity 9 by nodes 3 and 7;
    // node 1 and node 5 have unique identities. Entries are deliberately out of order.
    let mut arena = vec![file_node(0)];
    arena.extend((1..=7u64).map(|i| file_node(i * 100)));
    let ids = HardlinkIds::default();
    ids.extend(&[
        FileIdentity { id: 5, node_idx: 6 },
        FileIdentity { id: 9, node_idx: 7 },
        FileIdentity { id: 5, node_idx: 2 },
    ]);
    ids.extend(&[
        FileIdentity { id: 1, node_idx: 1 },
        FileIdentity { id: 9, node_idx: 3 },
        FileIdentity { id: 5, node_idx: 4 },
        FileIdentity { id: 2, node_idx: 5 },
    ]);

    let removed = ids.resolve(&mut arena);

    // Removed: nodes 4 and 6 (identity 5) and node 7 (identity 9).
    assert_eq!(removed, 400 + 600 + 700);
    let sizes: Vec<u64> = arena.iter().map(|n| n.size).collect();
    assert_eq!(sizes, vec![0, 100, 200, 300, 0, 500, 0, 0]);
}

#[test]
fn test_hardlink_ids_resolve_empty_is_noop() {
    let mut arena = vec![file_node(10), file_node(20)];
    assert_eq!(HardlinkIds::default().resolve(&mut arena), 0);
    assert_eq!(arena[0].size, 10);
    assert_eq!(arena[1].size, 20);
}

#[test]
fn test_hardlink_ids_parallel_batches() {
    // 8 threads each report a link to the same file from "their own directory".
    let mut arena = vec![file_node(0)];
    arena.extend((0..8).map(|_| file_node(10)));
    let ids = HardlinkIds::default();
    let barrier = std::sync::Barrier::new(8);
    std::thread::scope(|scope| {
        for t in 0..8u32 {
            let (ids, barrier) = (&ids, &barrier);
            scope.spawn(move || {
                barrier.wait();
                ids.extend(&[FileIdentity {
                    id: 123,
                    node_idx: t + 1,
                }]);
            });
        }
    });

    let removed = ids.resolve(&mut arena);

    assert_eq!(removed, 70);
    assert_eq!(arena.iter().filter(|n| n.size == 10).count(), 1);
}

#[test]
fn test_overlapping_scans_have_independent_hardlink_ids() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("file.bin"), vec![0x42; 16384]).unwrap();
    fs::hard_link(dir.path().join("file.bin"), dir.path().join("link.bin")).unwrap();
    let expected_bytes = get_directory_entries(dir.path()).unwrap()[0].size;
    let barrier = std::sync::Barrier::new(2);
    std::thread::scope(|scope| {
        for _ in 0..2 {
            scope.spawn(|| {
                let ids = HardlinkIds::default();
                let total_bytes = AtomicU64::new(0);
                let file_count = AtomicUsize::new(0);
                let arena = Mutex::new(vec![DiskNode {
                    name: "root".into(),
                    size: 0,
                    is_dir: true,
                    modified_secs: 0,
                    parent_id: u32::MAX,
                    first_child: u32::MAX,
                    next_sibling: u32::MAX,
                    is_tombstoned: false,
                }]);
                barrier.wait();
                scan_dir_parallel(
                    dir.path(),
                    0,
                    &AtomicBool::new(false),
                    &AtomicUsize::new(0),
                    &AtomicUsize::new(0),
                    &AtomicUsize::new(0),
                    &file_count,
                    &AtomicUsize::new(0),
                    &AtomicUsize::new(0),
                    &AtomicUsize::new(0),
                    &total_bytes,
                    &arena,
                    0,
                    get_dev(dir.path()),
                    &ids,
                )
                .unwrap();
                assert_eq!(file_count.load(AtomicOrdering::Relaxed), 2);
                // While scanning, the progress counter includes every link...
                assert_eq!(
                    total_bytes.load(AtomicOrdering::Relaxed),
                    2 * expected_bytes
                );
                let mut arena = arena.into_inner().unwrap();
                // ...and resolving removes exactly one link's worth, independently per scan.
                let removed = ids.resolve(&mut arena);
                assert_eq!(removed, expected_bytes);
                aggregate_node(0, &mut arena);
                assert_eq!(arena[0].size, expected_bytes);
            });
        }
    });
}

#[cfg(windows)]
fn reported_allocation_size(path: &Path) -> u64 {
    use ::windows::Win32::Foundation::HANDLE;
    use ::windows::Win32::Storage::FileSystem::{
        FileStandardInfo, GetFileInformationByHandleEx, FILE_STANDARD_INFO,
    };
    use std::os::windows::io::AsRawHandle;

    let file = File::open(path).unwrap();
    let mut info = FILE_STANDARD_INFO::default();
    unsafe {
        GetFileInformationByHandleEx(
            HANDLE(file.as_raw_handle()),
            FileStandardInfo,
            &mut info as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<FILE_STANDARD_INFO>() as u32,
        )
        .unwrap();
    }
    info.AllocationSize.max(0) as u64
}

#[test]
fn test_get_directory_entries() {
    let dir = tempdir().unwrap();
    let file_path = dir.path().join("test.txt");
    let sub_dir_path = dir.path().join("subdir");

    fs::create_dir(&sub_dir_path).unwrap();

    // Scoped block to ensure the file handle is closed and metadata is updated
    {
        let mut f = File::create(&file_path).unwrap();
        f.write_all(b"test content").unwrap();
    }

    let entries = get_directory_entries(dir.path()).unwrap();
    assert_eq!(entries.len(), 2);

    let file_entry = entries.iter().find(|e| e.name == "test.txt").unwrap();
    assert!(!file_entry.is_dir);
    #[cfg(windows)]
    assert_eq!(file_entry.size, reported_allocation_size(&file_path));
    #[cfg(not(windows))]
    assert_eq!(file_entry.size, 12);

    let dir_entry = entries.iter().find(|e| e.name == "subdir").unwrap();
    assert!(dir_entry.is_dir);

    // Test non-existent directory error
    assert!(get_directory_entries(Path::new("/non_existent_folder_xyz_123")).is_err());
}

#[test]
fn test_init_rayon_thread_pool() {
    // Safe to call multiple times due to std::sync::Once
    init_rayon_thread_pool();
    init_rayon_thread_pool();
}

#[test]
fn test_aggregate_subtree_stats_large() {
    // Create tree with >30 files to exercise min_heap replacement branch
    let mut arena = vec![DiskNode {
        name: "root".into(),
        size: 0,
        is_dir: true,
        modified_secs: 100,
        parent_id: u32::MAX,
        first_child: 1,
        next_sibling: u32::MAX,
        is_tombstoned: false,
    }];

    for i in 1..=40 {
        let next_sib = if i == 40 { u32::MAX } else { (i + 1) as u32 };
        arena.push(DiskNode {
            name: format!("file_{}.dat", i).into_boxed_str(),
            size: i * 10,
            is_dir: false,
            modified_secs: 100,
            parent_id: 0,
            first_child: u32::MAX,
            next_sibling: next_sib,
            is_tombstoned: i % 5 == 0, // tombstone every 5th item
        });
    }

    let (ext_stats, top_files) = aggregate_subtree_stats(&arena, 0);
    assert_eq!(ext_stats.len(), 1);
    assert_eq!(ext_stats[0].extension, ".dat");
    assert_eq!(top_files.len(), 30); // Truncated to top 30
    assert_eq!(top_files[0].size, 390); // file_39 is the largest non-tombstoned (file_40 is tombstoned)
}

#[test]
fn test_extract_extension() {
    assert_eq!(extract_extension("document.pdf"), ".pdf");
    assert_eq!(extract_extension("IMAGE.PNG"), ".png");
    assert_eq!(extract_extension("archive.tar.gz"), ".gz");
    assert_eq!(extract_extension("noextension"), "<no ext>");
    assert_eq!(extract_extension(".gitignore"), "<no ext>");
    assert_eq!(extract_extension("file."), "<no ext>");
}

#[test]
fn test_top_candidate_cmp() {
    let cand1 = TopCandidate { size: 100, id: 1 };
    let cand2 = TopCandidate { size: 200, id: 2 };
    let cand3 = TopCandidate { size: 100, id: 0 };

    // Min-heap behavior: higher size compares as Less so it stays on top/peeked after pop
    assert_eq!(cand1.cmp(&cand2), Ordering::Greater);
    assert_eq!(cand2.cmp(&cand1), Ordering::Less);

    // Tie-break by ID ascending
    assert_eq!(cand1.cmp(&cand3), Ordering::Greater);
}

#[test]
fn test_is_protected_path() {
    #[cfg(windows)]
    {
        assert!(is_protected_path(Path::new(r"C:\Windows\System32")));
        assert!(is_protected_path(Path::new(r"C:\Program Files\App")));
        assert!(!is_protected_path(Path::new(
            r"C:\Users\Name\Documents\Projects\MyCode"
        )));
    }

    #[cfg(target_os = "macos")]
    {
        assert!(is_protected_path(Path::new("/System/Library")));
        assert!(is_protected_path(Path::new("/usr/bin")));
        assert!(!is_protected_path(Path::new(
            "/Users/Name/Documents/Projects"
        )));
    }

    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        assert!(is_protected_path(Path::new("/usr/bin/python")));
        assert!(is_protected_path(Path::new("/etc/passwd/file")));
        assert!(!is_protected_path(Path::new("/home/user/projects/code")));
    }

    // Depth check: short paths are protected
    assert!(is_protected_path(Path::new("/")));
}

#[test]
fn test_arena_helpers_and_payload() {
    // Construct a manual tree:
    // 0: root (dir)
    //   1: folder1 (dir, child of 0)
    //     3: file1.txt (file, child of 1, 100 bytes)
    //     4: file2.pdf (file, child of 1, 200 bytes)
    //   2: file3.txt (file, child of 0, 50 bytes)
    let mut arena = vec![
        DiskNode {
            name: "root".into(),
            size: 0,
            is_dir: true,
            modified_secs: 100,
            parent_id: u32::MAX,
            first_child: 1,
            next_sibling: u32::MAX,
            is_tombstoned: false,
        },
        DiskNode {
            name: "folder1".into(),
            size: 0,
            is_dir: true,
            modified_secs: 100,
            parent_id: 0,
            first_child: 3,
            next_sibling: 2,
            is_tombstoned: false,
        },
        DiskNode {
            name: "file3.txt".into(),
            size: 50,
            is_dir: false,
            modified_secs: 100,
            parent_id: 0,
            first_child: u32::MAX,
            next_sibling: u32::MAX,
            is_tombstoned: false,
        },
        DiskNode {
            name: "file1.txt".into(),
            size: 100,
            is_dir: false,
            modified_secs: 100,
            parent_id: 1,
            first_child: u32::MAX,
            next_sibling: 4,
            is_tombstoned: false,
        },
        DiskNode {
            name: "file2.pdf".into(),
            size: 200,
            is_dir: false,
            modified_secs: 100,
            parent_id: 1,
            first_child: u32::MAX,
            next_sibling: u32::MAX,
            is_tombstoned: false,
        },
    ];

    // Test aggregate_node
    let total = aggregate_node(0, &mut arena);
    assert_eq!(total, 350);
    assert_eq!(arena[1].size, 300);

    // Test get_node_path
    let path0 = get_node_path(0, &arena);
    assert_eq!(path0, PathBuf::from("root"));
    let path3 = get_node_path(3, &arena);
    assert_eq!(path3, Path::new("root").join("folder1").join("file1.txt"));

    // Test aggregate_subtree_stats on root
    let (ext_stats, top_files) = aggregate_subtree_stats(&arena, 0);
    assert_eq!(ext_stats.len(), 2); // .txt and .pdf
    let txt_stat = ext_stats.iter().find(|s| s.extension == ".txt").unwrap();
    assert_eq!(txt_stat.total_bytes, 150);
    assert_eq!(txt_stat.file_count, 2);
    assert_eq!(top_files.len(), 3);
    assert_eq!(top_files[0].size, 200); // Largest file first in top_files

    // Test build_directory_payload
    let payload = build_directory_payload(&arena, 0).unwrap();
    assert_eq!(payload.current_id, 0);
    assert_eq!(payload.parent_id, None);
    assert_eq!(payload.items.len(), 2);
    assert_eq!(payload.ancestors.len(), 1);

    let folder_payload = build_directory_payload(&arena, 1).unwrap();
    assert_eq!(folder_payload.parent_id, Some(0));
    assert_eq!(folder_payload.ancestors.len(), 2);

    // Test error cases for build_directory_payload
    assert!(build_directory_payload(&arena, 99).is_err());
}

#[test]
fn test_remove_node_from_tree() {
    let mut arena = ArenaTree {
        generation: 7,
        nodes: vec![
            DiskNode {
                name: "root".into(),
                size: 350,
                is_dir: true,
                modified_secs: 100,
                parent_id: u32::MAX,
                first_child: 1,
                next_sibling: u32::MAX,
                is_tombstoned: false,
            },
            DiskNode {
                name: "folder1".into(),
                size: 300,
                is_dir: true,
                modified_secs: 100,
                parent_id: 0,
                first_child: 3,
                next_sibling: 2,
                is_tombstoned: false,
            },
            DiskNode {
                name: "file3.txt".into(),
                size: 50,
                is_dir: false,
                modified_secs: 100,
                parent_id: 0,
                first_child: u32::MAX,
                next_sibling: u32::MAX,
                is_tombstoned: false,
            },
            DiskNode {
                name: "file1.txt".into(),
                size: 100,
                is_dir: false,
                modified_secs: 100,
                parent_id: 1,
                first_child: u32::MAX,
                next_sibling: 4,
                is_tombstoned: false,
            },
            DiskNode {
                name: "file2.pdf".into(),
                size: 200,
                is_dir: false,
                modified_secs: 100,
                parent_id: 1,
                first_child: u32::MAX,
                next_sibling: u32::MAX,
                is_tombstoned: false,
            },
        ],
    };

    // Remove folder1 (id 1)
    remove_node_from_tree(1, 7, Path::new("root/folder1"), &mut arena).unwrap();

    // Root first_child should now point to file3.txt (id 2)
    assert_eq!(arena.nodes[0].first_child, 2);
    // Root size updated: 350 - 300 = 50
    assert_eq!(arena.nodes[0].size, 50);

    // Nodes 1, 3, 4 should be tombstoned
    assert!(arena.nodes[1].is_tombstoned);
    assert!(arena.nodes[3].is_tombstoned);
    assert!(arena.nodes[4].is_tombstoned);

    // Building payload on tombstoned node fails
    assert!(build_directory_payload(&arena.nodes, 1).is_err());

    // Payload on root only includes non-tombstoned children
    let root_payload = build_directory_payload(&arena.nodes, 0).unwrap();
    assert_eq!(root_payload.items.len(), 1);
    assert_eq!(root_payload.items[0].name, "file3.txt");

    // Removing non-existent node doesn't panic
    assert!(remove_node_from_tree(99, 7, Path::new("missing"), &mut arena).is_err());

    // A reused ID from a newer scan, or a node at a different path within the
    // same generation, must never be unlinked.
    assert!(remove_node_from_tree(2, 8, Path::new("root/file3.txt"), &mut arena).is_err());
    assert!(remove_node_from_tree(2, 7, Path::new("root/other.txt"), &mut arena).is_err());
    assert!(!arena.nodes[2].is_tombstoned);
}

#[test]
fn test_scan_dir_parallel() {
    let dir = tempdir().unwrap();
    let root_path = dir.path();

    // Create subdirectories and files
    let sub_dir1 = root_path.join("subdir1");
    fs::create_dir(&sub_dir1).unwrap();

    let file1 = root_path.join("hello.txt");
    {
        let mut f1 = File::create(&file1).unwrap();
        f1.write_all(b"Hello world").unwrap();
    }

    let file2 = sub_dir1.join("data.bin");
    {
        let mut f2 = File::create(&file2).unwrap();
        f2.write_all(b"1234567890").unwrap();
    }

    let cancel_flag = AtomicBool::new(false);
    let skipped_count = AtomicUsize::new(0);
    let filesystem_skipped_count = AtomicUsize::new(0);
    let depth_exceeded_count = AtomicUsize::new(0);
    let file_count = AtomicUsize::new(0);
    let dir_count = AtomicUsize::new(0);
    let root_file_count = AtomicUsize::new(0);
    let root_dir_count = AtomicUsize::new(0);
    let total_file_bytes = AtomicU64::new(0);
    let shared_arena = Mutex::new(vec![DiskNode {
        name: root_path.to_string_lossy().into_owned().into_boxed_str(),
        size: 0,
        is_dir: true,
        modified_secs: 0,
        parent_id: u32::MAX,
        first_child: u32::MAX,
        next_sibling: u32::MAX,
        is_tombstoned: false,
    }]);

    let filter = HardlinkIds::default();
    let res = scan_dir_parallel(
        root_path,
        0,
        &cancel_flag,
        &skipped_count,
        &filesystem_skipped_count,
        &depth_exceeded_count,
        &file_count,
        &dir_count,
        &root_file_count,
        &root_dir_count,
        &total_file_bytes,
        &shared_arena,
        0,
        get_dev(root_path),
        &filter,
    );
    assert!(res.is_ok());
    assert_eq!(file_count.load(AtomicOrdering::Relaxed), 2); // hello.txt, data.bin
    assert_eq!(dir_count.load(AtomicOrdering::Relaxed), 1); // subdir1
    assert_eq!(root_file_count.load(AtomicOrdering::Relaxed), 1); // hello.txt only at root
    assert_eq!(root_dir_count.load(AtomicOrdering::Relaxed), 1); // subdir1 at root
    let expected_bytes: u64 = [root_path, sub_dir1.as_path()]
        .into_iter()
        .flat_map(|path| get_directory_entries(path).unwrap())
        .filter(|entry| !entry.is_dir)
        .map(|entry| entry.size)
        .sum();
    assert_eq!(
        total_file_bytes.load(AtomicOrdering::Relaxed),
        expected_bytes
    );

    let mut final_arena = shared_arena.into_inner().unwrap();
    // Unique files must keep their sizes: resolving finds no hardlinks to remove.
    assert_eq!(filter.resolve(&mut final_arena), 0);
    aggregate_node(0, &mut final_arena);

    assert!(final_arena.len() >= 4); // root, subdir1, hello.txt, data.bin
    assert_eq!(final_arena[0].size, expected_bytes);
    for path in [root_path, sub_dir1.as_path()] {
        for entry in get_directory_entries(path)
            .unwrap()
            .into_iter()
            .filter(|e| !e.is_dir)
        {
            let node = final_arena
                .iter()
                .find(|n| n.name.as_ref() == entry.name)
                .unwrap();
            assert_eq!(node.size, entry.size);
        }
    }

    // Test cancel flag
    let cancel_flag_true = AtomicBool::new(true);
    let shared_arena2 = Mutex::new(vec![]);
    let filter2 = HardlinkIds::default();
    let res_cancelled = scan_dir_parallel(
        root_path,
        0,
        &cancel_flag_true,
        &skipped_count,
        &filesystem_skipped_count,
        &depth_exceeded_count,
        &file_count,
        &dir_count,
        &root_file_count,
        &root_dir_count,
        &total_file_bytes,
        &shared_arena2,
        0,
        get_dev(root_path),
        &filter2,
    );
    assert_eq!(res_cancelled.unwrap_err(), crate::scanner::SCAN_CANCELLED);

    // Test depth limit
    let depth_exceeded_count2 = AtomicUsize::new(0);
    let shared_arena3 = Mutex::new(vec![]);
    let filter3 = HardlinkIds::default();
    let res_depth = scan_dir_parallel(
        root_path,
        0,
        &cancel_flag,
        &skipped_count,
        &filesystem_skipped_count,
        &depth_exceeded_count2,
        &file_count,
        &dir_count,
        &root_file_count,
        &root_dir_count,
        &total_file_bytes,
        &shared_arena3,
        257,
        get_dev(root_path),
        &filter3,
    );
    assert!(res_depth.is_ok());
    assert_eq!(depth_exceeded_count2.load(AtomicOrdering::Relaxed), 1);
}

#[test]
fn test_scan_dir_parallel_edge_cases() {
    let dir = tempdir().unwrap();
    let root_path = dir.path();

    // 1. Empty directory
    let empty_dir = root_path.join("empty");
    fs::create_dir(&empty_dir).unwrap();

    // 2. Symlink / Reparse point (if OS supports it)
    let file_path = root_path.join("real.txt");
    File::create(&file_path)
        .unwrap()
        .write_all(b"data")
        .unwrap();

    #[cfg(unix)]
    let symlink_path = root_path.join("link.txt");
    #[cfg(unix)]
    let _ = std::os::unix::fs::symlink(&file_path, &symlink_path);

    #[cfg(unix)]
    let non_utf_path = {
        use std::ffi::OsString;
        use std::os::unix::ffi::OsStringExt;

        let path = root_path.join(OsString::from_vec(b"native-\xFF-name".to_vec()));
        File::create(&path).unwrap();
        path
    };

    let cancel_flag = AtomicBool::new(false);
    let skipped_count = AtomicUsize::new(0);
    let filesystem_skipped_count = AtomicUsize::new(0);
    let depth_exceeded_count = AtomicUsize::new(0);
    let file_count = AtomicUsize::new(0);
    let dir_count = AtomicUsize::new(0);
    let root_file_count = AtomicUsize::new(0);
    let root_dir_count = AtomicUsize::new(0);
    let total_file_bytes = AtomicU64::new(0);
    let shared_arena = Mutex::new(vec![DiskNode {
        name: root_path.to_string_lossy().into_owned().into_boxed_str(),
        size: 0,
        is_dir: true,
        modified_secs: 0,
        parent_id: u32::MAX,
        first_child: u32::MAX,
        next_sibling: u32::MAX,
        is_tombstoned: false,
    }]);

    let filter = HardlinkIds::default();
    let res = scan_dir_parallel(
        root_path,
        0,
        &cancel_flag,
        &skipped_count,
        &filesystem_skipped_count,
        &depth_exceeded_count,
        &file_count,
        &dir_count,
        &root_file_count,
        &root_dir_count,
        &total_file_bytes,
        &shared_arena,
        0,
        get_dev(root_path),
        &filter,
    );
    assert!(res.is_ok());

    #[cfg(unix)]
    {
        // Node names are stored as UTF-8 strings (the scanner uses
        // `to_string_lossy`), so a non-UTF-8 file name is recorded with
        // U+FFFD in place of the invalid bytes. The raw path cannot be
        // reconstructed from the tree; assert the lossy form instead.
        let lossy_name = non_utf_path.file_name().unwrap().to_string_lossy();
        assert!(lossy_name.contains('\u{FFFD}'));
        let expected_path = root_path.join(lossy_name.as_ref());
        let arena = shared_arena.lock().unwrap();
        assert!(arena
            .iter()
            .enumerate()
            .any(|(id, _)| get_node_path(id as u32, &arena) == expected_path));
    }

    // 3. Non-existent path causes skipped_count increment
    let non_existent = root_path.join("does_not_exist");
    let filter2 = HardlinkIds::default();
    let res_non_exist = scan_dir_parallel(
        &non_existent,
        0,
        &cancel_flag,
        &skipped_count,
        &filesystem_skipped_count,
        &depth_exceeded_count,
        &file_count,
        &dir_count,
        &root_file_count,
        &root_dir_count,
        &total_file_bytes,
        &shared_arena,
        0,
        get_dev(root_path),
        &filter2,
    );
    assert!(res_non_exist.is_ok());
    assert_eq!(skipped_count.load(AtomicOrdering::Relaxed), 1);
    assert_eq!(filesystem_skipped_count.load(AtomicOrdering::Relaxed), 0);
}

#[cfg(unix)]
#[test]
fn test_skip_counts_distinguish_inaccessible_and_cross_device_paths() {
    let dir = tempdir().unwrap();
    let root_path = dir.path();
    fs::create_dir(root_path.join("other-filesystem")).unwrap();

    let cancel_flag = AtomicBool::new(false);
    let skipped_count = AtomicUsize::new(0);
    let filesystem_skipped_count = AtomicUsize::new(0);
    let depth_exceeded_count = AtomicUsize::new(0);
    let file_count = AtomicUsize::new(0);
    let dir_count = AtomicUsize::new(0);
    let root_file_count = AtomicUsize::new(0);
    let root_dir_count = AtomicUsize::new(0);
    let total_file_bytes = AtomicU64::new(0);
    let shared_arena = Mutex::new(vec![DiskNode {
        name: root_path.to_string_lossy().into_owned().into_boxed_str(),
        size: 0,
        is_dir: true,
        modified_secs: 0,
        parent_id: u32::MAX,
        first_child: u32::MAX,
        next_sibling: u32::MAX,
        is_tombstoned: false,
    }]);
    let actual_dev = get_dev(root_path);
    let different_dev = if actual_dev == u64::MAX {
        actual_dev - 1
    } else {
        actual_dev + 1
    };

    let filter1 = HardlinkIds::default();
    let inaccessible_result = scan_dir_parallel(
        &root_path.join("missing"),
        0,
        &cancel_flag,
        &skipped_count,
        &filesystem_skipped_count,
        &depth_exceeded_count,
        &file_count,
        &dir_count,
        &root_file_count,
        &root_dir_count,
        &total_file_bytes,
        &shared_arena,
        0,
        actual_dev,
        &filter1,
    );

    assert!(inaccessible_result.is_ok());
    assert_eq!(skipped_count.load(AtomicOrdering::Relaxed), 1);
    assert_eq!(filesystem_skipped_count.load(AtomicOrdering::Relaxed), 0);

    let filter2 = HardlinkIds::default();
    let result = scan_dir_parallel(
        root_path,
        0,
        &cancel_flag,
        &skipped_count,
        &filesystem_skipped_count,
        &depth_exceeded_count,
        &file_count,
        &dir_count,
        &root_file_count,
        &root_dir_count,
        &total_file_bytes,
        &shared_arena,
        0,
        different_dev,
        &filter2,
    );

    assert!(result.is_ok());
    assert_eq!(skipped_count.load(AtomicOrdering::Relaxed), 1);
    assert_eq!(filesystem_skipped_count.load(AtomicOrdering::Relaxed), 1);
}

#[test]
fn test_cancel_scan_logic() {
    let state = AppState::default();
    let flag = state.cancel_flag.lock().unwrap().clone();
    assert!(!flag.load(AtomicOrdering::Relaxed));

    // Simulate cancel_scan logic
    let flag_to_cancel = state.cancel_flag.lock().unwrap().clone();
    flag_to_cancel.store(true, AtomicOrdering::Relaxed);

    assert!(flag.load(AtomicOrdering::Relaxed));
}

#[test]
fn test_get_disk_info() {
    let temp = tempdir().unwrap();
    let path_str = temp.path().to_string_lossy().to_string();

    let info = get_disk_info(path_str);
    assert!(info.is_ok());
    let disk_info = info.unwrap();
    assert!(disk_info.total_bytes > 0);

    let err_info = get_disk_info("/non/existent/path/123456789".to_string());
    assert!(err_info.is_err());
}

#[test]
fn test_disk_node_size_unchanged() {
    // Acceptance criteria: DiskNode struct size in models.rs remains unchanged (48 bytes)
    assert_eq!(std::mem::size_of::<DiskNode>(), 48);
}

#[cfg(windows)]
#[test]
fn test_windows_struct_layout() {
    use crate::scanner::windows::FileIdFullDirectoryInformationRaw;
    use ::windows::Wdk::Storage::FileSystem::FILE_ID_FULL_DIR_INFORMATION;
    // The header must end exactly where the file name starts: 80 bytes, with FileId at 72.
    assert_eq!(std::mem::size_of::<FileIdFullDirectoryInformationRaw>(), 80);
    let dummy = std::mem::MaybeUninit::<FILE_ID_FULL_DIR_INFORMATION>::uninit();
    let ptr = dummy.as_ptr();
    let offset_of = |field: *const u8| field as usize - ptr as usize;
    unsafe {
        let fields = [
            (std::ptr::addr_of!((*ptr).FileName) as *const u8, 80),
            (std::ptr::addr_of!((*ptr).FileId) as *const u8, 72),
            (std::ptr::addr_of!((*ptr).EaSize) as *const u8, 64),
            (std::ptr::addr_of!((*ptr).FileNameLength) as *const u8, 60),
            (std::ptr::addr_of!((*ptr).FileAttributes) as *const u8, 56),
            (std::ptr::addr_of!((*ptr).AllocationSize) as *const u8, 48),
            (std::ptr::addr_of!((*ptr).EndOfFile) as *const u8, 40),
        ];
        for (field, expected) in fields {
            assert_eq!(offset_of(field), expected);
        }
    }
}

#[test]
fn test_hardlink_deduplication() {
    let dir = tempdir().unwrap();
    let root_path = dir.path();
    let file1 = root_path.join("file1.bin");
    let file2 = root_path.join("file2_hardlink.bin");

    // Write 16KB of data so allocation size > 0 on NTFS
    let data = vec![0x42u8; 16384];
    fs::write(&file1, &data).unwrap();

    // Create a hard link
    if let Err(e) = fs::hard_link(&file1, &file2) {
        eprintln!(
            "Skipping hard link test: filesystem does not support hard links ({})",
            e
        );
        return;
    }

    let cancel_flag = AtomicBool::new(false);
    let skipped_count = AtomicUsize::new(0);
    let filesystem_skipped_count = AtomicUsize::new(0);
    let depth_exceeded_count = AtomicUsize::new(0);
    let file_count = AtomicUsize::new(0);
    let dir_count = AtomicUsize::new(0);
    let root_file_count = AtomicUsize::new(0);
    let root_dir_count = AtomicUsize::new(0);
    let total_file_bytes = AtomicU64::new(0);
    let shared_arena = Mutex::new(vec![DiskNode {
        name: root_path.to_string_lossy().into_owned().into_boxed_str(),
        size: 0,
        is_dir: true,
        modified_secs: 0,
        parent_id: u32::MAX,
        first_child: u32::MAX,
        next_sibling: u32::MAX,
        is_tombstoned: false,
    }]);

    let filter = HardlinkIds::default();
    let res = scan_dir_parallel(
        root_path,
        0,
        &cancel_flag,
        &skipped_count,
        &filesystem_skipped_count,
        &depth_exceeded_count,
        &file_count,
        &dir_count,
        &root_file_count,
        &root_dir_count,
        &total_file_bytes,
        &shared_arena,
        0,
        get_dev(root_path),
        &filter,
    );
    assert!(res.is_ok());

    // Both files must be counted in file_count
    assert_eq!(file_count.load(AtomicOrdering::Relaxed), 2);

    let mut arena = shared_arena.into_inner().unwrap();
    // The progress counter saw both links until the scan was resolved.
    let counted_while_scanning = total_file_bytes.load(AtomicOrdering::Relaxed);
    let removed = filter.resolve(&mut arena);
    total_file_bytes.fetch_sub(removed, AtomicOrdering::Relaxed);
    aggregate_node(0, &mut arena);

    // Both nodes must exist in the arena (root + 2 files)
    assert_eq!(arena.len(), 3);

    // Exactly one file must have physical size > 0, and the other (hardlink duplicate) must have size == 0
    let n1 = &arena[1];
    let n2 = &arena[2];
    let (primary, hardlink) = if n1.size > 0 { (n1, n2) } else { (n2, n1) };

    assert!(primary.size > 0, "Primary file must have physical size > 0");
    assert_eq!(hardlink.size, 0, "Hardlink duplicate must have size == 0");

    // Total aggregate size at root must equal the primary file's size alone (no double counting!)
    assert_eq!(arena[0].size, primary.size);
    assert_eq!(counted_while_scanning, 2 * primary.size);
    assert_eq!(removed, primary.size);
    assert_eq!(total_file_bytes.load(AtomicOrdering::Relaxed), primary.size);
}

#[test]
fn test_zero_size_files_are_not_recorded_for_hardlink_resolution() {
    let dir = tempdir().unwrap();
    let root_path = dir.path();
    fs::write(root_path.join("empty1.txt"), b"").unwrap();
    fs::write(root_path.join("empty2.txt"), b"").unwrap();
    fs::write(root_path.join("data.bin"), vec![0x42u8; 16384]).unwrap();

    let ids = HardlinkIds::default();
    let shared_arena = Mutex::new(vec![DiskNode {
        name: root_path.to_string_lossy().into_owned().into_boxed_str(),
        size: 0,
        is_dir: true,
        modified_secs: 0,
        parent_id: u32::MAX,
        first_child: u32::MAX,
        next_sibling: u32::MAX,
        is_tombstoned: false,
    }]);
    let file_count = AtomicUsize::new(0);
    let res = scan_dir_parallel(
        root_path,
        0,
        &AtomicBool::new(false),
        &AtomicUsize::new(0),
        &AtomicUsize::new(0),
        &AtomicUsize::new(0),
        &file_count,
        &AtomicUsize::new(0),
        &AtomicUsize::new(0),
        &AtomicUsize::new(0),
        &AtomicU64::new(0),
        &shared_arena,
        0,
        get_dev(root_path),
        &ids,
    );
    assert!(res.is_ok());

    // All three files are in the tree and counted, but only the non-empty one is tracked.
    assert_eq!(file_count.load(AtomicOrdering::Relaxed), 3);
    assert_eq!(ids.recorded(), 1);
    let mut arena = shared_arena.into_inner().unwrap();
    assert_eq!(ids.resolve(&mut arena), 0);
}

#[test]
fn test_hardlink_across_directories_counted_once() {
    // Links in different directories are discovered by different batches, with node indices
    // rebased onto different arena offsets: they must still resolve to the same identity.
    let dir = tempdir().unwrap();
    let root_path = dir.path();
    let sub = root_path.join("sub");
    fs::create_dir(&sub).unwrap();
    fs::write(root_path.join("a.bin"), vec![0x42u8; 16384]).unwrap();
    if let Err(e) = fs::hard_link(root_path.join("a.bin"), sub.join("b.bin")) {
        eprintln!(
            "Skipping hard link test: filesystem does not support hard links ({})",
            e
        );
        return;
    }
    // An unrelated file of the same size must not be mistaken for a hardlink.
    fs::write(sub.join("unrelated.bin"), vec![0x42u8; 16384]).unwrap();

    let ids = HardlinkIds::default();
    let total_file_bytes = AtomicU64::new(0);
    let shared_arena = Mutex::new(vec![DiskNode {
        name: root_path.to_string_lossy().into_owned().into_boxed_str(),
        size: 0,
        is_dir: true,
        modified_secs: 0,
        parent_id: u32::MAX,
        first_child: u32::MAX,
        next_sibling: u32::MAX,
        is_tombstoned: false,
    }]);
    let res = scan_dir_parallel(
        root_path,
        0,
        &AtomicBool::new(false),
        &AtomicUsize::new(0),
        &AtomicUsize::new(0),
        &AtomicUsize::new(0),
        &AtomicUsize::new(0),
        &AtomicUsize::new(0),
        &AtomicUsize::new(0),
        &AtomicUsize::new(0),
        &total_file_bytes,
        &shared_arena,
        0,
        get_dev(root_path),
        &ids,
    );
    assert!(res.is_ok());

    let mut arena = shared_arena.into_inner().unwrap();
    let removed = ids.resolve(&mut arena);
    aggregate_node(0, &mut arena);

    let size_of_node = |name: &str| arena.iter().find(|n| n.name.as_ref() == name).unwrap().size;
    let (a, b, unrelated) = (
        size_of_node("a.bin"),
        size_of_node("b.bin"),
        size_of_node("unrelated.bin"),
    );
    assert!(unrelated > 0, "unrelated file must keep its size");
    assert_eq!(a.min(b), 0, "exactly one of the two links must be zeroed");
    assert!(a.max(b) > 0, "one link must keep the file's size");
    assert_eq!(removed, a.max(b));
    assert_eq!(arena[0].size, a.max(b) + unrelated);
}

#[test]
fn test_reparse_point_not_recursed() {
    let dir = tempdir().unwrap();
    let root_path = dir.path();
    let sub = root_path.join("junction_target");
    fs::create_dir(&sub).unwrap();
    let inner_file = sub.join("inner.bin");
    fs::write(&inner_file, vec![0u8; 10000]).unwrap();

    #[cfg(windows)]
    {
        let link_path = root_path.join("junction_link");
        let link_str = link_path.to_str().unwrap();
        let target_str = sub.to_str().unwrap();
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J", link_str, target_str])
            .output();
        if let Ok(output) = status {
            if output.status.success() {
                let filter = HardlinkIds::default();
                let cancel_flag = AtomicBool::new(false);
                let skipped_count = AtomicUsize::new(0);
                let filesystem_skipped_count = AtomicUsize::new(0);
                let depth_exceeded_count = AtomicUsize::new(0);
                let file_count = AtomicUsize::new(0);
                let dir_count = AtomicUsize::new(0);
                let root_file_count = AtomicUsize::new(0);
                let root_dir_count = AtomicUsize::new(0);
                let total_file_bytes = AtomicU64::new(0);
                let shared_arena = Mutex::new(vec![DiskNode {
                    name: root_path.to_string_lossy().into_owned().into_boxed_str(),
                    size: 0,
                    is_dir: true,
                    modified_secs: 0,
                    parent_id: u32::MAX,
                    first_child: u32::MAX,
                    next_sibling: u32::MAX,
                    is_tombstoned: false,
                }]);

                let res = scan_dir_parallel(
                    root_path,
                    0,
                    &cancel_flag,
                    &skipped_count,
                    &filesystem_skipped_count,
                    &depth_exceeded_count,
                    &file_count,
                    &dir_count,
                    &root_file_count,
                    &root_dir_count,
                    &total_file_bytes,
                    &shared_arena,
                    0,
                    get_dev(root_path),
                    &filter,
                );
                assert!(res.is_ok());

                let arena = shared_arena.into_inner().unwrap();
                let junction_node = arena.iter().find(|n| n.name.as_ref() == "junction_link");
                assert!(
                    junction_node.is_some(),
                    "Junction must be instantiated in the tree"
                );
                let j_node = junction_node.unwrap();
                assert_eq!(
                    j_node.first_child,
                    u32::MAX,
                    "Junction must NOT have children (not traversed)"
                );

                // file_count should only count inner.bin ONCE (from junction_target), NOT twice!
                assert_eq!(file_count.load(AtomicOrdering::Relaxed), 1);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Additional coverage: tree edge cases, directory listing, and command guards
// ---------------------------------------------------------------------------

fn cov_node(
    name: &str,
    size: u64,
    is_dir: bool,
    parent_id: u32,
    first_child: u32,
    next_sibling: u32,
) -> DiskNode {
    DiskNode {
        name: name.into(),
        size,
        is_dir,
        modified_secs: 0,
        parent_id,
        first_child,
        next_sibling,
        is_tombstoned: false,
    }
}

/// Builds a mock Tauri app that manages an `AppState` whose arena holds `nodes`.
#[cfg(not(windows))]
fn cov_app_with_nodes(nodes: Vec<DiskNode>) -> tauri::App<tauri::test::MockRuntime> {
    use tauri::Manager;
    let app = tauri::test::mock_app();
    app.manage(AppState::default());
    app.state::<AppState>().arena.write().unwrap().nodes = nodes;
    app
}

#[test]
fn test_remove_node_from_tree_non_first_sibling() {
    // root(0) -> a(1) -> b(2) -> c(3)
    let mut arena = ArenaTree {
        generation: 1,
        nodes: vec![
            cov_node("root", 60, true, u32::MAX, 1, u32::MAX),
            cov_node("a", 10, false, 0, u32::MAX, 2),
            cov_node("b", 20, false, 0, u32::MAX, 3),
            cov_node("c", 30, false, 0, u32::MAX, u32::MAX),
        ],
    };

    // Remove the middle sibling: the chain head is untouched and `a` links straight to `c`.
    remove_node_from_tree(2, 1, Path::new("root/b"), &mut arena).unwrap();
    assert_eq!(arena.nodes[0].first_child, 1);
    assert_eq!(arena.nodes[1].next_sibling, 3);
    assert!(arena.nodes[2].is_tombstoned);
    assert_eq!(arena.nodes[0].size, 40);

    // Remove the tail sibling.
    remove_node_from_tree(3, 1, Path::new("root/c"), &mut arena).unwrap();
    assert_eq!(arena.nodes[1].next_sibling, u32::MAX);
    assert!(arena.nodes[3].is_tombstoned);
    assert_eq!(arena.nodes[0].size, 10);
}

#[test]
fn test_remove_node_from_tree_root_tombstones_whole_subtree() {
    // root(0) -> dir(1) -> file(2); the root has no parent to unlink from.
    let mut arena = ArenaTree {
        generation: 1,
        nodes: vec![
            cov_node("root", 30, true, u32::MAX, 1, u32::MAX),
            cov_node("dir", 30, true, 0, 2, u32::MAX),
            cov_node("file", 30, false, 1, u32::MAX, u32::MAX),
        ],
    };

    remove_node_from_tree(0, 1, Path::new("root"), &mut arena).unwrap();
    assert!(arena.nodes.iter().all(|n| n.is_tombstoned));
}

#[test]
fn test_aggregate_subtree_stats_empty_dir_and_full_heap() {
    // root(0) -> empty dir(1) -> 32 files with strictly decreasing sizes (1000, 999, ...).
    let mut nodes = vec![
        cov_node("root", 0, true, u32::MAX, 1, u32::MAX),
        cov_node("empty", 0, true, 0, u32::MAX, 2),
    ];
    for i in 0..32u32 {
        let id = 2 + i;
        let next = if i == 31 { u32::MAX } else { id + 1 };
        nodes.push(cov_node(
            &format!("f{i}.dat"),
            1000 - u64::from(i),
            false,
            0,
            u32::MAX,
            next,
        ));
    }

    let (ext_stats, top_files) = aggregate_subtree_stats(&nodes, 0);

    // Only the 30 largest files are kept; the two smallest (969, 970) never displace anything.
    assert_eq!(top_files.len(), 30);
    assert!(top_files.iter().all(|t| t.size >= 971));
    assert_eq!(ext_stats.len(), 1);
    assert_eq!(ext_stats[0].extension, ".dat");
    assert_eq!(ext_stats[0].file_count, 32);
}

#[test]
fn test_build_directory_payload_zero_size_and_tombstoned_children() {
    // root(0, size 0) -> a(1, size 0) -> removed(2, tombstoned)
    let mut removed = cov_node("removed.txt", 0, false, 0, u32::MAX, u32::MAX);
    removed.is_tombstoned = true;
    let nodes = vec![
        cov_node("root", 0, true, u32::MAX, 1, u32::MAX),
        cov_node("a.txt", 0, false, 0, u32::MAX, 2),
        removed,
    ];

    let payload = build_directory_payload(&nodes, 0).unwrap();
    // The tombstoned child is skipped, and a zero-size parent reports 0% instead of dividing.
    assert_eq!(payload.items.len(), 1);
    assert_eq!(payload.items[0].name, "a.txt");
    assert_eq!(payload.items[0].percentage_of_parent, 0.0);
}

#[test]
fn test_default_list_directory_entries() {
    let temp = tempdir().unwrap();
    fs::write(temp.path().join("a.txt"), b"hello").unwrap();
    fs::create_dir(temp.path().join("sub")).unwrap();

    let mut entries = crate::scanner::default::list_directory(temp.path()).unwrap();
    entries.sort_by(|a, b| a.name.cmp(&b.name));

    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].name, "a.txt");
    assert_eq!(entries[0].size, 5);
    assert!(!entries[0].is_dir);
    assert!(!entries[0].is_reparse_point);
    assert_eq!(entries[1].name, "sub");
    assert!(entries[1].is_dir);
    assert_eq!(entries[1].size, 0);
    #[cfg(unix)]
    assert_ne!(entries[0].file_id, 0);

    assert!(crate::scanner::default::list_directory(&temp.path().join("missing")).is_err());
}

#[cfg(unix)]
#[test]
fn test_default_list_directory_does_not_follow_symlinks() {
    let temp = tempdir().unwrap();
    let target = temp.path().join("target.txt");
    fs::write(&target, b"12345678").unwrap();
    std::os::unix::fs::symlink(&target, temp.path().join("link.txt")).unwrap();

    let entries = crate::scanner::default::list_directory(temp.path()).unwrap();
    let link = entries.iter().find(|e| e.name == "link.txt").unwrap();
    assert!(link.is_reparse_point);
    assert!(!link.is_dir);
    assert_eq!(link.size, 0);
}

#[test]
fn test_get_directory_entries_pre_epoch_mtime_reads_as_zero() {
    let temp = tempdir().unwrap();
    let path = temp.path().join("old.txt");
    let file = File::create(&path).unwrap();
    let ten_years = std::time::Duration::from_secs(10 * 365 * 24 * 3600);
    file.set_modified(std::time::UNIX_EPOCH - ten_years)
        .unwrap();
    drop(file);

    let entries = get_directory_entries(temp.path()).unwrap();
    let entry = entries.iter().find(|e| e.name == "old.txt").unwrap();
    assert_eq!(entry.modified_secs, 0);
}

#[test]
fn test_get_directory_entries_on_a_file_does_not_list_anything() {
    let temp = tempdir().unwrap();
    let path = temp.path().join("plain.txt");
    fs::write(&path, b"x").unwrap();

    let result = get_directory_entries(&path);
    // A file is not a directory: expect an error (or, at worst, an empty listing).
    assert!(result.is_err() || result.unwrap().is_empty());
}

#[cfg(not(windows))]
#[test]
fn test_cancel_scan_command_sets_the_active_flag() {
    use tauri::Manager;
    let app = tauri::test::mock_app();
    app.manage(AppState::default());

    let flag = app.state::<AppState>().cancel_flag.lock().unwrap().clone();
    assert!(!flag.load(AtomicOrdering::Relaxed));

    crate::commands::scan::cancel_scan(app.state::<AppState>());
    assert!(flag.load(AtomicOrdering::Relaxed));
}

#[cfg(not(windows))]
#[test]
fn test_open_directory_command() {
    use tauri::Manager;
    let app = cov_app_with_nodes(vec![
        cov_node("root", 30, true, u32::MAX, 1, u32::MAX),
        cov_node("a.txt", 30, false, 0, u32::MAX, u32::MAX),
    ]);

    let payload = tauri::async_runtime::block_on(crate::commands::scan::open_directory(
        0,
        app.state::<AppState>(),
    ))
    .unwrap();
    assert_eq!(payload.current_id, 0);
    assert_eq!(payload.items.len(), 1);
    assert_eq!(payload.items[0].name, "a.txt");

    let missing = tauri::async_runtime::block_on(crate::commands::scan::open_directory(
        99,
        app.state::<AppState>(),
    ));
    assert!(missing.is_err());
}

#[cfg(not(windows))]
#[test]
fn test_open_in_explorer_rejects_invalid_and_removed_nodes() {
    use tauri::Manager;
    let mut removed = cov_node("gone.txt", 1, false, 0, u32::MAX, u32::MAX);
    removed.is_tombstoned = true;
    let app = cov_app_with_nodes(vec![
        cov_node("root", 1, true, u32::MAX, 1, u32::MAX),
        removed,
    ]);

    let invalid = crate::commands::file_ops::open_in_explorer(99, app.state::<AppState>());
    assert_eq!(invalid.unwrap_err(), "Invalid ID");

    let tombstoned = crate::commands::file_ops::open_in_explorer(1, app.state::<AppState>());
    assert_eq!(tombstoned.unwrap_err(), "Node has been removed");
}

#[cfg(not(windows))]
#[test]
fn test_move_to_trash_rejects_invalid_removed_and_protected_nodes() {
    use tauri::Manager;
    // The root node is a filesystem root, which is always protected. None of these
    // cases may reach the real trash call.
    let root_name = "/";
    let mut removed = cov_node("gone.txt", 1, false, 0, u32::MAX, u32::MAX);
    removed.is_tombstoned = true;
    let app = cov_app_with_nodes(vec![
        cov_node(root_name, 1, true, u32::MAX, 1, u32::MAX),
        removed,
    ]);

    let invalid = tauri::async_runtime::block_on(crate::commands::file_ops::move_to_trash(
        99,
        app.state::<AppState>(),
    ));
    assert_eq!(invalid.unwrap_err(), "Invalid ID");

    let tombstoned = tauri::async_runtime::block_on(crate::commands::file_ops::move_to_trash(
        1,
        app.state::<AppState>(),
    ));
    assert_eq!(tombstoned.unwrap_err(), "Node has been removed");

    let protected = tauri::async_runtime::block_on(crate::commands::file_ops::move_to_trash(
        0,
        app.state::<AppState>(),
    ));
    assert!(protected
        .unwrap_err()
        .starts_with("Refusing to delete protected path"));
    assert!(!app.state::<AppState>().arena.read().unwrap().nodes[0].is_tombstoned);
}

// The mock runtime is not available on Windows (see Cargo.toml).
#[cfg(not(windows))]
#[test]
fn test_scan_directory_emits_structured_warnings() {
    use tauri::{Listener, Manager};

    let dir = tempdir().unwrap();
    let mut deepest = dir.path().to_path_buf();
    for _ in 0..258 {
        deepest.push("d");
    }
    fs::create_dir_all(&deepest).unwrap();

    let app = tauri::test::mock_app();
    app.manage(AppState::default());
    let warnings = std::sync::Arc::new(Mutex::new(Vec::new()));
    let received = warnings.clone();
    app.listen("scan-warning", move |event| {
        received.lock().unwrap().push(event.payload().to_string());
    });

    tauri::async_runtime::block_on(crate::commands::scan::scan_directory(
        app.handle().clone(),
        dir.path().to_string_lossy().into_owned(),
        app.state(),
    ))
    .unwrap();

    // Only the warnings that apply are sent
    assert_eq!(
        *warnings.lock().unwrap(),
        [r#"{"kind":"depthLimit","count":1}"#]
    );
}

#[test]
fn test_scan_warning_kind_names_match_the_frontend() {
    let name = |kind| serde_json::to_string(&kind).unwrap();
    assert_eq!(name(ScanWarningKind::Inaccessible), r#""inaccessible""#);
    assert_eq!(
        name(ScanWarningKind::OtherFilesystem),
        r#""otherFilesystem""#
    );
    assert_eq!(name(ScanWarningKind::DepthLimit), r#""depthLimit""#);
}

#[test]
fn test_ensure_committable_rejects_superseded_and_cancelled_scans() {
    use crate::commands::scan::ensure_committable;

    assert!(ensure_committable(false, false).is_ok());
    assert_eq!(
        ensure_committable(false, true).unwrap_err(),
        crate::scanner::SCAN_CANCELLED
    );
    // A superseded scan is also flagged as cancelled, and must not be reported as a user cancel
    assert_eq!(
        ensure_committable(true, true).unwrap_err(),
        "Scan was superseded by a newer request"
    );
}

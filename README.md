# Drive Sonar

[![CI](https://github.com/barun-saha/drive-sonar/actions/workflows/ci.yml/badge.svg)](https://github.com/barun-saha/drive-sonar/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/barun-saha/drive-sonar/graph/badge.svg)](https://codecov.io/gh/barun-saha/drive-sonar)
[![Snyk](https://snyk.io/test/github/barun-saha/drive-sonar/badge.svg)](https://snyk.io/test/github/barun-saha/drive-sonar)
[![License](https://img.shields.io/github/license/barun-saha/drive-sonar)](LICENSE)
[![Release](https://img.shields.io/github/v/release/barun-saha/drive-sonar)](https://github.com/barun-saha/drive-sonar/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/barun-saha/drive-sonar/total)](https://github.com/barun-saha/drive-sonar/releases)
[![Chocolatey](https://img.shields.io/chocolatey/dt/drivesonar?label=Chocolatey)](https://community.chocolatey.org/packages/drivesonar)
[![Tauri](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white)](https://tauri.app)
[![Rust](https://img.shields.io/badge/Rust-stable-orange?logo=rust)](https://www.rust-lang.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue)](https://github.com/barun-saha/drive-sonar/releases)
[![Code style: Prettier](https://img.shields.io/badge/code_style-prettier-ff69b4.svg)](https://prettier.io)
[![XERJ Corpus Hub contributor](https://hub.xerj.org/contributors/barun-saha/badge.svg)](https://hub.xerj.org/contributors/barun-saha)

<p align="center">
  <img src="public/drive_sonar_base.png" width="256" alt="Drive Sonar Logo" />
</p>

[Drive Sonar](https://drivesonar.download/) is a fast, lightweight desktop disk usage explorer and analyzer built with Tauri v2, Rust, React, and TypeScript.

Drive Sonar is inspired by the simplicity of `ncdu`. Drive Sonar offers different visualizations to help you gain a better idea of your disk usage.

[Drive Sonar](https://drivesonar.download/) runs entirely in **user mode**—no admin mode or elevated privilege is required to scan even the most protected corners of your disk. It's also fully **open source**, so you can see exactly what it's doing and build it yourself if you'd rather not trust a binary.

## ⚡ Features

- **Fast Parallel Scanning:** Native fast-path scanning on Windows and a multi-threaded fallback for other platforms
- **Interactive Visualizations:**
  - **Space Distribution Map:** High-performance storage treemap
  - **Extension Breakdown:** Top file extensions by storage utilization
  - **File Age Analysis:** Scatter plot visualizing file size vs. age
- **In-App File Management:** Open files or folders directly in native OS file managers or safely move items to system trash (requires confirmation + additional background safety checks)
- **Multi-language UI:** English, Bengali (বাংলা), Hindi (हिन्दी), Kannada (ಕನ್ನಡ), Tamil (தமிழ்), Spanish (Español), German (Deutsch), and Ukrainian (Українська); file names are never translated
- **Local-Only Stats:** A lifetime total of what you moved to the Trash is kept in the app's local storage on your device; no telemetry; reset it anytime from the About dialog
- **Print Scan Report:** Not just identify what's causing high disk usage, but also export a report for future reference
- **Security Hardened:** Path canonicalization guards against relative traversal, strict Content Security Policy (CSP), and system root deletion protection
- **No Admin Required:** Runs entirely in user mode, unlike many disk analyzers that need elevated privileges to scan protected directories
- **Open Source:** Apache 2.0 licensed—inspect the code, fork it, or build it yourself

<p align="center">
  <img src="public/screenshot.png" width="896" alt="Drive Sonar screenshot" />
</p>


## Disk Scanner Performance Comparison

| Metric | Drive Sonar | WinDirStat | WizTree |
|---|---:|---:|---:|
| Version tested | 0.10.0 | 2.8.0 | 4.3.1 |
| License | Apache 2.0 | GPL v2 | Proprietary |
| Runs in user mode (no admin required) | ✅ | ✅ | ❌[^1] |
| Installed size [MB] | **6.3** | 7.1 | 20.0 |
| Peak memory usage (median)[^2] [MB] | 305.6 | 286.8 | 560.1 |
| Warm scan time (median)[^3] [s] | **4.7** | 9.4 | 8.1 |
| Cold scan time (single run)[^4] [s] | **10.7** | 23.4 | 13.7 |

[^1]: **Admin requirement:** WizTree requires administrator privileges to read the NTFS Master File Table directly for its full-speed mode; without elevation it falls back to a slower standard directory scan. WinDirStat can be optionally run with admin privileges as well.

[^2]: **Memory usage:** Median of independent runs (peak memory), same scan location. For Drive Sonar, the overhead due to WebView2 is also included.

[^3]: **Warm scan:** Median of independent runs of the same folder, each app already opened once beforehand (warm file-system cache) — the scenario most users encounter when re-scanning (e.g., after deleting files). Because all three tools benefit equally from the OS file-system cache under this condition, disk I/O latency is minimized for each of them alike — this measurement isolates each application's own processing efficiency (directory traversal, tree construction, size aggregation) rather than raw disk speed.

[^4]: **Cold scan:** Median of 5 independent runs per app, each following a full system shutdown and reboot. Checked CPU and disk activity to reduce background OS contention. However, antivirus, OneDrive, and other services ran in the background.


## 🤔 Why Drive Sonar?

Primarily, this started as a hands-on project to learn Rust and Tauri. But it's also grown into something I actually reach for: Windows's native storage view is fairly high-level, and I wanted something like `ncdu`, but with a GUI—fast and minimal, insightful without visual clutter, and one that doesn't demand admin rights just to tell me where my disk space went.

## 📥 Download

Pre-built binaries are available on the [Releases](https://github.com/barun-saha/drive-sonar/releases) page. Download the installer for your platform, run it, and you're good to go—no build step required.

> **Note:** The Windows installer isn't code-signed yet, so you'll likely see a Windows SmartScreen warning ("Windows protected your PC") on first run. This is just because the binary doesn't carry a paid publisher certificate—it's not a sign of malware. Click **More info → Run anyway** to proceed. Signing is on the radar for a future release.

On Windows, you can also install Drive Sonar with [Scoop](https://scoop.sh):

```powershell
scoop bucket add drive-sonar https://github.com/barun-saha/drive-sonar
scoop install drive-sonar/drive-sonar
```

or with [Chocolatey](https://push.chocolatey.org/packages/drivesonar):

```powershell
choco install drivesonar
```

or with Winget:

```powershell
winget install BarunSaha.DriveSonar
```

Scoop unpacks the installer instead of running it, so it does not install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Windows 11 and most up-to-date Windows 10 systems already have it.

### Update notifications

Drive Sonar can tell you when a newer release is available. About once a week, a few seconds after launch (never while a scan is running), it asks GitHub's public releases API (`api.github.com`) for the latest release and compares its version with yours. If a newer one exists, a small `vX.Y.Z` marker appears at the right end of the status bar, with a link to the release page. Nothing is downloaded or installed automatically, so update the way you installed it (installer, winget, Chocolatey, Scoop, or Snap).

This is the **only** network request Drive Sonar makes. GitHub sees your IP address, as with any web request; nothing else is sent. You can turn it off in **Menu → About** by clearing **Check for updates automatically**.

## 🚀 Getting Started

On Windows, Drive Sonar requires Windows 10 version 1709 (October 2017 Update) or later. macOS and Linux have no additional version requirement.

### Prerequisites

- [Node.js](https://nodejs.org/) (v18+)
- [Rust](https://www.rust-lang.org/) (stable toolchain)

### Development

Install dependencies:

```bash
npm install
```

Run the application in development mode:

```bash
npm run tauri dev
```

### Production Build

Build the optimized desktop binary:

```bash
npm run tauri build
```

### 🧪 Unit Testing

#### Frontend (React / TypeScript)

First, ensure all project dependencies (including test libraries) are installed:

```bash
npm install
```

Run frontend unit tests with Vitest:

```bash
npm test
```

To generate frontend code coverage reports:

```bash
npm run test:coverage
```

#### Backend (Rust)

Run backend Rust unit tests:

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

To generate code coverage reports, install `cargo-tarpaulin` (if not already installed) and run:

```bash
cargo tarpaulin --manifest-path src-tauri/Cargo.toml --ignore-tests
```

## 📦 Release Process

To create a new release:

1. **Bump Version:** Set the same version number (e.g., `0.4.0` -> `0.5.0`) in:
   - [`package.json`](package.json) (`"version"`)
   - [`package-lock.json`](package-lock.json) (`"version"` in lines 3 and 9)
   - [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json) (`"version"`)
   - [`src-tauri/Cargo.toml`](src-tauri/Cargo.toml) (`version` under `[package]`)
   Update `package-lock.json` with `npm install --package-lock-only` after changing `package.json`.
2. **Merge to `main`:** Commit changes, raise a PR, and merge into `main`. Release Drafter uses the version in `src-tauri/tauri.conf.json` for the draft's name, tag, and changelog link.
3. **Tag & Push:** Check out the latest `main`, confirm the version files and draft agree, and push `v<version>` matching `src-tauri/tauri.conf.json`:
   ```bash
   git checkout main
   git pull origin main
   git tag v0.5.0
   git push origin v0.5.0
   ```
4. **Publish Release:** Pushing the `v*` tag triggers the GitHub Actions workflow, which checks that the tag matches the Tauri version before building binaries across platforms and attaching them to the same draft release. Review the notes and binaries, then publish the draft.


## Blogs and Videos

Find out more about Drive Sonar:

- [Drive Sonar](https://youtu.be/mGdI-Px6GYE?si=vk_akxUYh6HL5HtG)
- [Drive Sonar (legacy version)](https://www.youtube.com/watch?v=3nzoO78sRlY)
- [WinDirStat vs WizTree vs Drive Sonar: Which Free Disk Space Analyzer Should You Use in 2026?](https://dev.to/barun_saha/windirstat-vs-wiztree-vs-drive-sonar-which-free-disk-space-analyzer-should-you-use-in-2026-56lo)


## 📜 License

Drive Sonar is open-source software, released under the Apache 2.0 license.


## Support

If Drive Sonar helped you and you are from India, you can support its development.
Your voluntary contribution helps cover hosting, testing, and AI costs.

**Note:** Payments work only from India; international payments are not accepted.

Suggested: [₹100](https://razorpay.me/@barun?amount=ZFm4ghdmeB6pF5PK8Ki64w%3D%3D) · [₹250](https://razorpay.me/@barun?amount=tXBKx4kJbOm3V3bG1ud1bQ%3D%3D) · [₹500](https://razorpay.me/@barun?amount=bd6mwPoVV2sRePhB8DGUcw%3D%3D) · [₹2000](https://razorpay.me/@barun?amount=HjoMTke9guKygQD1nQQJPw%3D%3D)

Support is voluntary, buys no product or service, and is non-refundable.

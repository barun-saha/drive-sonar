import { cloneElement, type ReactElement } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { invoke } from '@tauri-apps/api/core';
import { notifications } from '@mantine/notifications';
import { SizeChart } from './SizeChart';
import { UiDiskNode } from '../types';

let capturedTreemapProps: any = null;

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

vi.mock('@mantine/notifications', () => ({
  notifications: {
    show: vi.fn(),
  },
}));

vi.mock('@mantine/charts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mantine/charts')>();
  return {
    ...actual,
    Treemap: (props: any) => {
      capturedTreemapProps = props;
      return <div data-testid="mock-treemap" />;
    },
  };
});

function renderWithMantine(ui: React.ReactNode) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

describe('SizeChart', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders fallback message when items list is empty', () => {
    renderWithMantine(<SizeChart items={[]} />);
    expect(screen.getByText(/Top 12 Space Distribution Map/i)).toBeInTheDocument();
    expect(screen.getByText('No non-empty items to map in this scope.')).toBeInTheDocument();
  });

  it('keeps a block color when the sort order changes', () => {
    const colorsByName = (items: UiDiskNode[]) => {
      renderWithMantine(<SizeChart items={items} />);
      return Object.fromEntries(capturedTreemapProps.data.map((d: any) => [d.name, d.color]));
    };
    const video: UiDiskNode = {
      id: 1,
      name: 'Video.mp4',
      is_dir: false,
      size: 900,
      modified_secs: 1,
      percentage_of_parent: 90,
    };
    const photos: UiDiskNode = {
      id: 2,
      name: 'Photos',
      is_dir: true,
      size: 100,
      modified_secs: 1,
      percentage_of_parent: 10,
    };

    const before = colorsByName([video, photos]);
    const after = colorsByName([{ ...video, size: 50 }, photos]);

    expect(after).toEqual(before);
  });

  it('renders treemap and triggers node click and tooltip content callbacks', async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);

    const items: UiDiskNode[] = [
      { id: 1, name: 'Video.mp4', is_dir: false, size: 50000000, modified_secs: 100, percentage_of_parent: 50 },
      { id: 2, name: 'Photos', is_dir: true, size: 50000000, modified_secs: 200, percentage_of_parent: 50 },
      { id: 3, name: 'Tiny', is_dir: false, size: 10, modified_secs: 200, percentage_of_parent: 1 },
      { id: 4, name: 'Zero', is_dir: false, size: 0, modified_secs: 200, percentage_of_parent: 0 },
    ];

    renderWithMantine(<SizeChart items={items} />);

    expect(screen.getByText(/Top 12 Space Distribution Map/i)).toBeInTheDocument();
    expect(screen.getByTestId('mock-treemap')).toBeInTheDocument();

    // Colors come from the item's category, not its rank
    expect(capturedTreemapProps.data.map((d: any) => [d.name, d.color])).toEqual([
      ['Video.mp4', 'var(--cat-media)'],
      ['Photos', 'var(--cat-folder)'],
      ['Tiny', 'var(--cat-other)'],
    ]);
    const legend = screen.getByLabelText('Color legend');
    expect(legend).toHaveTextContent('Folders');
    expect(legend).toHaveTextContent('Media');
    expect(legend).toHaveTextContent('Other');
    expect(legend).not.toHaveTextContent('Archives');

    // Test treemap onClick prop callback opens both folders and files in explorer
    const onClick = capturedTreemapProps?.treemapProps?.onClick;
    expect(onClick).toBeTypeOf('function');
    onClick({ isDir: true, id: 2 });
    expect(invoke).toHaveBeenCalledWith('open_in_explorer', { nodeId: 2 });

    onClick({ payload: { isDir: true, id: 5 } });
    expect(invoke).toHaveBeenCalledWith('open_in_explorer', { nodeId: 5 });

    onClick({ isDir: false, id: 1 });
    expect(invoke).toHaveBeenCalledWith('open_in_explorer', { nodeId: 1 });

    onClick(null);
    expect(invoke).toHaveBeenCalledTimes(3);

    // Test tooltip content callback for both folder and file
    const content = capturedTreemapProps?.tooltipProps?.content;
    expect(content).toBeTypeOf('function');
    const folderTooltip = content({
      active: true,
      payload: [{ payload: { name: 'Photos', isDir: true, realSize: 50000000 } }],
    });
    renderWithMantine(folderTooltip);
    expect(screen.getByText('Photos')).toBeInTheDocument();
    expect(screen.getByText('Folder')).toBeInTheDocument();
    expect(screen.getByText('Click block to open in Files Explorer')).toBeInTheDocument();

    const fileTooltip = content({
      active: true,
      payload: [{ payload: { name: 'Video.mp4', isDir: false, realSize: 50000000 } }],
    });
    renderWithMantine(fileTooltip);
    expect(screen.getByText('Video.mp4')).toBeInTheDocument();
    expect(screen.getAllByText('Click block to open in Files Explorer')).toHaveLength(2);

    const nullTooltip = content({ active: false, payload: [] });
    expect(nullTooltip).toBeNull();
  });

  it('shows error notification when open_in_explorer fails on block click', async () => {
    vi.mocked(invoke).mockRejectedValue(new Error('Failed to open'));

    const items: UiDiskNode[] = [
      { id: 7, name: 'Photos', is_dir: true, size: 50000000, modified_secs: 200, percentage_of_parent: 100 },
    ];

    renderWithMantine(<SizeChart items={items} />);
    capturedTreemapProps.treemapProps.onClick({ id: 7 });

    await waitFor(() => {
      expect(notifications.show).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Execution Failed',
          color: 'red',
        }),
      );
    });
  });
});

describe('SizeChart treemap cell', () => {
  const items: UiDiskNode[] = [
    { id: 1, name: 'Video.mp4', is_dir: false, size: 50000000, modified_secs: 100, percentage_of_parent: 50 },
  ];

  // setupTests returns one shared mock context, so the width of every measured string can be set here
  const canvasContext = () => (HTMLCanvasElement.prototype.getContext as unknown as Mock)() as { measureText: Mock };

  beforeEach(() => {
    canvasContext().measureText.mockImplementation((text: string) => ({ width: text.length * 10 }));
  });

  afterEach(() => {
    canvasContext().measureText.mockReturnValue({ width: 0 });
  });

  // Renders the cell element that SizeChart hands to the treemap, the way Recharts does: cloned with the node props
  function renderCell(nodeProps: Record<string, unknown>) {
    renderWithMantine(<SizeChart items={items} />);
    const cell = capturedTreemapProps.treemapProps.content as ReactElement<Record<string, unknown>>;
    const { container } = render(<svg>{cloneElement(cell, nodeProps)}</svg>);
    return {
      container,
      rects: container.querySelectorAll('rect'),
      label: container.querySelector('text'),
    };
  }

  it('passes the cell to the treemap as its content', () => {
    renderWithMantine(<SizeChart items={items} />);
    expect(capturedTreemapProps.treemapProps.content).toBeTruthy();
  });

  it('draws a filled block with its full label when the name fits', () => {
    const { rects, label } = renderCell({
      x: 10,
      y: 20,
      width: 200,
      height: 80,
      depth: 1,
      name: 'Video.mp4',
      color: 'var(--cat-media)',
      index: 0,
    });

    // The first rect is the clip path, the second is the visible block
    expect(rects[1]).toHaveAttribute('fill', 'var(--cat-media)');
    expect(rects[1]).toHaveAttribute('stroke-width', '1');
    expect(label).toHaveTextContent('Video.mp4');
    expect(label).toHaveAttribute('x', '110');
    // Measured without tabular figures, so it must not render with them
    expect(label).toHaveStyle({ fontVariantNumeric: 'normal' });
    expect(label).toHaveAttribute('y', '60');
  });

  it('truncates a long name to the block width and clips it to the block', () => {
    const { container, label } = renderCell({
      x: 0,
      y: 0,
      width: 80,
      height: 40,
      depth: 1,
      name: 'a_very_long_file_name.iso',
      color: 'red',
    });

    // 80px minus 6px padding on each side leaves 68px: five characters and the ellipsis at 10px each
    expect(label).toHaveTextContent('a_ver\u2026');
    const clipId = container.querySelector('clipPath')?.getAttribute('id');
    expect(clipId).toBeTruthy();
    expect(label).toHaveAttribute('clip-path', `url(#${clipId})`);
  });

  it('draws a transparent, unlabeled root node', () => {
    const { rects, label } = renderCell({ x: 0, y: 0, width: 300, height: 200, depth: 0, name: 'root', color: 'red' });

    expect(rects[1]).toHaveAttribute('fill', 'transparent');
    expect(rects[1]).toHaveAttribute('stroke-width', '0');
    expect(label).toBeNull();
  });

  it.each([
    ['narrow', { width: 30, height: 80 }],
    ['short', { width: 200, height: 20 }],
  ])('omits the label on a %s block', (_name, size) => {
    const { label } = renderCell({ x: 0, y: 0, depth: 1, name: 'Video.mp4', color: 'red', ...size });
    expect(label).toBeNull();
  });

  it('omits the label when not even one character fits', () => {
    // 31px minus 12px of padding leaves 19px, and one character plus the ellipsis needs 20px
    const { label } = renderCell({ x: 0, y: 0, width: 31, height: 40, depth: 1, name: 'abcdef', color: 'red' });
    expect(label).toBeNull();
  });

  it('omits the label when the node has no name', () => {
    const { label } = renderCell({ x: 0, y: 0, width: 200, height: 80, depth: 1, color: 'red' });
    expect(label).toBeNull();
  });

  it('falls back to a theme color by index when the node has no color', () => {
    const { rects } = renderCell({ x: 0, y: 0, width: 200, height: 80, depth: 1, name: 'x', index: 10 });
    expect(rects[1]).toHaveAttribute('fill', 'var(--mantine-color-blue-2)');
  });

  it('renders without any node props', () => {
    const { rects, label } = renderCell({});
    expect(rects).toHaveLength(2);
    expect(label).toBeNull();
  });
});

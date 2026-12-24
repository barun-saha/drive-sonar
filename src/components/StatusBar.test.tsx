import { ComponentProps } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, afterEach } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { StatusBar } from './StatusBar';
import { applyLanguage } from '../i18n';
import { ScanWarning } from '../types';

function renderWithMantine(ui: React.ReactNode) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

describe('StatusBar', () => {
  const warnings: ScanWarning[] = [
    { kind: 'inaccessible', count: 42 },
    { kind: 'depthLimit', count: 1 },
  ];

  const defaultProps: ComponentProps<typeof StatusBar> = {
    isScanning: false,
    scanTime: null,
    totalItems: 0,
    diskInfo: null,
    scanPath: '',
    rootScanBytes: 0,
    warnings: [],
  };

  const liveProgress = {
    file_count: 123,
    dir_count: 45,
    root_file_count: 10,
    root_dir_count: 3,
    total_file_bytes: 6789000,
    elapsed_secs: 2.3,
  };

  it('shows nothing before the first scan', () => {
    renderWithMantine(<StatusBar {...defaultProps} />);

    expect(screen.queryByText(/scanned in/)).not.toBeInTheDocument();
    expect(screen.queryByText(/warning/)).not.toBeInTheDocument();
    expect(screen.queryByText(/unaccounted/)).not.toBeInTheDocument();
  });

  it('shows live scan totals while scanning', () => {
    renderWithMantine(<StatusBar {...defaultProps} isScanning={true} scanProgress={liveProgress} />);

    expect(screen.getByText('168')).toBeInTheDocument(); // 123 files + 45 dirs
    expect(screen.getByText('2.30 s')).toBeInTheDocument();
    expect(screen.getByText(/items scanned in/)).toBeInTheDocument();
  });

  it('shows nothing while scanning until the first progress event arrives', () => {
    renderWithMantine(<StatusBar {...defaultProps} isScanning={true} scanProgress={null} />);

    expect(screen.queryByText(/scanned in/)).not.toBeInTheDocument();
  });

  it('shows final scan totals when the scan completes', () => {
    renderWithMantine(<StatusBar {...defaultProps} scanTime={1500} totalItems={1234} />);

    expect(screen.getByText('1,234')).toBeInTheDocument();
    expect(screen.getByText('1.50 s')).toBeInTheDocument();
    expect(screen.getByText(/items scanned in/)).toBeInTheDocument();
  });

  it('uses the singular form for a single item', () => {
    renderWithMantine(<StatusBar {...defaultProps} scanTime={1000} totalItems={1} />);

    expect(screen.getByText(/item scanned in/)).toBeInTheDocument();
  });

  it('shows the number of warnings with correct pluralization', () => {
    const { rerender } = renderWithMantine(<StatusBar {...defaultProps} warnings={warnings.slice(0, 1)} />);
    expect(screen.getByRole('button', { name: '1 warning' })).toBeInTheDocument();

    rerender(
      <MantineProvider>
        <StatusBar {...defaultProps} warnings={warnings} />
      </MantineProvider>,
    );
    expect(screen.getByRole('button', { name: '2 warnings' })).toBeInTheDocument();
  });

  it('shows system allocation notice for volume root scan with large unaccounted gap', () => {
    renderWithMantine(
      <StatusBar
        {...defaultProps}
        scanTime={2000}
        // total=500GB, free_total=100GB → used=400GB, scanned=200GB → delta=200GB ≥ 1GiB
        diskInfo={{ total_bytes: 500_000_000_000, free_bytes: 100_000_000_000, free_total_bytes: 100_000_000_000 }}
        scanPath={'C:\\'}
        rootScanBytes={200_000_000_000}
      />,
    );
    expect(document.body.textContent).toMatch(/unaccounted/);
  });

  it('does NOT show system allocation notice for a non-root scan path', () => {
    renderWithMantine(
      <StatusBar
        {...defaultProps}
        scanTime={1000}
        diskInfo={{ total_bytes: 500_000_000_000, free_bytes: 100_000_000_000, free_total_bytes: 100_000_000_000 }}
        scanPath="C:\\Users\\test"
        rootScanBytes={50_000_000_000}
      />,
    );
    expect(document.body.textContent).not.toMatch(/unaccounted/);
  });

  it('does NOT show system allocation notice when delta is below 1 GiB threshold', () => {
    renderWithMantine(
      <StatusBar
        {...defaultProps}
        scanTime={1000}
        // used = 200 GB, scanned ≈ 200 GB → delta < 1 GiB
        diskInfo={{ total_bytes: 500_000_000_000, free_bytes: 300_000_000_000, free_total_bytes: 300_000_000_000 }}
        scanPath={'C:\\'}
        rootScanBytes={199_900_000_000}
      />,
    );
    expect(document.body.textContent).not.toMatch(/unaccounted/);
  });

  it('does NOT show system allocation notice before the scan completes', () => {
    renderWithMantine(
      <StatusBar
        {...defaultProps}
        isScanning={true}
        scanProgress={liveProgress}
        diskInfo={{ total_bytes: 500_000_000_000, free_bytes: 100_000_000_000, free_total_bytes: 100_000_000_000 }}
        scanPath={'C:\\'}
        rootScanBytes={200_000_000_000}
      />,
    );
    expect(document.body.textContent).not.toMatch(/unaccounted/);
  });

  describe('elapsed time in the active language', () => {
    afterEach(async () => {
      await applyLanguage('en');
    });

    it.each([
      ['en', '1.25 s'],
      ['de', '1,25 s'],
      ['es', '1,25 s'],
      ['bn', '1.25 সেকেন্ডে'],
      ['hi', '1.25 सेकंड'],
    ] as const)('%s uses its own decimal separator and keeps Latin digits', async (language, expected) => {
      await applyLanguage(language);
      renderWithMantine(<StatusBar {...defaultProps} scanTime={1250} totalItems={10} />);
      expect(screen.getByText(expected)).toBeInTheDocument();
    });
  });
  describe('update notice', () => {
    const update = {
      version: '0.11.0',
      url: 'https://github.com/barun-saha/drive-sonar/releases/tag/v0.11.0',
      currentVersion: '0.10.0',
      onSkip: () => {},
    };

    it('shows the newer version at the right end when idle', () => {
      renderWithMantine(<StatusBar {...defaultProps} update={update} />);

      expect(screen.getByRole('button', { name: 'Update available: v0.11.0' })).toHaveTextContent('v0.11.0');
    });

    it('is shown next to scan results and warnings', () => {
      renderWithMantine(
        <StatusBar {...defaultProps} scanTime={1500} totalItems={5} warnings={warnings} update={update} />,
      );

      expect(screen.getByText(/items scanned in/)).toBeInTheDocument();
      expect(screen.getByText('2 warnings')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Update available: v0.11.0' })).toBeInTheDocument();
    });

    it('stays while a scan is running', () => {
      renderWithMantine(<StatusBar {...defaultProps} isScanning={true} scanProgress={liveProgress} update={update} />);

      expect(screen.getByRole('button', { name: 'Update available: v0.11.0' })).toBeInTheDocument();
    });

    it('is absent when there is no newer release', () => {
      renderWithMantine(<StatusBar {...defaultProps} update={null} />);

      expect(screen.queryByRole('button', { name: /Update available/ })).not.toBeInTheDocument();
    });
  });
});

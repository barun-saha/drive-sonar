import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { ScanWarnings } from './ScanWarnings';
import { applyLanguage } from '../i18n';
import { ScanWarning } from '../types';

function renderWarnings(warnings: ScanWarning[]) {
  render(
    <MantineProvider>
      <ScanWarnings warnings={warnings} />
    </MantineProvider>,
  );
  return screen.getByRole('button');
}

describe('ScanWarnings', () => {
  afterEach(async () => {
    await applyLanguage('en');
  });

  it('explains each warning when clicked', async () => {
    const button = renderWarnings([
      { kind: 'inaccessible', count: 1234 },
      { kind: 'otherFilesystem', count: 1 },
      { kind: 'depthLimit', count: 2 },
    ]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(button);

    expect(await screen.findByText('Scan warnings')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '1,234 locations were inaccessible and skipped.',
      '1 location on another file system was skipped on purpose.',
      '2 paths exceeded the maximum scan depth (256).',
    ]);
  });

  it.each(['click', 'Escape'])('closes on a second %s while focus is on the button', async (how) => {
    const button = renderWarnings([{ kind: 'depthLimit', count: 1 }]);
    fireEvent.click(button);
    await screen.findByRole('dialog');

    fireEvent.keyDown(button, { key: 'Tab' }); // other keys leave it open
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    if (how === 'click') fireEvent.click(button);
    else fireEvent.keyDown(button, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closes on an outside click', async () => {
    fireEvent.click(renderWarnings([{ kind: 'depthLimit', count: 1 }]));
    await screen.findByRole('dialog');

    fireEvent.mouseDown(document.body);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('translates the card', async () => {
    await applyLanguage('de');
    fireEvent.click(renderWarnings([{ kind: 'inaccessible', count: 2 }]));

    expect(await screen.findByText('Scan-Warnungen')).toBeInTheDocument();
    expect(screen.getByText('2 Speicherorte waren nicht zugänglich und wurden übersprungen.')).toBeInTheDocument();
  });
});

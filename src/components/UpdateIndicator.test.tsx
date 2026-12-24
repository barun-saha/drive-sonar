import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { UpdateIndicator } from './UpdateIndicator';

const RELEASE_URL = 'https://github.com/barun-saha/drive-sonar/releases/tag/v0.11.0';

function renderIndicator(onSkip = vi.fn()) {
  render(
    <MantineProvider>
      <UpdateIndicator version="0.11.0" url={RELEASE_URL} currentVersion="0.10.0" onSkip={onSkip} />
    </MantineProvider>,
  );
  return onSkip;
}

const indicator = () => screen.getByRole('button', { name: 'Update available: v0.11.0' });

describe('UpdateIndicator', () => {
  it('shows only the new version until it is clicked', () => {
    renderIndicator();

    expect(indicator()).toHaveTextContent('v0.11.0');
    expect(indicator()).toHaveAttribute('title', 'Update available: v0.11.0');
    expect(screen.queryByText(/is available/)).not.toBeInTheDocument();
  });

  it('opens a card with both versions and a hint for package-manager installs', async () => {
    renderIndicator();
    fireEvent.click(indicator());

    expect(await screen.findByText('Version 0.11.0 is available (you have 0.10.0).')).toBeInTheDocument();
    expect(screen.getByText(/installed Drive Sonar with a package manager/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View release' })).toHaveAttribute('href', RELEASE_URL);
  });

  it('opens the release page in the browser and closes the card', async () => {
    renderIndicator();
    fireEvent.click(indicator());

    const link = await screen.findByRole('link', { name: 'View release' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    link.addEventListener('click', (event) => event.preventDefault()); // jsdom cannot navigate

    fireEvent.click(link);

    await waitFor(() => expect(screen.queryByText(/is available/)).not.toBeInTheDocument());
  });

  it('skips the version and closes the card', async () => {
    const onSkip = renderIndicator();
    fireEvent.click(indicator());

    fireEvent.click(await screen.findByRole('button', { name: 'Skip this version' }));

    expect(onSkip).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText(/is available/)).not.toBeInTheDocument());
  });

  it('closes when the indicator is clicked again', async () => {
    renderIndicator();
    fireEvent.click(indicator());
    await screen.findByText(/is available/);

    fireEvent.click(indicator());

    await waitFor(() => expect(screen.queryByText(/is available/)).not.toBeInTheDocument());
  });

  it('closes on Escape', async () => {
    renderIndicator();
    fireEvent.click(indicator());
    const card = await screen.findByRole('dialog');

    fireEvent.keyDown(card, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByText(/is available/)).not.toBeInTheDocument());
  });
});

import { Button, Group, Stack, Text } from '@mantine/core';
import { CircleArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { StatusBarPopover } from './StatusBarPopover';

interface UpdateIndicatorProps {
  /** The newer version, as plain "1.2.3" */
  version: string;
  /** Release page on GitHub */
  url: string;
  currentVersion: string;
  onSkip: () => void;
}

/** Quiet status-bar entry that opens a small card: what is new, where to get it, and a way to dismiss it. */
export function UpdateIndicator({ version, url, currentVersion, onSkip }: UpdateIndicatorProps) {
  const { t } = useTranslation();

  return (
    <StatusBarPopover
      icon={CircleArrowUp}
      text={`v${version}`}
      label={t('update.indicator', { version })}
      color="var(--mantine-color-blue-filled)"
    >
      {(close) => (
        <Stack gap="xs">
          <Text size="sm" fw={500}>
            {t('update.available', { version, current: currentVersion })}
          </Text>
          <Text size="xs" c="dimmed">
            {t('update.packageHint')}
          </Text>
          <Group gap="xs" justify="flex-end">
            <Button
              variant="subtle"
              color="gray"
              size="compact-sm"
              onClick={() => {
                close();
                onSkip();
              }}
            >
              {t('update.skip')}
            </Button>
            <Button
              component="a"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              size="compact-sm"
              onClick={close}
            >
              {t('update.viewRelease')}
            </Button>
          </Group>
        </Stack>
      )}
    </StatusBarPopover>
  );
}

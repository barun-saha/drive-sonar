import { useState } from 'react';
import { Button, Group, Popover, Stack, Text, UnstyledButton } from '@mantine/core';
import { CircleArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';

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
  const [opened, setOpened] = useState(false);
  const label = t('update.indicator', { version });

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="top-end"
      width={300}
      shadow="md"
      withArrow
      hideDetached={false}
      transitionProps={{ duration: 0 }}
    >
      <Popover.Target>
        <UnstyledButton
          onClick={() => setOpened((current) => !current)}
          aria-label={label}
          title={label}
          style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--mantine-color-blue-filled)' }}
        >
          <CircleArrowUp size={14} aria-hidden />
          <Text span size="xs" fw={600} inherit style={{ whiteSpace: 'nowrap' }}>
            v{version}
          </Text>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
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
                setOpened(false);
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
              onClick={() => setOpened(false)}
            >
              {t('update.viewRelease')}
            </Button>
          </Group>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

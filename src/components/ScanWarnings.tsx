import { List, Stack, Text } from '@mantine/core';
import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { formatNumber } from '../i18n';
import { ScanWarning } from '../types';
import { StatusBarPopover } from './StatusBarPopover';

/** Status-bar warning count that opens a card explaining each warning of the last scan. */
export function ScanWarnings({ warnings }: { warnings: ScanWarning[] }) {
  const { t } = useTranslation();
  const text = t('status.warnings', { count: warnings.length, n: formatNumber(warnings.length) });

  return (
    <StatusBarPopover icon={TriangleAlert} text={text} label={text} color="var(--status-warning)">
      {() => (
        <Stack gap="xs">
          <Text size="sm" fw={500}>
            {t('warnings.title')}
          </Text>
          <List size="xs" spacing={4}>
            {warnings.map(({ kind, count }) => (
              <List.Item key={kind}>{t(`warnings.${kind}`, { count, n: formatNumber(count) })}</List.Item>
            ))}
          </List>
        </Stack>
      )}
    </StatusBarPopover>
  );
}

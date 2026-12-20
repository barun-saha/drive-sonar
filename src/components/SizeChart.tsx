import { useId, useMemo } from 'react';
import { Treemap } from '@mantine/charts';
import { Box, Text, Group, Badge } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';
import type { TreemapNode } from 'recharts';

import i18n from '../i18n';
import { UiDiskNode } from '../types';
import { formatBytes } from '../utils/format';
import { categoryColor, categoryOfItem } from '../utils/fileCategory';
import { LABEL_FONT_SIZE, truncateToWidth } from '../utils/textFit';
import { useFontLoadVersion } from '../hooks/useFontLoadVersion';
import { CategoryLegend } from './CategoryLegend';
import { ChartTooltip } from './ChartTooltip';

interface SizeChartProps {
  items: UiDiskNode[];
}

const LABEL_PADDING_X = 6;

/**
 * Treemap cell that keeps its label inside the block. The full name is shown by the tooltip on hover.
 * Mirrors Mantine's default cell (transparent root at depth 0, label only on blocks larger than 30x20).
 */
interface TreemapCellProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  depth?: number;
  name?: string;
  color?: string;
  index?: number;
  // Only changes when web fonts finish loading, forcing the label to be re-measured
  fontVersion?: number;
}

function TreemapCell({ x = 0, y = 0, width = 0, height = 0, depth = 0, name, color, index = 0 }: TreemapCellProps) {
  const clipId = useId();
  const isLeaf = depth >= 1;
  const fill = color || `var(--mantine-color-blue-${(index % 9) + 1})`;
  const showLabel = isLeaf && width > 30 && height > 20;
  const label = showLabel ? truncateToWidth(String(name ?? ''), width - LABEL_PADDING_X * 2) : '';

  return (
    <g>
      <clipPath id={clipId}>
        <rect x={x} y={y} width={width} height={height} />
      </clipPath>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        fill={isLeaf ? fill : 'transparent'}
        stroke="var(--chart-stroke-color, var(--mantine-color-body))"
        strokeWidth={isLeaf ? 1 : 0}
      />
      {label && (
        <text
          x={x + width / 2}
          y={y + height / 2}
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--mantine-color-white)"
          fontSize={LABEL_FONT_SIZE}
          fontFamily="var(--mantine-font-family)"
          clipPath={`url(#${clipId})`}
          // Labels are measured without tabular figures, so render them the same way (the body sets tabular-nums)
          style={{ pointerEvents: 'none', fontVariantNumeric: 'normal' }}
        >
          {label}
        </text>
      )}
    </g>
  );
}

export function SizeChart({ items }: SizeChartProps) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const fontVersion = useFontLoadVersion();

  const handleOpenInExplorer = async (nodeId: unknown) => {
    if (typeof nodeId !== 'number') return;
    try {
      await invoke('open_in_explorer', { nodeId });
    } catch (error) {
      notifications.show({
        title: i18n.t('notify.executionFailed'),
        message: i18n.t('notify.openLocationFailed', { error: String(error) }),
        color: 'red',
      });
    }
  };

  const sortedItems = useMemo(() => {
    return [...items].sort((a, b) => b.size - a.size);
  }, [items]);

  const chartData = useMemo(() => {
    return sortedItems
      .filter((item) => item.size > 0)
      .slice(0, 12)
      .map((item) => {
        const mbValue = item.size / (1024 * 1024);
        const category = categoryOfItem(item.name, item.is_dir);
        return {
          id: item.id,
          name: item.name,
          isDir: item.is_dir,
          value: mbValue > 0.05 ? Number(mbValue.toFixed(2)) : 0.05,
          realSize: item.size,
          category,
          color: categoryColor(category),
        };
      });
  }, [sortedItems]);

  return (
    <Box p="xs" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Text size="xs" fw={700} c="dimmed" mb="sm" style={{ textTransform: 'uppercase' }}>
        {t('spaceMap.title')}
      </Text>

      <div style={{ flex: 1, minHeight: 0, width: '100%', position: 'relative' }}>
        {chartData.length > 0 ? (
          <Treemap
            data={chartData}
            dataKey="value"
            // Mantine types height as number, but forwards it to ResponsiveContainer, which accepts a percentage
            height={'100%' as unknown as number}
            style={{ position: 'absolute', inset: 0 }}
            treemapProps={{
              isAnimationActive: !reduceMotion,
              animationDuration: 1000,
              animationEasing: 'ease-out',
              // Overrides Mantine's default cell so long names are truncated to the block width
              content: <TreemapCell fontVersion={fontVersion} />,
              onClick: (node: TreemapNode) => {
                const id = node?.id ?? (node as { payload?: { id?: unknown } })?.payload?.id;
                void handleOpenInExplorer(id);
              },
            }}
            tooltipProps={{
              content: ({ active, payload }) => {
                if (active && payload && payload.length) {
                  const data = payload[0].payload;
                  return (
                    <ChartTooltip>
                      <Group gap={6} mb={4}>
                        <Text size="sm" fw={700}>
                          {data.name}
                        </Text>
                        {data.isDir && (
                          <Badge size="xs" variant="light">
                            {t('charts.folder')}
                          </Badge>
                        )}
                      </Group>
                      <Text size="sm" fw={500} c="dimmed">
                        {t('charts.size', { size: formatBytes(data.realSize) })}
                      </Text>
                      <Text size="xs" c="brand" mt={4}>
                        {t('spaceMap.clickToOpen')}
                      </Text>
                    </ChartTooltip>
                  );
                }
                return null;
              },
            }}
          />
        ) : (
          <Group justify="center" align="center" style={{ height: '100%' }}>
            <Text size="sm" c="dimmed">
              {t('spaceMap.empty')}
            </Text>
          </Group>
        )}
      </div>

      {chartData.length > 0 && <CategoryLegend categories={chartData.map((d) => d.category)} />}
    </Box>
  );
}

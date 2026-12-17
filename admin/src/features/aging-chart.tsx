'use client';

import { api } from '@crm/contracts';
import { useCallback } from 'react';
import type { ChartColors, ChartOption } from '@/components/chart';
import { LazyChart } from '@/components/lazy-chart';
import { Empty, ErrorNotice, Loading } from '@/components/ui/feedback';
import { useApi } from '@/lib/api';
import { plural } from '@/lib/format';

const LABELS = {
  '0-30': 'Up to 30 days',
  '31-60': '31 to 60 days',
  '61-90': '61 to 90 days',
  '90+': 'Over 90 days',
  no_install_date: 'No install date',
} as const;

export function useMissing() {
  const query = useApi(api.reports.missingAging);
  const total = query.data?.items.reduce((sum, item) => sum + item.missing + item.disputed, 0);
  return { ...query, total };
}

/** Unpaid orders by days since install. Every bar has its number, so no table is needed. */
export function AgingChart() {
  const { data, error, total, refetch } = useMissing();
  const option = useCallback(
    (colors: ChartColors): ChartOption => {
      const items = (data?.items ?? []).filter(
        (item) => item.bucket !== 'no_install_date' || item.missing + item.disputed > 0,
      );
      return {
        grid: { left: 0, right: 36, top: 4, bottom: 0, containLabel: true },
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: colors.surface,
          borderColor: colors.line,
          textStyle: { color: colors.ink },
          formatter: (points) => {
            const index = Array.isArray(points) ? (points[0]?.dataIndex ?? 0) : points.dataIndex;
            const item = items[index];
            return item
              ? `${LABELS[item.bucket]}<br>${item.missing} missing, ${item.disputed} disputed`
              : '';
          },
        },
        xAxis: { type: 'value', show: false },
        yAxis: {
          type: 'category',
          inverse: true,
          data: items.map((item) => LABELS[item.bucket]),
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: colors.ink, fontSize: 14 },
        },
        series: [
          {
            type: 'bar',
            barWidth: 14,
            data: items.map((item) => item.missing + item.disputed),
            itemStyle: { color: colors.commission, borderRadius: [0, 4, 4, 0] },
            label: { show: true, position: 'right', color: colors.ink, fontSize: 14 },
          },
        ],
      };
    },
    [data],
  );
  if (error) return <ErrorNotice error={error} onRetry={() => void refetch()} />;
  if (total === undefined) return <Loading />;
  if (total === 0) {
    return (
      <Empty
        illustration="all-clear"
        size="compact"
        title="All commission has arrived"
        description="No order is missing or disputed."
      />
    );
  }
  return (
    <LazyChart
      height={170}
      label={`${plural(total, 'order')} with missing commission, by days since install`}
      option={option}
    />
  );
}

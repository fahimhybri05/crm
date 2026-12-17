'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import type { ChartColors, ChartOption } from '@/components/chart';
import { LazyChart } from '@/components/lazy-chart';
import { Empty, ErrorNotice, Loading } from '@/components/ui/feedback';
import { useApi } from '@/lib/api';
import { plural } from '@/lib/format';

type Bucket = ResponseOf<typeof api.reports.missingAging>['items'][number]['bucket'];

const LABELS = {
  '0-30': 'Up to 30 days',
  '31-60': '31 to 60 days',
  '61-90': '61 to 90 days',
  '90+': 'Over 90 days',
  no_install_date: 'No install date',
} as const;

export function useMissing() {
  const query = useApi(api.reports.missingAging);
  const items = query.data?.items;
  const total = items?.reduce((sum, item) => sum + item.missing + item.disputed, 0);
  const missingTotal = items?.reduce((sum, item) => sum + item.missing, 0);
  const disputedTotal = items?.reduce((sum, item) => sum + item.disputed, 0);
  const aged60Plus = items?.reduce(
    (sum, item) =>
      item.bucket === '61-90' || item.bucket === '90+' ? sum + item.missing + item.disputed : sum,
    0,
  );
  return { ...query, total, missingTotal, disputedTotal, aged60Plus };
}

/** Stacked missing and disputed orders by days since install. */
export function AgingChart({
  height = 180,
  onBucketClick,
}: {
  height?: number;
  onBucketClick?: (bucket: Bucket, seriesName?: string) => void;
} = {}) {
  const router = useRouter();
  const { data, error, total, disputedTotal, refetch } = useMissing();
  const hasDisputed = (disputedTotal ?? 0) > 0;
  const visibleItems = useMemo(
    () =>
      (data?.items ?? []).filter(
        (item) => item.bucket !== 'no_install_date' || item.missing + item.disputed > 0,
      ),
    [data?.items],
  );

  const option = useCallback(
    (colors: ChartColors): ChartOption => ({
      grid: {
        left: 0,
        right: 36,
        top: hasDisputed ? 32 : 4,
        bottom: 0,
        containLabel: true,
      },
      ...(hasDisputed && {
        legend: {
          top: 0,
          left: 0,
          icon: 'roundRect',
          data: ['Missing', 'Disputed'],
          textStyle: { color: colors.ink },
        },
      }),
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: colors.surface,
        borderColor: colors.line,
        textStyle: { color: colors.ink },
        formatter: (points) => {
          const index = Array.isArray(points) ? (points[0]?.dataIndex ?? 0) : points.dataIndex;
          const item = visibleItems[index];
          return item
            ? `${LABELS[item.bucket]}<br>${item.missing} missing, ${item.disputed} disputed`
            : '';
        },
      },
      xAxis: { type: 'value', show: false },
      yAxis: {
        type: 'category',
        inverse: true,
        data: visibleItems.map((item) => LABELS[item.bucket]),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: colors.ink, fontSize: 13 },
      },
      series: [
        {
          name: 'Missing',
          type: 'bar',
          stack: 'aging',
          barWidth: 16,
          data: visibleItems.map((item) => ({
            value: item.missing,
            itemStyle: {
              color: colors.commission,
              borderRadius: item.disputed > 0 ? [4, 0, 0, 4] : [4, 4, 4, 4],
            },
          })),
        },
        {
          name: 'Disputed',
          type: 'bar',
          stack: 'aging',
          barWidth: 16,
          data: visibleItems.map((item) => ({
            value: item.disputed,
            itemStyle: {
              color: colors.critical,
              borderRadius: item.missing > 0 ? [0, 4, 4, 0] : [4, 4, 4, 4],
            },
          })),
        },
        {
          name: 'Total',
          type: 'bar',
          stack: 'aging',
          barWidth: 16,
          silent: true,
          tooltip: { show: false },
          data: visibleItems.map(() => 0),
          itemStyle: { color: 'transparent' },
          label: {
            show: true,
            position: 'right',
            color: colors.ink,
            fontSize: 13,
            fontWeight: 600,
            formatter: (params) => {
              const item = visibleItems[params.dataIndex];
              return item ? String(item.missing + item.disputed) : '';
            },
          },
        },
      ],
    }),
    [hasDisputed, visibleItems],
  );
  if (error) return <ErrorNotice error={error} onRetry={() => void refetch()} />;
  if (total === undefined) return <Loading label="Loading overdue commission aging" />;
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
      height={height}
      label={`${plural(total, 'order')} with missing commission, by days since install`}
      option={option}
      onPointClick={({ dataIndex, seriesName }) => {
        const item = visibleItems[dataIndex];
        if (!item) return;
        if (onBucketClick) {
          onBucketClick(item.bucket, seriesName);
          return;
        }
        router.push(
          seriesName === 'Disputed' ? '/commission?view=disputed' : '/commission?view=missing',
        );
      }}
    />
  );
}

'use client';

import { BarChart, LineChart, type BarSeriesOption, type LineSeriesOption } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  type GridComponentOption,
  type LegendComponentOption,
  type TooltipComponentOption,
} from 'echarts/components';
import { init, use as register, type ComposeOption, type EChartsType } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { useEffect, useRef } from 'react';

register([
  AriaComponent,
  BarChart,
  CanvasRenderer,
  GridComponent,
  LegendComponent,
  LineChart,
  TooltipComponent,
]);

export type ChartOption = ComposeOption<
  | BarSeriesOption
  | GridComponentOption
  | LegendComponentOption
  | LineSeriesOption
  | TooltipComponentOption
>;
export interface ChartColors {
  ink: string;
  muted: string;
  line: string;
  surface: string;
  primary: string;
  service: string;
  commission: string;
  good: string;
  warning: string;
  critical: string;
}

const readColors = (element: Element): ChartColors => {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    ink: read('ink'),
    muted: read('muted'),
    line: read('line'),
    surface: read('surface'),
    primary: read('primary'),
    service: read('service'),
    commission: read('commission'),
    good: read('good'),
    warning: read('warning'),
    critical: read('critical'),
  };
};

export interface ChartPointClick {
  dataIndex: number;
  name: string;
  seriesName?: string;
}

export interface ChartProps {
  /** Describes the chart for screen readers. */
  label: string;
  height?: number;
  /** Must be stable between renders; wrap it in useCallback. */
  option: (colors: ChartColors) => ChartOption;
  onPointClick?: (params: ChartPointClick) => void;
}

/** The only place that talks to ECharts. Use it through `components/lazy-chart`. */
export default function Chart({ label, height = 260, option, onPointClick }: ChartProps) {
  const element = useRef<HTMLDivElement>(null);
  const chartRef = useRef<EChartsType | null>(null);
  const optionRef = useRef(option);
  const onPointClickRef = useRef(onPointClick);

  useEffect(() => {
    onPointClickRef.current = onPointClick;
  }, [onPointClick]);

  useEffect(() => {
    const container = element.current;
    if (!container) return;
    const chart = init(container);
    chartRef.current = chart;
    const draw = () => {
      const colors = readColors(container);
      chart.setOption(
        {
          aria: { enabled: true },
          animation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
          animationDuration: 300,
          textStyle: { fontFamily: getComputedStyle(container).fontFamily, color: colors.muted },
          ...optionRef.current(colors),
        },
        { notMerge: true },
      );
    };
    draw();
    chart.on('click', (params) => {
      onPointClickRef.current?.({
        dataIndex: params.dataIndex,
        name: params.name,
        seriesName: params.seriesName,
      });
    });
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(container);
    // The theme is a class on <html>; the colors can be read only once it has changed.
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributeFilter: ['class'] });
    return () => {
      resize.disconnect();
      theme.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    optionRef.current = option;
    const container = element.current;
    const chart = chartRef.current;
    if (!container || !chart) return;
    const colors = readColors(container);
    chart.setOption(
      {
        aria: { enabled: true },
        animation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
        animationDuration: 300,
        textStyle: { fontFamily: getComputedStyle(container).fontFamily, color: colors.muted },
        ...option(colors),
      },
      { notMerge: true },
    );
  }, [option]);

  return (
    <div
      ref={element}
      role="img"
      aria-label={label}
      className={onPointClick ? 'cursor-pointer' : undefined}
      style={{ height }}
    />
  );
}

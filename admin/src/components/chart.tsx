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
import { init, use as register, type ComposeOption } from 'echarts/core';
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
  service: string;
  commission: string;
}

const readColors = (element: Element): ChartColors => {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    ink: read('ink'),
    muted: read('muted'),
    line: read('line'),
    surface: read('surface'),
    service: read('service'),
    commission: read('commission'),
  };
};

export interface ChartProps {
  /** Describes the chart for screen readers. */
  label: string;
  height?: number;
  /** Must be stable between renders; wrap it in useCallback. */
  option: (colors: ChartColors) => ChartOption;
}

/** The only place that talks to ECharts. Use it through `components/lazy-chart`. */
export default function Chart({ label, height = 260, option }: ChartProps) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = element.current;
    if (!container) return;
    const chart = init(container);
    const draw = () => {
      const colors = readColors(container);
      chart.setOption({
        aria: { enabled: true },
        animation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
        animationDuration: 300,
        textStyle: { fontFamily: getComputedStyle(container).fontFamily, color: colors.muted },
        ...option(colors),
      });
    };
    draw();
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(container);
    // The theme is a class on <html>; the colors can be read only once it has changed.
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributeFilter: ['class'] });
    return () => {
      resize.disconnect();
      theme.disconnect();
      chart.dispose();
    };
  }, [option]);
  return <div ref={element} role="img" aria-label={label} style={{ height }} />;
}

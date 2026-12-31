import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';

// Canvas 图表需要具体色值，三个运营视图共用同一套标注和数据色。
export const chartColors = {
  label: '#405c55',
  grid: '#dce6e2',
  axis: '#91a9a1',
  green: '#16785f',
  amber: '#b36812',
  blue: '#346eaf',
};

export interface ChartProps {
  option: EChartsOption;
  height?: number;
  className?: string;
}

export function Chart({ option, height = 260, className }: ChartProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!hostRef.current) return;
    const chart = echarts.init(hostRef.current, undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(hostRef.current);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption({
      animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      color: [chartColors.green, chartColors.amber, chartColors.blue, '#b35761', '#7861a4', '#688533'],
      textStyle: { color: chartColors.label, fontSize: 13 },
      ...option,
    }, true);
  }, [option]);

  return <div ref={hostRef} className={`chart ${className ?? ''}`} style={{ height }} />;
}

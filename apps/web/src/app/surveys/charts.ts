import type { EChartsCoreOption } from 'echarts/core';

/** A small palette that stays readable for categories and on projectors. */
export const PALETTE = ['#4f46e5', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6', '#f97316', '#64748b', '#ec4899'];

const base = { color: PALETTE, textStyle: { fontFamily: 'Inter, system-ui, sans-serif' }, grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true } };

export function lineChart(dates: string[], series: { name: string; data: number[] }[]): EChartsCoreOption {
  return {
    ...base,
    tooltip: { trigger: 'axis' },
    legend: { top: 0 },
    xAxis: { type: 'category', data: dates, boundaryGap: false },
    yAxis: { type: 'value', minInterval: 1 },
    series: series.map((s) => ({ ...s, type: 'line', smooth: true, symbolSize: 6, areaStyle: { opacity: 0.08 } })),
  };
}

/** Horizontal bars, labels on the left; long labels are truncated. */
export function barChart(labels: string[], values: number[], opts: { pct?: number[]; name?: string } = {}): EChartsCoreOption {
  return {
    ...base,
    grid: { ...base.grid, top: 8, right: 72 },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      valueFormatter: (v: number) => String(v),
    },
    xAxis: { type: 'value', minInterval: 1 },
    yAxis: { type: 'category', data: labels, inverse: true, axisLabel: { width: 180, overflow: 'truncate' } },
    series: [
      {
        name: opts.name ?? '',
        type: 'bar',
        data: values,
        barMaxWidth: 28,
        label: {
          show: true,
          position: 'right',
          formatter: (p: { dataIndex: number; value: number }) => (opts.pct ? `${p.value} (${opts.pct[p.dataIndex]}%)` : String(p.value)),
        },
      },
    ],
  };
}

/** Vertical bars, for ordered values (scale points, histogram bins). */
export function columnChart(labels: string[], values: number[]): EChartsCoreOption {
  return {
    ...base,
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: { type: 'category', data: labels },
    yAxis: { type: 'value', minInterval: 1 },
    series: [{ type: 'bar', data: values, barMaxWidth: 40, label: { show: true, position: 'top' } }],
  };
}

export function pieChart(items: { name: string; value: number }[]): EChartsCoreOption {
  return {
    ...base,
    tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, type: 'scroll' },
    series: [{ type: 'pie', radius: ['40%', '68%'], center: ['50%', '45%'], data: items, label: { formatter: '{b}\n{d}%' } }],
  };
}

export function funnelChart(labels: string[], reached: number[], answered: number[], stopped: number[], names: [string, string, string]): EChartsCoreOption {
  return {
    ...base,
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: { top: 0 },
    xAxis: { type: 'category', data: labels, axisLabel: { rotate: labels.length > 12 ? 45 : 0 } },
    yAxis: { type: 'value', minInterval: 1 },
    series: [
      { name: names[0], type: 'bar', data: reached, barGap: '-100%', itemStyle: { color: '#c7d2fe' } },
      { name: names[1], type: 'bar', data: answered, itemStyle: { color: PALETTE[0] } },
      { name: names[2], type: 'line', data: stopped, itemStyle: { color: PALETTE[4] } },
    ],
  };
}

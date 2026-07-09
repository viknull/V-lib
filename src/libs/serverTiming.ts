export interface TimingMetric {
  name: string;
  duration: number;
  description?: string;
}

export function formatServerTiming(metrics: TimingMetric[]): string {
  return metrics
    .map((metric) => {
      const desc = metric.description ? `;desc="${metric.description.replace(/"/g, '')}"` : '';
      return `${metric.name};dur=${metric.duration.toFixed(1)}${desc}`;
    })
    .join(', ');
}

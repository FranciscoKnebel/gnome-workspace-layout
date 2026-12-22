import { isRelativeRect, type RelativeRect } from './layout.js';

export type PercentFields = Record<keyof RelativeRect, string>;

export function formatPercent(value: number): string {
  return String(Number((value * 100).toFixed(10)));
}

export function parsePercentFields(
  fields: PercentFields,
  original: RelativeRect,
): RelativeRect | null {
  const read = (key: keyof RelativeRect): number => {
    const text = fields[key].trim();
    if (text === formatPercent(original[key])) {
      return original[key];
    }
    const match = /^(\d+(?:[.,]\d*)?|[.,]\d+)\s*%?$/.exec(text);
    return match ? Number(match[1].replace(',', '.')) / 100 : NaN;
  };

  const rect = {
    x: read('x'),
    y: read('y'),
    width: read('width'),
    height: read('height'),
  };
  return isRelativeRect(rect) ? rect : null;
}

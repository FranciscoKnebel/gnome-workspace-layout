import type { LayoutWindow } from './layout.js';

export function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

export function windowDisplayName(
  window: Pick<LayoutWindow, 'label' | 'title' | 'appId' | 'command'>,
  maxLength?: number,
): string {
  for (const candidate of [
    window.label,
    window.title,
    window.appId,
    window.command,
  ]) {
    const text = plainTextLine(candidate ?? '', maxLength);
    if (text) return text;
  }
  return 'Window';
}

export function windowPreview(window: LayoutWindow): string {
  // Read one extra code point to distinguish an exact fit from a longer name.
  return abbreviated(windowDisplayName(window, 257), 256);
}

export function plainTextLine(value: string, maxLength?: number): string {
  if (maxLength === undefined || value.length <= maxLength) {
    return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  }

  // A label can fill most of a layout. Stop as soon as the displayed prefix
  // is complete, keeping whole Unicode code points and collapsing controls.
  let text = '';
  let previousControl = false;
  let count = 0;
  for (const point of value) {
    if (count >= maxLength) break;
    const control = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(point);
    if (control && previousControl) continue;
    previousControl = control;
    if (!count && (control || !point.trim())) continue;
    text += control ? ' ' : point;
    count++;
  }
  return text.trimEnd();
}

// Workspace names are stored once per group but can be shown on every
// window. Bound those labels without changing names used for lookup or saving.
export function workspaceDisplayName(name: string): string {
  return abbreviated(name, 96);
}

export function abbreviated(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 3).replace(/[\uD800-\uDBFF]$/u, '') + '...';
}

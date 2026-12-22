import { createAlert } from './alert.js';
import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import { plainTextLine, windowPreview } from '../../shared/display.js';
import type { LayoutWindow, WindowPosition } from '../../shared/layout.js';
import type { OperationResult } from '../../shared/result.js';
import { previewResult, resultText } from '../../shared/result-preview.js';

export function copyDetailsButton({ errors, messages }: OperationResult): any {
  const button = new Gtk.Button({
    label: 'Copy details',
    valign: Gtk.Align.CENTER,
  });
  button.connect('clicked', () => {
    // Only assemble the full text on request. Never send it to a GTK label.
    button.get_clipboard().set(resultText({ errors, messages }));
    button.set_label('Copied');
  });
  return button;
}

export function showResult(
  parent: any,
  heading: string,
  operationResult: OperationResult,
): void {
  const preview = previewResult(operationResult);
  const body = [preview.summary, resultText(preview)]
    .filter(Boolean)
    .join('\n\n');
  const { dialog, present } = createAlert(parent, {
    heading,
    body: body || 'The operation returned no additional details.',
  });
  if (preview.summary)
    dialog.set_extra_child(copyDetailsButton(operationResult));
  dialog.add_response('close', 'Close');
  dialog.set_default_response('close');
  dialog.set_close_response('close');
  present();
}

export function showError(parent: any, heading: string, message: string): void {
  const { dialog, present } = createAlert(parent, { heading, body: message });
  dialog.add_response('close', 'Close');
  dialog.set_default_response('close');
  dialog.set_close_response('close');
  present();
}

export function confirmDestructive(
  parent: any,
  heading: string,
  body: string,
  actionLabel: string,
  onConfirm: () => void,
): void {
  const { dialog, present } = createAlert(parent, { heading, body });
  dialog.add_response('cancel', 'Cancel');
  dialog.add_response('confirm', actionLabel);
  dialog.set_response_appearance('confirm', Adw.ResponseAppearance.DESTRUCTIVE);
  dialog.set_default_response('cancel');
  dialog.set_close_response('cancel');
  dialog.connect('response', (_dialog: any, response: string) => {
    if (response === 'confirm') {
      onConfirm();
    }
  });
  present();
}

/**
 * Removes control characters and escapes Pango markup for Adw row titles and
 * subtitles, which interpret their text as markup.
 */
export function singleLine(value: string): string {
  return GLib.markup_escape_text(plainTextLine(value), -1);
}

export function targetPreview(
  values: (string | number)[],
  count: number,
): string {
  const labels = values.map((item) =>
    typeof item === 'number' ? `Monitor ${item}` : item,
  );
  if (count > labels.length) labels.push(`+${count - labels.length} more`);
  return labels.join(', ');
}

export class RowGroup {
  private readonly rows: any[] = [];

  constructor(private readonly group: any) {}

  add(row: any): void {
    this.rows.push(row);
    this.group.add(row);
  }

  clear(): void {
    for (const row of this.rows) {
      this.group.remove(row);
    }

    this.rows.length = 0;
  }
}

export function formatWindowTitle(windowEntry: LayoutWindow): string {
  return singleLine(windowPreview(windowEntry));
}

export function formatWindowDetails(windowEntry: LayoutWindow): string {
  const details = [
    `Monitor ${windowEntry.monitor}`,
    formatPosition(windowEntry.position),
  ];

  if (windowEntry.minimized === true) {
    details.push('minimized');
  }

  return details.join(' | ');
}

export function formatPosition(position: WindowPosition): string {
  if (typeof position === 'string') {
    return position;
  }

  return `${percent(position.x)} at ${percent(position.y)}, ${percent(position.width)} x ${percent(position.height)}`;
}

export function formatTimestamp(seconds: number | null): string {
  if (seconds === null) {
    return 'Unknown';
  }

  return new Date(seconds * 1000).toLocaleString();
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

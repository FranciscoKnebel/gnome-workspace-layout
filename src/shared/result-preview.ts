import { abbreviated, plainTextLine, plural } from './display.js';
import type { OperationResult } from './result.js';

type Details = Pick<OperationResult, 'errors' | 'messages'>;
const MAX_ENTRIES = 6;
const MAX_ENTRY_LENGTH = 256;

// Slice before formatting. A single result can describe thousands of windows
// and even one application ID can be nearly as large as the layout itself.
export function previewResult({ errors, messages }: Details) {
  let shortened = false;
  function preview(text: string): string {
    if (text.length > MAX_ENTRY_LENGTH) shortened = true;
    return plainTextLine(abbreviated(text, MAX_ENTRY_LENGTH));
  }

  const errorSlots = messages.length ? MAX_ENTRIES - 1 : MAX_ENTRIES;
  const failures = errors.slice(0, errorSlots).map(preview);
  const notices = messages.slice(0, MAX_ENTRIES - failures.length).map(preview);
  const omitted =
    errors.length + messages.length - failures.length - notices.length;
  let summary: string | null = null;
  if (omitted || shortened) {
    summary = `${plural(errors.length, 'error')}, ${plural(messages.length, 'message')}.`;
    if (omitted)
      summary += ` ${omitted} ${omitted === 1 ? 'entry' : 'entries'} omitted.`;
    if (shortened) summary += ' Long entries shortened.';
  }
  return { errors: failures, messages: notices, summary };
}

export function resultText({ errors, messages }: Details): string {
  const failures = errors.length ? 'Error: ' + errors.join('\nError: ') : '';
  return [messages.join('\n'), failures].filter(Boolean).join('\n');
}

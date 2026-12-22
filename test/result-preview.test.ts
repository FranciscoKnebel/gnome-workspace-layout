import { describe, expect, it } from 'vitest';
import { previewResult, resultText } from '../src/shared/result-preview.js';

describe('operation result previews', () => {
  it('keeps short results and handles empty responses', () => {
    const short = { messages: ['Placed Editor'], errors: ['No monitor'] };
    expect(previewResult(short)).toEqual({ ...short, summary: null });
    expect(resultText(previewResult(short))).toBe(
      'Placed Editor\nError: No monitor',
    );
    expect(resultText(previewResult({ messages: [], errors: [] }))).toBe('');
  });

  it('does not visit omitted errors even for a full 18,000-window result', () => {
    const errors = Array<string>(18_000).fill(
      'Could not place missing.desktop',
    );
    Object.defineProperty(errors, 6, {
      get: () => {
        throw new Error('Read omitted item');
      },
    });
    const preview = previewResult({ errors, messages: [] });
    expect(preview.errors).toHaveLength(6);
    expect(preview.summary).toContain('18000 errors');
    expect(preview.summary).toContain('17994 entries omitted');
  });

  it('shows both kinds of detail, prioritizing failures and retaining the full report', () => {
    const errors = Array.from({ length: 8 }, (_, i) => 'Error ' + i);
    const messages = Array.from({ length: 100 }, (_, i) => 'Message ' + i);
    const preview = previewResult({ errors, messages });
    expect(preview.errors).toEqual(errors.slice(0, 5));
    expect(preview.messages).toEqual(['Message 0']);
    expect(preview.summary).toContain('8 errors, 100 messages');
    expect(preview.summary).toContain('102 entries omitted');
    const all = resultText({ errors, messages });
    expect(all).toContain('Message 99');
    expect(all).toContain('Error 7');
  });

  it('uses spare slots for messages and reports one omission accurately', () => {
    const report = {
      errors: ['Failed'],
      messages: Array<string>(6).fill('OK'),
    };
    const preview = previewResult(report);
    expect(preview.messages).toHaveLength(5);
    expect(preview.summary).toBe('1 error, 6 messages. 1 entry omitted.');
  });

  it('clips even a single huge message or error without cutting an emoji in half', () => {
    const prefix = 'a'.repeat(252);
    const detail = prefix + '🪟' + 'x'.repeat(1_040_000);
    const full = { errors: [detail], messages: [detail] };
    const preview = previewResult(full);
    expect(preview.errors).toEqual([prefix + '...']);
    expect(preview.messages).toEqual([prefix + '...']);
    expect(preview.summary).toContain('Long entries shortened');
    expect(full.messages[0]).toBe(detail);
  });
});

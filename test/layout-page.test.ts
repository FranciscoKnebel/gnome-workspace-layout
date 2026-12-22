import { describe, expect, it } from 'vitest';
import {
  LAYOUT_PAGE_SIZE,
  LayoutPageSelection,
} from '../src/shared/layout-page.js';

describe('layout page selection', () => {
  function page(names: string[], after: string | null = null) {
    const selection = new LayoutPageSelection(after);
    for (const name of names) selection.add({ name, modifiedAt: null });
    const { entries, nextAfter } = selection.page();
    return { names: entries.map((entry) => entry.name), nextAfter };
  }

  it('retains both normalized spellings across a page boundary', () => {
    const names = Array.from(
      { length: LAYOUT_PAGE_SIZE - 1 },
      (_, i) => 'A' + i,
    );
    const composed = 'Z\u00e9';
    const decomposed = 'Ze\u0301';
    names.unshift(composed, decomposed, composed);
    const first = page(names);
    expect(first.names).toHaveLength(LAYOUT_PAGE_SIZE);
    expect(first.nextAfter).toBe(decomposed);
    expect(page(names.toReversed(), first.nextAfter)).toEqual({
      names: [composed],
      nextAfter: null,
    });
  });

  it('distinguishes a missing cursor from the invalid empty stem', () => {
    expect(page(['A', '', 'A'])).toEqual({ names: ['', 'A'], nextAfter: null });
    expect(page(['A', ''], '')).toEqual({ names: ['A'], nextAfter: null });
  });

  it('does not advertise another page for an exact fit', () => {
    const names = Array.from({ length: LAYOUT_PAGE_SIZE }, (_, i) => 'A' + i);
    const result = page([...names, names[0]]);
    expect(result.names).toHaveLength(LAYOUT_PAGE_SIZE);
    expect(result.nextAfter).toBeNull();
  });
});

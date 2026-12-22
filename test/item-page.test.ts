import { describe, expect, it } from 'vitest';
import { ITEMS_PER_PAGE, itemPage } from '../src/shared/item-page.js';

describe('preferences pages', () => {
  it.each([0, 1, ITEMS_PER_PAGE, ITEMS_PER_PAGE + 1, 20_000, 40_001])(
    'visits every item exactly once in original order for %i items',
    (size) => {
      const items = Array.from({ length: size }, (_, index) => ({ index }));
      const first = itemPage(items, 0);
      const seen = [];
      for (let i = 0; i < first.count; i++) {
        const page = itemPage(items, i * ITEMS_PER_PAGE);
        expect(page.number).toBe(i + 1);
        expect(page.first).toBe(seen.length);
        expect(page.items.length).toBeLessThanOrEqual(ITEMS_PER_PAGE);
        seen.push(...page.items);
      }
      expect(seen).toEqual(items);
      expect(itemPage(items, size + 1).number).toBe(first.count);
    },
  );

  it('finds the page containing a selected item and preserves its identity', () => {
    const items = Array.from({ length: 200 }, (_, index) => ({ index }));
    const page = itemPage(items, 163);
    expect(page.items[163 - page.first]).toBe(items[163]);
  });
});

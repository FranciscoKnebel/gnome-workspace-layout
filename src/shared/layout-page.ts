import type { LayoutSummary } from './layout-summary.js';

export const LAYOUT_PAGE_SIZE = 128;
export type LayoutPage = { layouts: LayoutSummary[]; nextAfter: string | null };
type Entry = { name: string; modifiedAt: number | null };

// Locale collation can consider distinct Linux filenames equal. Break ties
// with the exact spelling so the cursor cannot skip one of those entries.
function compareNames(a: string, b: string): number {
  if (a === b) return 0;
  return a.localeCompare(b) || (a < b ? -1 : 1);
}

// Enumeration is unordered. Keep only the first page after the cursor
// and one lookahead entry. Only the selected files need to be opened.
export class LayoutPageSelection {
  private readonly entries: Entry[] = [];

  constructor(private readonly after: string | null) {}

  add(entry: Entry): void {
    if (this.after !== null && compareNames(entry.name, this.after) <= 0)
      return;
    let low = 0;
    let high = this.entries.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const order = compareNames(entry.name, this.entries[middle].name);
      if (order === 0) return;
      if (order > 0) low = middle + 1;
      else high = middle;
    }
    if (low > LAYOUT_PAGE_SIZE) return;
    this.entries.splice(low, 0, entry);
    if (this.entries.length > LAYOUT_PAGE_SIZE + 1) this.entries.pop();
  }

  page() {
    const entries = this.entries.slice(0, LAYOUT_PAGE_SIZE);
    const nextAfter =
      this.entries.length > LAYOUT_PAGE_SIZE
        ? entries[entries.length - 1].name
        : null;
    return { entries, nextAfter };
  }
}

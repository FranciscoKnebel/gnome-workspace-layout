// The editor, capture and remap keep one complete draft. Only this slice
// needs widgets. Indices always refer to the original order in the draft.
export const ITEMS_PER_PAGE = 50;

export function itemPage<T>(items: readonly T[], index: number) {
  const count = Math.max(1, Math.ceil(items.length / ITEMS_PER_PAGE));
  const page = Math.max(
    0,
    Math.min(Math.floor(index / ITEMS_PER_PAGE), count - 1),
  );
  const first = page * ITEMS_PER_PAGE;
  return {
    number: page + 1,
    count,
    first,
    items: items.slice(first, first + ITEMS_PER_PAGE),
  };
}

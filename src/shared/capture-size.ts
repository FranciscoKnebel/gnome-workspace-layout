import type { LayoutFile, LayoutWindow } from './layout.js';

export const MAX_CAPTURE_BYTES = 32 * 1024 * 1024;

// Count the compact JSON in pieces. One large desktop action can be shared
// by hundreds of windows in memory but is serialized once for every window.
export function fitsCapture(
  layout: LayoutFile,
  limit = MAX_CAPTURE_BYTES,
): boolean {
  const encoder = new TextEncoder();
  const bytes = (value: unknown) =>
    encoder.encode(JSON.stringify(value)).byteLength;
  const commandSizes = new Map<string, number>();
  const header = {
    ...layout,
    workspaces: {},
    sticky: layout.sticky ? [] : undefined,
  };
  let remaining = limit - bytes(header);

  function countWindows(windows: LayoutWindow[]): boolean {
    for (const [index, window] of windows.entries()) {
      if (index > 0) remaining--; // comma between entries
      const { command, ...fields } = window;
      remaining -= bytes(fields);
      if (command !== undefined) {
        let size = commandSizes.get(command);
        if (size === undefined) {
          size = ',"command":'.length + bytes(command);
          commandSizes.set(command, size);
        }
        remaining -= size;
      }
      if (remaining < 0) return false;
    }
    return true;
  }

  let first = true;
  for (const [name, workspace] of Object.entries(layout.workspaces)) {
    if (!first) remaining--;
    first = false;
    remaining -= bytes(name) + ':{"windows":[]}'.length;
    if (remaining < 0 || !countWindows(workspace.windows)) return false;
  }
  return remaining >= 0 && countWindows(layout.sticky ?? []);
}

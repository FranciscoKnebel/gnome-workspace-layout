import { projectAxis, resolvePosition } from './geometry.js';
import {
  plainTextLine,
  windowPreview,
  workspaceDisplayName,
} from './display.js';
import type {
  LayoutFile,
  LayoutWindow,
  RelativeRect,
  WindowPosition,
} from './layout.js';
import { layoutWindowsInApplyOrder, POSITION_PRESETS } from './layout.js';

export type EditorRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type EditorMonitor = {
  width: number;
  height: number;
};

export type EditorHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export type EditorTarget = {
  index: number;
  kind: 'workspace' | 'sticky';
  label: string;
  canvasLabel: string;
  workspaceLabel: string;
  window: LayoutWindow;
};

export const EDITOR_MIN_SIZE_PX = 40;

export function editorTargets(layout: LayoutFile): EditorTarget[] {
  const labels = Object.fromEntries(
    Object.keys(layout.workspaces).map((name) => [
      name,
      workspaceDisplayName(name),
    ]),
  );
  return layoutWindowsInApplyOrder(layout).map((target, index) => {
    const label = windowPreview(target.window);
    return {
      index,
      kind: target.kind,
      label,
      canvasLabel: plainTextLine(label, 48),
      workspaceLabel:
        target.kind === 'sticky'
          ? 'All workspaces (sticky)'
          : labels[target.workspaceName],
      window: target.window,
    };
  });
}

// Canvas painting goes back to front in array order, and hit testing walks
// the same array in reverse. Lift the selection above overlapping windows.
export function visibleEditorTargets(
  targets: EditorTarget[],
  monitor: number,
  selectedIndex: number | null,
): EditorTarget[] {
  const visible = targets.filter((target) => target.window.monitor === monitor);
  const selected = visible.findIndex(
    (target) => target.index === selectedIndex,
  );
  if (selected >= 0) {
    const [target] = visible.splice(selected, 1);
    visible.push(target);
  }
  return visible;
}

export function editorRect(
  position: WindowPosition,
  monitor: EditorMonitor,
): EditorRect {
  const { width, height } = monitor;
  return resolvePosition(position, { x: 0, y: 0, width, height });
}

export function relativePosition(
  position: WindowPosition,
  monitor: EditorMonitor,
): RelativeRect {
  if (typeof position !== 'string') return position;
  const rect = editorRect(position, monitor);
  return {
    x: rect.x / monitor.width,
    y: rect.y / monitor.height,
    width: rect.width / monitor.width,
    height: rect.height / monitor.height,
  };
}

// GTK reports cumulative offsets from the start of the gesture. Only the
// affected edges should pass through pixel geometry. In particular, a move
// must preserve the exact width and height originally typed by the user.
export function dragEditorPosition(
  start: WindowPosition,
  handle: EditorHandle | null,
  dx: number,
  dy: number,
  monitor: EditorMonitor,
): WindowPosition {
  const original = relativePosition(start, monitor);
  const { width, height } = monitor;
  // Presets already have an exact pixel rectangle. Reconstructing it from
  // a ratio can move the clamping boundary by a floating-point fraction.
  const rect =
    typeof start === 'string'
      ? editorRect(start, monitor)
      : {
          x: original.x * width,
          y: original.y * height,
          width: original.width * width,
          height: original.height * height,
        };
  const next =
    handle === null
      ? moveEditorRect(rect, dx, dy, monitor)
      : resizeEditorRect(rect, handle, dx, dy, monitor);
  const position = { ...original };
  if (
    dx !== 0 &&
    (handle === null || handle.includes('w') || handle.includes('e'))
  ) {
    if (next.x !== rect.x) position.x = next.x / width;
    if (handle && next.width !== rect.width)
      position.width = next.width / width;
  }
  if (
    dy !== 0 &&
    (handle === null || handle.includes('n') || handle.includes('s'))
  ) {
    if (next.y !== rect.y) position.y = next.y / height;
    if (handle && next.height !== rect.height)
      position.height = next.height / height;
  }
  if (handle && position.width !== original.width) {
    [position.x, position.width] = keepFixedEdge(
      original.x,
      original.width,
      position.x,
      position.width,
      width,
      handle.includes('w'),
    );
  }
  if (handle && position.height !== original.height) {
    [position.y, position.height] = keepFixedEdge(
      original.y,
      original.height,
      position.y,
      position.height,
      height,
      handle.includes('n'),
    );
  }
  if (samePosition(original, position)) return start;
  if (typeof start === 'string') {
    if (samePosition(rect, editorRect(position, monitor))) return start;
    const preset = POSITION_PRESETS.find((name) =>
      samePosition(relativePosition(name, monitor), position),
    );
    if (preset) return preset;
  }
  return position;
}

// A scaled canvas drag can move by a fraction of a monitor pixel. Keep
// the exact percentages unless independent rounding moved the fixed edge.
function keepFixedEdge(
  start: number,
  size: number,
  nextStart: number,
  nextSize: number,
  extent: number,
  fromStart: boolean,
): [number, number] {
  const before = projectAxis(start, size, extent);
  const after = projectAxis(nextStart, nextSize, extent);
  if (fromStart) {
    const end = before.start + before.size;
    if (after.start + after.size !== end) {
      const moved = clamp(
        after.start,
        Math.max(0, end - extent),
        end - Math.min(EDITOR_MIN_SIZE_PX, before.size),
      );
      return [moved / extent, (end - moved) / extent];
    }
  } else {
    // If projection moved the near edge to fit a rounded size, putting it
    // back leaves fewer pixels available. Keep any pre-existing overflow.
    const maxSize = Math.max(extent - before.start, before.size);
    if (after.start !== before.start || after.size > maxSize)
      return [before.start / extent, Math.min(maxSize, after.size) / extent];
  }
  return [nextStart, nextSize];
}

function samePosition(a: RelativeRect, b: RelativeRect): boolean {
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

export function moveEditorRect(
  rect: EditorRect,
  dx: number,
  dy: number,
  monitor: EditorMonitor,
): EditorRect {
  // A saved window can already cross the far edge. Allow it to move inward
  // gradually, but never increase its initial overflow on either axis.
  return {
    ...rect,
    x: clamp(rect.x + dx, 0, Math.max(rect.x, monitor.width - rect.width)),
    y: clamp(rect.y + dy, 0, Math.max(rect.y, monitor.height - rect.height)),
  };
}

export function resizeEditorRect(
  rect: EditorRect,
  handle: EditorHandle,
  dx: number,
  dy: number,
  monitor: EditorMonitor,
): EditorRect {
  const [x, width] =
    handle.includes('w') || handle.includes('e')
      ? resizeAxis(rect.x, rect.width, monitor.width, dx, handle.includes('w'))
      : [rect.x, rect.width];
  const [y, height] =
    handle.includes('n') || handle.includes('s')
      ? resizeAxis(
          rect.y,
          rect.height,
          monitor.height,
          dy,
          handle.includes('n'),
        )
      : [rect.y, rect.height];
  return { x, y, width, height };
}

// Limit only the moving edge. A small saved window can grow one pixel at a
// time without moving the opposite edge or jumping to the usual minimum.
function resizeAxis(
  start: number,
  size: number,
  extent: number,
  delta: number,
  fromStart: boolean,
): [number, number] {
  const minimum = Math.min(EDITOR_MIN_SIZE_PX, size, extent);
  if (fromStart) {
    // An intentional overflow belongs to the fixed far edge. Both the
    // new origin and the new size must remain within one monitor extent.
    const shift = clamp(
      delta,
      Math.max(-start, size - extent),
      Math.min(extent - start, size - minimum),
    );
    return [start + shift, size - shift];
  }
  const growth = clamp(
    delta,
    minimum - size,
    Math.max(0, extent - (start + size)),
  );
  return [start, size + growth];
}

export function hitEditorRect(
  rects: ReadonlyArray<{ index: number; rect: EditorRect }>,
  point: { x: number; y: number },
): number | null {
  for (let position = rects.length - 1; position >= 0; position -= 1) {
    const { index, rect } = rects[position];
    if (
      point.x >= rect.x &&
      point.x <= rect.x + rect.width &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.height
    ) {
      return index;
    }
  }

  return null;
}

export function editorHandles(rect: EditorRect, maxRadius: number) {
  const left = rect.x;
  const top = rect.y;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const middleX = left + rect.width / 2;
  const middleY = top + rect.height / 2;
  const points: Array<[EditorHandle, number, number]> = [
    ['nw', left, top],
    ['ne', right, top],
    ['se', right, bottom],
    ['sw', left, bottom],
    ['n', middleX, top],
    ['e', right, middleY],
    ['s', middleX, bottom],
    ['w', left, middleY],
  ];

  // Leave the middle third of even the smallest rectangle free for moving.
  const radius = Math.min(maxRadius, rect.width / 3, rect.height / 3);
  return { points, radius };
}

export function hitEditorHandle(
  rect: EditorRect,
  point: { x: number; y: number },
  maxRadius: number,
): EditorHandle | null {
  const { points, radius } = editorHandles(rect, maxRadius);
  let nearest: EditorHandle | null = null;
  let distance = radius;
  for (const [handle, x, y] of points) {
    const candidate = Math.hypot(point.x - x, point.y - y);
    if (candidate <= distance) {
      distance = candidate;
      nearest = handle;
    }
  }
  return nearest;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

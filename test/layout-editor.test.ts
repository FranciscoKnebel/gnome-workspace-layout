import { describe, expect, it } from 'vitest';
import {
  formatPercent,
  parsePercentFields,
} from '../src/shared/editor-percentages.js';
import { plainTextLine, windowDisplayName } from '../src/shared/display.js';
import type { LayoutFile } from '../src/shared/layout.js';
import {
  EDITOR_MIN_SIZE_PX,
  dragEditorPosition,
  relativePosition,
  editorRect,
  editorTargets,
  hitEditorHandle,
  hitEditorRect,
  visibleEditorTargets,
  moveEditorRect,
  resizeEditorRect,
} from '../src/shared/layout-editor.js';
import { EditorDraft } from '../src/shared/editor-draft.js';

const monitor = { width: 1920, height: 1080 };

const layout: LayoutFile = {
  name: 'trabalho',
  workspaces: {
    Dev: {
      windows: [
        { command: 'editor', monitor: 0, position: 'left' },
        { command: 'terminal', monitor: 1, position: 'right' },
      ],
    },
  },
  sticky: [{ command: 'music', monitor: 0, position: 'bottom' }],
};

describe('editorTargets', () => {
  it('follows apply order and labels sticky windows', () => {
    expect(editorTargets(layout)).toEqual([
      {
        index: 0,
        kind: 'workspace',
        label: 'editor',
        canvasLabel: 'editor',
        workspaceLabel: 'Dev',
        window: layout.workspaces.Dev.windows[0],
      },
      {
        index: 1,
        kind: 'workspace',
        label: 'terminal',
        canvasLabel: 'terminal',
        workspaceLabel: 'Dev',
        window: layout.workspaces.Dev.windows[1],
      },
      {
        index: 2,
        kind: 'sticky',
        label: 'music',
        canvasLabel: 'music',
        workspaceLabel: 'All workspaces (sticky)',
        window: layout.sticky?.[0],
      },
    ]);
  });

  it('prefers an explicit label', () => {
    const copy = new EditorDraft(layout).layout;
    copy.workspaces.Dev.windows[0].label = 'Code editor';
    expect(editorTargets(copy)[0].label).toBe('Code editor');
  });

  it('prepares bounded labels once and keeps the full name in the saved window', () => {
    const prefix = 'a'.repeat(46) + ' 🪟';
    const label = '   ' + prefix.replace(' ', '\n\t') + 'x'.repeat(1_040_000);
    const draft = new EditorDraft({
      name: 'Test',
      workspaces: {},
      sticky: [{ label, command: 'editor', monitor: 0, position: 'full' }],
    });
    const [target] = draft.targets;
    expect(target.canvasLabel).toBe(prefix);
    expect(target.label.length).toBeLessThanOrEqual(256);
    expect(target.label.endsWith('...')).toBe(true);
    draft.setPosition(0, 'right');
    expect(draft.targets[0]).toBe(target);
    expect(draft.layout.sticky?.[0].label).toBe(label);
  });
});

describe('editor geometry', () => {
  it('keeps a subpixel window visible after dragging it to the lower-right corner', () => {
    const end = dragEditorPosition(
      { x: 0, y: 0, width: 0.0001, height: 0.0001 },
      null,
      1920,
      1080,
      monitor,
    );
    expect(editorRect(end, monitor)).toEqual({
      x: 1919,
      y: 1079,
      width: 1,
      height: 1,
    });
    expect(end).toMatchObject({ width: 0.0001, height: 0.0001 });
  });

  it('renders positive subpixel sizes with one pixel and retains the entered percentages', () => {
    const position = parsePercentFields(
      { x: '0', y: '0', width: '0,01%', height: '0.01%' },
      { x: 0, y: 0, width: 1, height: 1 },
    );
    expect(position).toEqual({ x: 0, y: 0, width: 0.0001, height: 0.0001 });
    if (!position) throw new Error('Expected a custom rectangle');
    const rect = editorRect(position, monitor);
    expect(rect).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(hitEditorHandle(rect, { x: 1, y: 1 }, 8)).toBe('se');
    expect(relativePosition(position, monitor)).toEqual({
      x: 0,
      y: 0,
      width: 0.0001,
      height: 0.0001,
    });
  });

  it('converts presets and relative rectangles in monitor-local pixels', () => {
    expect(editorRect('full', monitor)).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
    expect(editorRect('left', monitor)).toEqual({
      x: 0,
      y: 0,
      width: 960,
      height: 1080,
    });
    expect(
      editorRect({ x: 0.25, y: 0.5, width: 0.5, height: 0.25 }, monitor),
    ).toEqual({ x: 480, y: 540, width: 960, height: 270 });
  });

  it('keeps presets when a gesture does not change placement', () => {
    expect(dragEditorPosition('right', null, 100, 0, monitor)).toBe('right');
    expect(dragEditorPosition('center', 'nw', 0, 0, monitor)).toBe('center');
    expect(dragEditorPosition('left', null, 5, 0, monitor)).toEqual({
      x: 5 / 1920,
      y: 0,
      width: 0.5,
      height: 1,
    });
  });

  it.each([
    ['right', null, 50, 0],
    ['bottom', null, 0, 50],
    ['right', 'e', 12, 0],
    ['bottom', 's', 0, 12],
    ['right', null, -0.1, 0],
    ['bottom', 's', 0, -0.1],
  ] as const)(
    'preserves %s after a drag with no visible effect on an odd monitor (%s, %i, %i)',
    (preset, handle, dx, dy) => {
      const original = { width: 1707, height: 959 };
      const larger = { width: 3840, height: 2160 };
      const result = dragEditorPosition(preset, handle, dx, dy, original);
      expect(editorRect(result, original)).toEqual(
        editorRect(preset, original),
      );
      expect(result).toBe(preset);
      expect(editorRect(result, larger)).toEqual(editorRect(preset, larger));
    },
  );

  it('recognizes exact moves between presets without rounding nearby positions', () => {
    expect(dragEditorPosition('left', null, 960, 0, monitor)).toBe('right');
    expect(dragEditorPosition('left', null, 959, 0, monitor)).toMatchObject({
      x: 959 / 1920,
    });
  });

  it('keeps the origin of an overflowing rectangle fixed when dragging outward', () => {
    const start = { x: 1, y: 1, width: 0.2, height: 0.2 };
    expect(dragEditorPosition(start, 'se', 10, 10, monitor)).toEqual(start);
  });

  it.each([
    ['w', -10, 0, 1430, 810, 970, 540],
    ['e', -10, 0, 1440, 810, 950, 540],
    ['n', 0, -10, 1440, 800, 960, 550],
    ['s', 0, -10, 1440, 810, 960, 530],
  ] as const)(
    'keeps the opposite edge of an overflowing rectangle fixed for %s',
    (handle, dx, dy, x, y, width, height) => {
      const start = { x: 0.75, y: 0.75, width: 0.5, height: 0.5 };
      const end = dragEditorPosition(start, handle, dx, dy, monitor);
      expect(editorRect(end, monitor)).toEqual({ x, y, width, height });
    },
  );

  it.each(['w', 'n', 'nw', 'e', 's', 'se', 'ne', 'sw'] as const)(
    'keeps the fixed pixel edge during a scaled %s drag',
    (handle) => {
      const start = { x: 0.75, y: 0.75, width: 0.495, height: 0.495 };
      const before = editorRect(start, monitor);
      const scale = 528 / monitor.width;
      for (const delta of [1, -1, 5, -5, 200, -200]) {
        const next = dragEditorPosition(
          start,
          handle,
          delta / scale,
          delta / scale,
          monitor,
        );
        const after = editorRect(next, monitor);
        if (!handle.includes('w')) expect(after.x).toBe(before.x);
        if (!handle.includes('n')) expect(after.y).toBe(before.y);
        if (!handle.includes('e'))
          expect(after.x + after.width).toBe(before.x + before.width);
        if (!handle.includes('s'))
          expect(after.y + after.height).toBe(before.y + before.height);
      }
    },
  );

  it.each(['e', 's', 'se'] as const)(
    'clamps the moving %s edge after projecting a quarter on a 1366-pixel monitor',
    (handle) => {
      const screen = { width: 1366, height: 766 };
      const start = { x: 0.25, y: 0.25, width: 0.25, height: 0.25 };
      const before = editorRect(start, screen);
      const next = dragEditorPosition(start, handle, 4000, 4000, screen);
      const projected = editorRect(next, screen);
      expect(projected.x).toBe(before.x);
      expect(projected.y).toBe(before.y);
      expect(projected.x + projected.width).toBe(
        handle.includes('e') ? screen.width : before.x + before.width,
      );
      expect(projected.y + projected.height).toBe(
        handle.includes('s') ? screen.height : before.y + before.height,
      );
    },
  );

  it('keeps the projected origin of a rounded half on an odd monitor', () => {
    const screen = { width: 1365, height: 767 };
    const start = { x: 0.5, y: 0.5, width: 0.5, height: 0.5 };
    const before = editorRect(start, screen);
    const next = editorRect(
      dragEditorPosition(start, 'se', -25, -25, screen),
      screen,
    );
    expect(next).toMatchObject({
      x: before.x,
      y: before.y,
      width: before.width - 25,
      height: before.height - 25,
    });
  });

  it('does not exceed unit coordinates or sizes when resizing an overflowing window', () => {
    const start = { x: 0.75, y: 0.75, width: 0.5, height: 0.5 };
    expect(dragEditorPosition(start, 'nw', -5000, -5000, monitor)).toEqual({
      x: 0.25,
      y: 0.25,
      width: 1,
      height: 1,
    });
    const edge = dragEditorPosition(start, 'nw', 5000, 5000, monitor);
    expect(editorRect(edge, monitor)).toEqual({
      x: 1919,
      y: 1079,
      width: 481,
      height: 271,
    });
  });

  it.each([
    [1, 0, 1440, 810],
    [0, 1, 1440, 810],
    [-1, 0, 1439, 810],
    [0, -1, 1440, 809],
    [12, -3, 1440, 807],
    [-2, 10, 1438, 810],
    [-1, -1, 1439, 809],
    [-5000, -5000, 0, 0],
  ])('moves an overflowing window gradually by (%i, %i)', (dx, dy, x, y) => {
    const start = { x: 0.75, y: 0.75, width: 0.5, height: 0.5 };
    const expected = { x, y, width: 960, height: 540 };
    expect(moveEditorRect(editorRect(start, monitor), dx, dy, monitor)).toEqual(
      expected,
    );
    const next = dragEditorPosition(start, null, dx, dy, monitor);
    expect(editorRect(next, monitor)).toEqual(expected);
    expect(next).toMatchObject({ width: start.width, height: start.height });
  });

  it('limits each move to its starting overflow and keeps a fitting axis inside', () => {
    const start = { x: 0.75, y: 0.25, width: 0.5, height: 0.5 };
    const next = dragEditorPosition(start, null, -1.5, 5000, monitor);
    expect(next).toEqual({ ...start, x: 1438.5 / 1920, y: 0.5 });
    expect(dragEditorPosition(next, null, 1, 1, monitor)).toEqual(next);
  });

  it.each([5, 50])('moves %i pixels without snapping or resizing', (dx) => {
    const start = { x: 0, y: 0, width: 0.495, height: 1 };
    expect(dragEditorPosition(start, null, dx, 0, monitor)).toEqual({
      ...start,
      x: dx / 1920,
    });
  });

  it('preserves exact percentages on the untouched axis when resizing', () => {
    const start = { x: 0.00034, y: 0.011, width: 0.495, height: 0.7654321 };
    expect(dragEditorPosition(start, 's', 42, -50, monitor)).toMatchObject({
      x: start.x,
      width: start.width,
      y: start.y,
      height: expect.closeTo(start.height - 50 / 1080, 12),
    });
    expect(dragEditorPosition(start, 'w', 12, -50, monitor)).toMatchObject({
      y: start.y,
      height: start.height,
      x: expect.closeTo(start.x + 12 / 1920, 12),
      width: expect.closeTo(start.width - 12 / 1920, 12),
    });
    expect(dragEditorPosition(start, 'e', 0, 40, monitor)).toEqual(start);
  });
});

describe('moveEditorRect', () => {
  it('moves a rectangle by a pixel delta', () => {
    const rect = { x: 100, y: 100, width: 400, height: 300 };
    expect(moveEditorRect(rect, 50, -25, monitor)).toEqual({
      x: 150,
      y: 75,
      width: 400,
      height: 300,
    });
  });

  it('keeps the rectangle inside the monitor', () => {
    const rect = { x: 100, y: 100, width: 400, height: 300 };
    expect(moveEditorRect(rect, -500, 5000, monitor)).toEqual({
      x: 0,
      y: 780,
      width: 400,
      height: 300,
    });
  });
});

describe('resizeEditorRect', () => {
  it('resizes from the south-east handle', () => {
    const rect = { x: 100, y: 100, width: 400, height: 300 };
    expect(resizeEditorRect(rect, 'se', 100, 50, monitor)).toEqual({
      x: 100,
      y: 100,
      width: 500,
      height: 350,
    });
  });

  it('resizes from the north-west handle', () => {
    const rect = { x: 100, y: 100, width: 400, height: 300 };
    expect(resizeEditorRect(rect, 'nw', 40, 60, monitor)).toEqual({
      x: 140,
      y: 160,
      width: 360,
      height: 240,
    });
  });

  it('resizes from edge handles', () => {
    const rect = { x: 100, y: 100, width: 400, height: 300 };
    expect(resizeEditorRect(rect, 'e', -100, 0, monitor)).toEqual({
      x: 100,
      y: 100,
      width: 300,
      height: 300,
    });
    expect(resizeEditorRect(rect, 'n', 0, 40, monitor)).toEqual({
      x: 100,
      y: 140,
      width: 400,
      height: 260,
    });
  });

  it('enforces a minimum size and monitor bounds', () => {
    const rect = { x: 100, y: 100, width: 400, height: 300 };
    const resized = resizeEditorRect(rect, 'se', -1000, -1000, monitor);

    expect(resized.width).toBe(EDITOR_MIN_SIZE_PX);
    expect(resized.height).toBe(EDITOR_MIN_SIZE_PX);
    expect(resized.x).toBe(100);
    expect(resized.y).toBe(100);

    const grown = resizeEditorRect(rect, 'se', 5000, 5000, monitor);
    expect(grown).toEqual({ x: 100, y: 100, width: 1820, height: 980 });
  });

  it.each([
    ['w', 0, 0, -1, 0],
    ['n', 0, 0, 0, -1],
    ['e', 0.99, 0.99, 1, 0],
    ['s', 0.99, 0.99, 0, 1],
  ] as const)(
    'preserves a small rectangle at the %s edge',
    (handle, x, y, dx, dy) => {
      const start = { x, y, width: 0.01, height: 0.01 };
      expect(dragEditorPosition(start, handle, dx, dy, monitor)).toEqual(start);
    },
  );

  it.each([
    ['w', -1, 0, { x: 9, y: 10, width: 11, height: 12 }],
    ['n', 0, -1, { x: 10, y: 9, width: 10, height: 13 }],
    ['e', 1, 0, { x: 10, y: 10, width: 11, height: 12 }],
    ['s', 0, 1, { x: 10, y: 10, width: 10, height: 13 }],
  ] as const)(
    'allows incremental growth of the %s edge and keeps the opposite edge fixed',
    (handle, dx, dy, expected) => {
      const start = { x: 10, y: 10, width: 10, height: 12 };
      expect(resizeEditorRect(start, handle, dx, dy, monitor)).toEqual(
        expected,
      );
      expect(resizeEditorRect(start, handle, -dx, -dy, monitor)).toEqual(start);
    },
  );

  it('handles a monitor smaller than the minimum size', () => {
    const small = { width: 20, height: 20 };
    expect(
      resizeEditorRect(
        { x: 0, y: 0, width: 10, height: 10 },
        'se',
        5,
        5,
        small,
      ),
    ).toEqual({ x: 0, y: 0, width: 15, height: 15 });
  });
});

describe('editor hit testing', () => {
  const rect = { x: 100, y: 100, width: 400, height: 300 };

  it('finds the topmost rectangle under a point', () => {
    const rects = [
      { index: 0, rect },
      { index: 1, rect: { x: 200, y: 150, width: 100, height: 100 } },
    ];

    expect(hitEditorRect(rects, { x: 250, y: 200 })).toBe(1);
    expect(hitEditorRect(rects, { x: 150, y: 120 })).toBe(0);
    expect(hitEditorRect(rects, { x: 10, y: 10 })).toBeNull();
  });

  it('draws and grabs the selection above an overlapping window on another workspace', () => {
    const window = { command: 'editor', monitor: 0, position: 'left' as const };
    const targets = editorTargets({
      name: 'overlap',
      workspaces: { Dev: { windows: [window] }, Web: { windows: [window] } },
    });
    const visible = visibleEditorTargets(targets, 0, 0);
    expect(visible.map((t) => t.index)).toEqual([1, 0]);
    expect(targets.map((t) => t.index)).toEqual([0, 1]);
    expect(
      hitEditorRect(
        visible.map((t) => ({
          index: t.index,
          rect: editorRect(t.window.position, monitor),
        })),
        { x: 100, y: 100 },
      ),
    ).toBe(0);
  });

  it.each([1920, 3840])(
    'keeps small handle targets distinct on a %i pixel display',
    (width) => {
      const scale = (560 - 32) / width;
      const small = { x: 100, y: 100, width: 40, height: 40 };
      const hit = (x: number, y: number) =>
        hitEditorHandle(small, { x: 100 + x, y: 100 + y }, 8 / scale);
      expect(hit(20, 20)).toBeNull();
      expect(hit(20, 0)).toBe('n');
      expect(hit(40, 40)).toBe('se');
      expect(hit(0, 20)).toBe('w');
      expect(hit(18, 2)).toBe('n');
      expect(hit(8, 0)).toBe('nw');
    },
  );

  it('finds corner and edge handles', () => {
    expect(hitEditorHandle(rect, { x: 100, y: 100 }, 8)).toBe('nw');
    expect(hitEditorHandle(rect, { x: 500, y: 400 }, 8)).toBe('se');
    expect(hitEditorHandle(rect, { x: 300, y: 100 }, 8)).toBe('n');
    expect(hitEditorHandle(rect, { x: 500, y: 250 }, 8)).toBe('e');
    expect(hitEditorHandle(rect, { x: 300, y: 250 }, 8)).toBeNull();
  });
});

describe('editor layout updates', () => {
  it('changes the position of one window without mutating the layout', () => {
    const draft = new EditorDraft(layout);
    draft.setPosition(1, {
      x: 0.1,
      y: 0.1,
      width: 0.4,
      height: 0.4,
    });

    expect(draft.layout.workspaces.Dev.windows[1].position).toEqual({
      x: 0.1,
      y: 0.1,
      width: 0.4,
      height: 0.4,
    });
    expect(layout.workspaces.Dev.windows[1].position).toBe('right');
  });

  it('updates sticky windows as well', () => {
    const draft = new EditorDraft(layout);
    draft.setPosition(2, 'full');
    expect(draft.layout.sticky?.[0].position).toBe('full');
  });

  it('changes the monitor of one window', () => {
    const draft = new EditorDraft(layout);
    draft.setMonitor(0, 2);
    expect(draft.layout.workspaces.Dev.windows[0].monitor).toBe(2);
    expect(draft.layout.workspaces.Dev.windows[1].monitor).toBe(1);
  });

  it('keeps the same typed targets across drag updates and discards them on revert', () => {
    const draft = new EditorDraft(layout);
    const [selected, other, sticky] = draft.targets;
    for (let i = 0; i < 100; i++)
      draft.setPosition(0, { x: i / 1000, y: 0, width: 0.495, height: 1 });
    expect(draft.targets[0]).toBe(selected);
    expect(selected.window).toBe(draft.layout.workspaces.Dev.windows[0]);
    expect(selected.window.position).toMatchObject({ x: 0.099 });
    expect(draft.targets[1]).toBe(other);
    expect(draft.targets[2]).toBe(sticky);
    expect(sticky.window).toBe(draft.layout.sticky?.[0]);
    expect(new EditorDraft(layout).targets[0].window.position).toBe('left');
  });

  it('rejects an unknown window index', () => {
    expect(() => new EditorDraft(layout).setPosition(99, 'full')).toThrow(
      'Window 99 does not exist in this layout.',
    );
  });
});

describe('typed editor percentages', () => {
  const original = { x: 0, y: 0, width: 0.5, height: 1 };
  const fields = { x: '0', y: '0', width: '49.5%', height: '100' };

  it('does not snap typed values to approximate presets', () => {
    expect(
      parsePercentFields(fields, relativePosition('left', monitor)),
    ).toEqual({
      ...original,
      width: 0.495,
    });
    expect(
      parsePercentFields({ ...fields, width: '49,5' }, original)?.width,
    ).toBe(0.495);
  });

  it('preserves untouched fields without a pixel round trip', () => {
    const position = { ...original, x: 0.123456789123456 };
    expect(relativePosition(position, monitor)).toEqual(position);
    expect(
      parsePercentFields({ ...fields, x: formatPercent(position.x) }, position),
    ).toEqual({ ...position, width: 0.495 });
  });

  it.each(['', '50junk', '4%9', '0', '-1', '100.1', 'Infinity'])(
    'rejects invalid width %j',
    (width) => {
      expect(parsePercentFields({ ...fields, width }, original)).toBeNull();
    },
  );
});

describe('plain text canvas labels', () => {
  it('counts printable characters after leading and consecutive controls', () => {
    expect(plainTextLine('\u200b '.repeat(90) + 'A\n\tB🟢Cd', 5)).toBe(
      'A B🟢C',
    );
    expect(plainTextLine('four', 0)).toBe('');
  });

  it('keeps literal markup characters, strips control characters and clips whole code points', () => {
    expect(plainTextLine('G&G\n<Dev>', 48)).toBe('G&G <Dev>');
    const prefix = 'a'.repeat(47);
    expect(plainTextLine(prefix + '🟢 later', 48)).toBe(prefix + '🟢');
  });
});

describe('window display name', () => {
  it.each(['', '   ', '\n\t\u200B'])(
    'skips blank labels and titles %j',
    (blank) => {
      const window = {
        label: blank,
        title: blank,
        appId: 'app.desktop',
        command: 'editor',
      };
      expect(windowDisplayName(window)).toBe('app.desktop');
      expect(windowDisplayName({ ...window, appId: undefined })).toBe('editor');
      expect(windowDisplayName({ label: blank, title: blank })).toBe('Window');
      expect(window.label).toBe(blank);
    },
  );
  it('keeps repeated workspace labels short and leaves the original name untouched', () => {
    const name = 'W'.repeat(92) + '🪟'.repeat(1000);
    const longNameLayout: LayoutFile = {
      name: 'Test',
      workspaces: {
        [name]: {
          windows: [{ monitor: 0, command: 'editor', position: 'full' }],
        },
      },
    };
    const [target] = editorTargets(longNameLayout);
    expect(target.workspaceLabel).toBe('W'.repeat(92) + '...');
    expect(Object.keys(longNameLayout.workspaces)).toEqual([name]);
  });
  it('displays the first usable candidate on one line', () => {
    expect(
      windowDisplayName({
        label: '  ',
        title: ' Dev\nWindow ',
        command: 'editor',
      }),
    ).toBe('Dev Window');
  });
});

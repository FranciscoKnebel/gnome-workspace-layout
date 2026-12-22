import { describe, expect, it } from 'vitest';
import { fitsCapture } from '../src/shared/capture-size.js';
import type { LayoutFile, LayoutWindow } from '../src/shared/layout.js';

const window: LayoutWindow = {
  command: 'editor --open "file 🪟"\n',
  monitor: 0,
  position: 'left',
  label: '日本語',
};
const other: LayoutWindow = {
  appId: 'app.desktop',
  monitor: 1,
  position: 'right',
};

describe('capture preview size', () => {
  const examples: LayoutFile[] = [
    { name: 'A', workspaces: {} },
    { name: 'B', workspaces: {}, sticky: [window, window, other] },
    {
      name: 'C',
      workspaces: {
        Dev: { windows: [] },
        'A"B': { windows: [window, other, window] },
      },
    },
    {
      name: 'D',
      $schema: 'file:///path',
      workspaces: { '🪟': { windows: [window] } },
      sticky: [other, window],
    },
    {
      name: 'E',
      workspaces: { ['__proto__']: { windows: [other] } },
      sticky: [],
    },
  ];
  it.each(examples)(
    'matches the serialized UTF-8 length for $name',
    (layout) => {
      const actual = Buffer.byteLength(JSON.stringify(layout));
      expect(fitsCapture(layout, actual)).toBe(true);
      expect(fitsCapture(layout, actual - 1)).toBe(false);
    },
  );
});

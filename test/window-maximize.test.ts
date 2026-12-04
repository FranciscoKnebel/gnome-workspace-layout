import { describe, expect, it, vi } from 'vitest';
import { unmaximizeWindow } from '../src/extension/window-maximize.js';

describe('unmaximizeWindow', () => {
  it('uses set_unmaximize_flags on GNOME Shell 49 and newer', () => {
    const setUnmaximizeFlags = vi.fn();
    const unmaximize = vi.fn();

    unmaximizeWindow(
      { set_unmaximize_flags: setUnmaximizeFlags, unmaximize },
      3,
    );

    expect(setUnmaximizeFlags).toHaveBeenCalledWith(3);
    expect(unmaximize).not.toHaveBeenCalled();
  });

  it('uses unmaximize(flags) on GNOME Shell 45 to 48', () => {
    const unmaximize = vi.fn();

    unmaximizeWindow({ unmaximize }, 3);

    expect(unmaximize).toHaveBeenCalledWith(3);
  });
});

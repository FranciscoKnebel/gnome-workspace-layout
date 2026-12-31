import { describe, expect, it } from 'vitest';
import { isRelativeRect } from '../src/shared/layout.js';
import { detectPosition, resolvePosition } from '../src/shared/geometry.js';

const monitor = { x: 100, y: 50, width: 1920, height: 1080 };

describe('resolvePosition', () => {
  it('resolves the left half of a monitor', () => {
    expect(resolvePosition('left', monitor)).toEqual({
      x: 100,
      y: 50,
      width: 960,
      height: 1080,
    });
  });

  it('fits both rounded halves of an odd-sized monitor at a negative origin', () => {
    const screen = { x: -1365, y: -767, width: 1365, height: 767 };
    expect(
      resolvePosition({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 }, screen),
    ).toEqual({ x: -683, y: -384, width: 683, height: 384 });
  });

  it('keeps intentional overflow while leaving at least one pixel visible', () => {
    expect(
      resolvePosition({ x: 0.75, y: 1, width: 0.5, height: 0.5 }, monitor),
    ).toEqual({ x: 1540, y: 1129, width: 960, height: 540 });
  });

  it('resolves relative rectangles', () => {
    expect(
      resolvePosition({ x: 0.25, y: 0.1, width: 0.5, height: 0.8 }, monitor),
    ).toEqual({ x: 580, y: 158, width: 960, height: 864 });
  });
});

describe('detectPosition', () => {
  it('detects a preset when the rectangle is close enough', () => {
    expect(
      detectPosition({ x: 103, y: 52, width: 956, height: 1075 }, monitor),
    ).toBe('left');
  });

  it('keeps the size of a frame crossing the top and left edges', () => {
    const position = detectPosition(
      { x: 50, y: -100, width: 960, height: 270 },
      monitor,
    );
    expect(position).toEqual({ x: 0, y: 0, width: 0.5, height: 0.25 });
    expect(resolvePosition(position, monitor)).toEqual({
      x: 100,
      y: 50,
      width: 960,
      height: 270,
    });
  });

  it('bounds oversized dimensions without clipping valid far-edge overflow', () => {
    expect(
      detectPosition({ x: -100, y: 860, width: 2304, height: 540 }, monitor),
    ).toEqual({ x: 0, y: 0.75, width: 1, height: 0.5 });
  });

  it('keeps a single pixel on large monitors after capture and restore', () => {
    const screen = { x: -32768, y: 0, width: 32768, height: 1080 };
    const frame = { x: -1, y: 500, width: 1, height: 270 };
    const position = detectPosition(frame, screen);
    expect(isRelativeRect(position)).toBe(true);
    expect(resolvePosition(position, screen)).toEqual(frame);
  });

  it('falls back to a relative rectangle', () => {
    expect(
      detectPosition({ x: 580, y: 158, width: 960, height: 864 }, monitor),
    ).toEqual({ x: 0.25, y: 0.1, width: 0.5, height: 0.8 });
  });
});

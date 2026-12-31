import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectLaunchedWindow } from '../src/shared/window-detection.js';

type Window = { id: string; ready: boolean; pid?: number };

function harness(delegated = false) {
  const existing: Window = { id: 'old', ready: true, pid: 42 };
  const windows = [existing];
  const hidden: Window[] = [];
  let created: (window: Window) => void = () => {};
  let cancel = () => {};
  const disconnect = vi.fn();
  const unregister = vi.fn();
  const launch = vi.fn(() => 42);
  const wait = () =>
    detectLaunchedWindow({
      getExistingWindows: () => [...windows, ...hidden],
      getWindows: () => windows,
      key: (window: Window) => window.id,
      processId: (window) => window.pid,
      matches: (window, pid) =>
        window.ready && (delegated || window.pid === pid),
      subscribe: (callback) => {
        created = callback;
        return disconnect;
      },
      onClosed: () => () => {},
      registerCancel: (callback) => {
        cancel = callback;
        return unregister;
      },
      schedule: (ms, callback) => {
        const id = setTimeout(callback, ms);
        return () => clearTimeout(id);
      },
      launch,
      timeoutMs: 1000,
    });
  return {
    windows,
    hidden,
    wait,
    launch,
    disconnect,
    unregister,
    emit: (window: Window) => created(window),
    cancel: () => cancel(),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('asynchronous window detection', () => {
  it('ignores old and unrelated windows, retries delayed identity and cleans up', async () => {
    const h = harness();
    const pending = h.wait();
    h.emit(h.windows[0]);
    h.emit({ id: 'other', ready: true, pid: 7 });
    const target = { id: 'new', ready: false, pid: 42 };
    h.emit(target);
    await vi.advanceTimersByTimeAsync(50);
    target.ready = true;
    await vi.advanceTimersByTimeAsync(50);
    expect(await pending).toBe(target);
    expect(h.disconnect).toHaveBeenCalledOnce();
    expect(h.unregister).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('prefers the launched process over an earlier matching application', async () => {
    const h = harness(true);
    const pending = h.wait();
    h.emit({ id: 'other', ready: true, pid: 7 });
    await vi.advanceTimersByTimeAsync(100);
    const target = { id: 'target', ready: true, pid: 42 };
    h.emit(target);
    expect(await pending).toBe(target);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps one delegated match but leaves competing windows alone', async () => {
    for (const competing of [false, true]) {
      const h = harness(true);
      const pending = h.wait();
      const target = { id: 'delegated', ready: true, pid: 123 };
      h.emit(target);
      await vi.advanceTimersByTimeAsync(100);
      if (competing) h.emit({ id: 'other', ready: true, pid: 987 });
      await vi.advanceTimersByTimeAsync(1100);
      expect(await pending).toBe(competing ? null : target);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('waits for a known child to become ready instead of taking another process', async () => {
    const h = harness(true);
    const pending = h.wait();
    const target = { id: 'target', ready: false, pid: 42 };
    h.emit(target);
    h.emit({ id: 'other', ready: true, pid: 777 });
    await vi.advanceTimersByTimeAsync(750);
    target.ready = true;
    await vi.advanceTimersByTimeAsync(50);
    expect(await pending).toBe(target);
  });

  it('subscribes before launch and checks synchronous events after PID is known', async () => {
    const h = harness();
    const target = { id: 'new', ready: true, pid: 42 };
    h.launch.mockImplementation(() => {
      h.emit(target);
      return 42;
    });
    expect(await h.wait()).toBe(target);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses a final scan and metadata grace period if the signal was missed', async () => {
    const h = harness();
    const pending = h.wait();
    const target = { id: 'new', ready: false, pid: 42 };
    h.windows.push(target);
    await vi.advanceTimersByTimeAsync(1000);
    target.ready = true;
    await vi.advanceTimersByTimeAsync(50);
    expect(await pending).toBe(target);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('excludes existing windows even if they only become eligible later', async () => {
    const h = harness();
    const old = { id: 'hidden', ready: false, pid: 42 };
    h.hidden.push(old);
    const pending = h.wait();
    h.windows.push({ ...old, ready: true });
    await vi.advanceTimersByTimeAsync(1150);
    expect(await pending).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('checks identity once more at the end of the missed-signal grace period', async () => {
    const h = harness();
    const pending = h.wait();
    const missed = { id: 'missed', ready: false, pid: 42 };
    h.windows.push(missed);
    await vi.advanceTimersByTimeAsync(1125);
    missed.ready = true;
    await vi.advanceTimersByTimeAsync(25);
    expect(await pending).toBe(missed);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('only gives extra time to candidates first discovered at the deadline', async () => {
    const h = harness();
    const pending = h.wait();
    const known = { id: 'known', ready: false, pid: 42 };
    h.emit(known);
    h.windows.push(known, { id: 'missed', ready: false, pid: 42 });
    await vi.advanceTimersByTimeAsync(1000);
    known.ready = true;
    h.emit({ id: 'late', ready: true, pid: 42 });
    await vi.advanceTimersByTimeAsync(150);
    expect(await pending).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries a missed window that briefly loses readiness before confirmation', async () => {
    const h = harness();
    const pending = h.wait();
    const missed = { id: 'missed', ready: true, pid: 42 };
    h.windows.push(missed);
    vi.advanceTimersByTime(1000);
    missed.ready = false;
    await Promise.resolve();
    missed.ready = true;
    await vi.advanceTimersByTimeAsync(150);
    expect(await pending).toBe(missed);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('returns null on timeout and disconnects everything', async () => {
    const h = harness();
    const pending = h.wait();
    await vi.advanceTimersByTimeAsync(1150);
    expect(await pending).toBeNull();
    expect(h.disconnect).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cleans up on launch failure and cancellation', async () => {
    const h = harness();
    h.launch.mockImplementationOnce(() => {
      throw new Error('launch failed');
    });
    await expect(h.wait()).rejects.toThrow('launch failed');
    expect(h.disconnect).toHaveBeenCalledOnce();
    const pending = h.wait();
    const rejected = expect(pending).rejects.toThrow('disabled');
    h.cancel();
    await rejected;
    expect(h.disconnect).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});

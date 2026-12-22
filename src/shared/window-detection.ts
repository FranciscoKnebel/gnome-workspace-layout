export type WindowDetection<T extends object> = {
  getWindows: () => T[];
  key: (window: T) => string;
  matches: (window: T, pid: number | undefined) => boolean;
  subscribe: (created: (window: T) => void) => () => void;
  onClosed: (window: T, closed: () => void) => () => void;
  schedule: (ms: number, callback: () => void) => () => void;
  registerCancel: (cancel: () => void) => () => void;
  launch: () => number | undefined;
  onReady?: (window: T) => void;
  timeoutMs: number;
};

const METADATA_RETRY_MS = 50;
const MISSED_SIGNAL_GRACE_MS = 150;

export async function detectLaunchedWindow<T extends object>(
  options: WindowDetection<T>,
): Promise<T | null> {
  const before = new Set(options.getWindows().map(options.key));
  const candidates = new Map<T, () => void>();
  const closed = new WeakSet<T>();
  const ready = new Set<T>();
  const cleanup: Array<() => void> = [];
  let cancelRetry: (() => void) | undefined;
  let launched = false;
  let pid: number | undefined;
  let wake: (() => void) | undefined;
  let failure: unknown;
  let expired = false;

  function fail(error: unknown) {
    failure = error ?? new Error('Window wait failed.');
    wake?.();
  }

  function inspect(window: T) {
    if (launched && options.matches(window, pid)) {
      ready.add(window);
      wake?.();
    }
  }

  function observe(window: T): boolean {
    try {
      if (
        closed.has(window) ||
        candidates.has(window) ||
        before.has(options.key(window))
      )
        return false;
      const disconnect = options.onClosed(window, () => {
        candidates.delete(window);
        ready.delete(window);
        closed.add(window);
        disconnect();
      });
      candidates.set(window, disconnect);
      inspect(window);
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  }

  function retry() {
    try {
      for (const window of candidates.keys()) inspect(window);
      cancelRetry = options.schedule(METADATA_RETRY_MS, retry);
    } catch (error) {
      fail(error);
    }
  }

  function expire() {
    expired = true;
    wake?.();
  }

  function scanAtTimeout() {
    try {
      // Only a window missed by the signal needs a fresh metadata grace period.
      // First recheck known candidates without extending their deadline.
      for (const window of candidates.keys()) inspect(window);
      let missed = false;
      for (const window of options.getWindows()) {
        if (observe(window)) missed = true;
      }
      if (missed)
        cleanup.push(options.schedule(MISSED_SIGNAL_GRACE_MS, expire));
      else expire();
    } catch (error) {
      fail(error);
    }
  }

  try {
    cleanup.push(options.subscribe(observe));
    cleanup.push(
      options.registerCancel(() =>
        fail(
          new Error('Window wait cancelled because the extension is disabled'),
        ),
      ),
    );
    cleanup.push(options.schedule(options.timeoutMs, scanAtTimeout));
    cancelRetry = options.schedule(METADATA_RETRY_MS, retry);
    pid = options.launch();
    launched = true;
    // The launch itself can emit window-created before the PID is known.
    for (const window of candidates.keys()) inspect(window);

    for (;;) {
      // A signal only wakes the wait. The window may disappear before the
      // continuation, so check its identity and readiness again before placement.
      await new Promise<void>((resolve) => {
        wake = resolve;
        if (failure !== undefined || expired || ready.size) resolve();
      });
      if (failure !== undefined) throw failure;
      for (const window of ready) {
        ready.delete(window);
        if (!candidates.has(window) || !options.matches(window, pid)) continue;
        options.onReady?.(window);
        return window;
      }
      if (expired) return null;
    }
  } finally {
    cancelRetry?.();
    for (const cancel of cleanup.reverse()) cancel();
    for (const disconnect of candidates.values()) disconnect();
  }
}

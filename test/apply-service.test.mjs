import { afterEach, describe, expect, it, vi } from 'vitest';

const { readLayout, launch, timers, removeSource, names } = vi.hoisted(() => ({
  names: ['Code', 'G&G'],
  readLayout: vi.fn(),
  launch: vi.fn(),
  timers: new Map(),
  removeSource: vi.fn(),
}));
vi.mock('../src/extension/layout-store.js', () => ({ readLayout }));
vi.mock('gi://Meta', () => ({
  default: { prefs_get_workspace_name: (index) => names[index] },
}));
vi.mock('gi://Shell', () => ({
  default: {
    AppSystem: {
      get_default: () => ({
        lookup_app: (id) =>
          id === 'missing.desktop' ? null : { open_new_window: launch },
      }),
    },
    WindowTracker: {
      get_default: () => ({
        get_window_app: () => ({ get_id: () => 'app.desktop' }),
      }),
    },
  },
}));
vi.mock('gi://GLib', () => ({
  default: {
    shell_parse_argv: () => [true, ['app']],
    spawn_async: vi.fn(() => [true, 42]),
    SpawnFlags: { SEARCH_PATH: 0 },
    SOURCE_CONTINUE: true,
    SOURCE_REMOVE: false,
    idle_add: (_priority, callback) => globalThis.setTimeout(callback, 0),
    timeout_add: (_priority, ms, callback) => {
      timers.set(ms, callback);
      return ms;
    },
    source_remove: removeSource,
  },
}));

vi.mock('../src/extension/status-service.js', () => ({
  runtimeStatus: () => ({
    workspaces: [{ name: 'Code' }, { name: 'G&G' }],
    monitors: [{ index: 0 }],
  }),
}));

const { applyLayout } = await import('../src/extension/apply-service.js');
const {
  enableWindowWaits,
  cancelWindowWaits,
  getWorkspaces,
  launchAndWaitForNewWindow,
} = await import('../src/extension/shell.js');

function windowFixture(id) {
  let unmanaged;
  return {
    window_type: 0,
    connect: vi.fn((signal, handler) => {
      expect(signal).toBe('unmanaged');
      unmanaged = handler;
      return id + 100;
    }),
    disconnect: vi.fn((handlerId) => {
      expect(handlerId).toBe(id + 100);
      unmanaged = undefined;
    }),
    close: () => unmanaged?.(),
    get_stable_sequence: () => id,
    get_compositor_private: () => ({}),
    change_workspace: vi.fn(),
    move_resize_frame: vi.fn(),
    minimize: vi.fn(),
  };
}

describe('applying a named layout', () => {
  afterEach(() => {
    cancelWindowWaits();
    names.splice(0, names.length, 'Code', 'G&G');
    vi.unstubAllGlobals();
    vi.resetAllMocks();
    timers.clear();
  });

  it('lets the main loop cancel a large run of missing apps without creating waits', async () => {
    const display = {
      get_n_monitors: () => 1,
      get_monitor_geometry: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
      list_all_windows: vi.fn(() => []),
      get_tab_list: vi.fn(() => []),
      connect: vi.fn(() => 3),
      disconnect: vi.fn(),
    };
    vi.stubGlobal('display', display);
    vi.stubGlobal('workspace_manager', {
      get_active_workspace: () => ({ index: () => 0 }),
    });
    const missing = { appId: 'missing.desktop', monitor: 0, position: 'full' };
    const sticky = Array.from({ length: 18_000 }, () => ({ ...missing }));
    readLayout.mockReturnValue({
      layout: { name: 'test', workspaces: {}, sticky },
      revision: 'initial',
    });
    enableWindowWaits();
    let cancelled = false;
    globalThis.setTimeout(() => {
      cancelled = true;
    }, 0);
    const response = await applyLayout('test', undefined, {
      is_cancelled: () => cancelled,
    });
    expect(response.errors[0]).toContain('App not found');
    expect(response.errors.at(-1)).toContain('cancelled');
    expect(response.errors.length).toBeLessThan(sticky.length);
    expect(display.list_all_windows).not.toHaveBeenCalled();
    expect(display.get_tab_list).not.toHaveBeenCalled();
    expect(display.connect).not.toHaveBeenCalled();
    expect(timers.size).toBe(0);
    expect(removeSource).not.toHaveBeenCalled();
  });

  it.each([
    { revision: 'older', workspaces: ['Code', 'G&G'], monitors: [0] },
    { revision: 'current', workspaces: ['Code', 'Web'], monitors: [0] },
    { revision: 'current', workspaces: ['Code', 'G&G'], monitors: [0, 1] },
  ])(
    'rejects a stale preferences confirmation before launching anything %j',
    async ({ revision, workspaces, monitors }) => {
      readLayout.mockReturnValue({
        revision: 'current',
        layout: {
          name: 'test',
          workspaces: {
            Code: {
              windows: [{ appId: 'app.desktop', monitor: 0, position: 'left' }],
            },
          },
        },
      });
      const response = await applyLayout('test', {
        revision,
        environment: { workspaces, monitors },
      });
      expect(response.ok).toBe(false);
      expect(response.errors[0]).toContain('changed');
      expect(launch).not.toHaveBeenCalled();
    },
  );

  async function applyWhileWaiting(
    change,
    extraWorkspaces = {},
    position = 'left',
  ) {
    const created = windowFixture(2);
    const display = {
      get_n_monitors: () => 1,
      get_monitor_geometry: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
      list_all_windows: () => [],
      get_tab_list: () => [],
      connect: vi.fn(() => 3),
      disconnect: vi.fn(),
    };
    vi.stubGlobal('display', display);
    vi.stubGlobal('workspace_manager', {
      get_n_workspaces: () => names.length,
      get_workspace_by_index: (index) => ({ index: () => index }),
      get_active_workspace: () => ({ index: () => 0 }),
    });
    readLayout.mockReturnValue({
      revision: 'current',
      layout: {
        name: 'test',
        workspaces: {
          Code: {
            windows: [{ appId: 'app.desktop', monitor: 0, position }],
          },
          ...extraWorkspaces,
        },
      },
    });
    launch
      .mockImplementationOnce(() => {
        Promise.resolve().then(() => {
          change(display);
          display.connect.mock.calls[0][1](display, created);
        });
      })
      .mockImplementation(() => {
        throw new Error('unexpected second launch');
      });
    enableWindowWaits();
    const response = await applyLayout('test', {
      revision: 'current',
      environment: { workspaces: [...names], monitors: [0] },
    });
    return { response, created };
  }

  it('keeps a subpixel rectangle on the target monitor at the last pixel', async () => {
    const position = { x: 0.9999, y: 0.9999, width: 0.0001, height: 0.0001 };
    const { created, response } = await applyWhileWaiting(
      () => {},
      {},
      position,
    );
    expect(response.ok).toBe(true);
    expect(created.move_resize_frame).toHaveBeenCalledWith(
      false,
      1919,
      1079,
      1,
      1,
    );
  });

  it('never sends a subpixel width or height to Mutter as zero', async () => {
    const position = { x: 0.5, y: 0.5, width: 0.0001, height: 0.0001 };
    const { created, response } = await applyWhileWaiting(
      () => {},
      {},
      position,
    );
    expect(response.ok).toBe(true);
    expect(created.move_resize_frame).toHaveBeenCalledWith(
      false,
      960,
      540,
      1,
      1,
    );
    expect(position.width).toBe(0.0001);
  });

  it('keeps missing workspaces and monitors skipped even if they appear during a launch', async () => {
    const { response, created } = await applyWhileWaiting(
      (display) => {
        names.push('Docs');
        display.get_n_monitors = () => 2;
      },
      {
        Docs: {
          windows: [{ appId: 'app.desktop', monitor: 0, position: 'full' }],
        },
        'G&G': {
          windows: [{ appId: 'app.desktop', monitor: 1, position: 'right' }],
        },
      },
    );
    expect(launch).toHaveBeenCalledTimes(1);
    expect(created.move_resize_frame).toHaveBeenCalledOnce();
    expect(response.errors).toEqual([
      'Workspace not found: Docs',
      'Monitor 1 not found for app.desktop',
    ]);
  });

  it.each(['workspace', 'monitor'])(
    'does not place a window after its %s disappears during launch',
    async (missing) => {
      const { response, created } = await applyWhileWaiting((display) => {
        if (missing === 'workspace') names[0] = 'Other';
        else display.get_n_monitors = () => 0;
      });
      expect(launch).toHaveBeenCalledOnce();
      expect(response.ok).toBe(false);
      expect(created.change_workspace).not.toHaveBeenCalled();
      expect(created.move_resize_frame).not.toHaveBeenCalled();
    },
  );

  it('places the new window using current monitor geometry after a resize', async () => {
    const { response, created } = await applyWhileWaiting((display) => {
      display.get_monitor_geometry = () => ({
        x: -1200,
        y: 0,
        width: 1200,
        height: 900,
      });
    });
    expect(response.ok).toBe(true);
    expect(created.move_resize_frame).toHaveBeenCalledWith(
      false,
      -1200,
      0,
      600,
      900,
    );
  });

  it.each(['G&G', 'Workspace 2'])(
    'matches %s and only positions a newly created window',
    async (key) => {
      const previous = windowFixture(1);
      const created = windowFixture(2);
      const workspaces = [0, 1].map((index) => ({ index: () => index }));
      vi.stubGlobal('workspace_manager', {
        get_n_workspaces: () => workspaces.length,
        get_workspace_by_index: (index) => workspaces[index],
        get_active_workspace: () => workspaces[0],
      });
      const display = {
        get_n_monitors: () => 1,
        get_monitor_geometry: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
        list_all_windows: () => [previous],
        get_tab_list: () => [],
        connect: vi.fn(() => 3),
        disconnect: vi.fn(),
      };
      vi.stubGlobal('display', display);
      readLayout.mockReturnValue({
        revision: 'test',
        layout: {
          name: 'test',
          workspaces: {
            [key]: {
              windows: [
                {
                  appId: 'app.desktop',
                  monitor: 0,
                  position: 'right',
                  minimized: true,
                },
              ],
            },
          },
        },
      });
      launch.mockImplementationOnce(() => {
        const [, onCreated] = display.connect.mock.calls[0];
        onCreated(display, previous);
        onCreated(display, created);
      });
      enableWindowWaits();

      expect(getWorkspaces()[1]).toEqual({
        index: 1,
        name: 'G&G',
        active: false,
      });
      expect((await applyLayout('test')).ok).toBe(true);
      expect(launch).toHaveBeenCalledWith(1);
      expect(previous.change_workspace).not.toHaveBeenCalled();
      expect(previous.move_resize_frame).not.toHaveBeenCalled();
      expect(previous.minimize).not.toHaveBeenCalled();
      expect(created.change_workspace).toHaveBeenCalledWith(workspaces[1]);
      expect(created.move_resize_frame).toHaveBeenCalledWith(
        false,
        960,
        0,
        960,
        1080,
      );
      expect(created.minimize).toHaveBeenCalledOnce();
      expect(display.disconnect).toHaveBeenCalledWith(3);
    },
  );
});

describe('nonblocking window wait', () => {
  const spec = {
    appId: 'app.desktop',
    monitor: 0,
    position: 'full',
    timeoutMs: 500,
  };
  function begin(command, timedOut, match) {
    const display = {
      list_all_windows: () => [],
      get_tab_list: () => [],
      connect: vi.fn(() => 12),
      disconnect: vi.fn(),
    };
    vi.stubGlobal('display', display);
    enableWindowWaits();
    const pending = launchAndWaitForNewWindow(
      { ...spec, command, match },
      0,
      undefined,
      timedOut,
    );
    return { display, pending, created: display.connect.mock.calls[0][1] };
  }
  afterEach(() => {
    cancelWindowWaits();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
    timers.clear();
  });

  it('excludes a timed-out command from a later same-app launch', async () => {
    const timedOut = new Map();
    const first = begin('app', timedOut);
    timers.get(500)();
    expect(await first.pending).toBeNull();
    expect(timedOut.has(42)).toBe(true);
    const second = begin(undefined, timedOut);
    const late = { ...windowFixture(2), get_pid: () => 42 };
    const wanted = { ...windowFixture(3), get_pid: () => 72 };
    second.created(second.display, late);
    await Promise.resolve();
    second.created(second.display, wanted);
    expect(await second.pending).toBe(wanted);
  });

  it('allows another title in a process whose first request timed out', async () => {
    const timedOut = new Map();
    const first = begin('app --first', timedOut, { title: 'First' });
    timers.get(500)();
    expect(await first.pending).toBeNull();

    const { default: GLib } = await import('gi://GLib');
    GLib.spawn_async.mockReturnValueOnce([true, 72]);
    const second = begin('app --second', timedOut, { title: 'Second' });
    const wanted = {
      ...windowFixture(3),
      get_pid: () => 42,
      get_title: () => 'Second',
    };
    second.created(second.display, wanted);
    timers.get(500)();
    expect(await second.pending).toBe(wanted);
  });

  it('ignores only one late window from a host that accepts new requests', async () => {
    const timedOut = new Map();
    const first = begin('app', timedOut);
    timers.get(500)();
    expect(await first.pending).toBeNull();
    const second = begin(undefined, timedOut);
    const late = { ...windowFixture(2), get_pid: () => 42 };
    const wanted = { ...windowFixture(3), get_pid: () => 42 };
    second.created(second.display, late);
    timers.get(50)();
    await Promise.resolve();
    second.created(second.display, wanted);
    timers.get(500)();
    expect(await second.pending).toBe(wanted);
  });

  it('allows independent promises to resolve and retries slow metadata', async () => {
    const { pending, display, created } = begin();
    const window = windowFixture(8);
    window.get_compositor_private = () => null;
    created(display, window);
    const first = await Promise.race([
      pending,
      Promise.resolve('other operation'),
    ]);
    expect(first).toBe('other operation');
    window.get_compositor_private = () => ({});
    timers.get(50)();
    expect(await pending).toBe(window);
    expect(window.disconnect).toHaveBeenCalledOnce();
    expect(display.disconnect).toHaveBeenCalledWith(12);
    expect(removeSource).toHaveBeenCalledWith(50);
    expect(removeSource).toHaveBeenCalledWith(500);
  });

  it('inspects only the new candidate and drops closed windows before retrying', async () => {
    const { pending, display, created } = begin();
    const live = windowFixture(10);
    live.get_compositor_private = vi.fn(() => null);
    created(display, live);
    const inspect = vi.fn(() => null);
    let detached = 0;
    for (let index = 0; index < 1000; index++) {
      let close;
      const transient = {
        window_type: 0,
        get_stable_sequence: () => index + 20,
        get_compositor_private: inspect,
        connect: (_signal, handler) => {
          close = handler;
          return 1;
        },
        disconnect: () => {
          detached++;
        },
      };
      created(display, transient);
      close?.();
    }
    expect(inspect).toHaveBeenCalledTimes(1000);
    expect(live.get_compositor_private).toHaveBeenCalledOnce();
    expect(detached).toBe(1000);
    for (let tick = 0; tick < 20; tick++) timers.get(50)();
    expect(inspect).toHaveBeenCalledTimes(1000);
    expect(live.get_compositor_private).toHaveBeenCalledTimes(21);
    live.get_compositor_private.mockReturnValue({});
    timers.get(50)();
    expect(await pending).toBe(live);
    expect(live.disconnect).toHaveBeenCalledOnce();
  });

  it('drops a candidate closed synchronously before launch returns', async () => {
    const closed = windowFixture(11);
    const live = windowFixture(12);
    launch.mockImplementationOnce(() => {
      const created = globalThis.display.connect.mock.calls[0][1];
      created(globalThis.display, closed);
      closed.close();
      created(globalThis.display, live);
    });
    const { pending } = begin();
    expect(await pending).toBe(live);
    expect(closed.disconnect).toHaveBeenCalledOnce();
    expect(live.disconnect).toHaveBeenCalledOnce();
  });

  it('confirms a ready window only if it is still managed when the wait resumes', async () => {
    const { pending, display, created } = begin();
    const closed = windowFixture(31);
    const live = windowFixture(32);
    created(display, closed);
    closed.close();
    closed.get_compositor_private = () => {
      throw new Error('inspected closed window');
    };
    created(display, live);
    expect(await pending).toBe(live);
    expect(closed.disconnect).toHaveBeenCalledOnce();
    expect(live.disconnect).toHaveBeenCalledOnce();
  });

  it('continues within the original timeout when a ready actor disappears', async () => {
    const { pending, display, created } = begin();
    const candidate = windowFixture(33);
    created(display, candidate);
    candidate.get_compositor_private = () => null;
    await Promise.resolve();
    timers.get(500)();
    expect(await pending).toBeNull();
    expect(candidate.disconnect).toHaveBeenCalledOnce();
    expect(removeSource).toHaveBeenCalledExactlyOnceWith(50);
  });

  it('honors disable while a matching window is awaiting confirmation', async () => {
    const { pending, display, created } = begin();
    const window = windowFixture(34);
    created(display, window);
    cancelWindowWaits();
    await expect(pending).rejects.toThrow('disabled');
    expect(window.disconnect).toHaveBeenCalledOnce();
  });

  it.each(['timeout', 'disable', 'match', 'error'])(
    'disconnects all live candidates exactly once after %s',
    async (reason) => {
      const { pending, display, created } = begin();
      const first = windowFixture(21);
      const second = windowFixture(22);
      first.get_compositor_private = () => null;
      second.get_compositor_private = () => null;
      created(display, first);
      created(display, first);
      created(display, second);
      if (reason === 'timeout') {
        timers.get(500)();
        expect(await pending).toBeNull();
      } else if (reason === 'disable') {
        cancelWindowWaits();
        await expect(pending).rejects.toThrow('disabled');
      } else if (reason === 'error') {
        second.get_compositor_private = () => {
          throw new Error('window error');
        };
        timers.get(50)();
        await expect(pending).rejects.toThrow('window error');
      } else {
        second.get_compositor_private = () => ({});
        timers.get(50)();
        expect(await pending).toBe(second);
      }
      for (const candidate of [first, second]) {
        expect(candidate.connect).toHaveBeenCalledOnce();
        expect(candidate.disconnect).toHaveBeenCalledOnce();
      }
    },
  );

  it('cleans up only the remaining source after a timeout', async () => {
    const { pending, display } = begin();
    expect(timers.get(500)()).toBe(false);
    expect(await pending).toBeNull();
    expect(display.disconnect).toHaveBeenCalledOnce();
    expect(removeSource).toHaveBeenCalledExactlyOnceWith(50);
  });

  it.each(['disable', 'launch failure'])(
    'releases both timers and the signal on %s',
    async (reason) => {
      if (reason === 'launch failure')
        launch.mockImplementationOnce(() => {
          throw new Error('failed launch');
        });
      const { pending, display } = begin();
      if (reason === 'disable') cancelWindowWaits();
      await expect(pending).rejects.toThrow(
        reason === 'disable' ? 'disabled' : 'failed launch',
      );
      expect(display.disconnect).toHaveBeenCalledOnce();
      expect(removeSource).toHaveBeenCalledTimes(2);
    },
  );
});

import { describe, expect, it, vi } from 'vitest';
import { WindowRequests } from '../src/extension/prefs/window-requests.js';

function windowFixture() {
  const busy = vi.fn();
  const connect = vi.fn();
  const requests = new WindowRequests({ connect }, busy);
  const close = connect.mock.calls[0][1];
  return { requests, busy, close };
}

describe('preferences window requests', () => {
  it('ignores duplicate actions and enables the controls when finished', async () => {
    const { requests, busy } = windowFixture();
    const run = vi.fn(async () => 'ok');
    const [first, second] = await Promise.all([
      requests.run(run),
      requests.run(run),
    ]);
    expect([first, second]).toEqual(['ok', undefined]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it('drops late responses and does not touch disposed widgets', async () => {
    const { requests, busy, close } = windowFixture();
    const pending = requests.run(async () => 'late');
    close();
    expect(await pending).toBeUndefined();
    const run = vi.fn();
    await requests.run(run);
    expect(run).not.toHaveBeenCalled();
    expect(busy.mock.calls).toEqual([[true]]);
  });

  it('unlocks after an unexpected failure', async () => {
    const { requests } = windowFixture();
    await expect(
      requests.run(async () => {
        throw new Error('failed');
      }),
    ).rejects.toThrow('failed');
    expect(await requests.run(async () => 'retry')).toBe('retry');
  });
});

import { describe, expect, it } from 'vitest';
import { LayoutAccess } from '../src/shared/layout-access.js';

describe('layout file access', () => {
  it('allows parallel reads and waits for both before a pending update', async () => {
    const access = new LayoutAccess();
    const events: string[] = [];
    let release!: () => void;
    const pause = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = access.read(async () => {
      events.push('first');
      await pause;
      events.push('done');
    });
    const second = access.read(() => events.push('second'));
    const change = access.write(() => events.push('update'));
    const later = access.read(() => events.push('later'));
    await second;
    expect(events).toEqual(['first', 'second']);
    release();
    await Promise.all([first, change, later]);
    expect(events).toEqual(['first', 'second', 'done', 'update', 'later']);
  });

  it('queues reads until publication or rollback, including after a failed read', async () => {
    const access = new LayoutAccess();
    const failure = access.read(() => {
      throw new Error('invalid file');
    });
    let state = 'original';
    let resume!: () => void;
    const suspended = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let isolated!: () => void;
    const started = new Promise<void>((resolve) => {
      isolated = resolve;
    });
    const change = access.write(async () => {
      state = 'missing';
      isolated();
      await suspended;
      state = 'restored';
      throw new Error('conflict');
    });
    await expect(failure).rejects.toThrow('invalid file');
    await started;
    const observed = access.read(() => state);
    resume();
    await expect(change).rejects.toThrow('conflict');
    expect(await observed).toBe('restored');
    expect(await access.write(() => 'saved')).toBe('saved');
  });
});

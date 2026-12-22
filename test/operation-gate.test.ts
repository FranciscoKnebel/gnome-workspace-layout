import { describe, expect, it } from 'vitest';
import { OperationGate } from '../src/extension/operation-gate.js';

describe('extension operation gate', () => {
  it('rejects a reentrant operation', async () => {
    const gate = new OperationGate();

    expect(await gate.run(() => gate.run(success))).toEqual({
      ok: false,
      errors: ['Another workspace-layout operation is already running'],
      messages: [],
    });
  });

  it('keeps the gate closed until a pending request settles', async () => {
    const gate = new OperationGate();
    const pending = gate.run(async () => {
      await Promise.resolve();
      return success();
    });
    expect((await gate.run(success)).ok).toBe(false);
    expect(await pending).toEqual(success());
    expect(await gate.run(success)).toEqual(success());
  });

  it('allows another operation after completion', async () => {
    const gate = new OperationGate();

    expect(await gate.run(success)).toEqual(success());
    expect(await gate.run(success)).toEqual(success());
  });

  it('allows another operation after an exception', async () => {
    const gate = new OperationGate();

    await expect(
      gate.run(() => {
        throw new Error('failed');
      }),
    ).rejects.toThrow('failed');
    expect(await gate.run(success)).toEqual(success());
  });

  it('releases the gate after asynchronous rejection', async () => {
    const gate = new OperationGate();
    let rejectWait: (reason: Error) => void = () => {};
    const pending = gate.run(
      () =>
        new Promise((_resolve, reject) => {
          rejectWait = reject;
        }),
    );
    expect((await gate.run(success)).ok).toBe(false);
    expect((await gate.run(async () => success())).ok).toBe(false);
    const rejected = expect(pending).rejects.toThrow('cancelled');
    rejectWait(new Error('cancelled'));
    await rejected;
    expect((await gate.run(success)).ok).toBe(true);
  });
});

function success() {
  return { ok: true, errors: [], messages: ['ok'] };
}

// Reads may overlap one another, but never a write. Register each request
// before awaiting anything so a later reader cannot jump ahead of a writer.
export class LayoutAccess {
  private lastWrite = Promise.resolve();
  private readonly reads = new Set<Promise<unknown>>();

  read<T>(operation: () => Promise<T> | T): Promise<T> {
    const pending = this.lastWrite.then(operation);
    this.reads.add(pending);
    return pending.finally(() => this.reads.delete(pending));
  }

  write<T>(operation: () => Promise<T> | T): Promise<T> {
    const pending = Promise.allSettled([this.lastWrite, ...this.reads]).then(
      operation,
    );
    // A failed publication releases its readers after rollback, just like a
    // successful one. Only the caller of the failed write receives its error.
    this.lastWrite = pending.then(
      () => undefined,
      () => undefined,
    );
    return pending;
  }
}

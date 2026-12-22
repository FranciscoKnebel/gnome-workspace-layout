// A window can close while a D-Bus request is still in flight. Never hand a
// late result back to code that would touch its disposed GTK widgets.
export class WindowRequests {
  private closed = false;
  private pending = false;

  constructor(
    window: any,
    private readonly setBusy: (busy: boolean) => void,
  ) {
    window.connect('unrealize', () => {
      this.closed = true;
    });
  }

  async run<T>(operation: () => Promise<T>): Promise<T | undefined> {
    if (this.closed || this.pending) {
      return undefined;
    }
    this.pending = true;
    this.setBusy(true);
    try {
      const response = await operation();
      return this.closed ? undefined : response;
    } finally {
      this.pending = false;
      if (!this.closed) {
        this.setBusy(false);
      }
    }
  }
}

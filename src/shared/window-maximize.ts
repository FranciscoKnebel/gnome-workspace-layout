export type UnmaximizeCapableWindow = {
  set_unmaximize_flags?: (flags: number) => void;
  unmaximize: (flags: number) => void;
};

export function unmaximizeWindow(
  window: UnmaximizeCapableWindow,
  flags: number,
): void {
  if (typeof window.set_unmaximize_flags === 'function') {
    window.set_unmaximize_flags(flags);
    return;
  }

  window.unmaximize(flags);
}

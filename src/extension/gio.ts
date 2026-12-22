import Gio from 'gi://Gio';
import { isRecord } from '../shared/objects.js';

export function isIoError(error: unknown, code: number): boolean {
  return (
    isRecord(error) &&
    typeof error.matches === 'function' &&
    error.matches(Gio.IOErrorEnum, code)
  );
}

// Keep promise conversion local to this extension. Gio's prototypes are shared
// with GNOME Shell and the other extensions in the same process.
export function gioAsync<T>(
  start: (callback: (source: any, result: any) => void) => void,
  finish: (source: any, result: any) => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    start((source, result) => {
      try {
        resolve(finish(source, result));
      } catch (error) {
        reject(error);
      }
    });
  });
}

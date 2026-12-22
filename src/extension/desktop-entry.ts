import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { buildLaunchCommand } from '../shared/launch-command.js';
import {
  readDescriptor,
  withReadDescriptor,
  regularFileMetadata,
  sameFileState,
} from './file-input.js';
import { isIoError } from './gio.js';
import { userPaths } from './paths.js';

export const MAX_DESKTOP_BYTES = 256 * 1024;

async function desktopInfo(file: any, cancellable: any) {
  const info = await regularFileMetadata(
    file,
    cancellable,
    'desktop',
    Gio.FileQueryInfoFlags.NONE,
  );
  if (
    !Number.isSafeInteger(info.size) ||
    info.size < 0 ||
    info.size > MAX_DESKTOP_BYTES
  )
    throw new Error('Desktop entry exceeds the 256 KiB limit.');
  return info;
}

export async function readDesktopEntry(
  file: any,
  cancellable: any,
): Promise<string> {
  const before = await desktopInfo(file, cancellable);
  return withReadDescriptor(
    file,
    'desktop',
    cancellable,
    async (input, pinned) => {
      const opened = await desktopInfo(pinned, cancellable);
      if (!sameFileState(opened, before))
        throw new Error('Desktop entry changed before opening.');
      const bytes = await readDescriptor(input, opened.size, cancellable);
      const after = await desktopInfo(file, cancellable);
      if (!sameFileState(after, opened))
        throw new Error('Desktop entry changed during capture.');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (text.includes('\0')) throw new Error('Invalid desktop entry.');
      return text;
    },
  );
}

export async function launchCommandForApp(appId: string, cancellable: any) {
  // An unreadable user entry still shadows a system entry with the same ID.
  if (!appId.includes('/') && appId.endsWith('.desktop')) {
    for (const root of [userPaths().dataDir, ...GLib.get_system_data_dirs()]) {
      const file = Gio.File.new_for_path(
        GLib.build_filenamev([root, 'applications', appId]),
      );
      try {
        const desktopFile = await readDesktopEntry(file, cancellable);
        return buildLaunchCommand({ appId, desktopFile });
      } catch (error) {
        if (cancellable?.is_cancelled()) throw error;
        if (!isIoError(error, Gio.IOErrorEnum.NOT_FOUND)) break;
      }
    }
  }
  // Without a readable launcher, retain the app ID for Shell.App.
  return buildLaunchCommand({ appId, desktopFileAvailable: false });
}

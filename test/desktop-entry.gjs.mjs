import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {
  launchCommandForApp,
  MAX_DESKTOP_BYTES,
  readDesktopEntry,
} from '../src/extension/desktop-entry.js';
import { userPaths } from '../src/extension/paths.js';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function fifo(path) {
  Gio.Subprocess.new(
    ['/usr/bin/mkfifo', '--', path],
    Gio.SubprocessFlags.NONE,
  ).wait_check(null);
}

function lookup(id) {
  return launchCommandForApp(id + '.desktop', new Gio.Cancellable());
}

export async function checkDesktopEntries(isolated) {
  const directory = userPaths().dataDir + '/applications';
  check(
    directory === isolated + '/.local/share/applications',
    'Expected isolated desktop entries',
  );
  GLib.mkdir_with_parents(directory, 0o700);
  const path = (id) => directory + '/' + id + '.desktop';
  const entry =
    '[Desktop Entry]\nActions=new-window;\n[Desktop Action new-window]\nExec=sample --new-window %U\n';
  GLib.file_set_contents(path('sample'), entry.padEnd(MAX_DESKTOP_BYTES, ' '));
  check(
    (await lookup('sample')) === 'sample --new-window',
    'Missed valid desktop action at the size limit',
  );
  Gio.File.new_for_path(path('linked')).make_symbolic_link(
    path('sample'),
    null,
  );
  check(
    (await lookup('linked')) === 'sample --new-window',
    'Ignored a regular exported desktop link',
  );

  GLib.file_set_contents(
    path('browser'),
    '[Desktop Entry]\nExec=flatpak run --file-forwarding org.example.Browser --profile="My Profile" @@u %U @@\n',
  );
  check(
    (await lookup('browser')) ===
      'flatpak run org.example.Browser --profile="My Profile"',
    'Lost the Flatpak profile or retained empty forwarding markers',
  );

  fifo(path('pipe'));
  Gio.File.new_for_path(path('link-pipe')).make_symbolic_link(
    path('pipe'),
    null,
  );
  GLib.file_set_contents(
    path('oversized'),
    entry.padEnd(MAX_DESKTOP_BYTES + 1, ' '),
  );
  GLib.file_set_contents(path('bad'), new Uint8Array([0xff]));
  for (const id of [
    'pipe',
    'link-pipe',
    'oversized',
    'bad',
    'missing-app-for-layout-test',
  ]) {
    check(
      (await lookup(id)) === undefined,
      'Unsafe desktop entry used for ' + id,
    );
  }

  // Replace a regular file after the query but before open. A blocking open
  // would never return as the FIFO has no writer.
  GLib.file_set_contents(path('swap'), entry);
  const source = Gio.File.new_for_path(path('swap'));
  const switched = {
    query_info_async: (...args) => source.query_info_async(...args),
    get_path: () => {
      source.delete(null);
      fifo(path('swap'));
      return path('swap');
    },
  };
  let refused = false;
  try {
    await readDesktopEntry(switched, new Gio.Cancellable());
  } catch (error) {
    refused = error.message.includes('regular desktop file');
  }
  check(refused, 'Descriptor check missed a substituted desktop FIFO');

  const cancellable = new Gio.Cancellable();
  const pending = launchCommandForApp('sample.desktop', cancellable);
  cancellable.cancel();
  let cancelled = false;
  try {
    await pending;
  } catch (error) {
    cancelled = error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
  }
  check(cancelled, 'Cancellation turned into a fallback command');
}

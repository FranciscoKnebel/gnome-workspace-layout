import GLib from 'gi://GLib';
import { checkDesktopEntries } from './desktop-entry.gjs.mjs';
import { layoutsDir, schemaUri } from '../src/extension/paths.js';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const isolated = GLib.path_get_dirname(
  GLib.filename_from_uri(import.meta.url)[0],
);
check(
  GLib.get_home_dir() === isolated &&
    layoutsDir() === isolated + '/.config/workspace-layout/layouts',
  'Relative XDG_CONFIG_HOME must fall back to the isolated home directory',
);
check(
  GLib.filename_from_uri(schemaUri())[0] ===
    isolated +
      '/.local/share/workspace-layout/schema/workspace-layout.schema.json',
  'Relative XDG_DATA_HOME must produce an absolute schema URI',
);
// This process uses a disposable home. Exercise the older GIO path even on
// hosts that expose the newer GLib file operations.
if (GLib.getenv('WORKSPACE_LAYOUT_TEST_LEGACY_GIO') === '1') {
  GLib.open = undefined;
  GLib.mkdir = undefined;
}
await checkDesktopEntries(isolated);

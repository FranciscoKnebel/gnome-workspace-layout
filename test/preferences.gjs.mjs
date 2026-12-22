// Run via npm run test:gjs. GTK widgets are created without presenting windows.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { checkDesktopEntries } from './desktop-entry.gjs.mjs';
import { checkPreferencesPages } from './preferences-pages.gjs.mjs';
import { MAX_LAYOUT_BYTES } from '../src/shared/layout.js';
import { LAYOUT_PAGE_SIZE } from '../src/shared/layout-page.js';
import { listLayoutsResult } from '../src/shared/dbus-responses.js';
import { WorkspaceLayoutApp } from '../src/extension/prefs/app.js';
import { EditorWindow } from '../src/extension/prefs/editor-window.js';
import { layoutPath, layoutsDir, schemaUri } from '../src/extension/paths.js';
import {
  readLayoutFile,
  removePrivateLayout,
} from '../src/extension/layout-file.js';
import { listLayouts } from '../src/extension/layout-list.js';
import {
  deleteLayout,
  readLayout,
  updateLayout,
  writeLayout,
} from '../src/extension/layout-store.js';

function moveFile(from, to) {
  return Gio.File.new_for_path(from).move(
    Gio.File.new_for_path(to),
    Gio.FileCopyFlags.OVERWRITE | Gio.FileCopyFlags.NO_FALLBACK_FOR_MOVE,
    null,
    null,
  );
}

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
Adw.init();

const monitor = { index: 0, x: 0, y: 0, width: 1920, height: 1080 };
const layout = {
  name: 'Test',
  workspaces: {
    Dev: { windows: [{ command: 'editor', monitor: 0, position: 'left' }] },
    Ops: { windows: [{ command: 'terminal', monitor: 3, position: 'left' }] },
  },
};
await writeLayout(layout, false);
let exists = false;
try {
  await writeLayout(
    { ...layout, workspaces: { Other: { windows: [] } } },
    false,
  );
} catch (error) {
  exists = error.message.includes('already exists');
}
check(
  exists && (await readLayout(layout.name)).layout.workspaces.Dev,
  'Unforced capture replaced an existing file',
);
const snapshot = await readLayout(layout.name);
const parentWindow = new Adw.PreferencesWindow();
const editor = new EditorWindow({
  parentWindow,
  status: { monitors: [monitor] },
  snapshot,
  client: {
    updateLayout: async (name, edited, revision) => {
      await updateLayout(name, JSON.stringify(edited), revision);
      return { ok: true, errors: [], messages: [] };
    },
  },
  onSaved: () => {},
});

editor.setSelection(0);
const width = editor.form.entries.width;
width.set_text('49.5');
editor.setSelection(1);
check(
  editor.draft.layout.workspaces.Dev.windows[0].position.width === 0.495,
  'Changing selection lost a pending field',
);
check(
  editor.form.monitorDropdown.get_selected() === 1,
  'Missing monitor should show a placeholder',
);
editor.form.monitorDropdown.set_selected(0);
check(editor.visible.length === 2, 'Could not reassign the missing monitor');

editor.setSelection(0);
editor.onDragBegin(100, 100);
editor.onDragUpdate(5, 0);
editor.onDragUpdate(50, 0);
editor.onDragEnd();
check(
  editor.selectedIndex === 0 &&
    editor.draft.layout.workspaces.Ops.windows[0].position === 'left',
  'Dragging moved the overlapping window instead of the selected one',
);
const moved = editor.draft.layout.workspaces.Dev.windows[0].position;
check(
  moved.x === 50 / 1920 && moved.width === 0.495,
  'Drag snapped a custom width or accumulated offsets',
);
width.set_text('25');
editor.onDragBegin(800, 200);
editor.onDragUpdate(10, 0);
editor.onDragEnd();
const narrowed = editor.draft.layout.workspaces.Dev.windows[0].position;
check(
  editor.selectedIndex === 0 &&
    Math.abs(narrowed.x - 60 / 1920) < 1e-9 &&
    narrowed.width === 0.25 &&
    editor.draft.layout.workspaces.Ops.windows[0].position === 'left',
  'Committing pending width changed the window under the pointer',
);
editor.setSelection(1);
width.set_text('bad');
editor.setSelection(0);
editor.onDragBegin(100, 100);
editor.form.presetDropdown.set_selected(1);
await editor.save();
check(
  editor.selectedIndex === 1 &&
    editor.drag === null &&
    width.get_text() === 'bad',
  'Invalid input was discarded',
);
check(
  (await readLayout(layout.name)).revision === snapshot.revision,
  'Invalid form was saved',
);
width.set_text('35');
await editor.save();
const current = await readLayout(layout.name);
check(
  current.layout.workspaces.Ops.windows[0].position.width === 0.35,
  'Save lost a pending field',
);
const app = new WorkspaceLayoutApp(parentWindow);
check(!app.requests.pending, 'The app started a request before attach');
app.status = { monitors: [monitor, { ...monitor, index: 3 }] };
app.client.getStatus = async () => ({
  ok: true,
  status: {
    monitors: [monitor],
    workspaces: [{ name: 'Dev' }, { name: 'Ops' }],
  },
});
app.client.readLayout = async () => ({ ok: true, ...snapshot });
const fresh = await app.readCurrentLayout(layout.name);
check(
  fresh?.status?.monitors.length === 1 &&
    fresh.snapshot.layout.name === layout.name,
  'Editor used the monitor list cached before disconnection',
);
let applied = 0;
let warning;

app.applyLayout = () => {
  applied++;
};
app.showPreflightDialog = (summary) => {
  warning = summary;
};
await app.onApply(layout.name);
check(
  applied === 0 && warning?.missingMonitors[0] === 3,
  'Apply bypassed confirmation after a monitor was disconnected',
);
app.client.readLayout = async () => ({ ok: true, ...current });
await app.onApply(layout.name);
check(
  applied === 1,
  'Apply ignored the current layout with all monitors available',
);
parentWindow.destroy();

async function checkLayoutPages() {
  const names = Array.from(
    { length: LAYOUT_PAGE_SIZE },
    (_, index) => 'Extra' + index,
  );
  for (const name of names) {
    GLib.file_set_contents(
      layoutPath(name),
      JSON.stringify({ name, workspaces: {} }),
    );
  }
  const window = new Adw.PreferencesWindow();
  const browser = new WorkspaceLayoutApp(window);
  browser.client.getStatus = async () => ({
    ok: false,
    status: null,
    errors: ['Offline'],
  });
  browser.client.listLayouts = async (after) =>
    listLayoutsResult(
      await listLayouts(
        { workspaces: ['Dev', 'Ops'], monitors: [0] },
        new Gio.Cancellable(),
        after,
      ),
    );
  const refresh = browser.refresh.bind(browser);
  let loading;
  browser.refresh = (...args) => (loading = refresh(...args));
  async function navigate(label) {
    const button = browser.layoutsPage.actionButtons.find(
      (candidate) => candidate.get_label() === label,
    );
    check(button?.get_sensitive(), 'Missing page button ' + label);
    button.emit('clicked');
    await loading;
  }
  // Attach only after installing the mock client. Wait for the initial page
  // before driving the capture and pagination controls.
  browser.attach();
  check(loading, 'Attaching the app did not start the initial refresh');
  await loading;
  const capture = browser.capturePage;
  capture.nameRow.set_text(layout.name);
  check(
    capture.nameStatusRow.get_subtitle().includes('Preview'),
    'Name on another page shown as new',
  );
  await navigate('Next');
  check(
    capture.nameStatusRow.get_subtitle().includes('already exists'),
    'Last entry not found',
  );
  check(browser.layoutsPage.applyButtons.length === 1, 'Wrong last page size');
  await navigate('Previous');
  check(
    browser.layoutsPage.applyButtons.length === LAYOUT_PAGE_SIZE,
    'Previous did not restore the first page',
  );
  for (const name of names) GLib.unlink(layoutPath(name));
  await browser.refresh();
  check(
    browser.layoutsPage.applyButtons.length === 1 && capture.completeList,
    'Refresh kept stale pages',
  );
  window.destroy();
}

await checkLayoutPages();
await checkPreferencesPages(monitor);

let conflict = false;
try {
  await updateLayout(layout.name, JSON.stringify(layout), snapshot.revision);
} catch (error) {
  conflict = error.message.includes('changed on disk');
}
check(
  conflict && (await readLayout(layout.name)).revision === current.revision,
  'A stale edit replaced the file',
);

for (let i = 0; i < 20; i++)
  await writeLayout({ ...layout, name: 'Test' + i }, false);
const environment = { workspaces: ['Dev', 'Ops'], monitors: [0] };
const { layouts: summaries } = await listLayouts(
  environment,
  new Gio.Cancellable(),
);
check(
  summaries.length === 21 && summaries.every((entry) => entry.valid),
  'Names with undecodable bytes must not hide valid layouts or produce aliases',
);
const listed = summaries.find((entry) => entry.name === layout.name);
check(
  listed.revision === current.revision,
  'Listing and reading disagree about the file revision',
);
// Both create and replace must allow all 255 bytes of the final component.
const longest = { ...layout, name: '🪟'.repeat(62) + 'ab' };
await writeLayout(longest, false);
const replaced = { ...longest, workspaces: { Next: { windows: [] } } };
await writeLayout(replaced, true);
const atLimit = await readLayout(longest.name);
check(atLimit.layout.workspaces.Next, 'Forced replacement lost a long name');
await updateLayout(longest.name, JSON.stringify(longest), atLimit.revision);
const editedAtLimit = await readLayout(longest.name);
check(editedAtLimit.layout.workspaces.Dev, 'Could not edit a long name');
await deleteLayout(longest.name, editedAtLimit.revision);
check(
  !GLib.file_test(layoutPath(longest.name), GLib.FileTest.EXISTS),
  'Could not delete a long name',
);

// Hold publication after the original has moved off the public path.
const { layout: beforeUpdate, revision: version } = await readLayout('Test2');
const newVersion = { ...beforeUpdate, workspaces: { Review: { windows: [] } } };
const during = [];
await updateLayout('Test2', JSON.stringify(newVersion), version, () => {
  check(
    !GLib.file_test(layoutPath('Test2'), GLib.FileTest.EXISTS),
    'Expected isolation before publication',
  );
  during.push(
    readLayout('Test2').catch((error) => ({ error })),
    listLayouts(environment, new Gio.Cancellable()),
  );
});
const [readDuringUpdate, listDuringUpdate] = await Promise.all(during);
check(
  readDuringUpdate.layout?.workspaces.Review &&
    listDuringUpdate.layouts.some(
      (entry) =>
        entry.name === 'Test2' &&
        entry.valid &&
        entry.revision === readDuringUpdate.revision,
    ),
  'Concurrent read or list saw an isolated path',
);

// A concurrent creation can prevent both publication and restoration.
const contested = await readLayout('Test3');
const submitted = { name: 'Test3', workspaces: { Submitted: { windows: [] } } };
const concurrent = { name: 'Test3', workspaces: { Other: { windows: [] } } };
let publicationError;
try {
  await updateLayout(
    'Test3',
    JSON.stringify(submitted),
    contested.revision,
    () => {
      GLib.file_set_contents(layoutPath('Test3'), JSON.stringify(concurrent));
    },
  );
} catch (error) {
  publicationError = error.message;
}
check(
  (await readLayout('Test3')).layout.workspaces.Other,
  'Concurrent layout lost',
);
const recoveryFolder = publicationError?.match(
  /(\.workspace-layout-[a-f0-9-]+)\/original\.json/,
)?.[1];
check(recoveryFolder, 'Missing recovery folder');
for (const [file, workspace] of [
  ['original.json', 'Dev'],
  ['new.json', 'Submitted'],
]) {
  const path = GLib.build_filenamev([layoutsDir(), recoveryFolder, file]);
  check(publicationError.includes(path), 'Missing recovery path for ' + file);
  const contents = new globalThis.TextDecoder().decode(
    GLib.file_get_contents(path)[1],
  );
  check(
    JSON.parse(contents).workspaces[workspace],
    'Lost recovery contents for ' + file,
  );
}

// Exercise the real kernel descriptor and GIO copy path after unlink. A
// conflicting publication must keep the most recent bytes, including writes
// made by a process that opened the original before isolation.
const recoveryPath = GLib.build_filenamev([isolated, 'original.json']);
GLib.file_set_contents(recoveryPath, 'before');
const recovery = Gio.File.new_for_path(recoveryPath);
const writer = recovery.open_readwrite(null);
const versionBeforeRemoval = await readLayoutFile(recovery);
let conflictAfterRemoval = false;
try {
  await removePrivateLayout(recovery, versionBeforeRemoval, null, async () => {
    check(
      !recovery.query_exists(null),
      'Private name still present during final check',
    );
    writer
      .get_output_stream()
      .write_all(new globalThis.TextEncoder().encode('latest'), null);
    // Publication itself succeeds. The descriptor changed during confirmation.
    return () => {
      throw new Error('Released the staged file after a conflicting write');
    };
  });
} catch (error) {
  conflictAfterRemoval = error.message.includes('changed on disk');
} finally {
  writer.close(null);
}
check(
  conflictAfterRemoval &&
    new globalThis.TextDecoder().decode(
      GLib.file_get_contents(recoveryPath)[1],
    ) === 'latest',
  'Lost bytes written to the open original after the name was removed',
);
GLib.unlink(recoveryPath);

const largePath = layoutPath('Large');
const exact = JSON.stringify({ ...layout, name: 'Large' }).padEnd(
  MAX_LAYOUT_BYTES,
  ' ',
);
GLib.file_set_contents(largePath, exact);
check(
  (await readLayout('Large')).layout.name === 'Large',
  'Rejected a layout exactly at the size limit',
);
GLib.file_set_contents(largePath, exact + ' ');
const oversized = (
  await listLayouts(environment, new Gio.Cancellable())
).layouts.find((entry) => entry.name === 'Large');
check(
  oversized?.valid === false &&
    oversized.revision === null &&
    oversized.errors.join(' ').includes('1 MiB'),
  'Oversized layout was hidden or considered readable',
);
let rejected = false;
try {
  await readLayout('Large');
} catch (error) {
  rejected = error.message.includes('1 MiB');
}
check(rejected, 'ReadLayout accepted an oversized file');
GLib.file_set_contents(
  largePath,
  JSON.stringify({
    name: 'Large',
    workspaces: { ['W'.repeat(4096)]: { windows: Array(32768).fill(null) } },
  }),
);
const malformed = (
  await listLayouts(environment, new Gio.Cancellable())
).layouts.find((entry) => entry.name === 'Large');
check(
  malformed?.errors.length === 20 &&
    malformed.errors.at(-1).includes('truncated') &&
    JSON.stringify(malformed).length < 6000,
  'Large invalid layout did not get a bounded diagnostic',
);
GLib.unlink(largePath);

// GLib would replace an isolated surrogate with the literal U+FFFD in a path.
const unicode = { ...layout, name: 'Unicode-\ufffd' };
await writeLayout(unicode, false);
const initialUnicode = await readLayout(unicode.name);
let invalidUnicode = false;
try {
  await writeLayout({ ...layout, name: 'Unicode-\ud800' }, true);
} catch (error) {
  invalidUnicode = error.message.includes('unpaired surrogates');
}
check(
  invalidUnicode &&
    (await readLayout(unicode.name)).revision === initialUnicode.revision,
  'A malformed layout name replaced a valid Unicode path',
);
await deleteLayout(unicode.name, initialUnicode.revision);

// A second inode can have both the same contents and modification time.
const duplicate = { ...layout, name: 'Identical' };
await writeLayout(duplicate, false);
const sourcePath = layoutPath(duplicate.name);
const copyPath = sourcePath + '.copy';
const beforeCopy = await readLayoutFile(Gio.File.new_for_path(sourcePath));
GLib.file_set_contents(copyPath, beforeCopy.contents);
Gio.Subprocess.new(
  ['/usr/bin/touch', '-m', '-r', sourcePath, copyPath],
  Gio.SubprocessFlags.NONE,
).wait_check(null);
check(moveFile(copyPath, sourcePath), 'Could not replace the test layout');
const afterCopy = await readLayoutFile(Gio.File.new_for_path(sourcePath));
check(
  beforeCopy.id !== afterCopy.id && beforeCopy.revision !== afterCopy.revision,
  'File identity did not affect the revision',
);
for (const attempt of [
  () =>
    updateLayout(
      duplicate.name,
      JSON.stringify(duplicate),
      beforeCopy.revision,
    ),
  () => deleteLayout(duplicate.name, beforeCopy.revision),
]) {
  let stale = false;
  try {
    await attempt();
  } catch (error) {
    stale = error.message.includes('changed on disk');
  }
  check(stale, 'An old confirmation authorized changing a different file');
}
await deleteLayout(duplicate.name, afterCopy.revision);

const badName = 'BadEncoding';
const valid = JSON.stringify({ ...layout, name: badName });
const invalidBytes = new globalThis.TextEncoder().encode(valid);
invalidBytes[valid.indexOf('editor')] = 0xff;
GLib.file_set_contents(layoutPath(badName), invalidBytes);
const encodingError = (
  await listLayouts(environment, new Gio.Cancellable())
).layouts.find((entry) => entry.name === badName);
check(
  encodingError?.valid === false &&
    encodingError.revision &&
    encodingError.errors.join(' ').includes('UTF-8'),
  'Invalid UTF-8 was hidden or listed as valid',
);
for (const operation of [
  () => readLayout(badName),
  () => updateLayout(badName, valid, encodingError.revision),
]) {
  let refused = false;
  try {
    await operation();
  } catch (error) {
    refused = error.message.includes('UTF-8');
  }
  check(refused, 'Accepted malformed UTF-8 in a layout command');
}
await deleteLayout(badName, encodingError.revision);
check(
  !GLib.file_test(layoutPath(badName), GLib.FileTest.EXISTS),
  'Could not delete a confirmed file with invalid UTF-8',
);

GLib.file_set_contents(layoutPath('Broken'), '{bad json');
const invalid = (
  await listLayouts(environment, new Gio.Cancellable())
).layouts.find((entry) => entry.name === 'Broken');
check(
  !invalid.valid && invalid.revision,
  'Invalid JSON lost its file revision',
);
await writeLayout({ ...layout, name: 'Broken' }, true);
let protectedReplacement = false;
try {
  await deleteLayout('Broken', invalid.revision);
} catch (error) {
  protectedReplacement = error.message.includes('changed on disk');
}
check(
  protectedReplacement && (await readLayout('Broken')).layout.name === 'Broken',
  'Stale delete removed a newer file',
);
GLib.file_set_contents(layoutPath('Broken'), '{still invalid');
const latest = (
  await listLayouts(environment, new Gio.Cancellable())
).layouts.find((entry) => entry.name === 'Broken');
await deleteLayout('Broken', latest.revision);
check(
  !GLib.file_test(layoutPath('Broken'), GLib.FileTest.EXISTS),
  'Confirmed invalid JSON could not be deleted',
);

const fifo = layoutPath('Test0');
check(
  summaries.some((entry) => entry.name === 'Test0'),
  'Expected the regular file before substitution',
);
GLib.unlink(fifo);
Gio.Subprocess.new(
  ['/usr/bin/mkfifo', '--', fifo],
  Gio.SubprocessFlags.NONE,
).wait_check(null);
let rejectedFifo = false;
try {
  await readLayout('Test0', new Gio.Cancellable());
} catch (error) {
  rejectedFifo = error.message.includes('regular layout file');
}
check(
  rejectedFifo,
  'ReadLayout attempted to read a FIFO that replaced a listed layout',
);
GLib.unlink(fifo);

// Replace the directory entry after the metadata query has succeeded,
// immediately before opening the descriptor, without relying on timing.
for (const replacement of ['fifo', 'symlink']) {
  const path = layoutPath('Test1');
  const saved = path + '.saved';
  const entry = Gio.File.new_for_path(path);
  const switched = {
    query_info_async: (...args) => entry.query_info_async(...args),
    get_path() {
      check(moveFile(path, saved), 'Could not stage a file substitution');
      if (replacement === 'fifo') {
        Gio.Subprocess.new(
          ['/usr/bin/mkfifo', '--', path],
          Gio.SubprocessFlags.NONE,
        ).wait_check(null);
      } else {
        entry.make_symbolic_link(saved, null);
      }
      return path;
    },
  };
  let refused = false;
  try {
    await readLayoutFile(switched, new Gio.Cancellable());
  } catch (error) {
    refused = error.message.includes('regular layout file');
  }
  check(
    refused,
    `Opened a ${replacement} substituted after the metadata check`,
  );
  GLib.unlink(path);
  check(moveFile(saved, path), 'Could not restore the test layout');
}

const stopRead = new Gio.Cancellable();
const pendingRead = readLayout(layout.name, stopRead);
stopRead.cancel();
let readCancelled = false;
try {
  await pendingRead;
} catch (error) {
  readCancelled = error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}
check(readCancelled, 'Individual layout read ignored cancellation');

const cancellation = new Gio.Cancellable();
const pending = listLayouts(environment, cancellation);
cancellation.cancel();
let cancelled = false;
try {
  await pending;
} catch (error) {
  cancelled = error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}
check(cancelled, 'A cancelled listing returned results');

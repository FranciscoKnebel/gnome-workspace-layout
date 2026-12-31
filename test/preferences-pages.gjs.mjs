import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import Cairo from 'cairo';
import { assertLayout, MAX_LAYOUT_BYTES } from '../src/shared/layout.js';
import { ITEMS_PER_PAGE } from '../src/shared/item-page.js';
import { EditorWindow } from '../src/extension/prefs/editor-window.js';
import { RemapDialog } from '../src/extension/prefs/remap-dialog.js';
import { WorkspaceLayoutApp } from '../src/extension/prefs/app.js';

export async function checkPreferencesPages(monitor) {
  const parent = new Adw.PreferencesWindow();
  const layout = {
    name: 'Many',
    workspaces: {},
    sticky: Array.from({ length: 20_000 }, (_, index) => ({
      command: String(index),
      monitor: index === 19_999 ? 1 : 0,
      position: 'left',
    })),
  };
  checkFixture(layout);
  checkEditor(parent, monitor, layout);
  checkLabel(parent, monitor);
  await checkCapture(parent, layout);
  await checkRemap(parent);
  parent.destroy();
  await checkResults(
    Array(18_000).fill('missing.desktop'),
    '17994 entries omitted',
  );
  await checkResults(
    ['a'.repeat(1_040_000) + '.desktop'],
    'Long entries shortened',
  );
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function checkFixture(layout) {
  assertLayout(layout);
  const bytes = new globalThis.TextEncoder().encode(JSON.stringify(layout));
  check(bytes.length <= MAX_LAYOUT_BYTES, 'Test layout exceeds file limit');
}

function controls(widget, type) {
  if (widget instanceof type) return [widget];
  const matches = [];
  for (
    let child = widget.get_first_child();
    child;
    child = child.get_next_sibling()
  ) {
    matches.push(...controls(child, type));
  }
  return matches;
}

async function checkResults(ids, notice) {
  checkFixture({
    name: 'Errors',
    workspaces: {},
    sticky: ids.map((appId) => ({ appId, monitor: 0, position: 'full' })),
  });
  const parent = new Adw.PreferencesWindow();
  const app = new WorkspaceLayoutApp(parent);
  const errors = ids.map(
    (id) => `Could not place ${id}: Error: App not found: ${id}`,
  );
  const response = { ok: false, errors, messages: [] };
  app.client.apply = async () => response;
  await app.applyLayout({ name: 'Errors' });
  const dialog =
    parent.get_visible_dialog?.() ??
    Gtk.Window.list_toplevels().find(
      (window) => window.get_transient_for() === parent,
    );
  const body = dialog.get_body();
  check(
    !parent.get_visible() && body.length < 1800 && body.includes(notice),
    'Apply rendered the entire operation result or omitted the summary',
  );

  // GDK needs a display, but neither desktop selection belongs to the test.
  const button = dialog.get_extra_child();
  const display = button.get_display();
  const clipboard = new Gdk.Clipboard({ display });
  check(
    clipboard !== display.get_clipboard() &&
      clipboard !== display.get_primary_clipboard(),
    'Expected a private clipboard',
  );
  button.get_clipboard = () => clipboard;
  button.emit('clicked');
  const copied = await new Promise((resolve, reject) => {
    clipboard.read_text_async(null, (source, pending) => {
      try {
        resolve(source.read_text_finish(pending));
      } catch (error) {
        reject(error);
      }
    });
  });
  check(
    copied === 'Error: ' + errors.join('\nError: '),
    'Copy details lost entries or clipped the report',
  );
  dialog.close();

  const capture = app.capturePage;
  capture.showMessages(response);
  const rows = controls(capture.resultGroup, Adw.ActionRow);
  check(
    rows.length === Math.min(ids.length, 6) + 1 &&
      rows[0].get_subtitle().includes(notice),
    'Capture did not limit the result rows or show the summary',
  );
  check(
    rows.slice(1).every((row) => row.get_subtitle().length <= 256),
    'Capture rendered an unbounded error',
  );
  capture.showMessages({ ok: true, messages: ['Done'], errors: [] });
  check(
    controls(capture.resultGroup, Adw.ActionRow).length === 1,
    'Capture kept a previous summary',
  );
  capture.showMessages({ ok: true, messages: [], errors: [] });
  check(!capture.resultGroup.visible, 'Empty capture result stayed visible');
  parent.destroy();
}

function checkEditor(parentWindow, monitor, layout) {
  const editor = new EditorWindow({
    parentWindow,
    status: { monitors: [monitor, { ...monitor, index: 1 }] },
    snapshot: { layout, revision: 'initial' },
    client: {},
    onSaved: () => {},
  });
  const list = editor.windowList;
  const first = list.entries[0].row;
  check(
    list.entries.length === ITEMS_PER_PAGE &&
      editor.visible.length === ITEMS_PER_PAGE,
    'Editor created more than one page of widgets or rectangles',
  );
  editor.setSelection(0);
  editor.setSelection(2);
  check(list.entries[0].row === first, 'Same-page selection recreated rows');
  const width = editor.form.entries.width;
  width.set_text('bad');
  list.pager.next.emit('clicked');
  check(
    editor.selectedIndex === 2 && width.get_text() === 'bad',
    'Paging ignored invalid input',
  );
  width.set_text('17');
  list.pager.next.emit('clicked');
  check(
    editor.selectedIndex === ITEMS_PER_PAGE &&
      editor.visible.at(-1).index === ITEMS_PER_PAGE,
    'New page and selected canvas rectangle disagree',
  );
  editor.changePosition('bottom');
  editor.setSelection(null);
  check(
    list.entries[0].target.index === ITEMS_PER_PAGE,
    'Clearing selection lost the page',
  );
  list.pager.previous.emit('clicked');
  check(
    editor.draft.targets[2].window.position.width === 0.17 &&
      editor.draft.targets[ITEMS_PER_PAGE].window.position === 'bottom',
    'Changing pages dropped pending edits',
  );
  editor.changeViewMonitor(1);
  check(
    editor.selectedIndex === layout.sticky.length - 1 &&
      !list.pager.next.sensitive,
    'Monitor selection did not navigate to the matching page',
  );
  editor.revert();
  check(
    !list.pager.previous.sensitive &&
      editor.draft.targets[2].window.position === 'left',
    'Revert did not restore the first page and reset the draft',
  );
  editor.window.destroy();
}

function checkLabel(parentWindow, monitor) {
  const label = '🪟' + 'a'.repeat(1_040_000);
  const layout = {
    name: 'Long',
    workspaces: {},
    sticky: [{ label, command: 'x', monitor: 0, position: 'left' }],
  };
  checkFixture(layout);
  const editor = new EditorWindow({
    parentWindow,
    status: { monitors: [monitor] },
    snapshot: { layout, revision: 'initial' },
    client: {},
    onSaved: () => {},
  });
  editor.setSelection(0);
  const cr = new Cairo.Context(
    new Cairo.ImageSurface(Cairo.Format.ARGB32, 560, 500),
  );
  editor.draw(cr, 560, 500);
  editor.onDragBegin(100, 220);
  check(
    editor.drag && editor.visible[0].label === '🪟' + 'a'.repeat(47),
    'Unbounded canvas label',
  );
  let refreshes = 0;
  editor.form.setTarget = () => refreshes++;
  for (let i = 1; i <= 40; i++) {
    editor.onDragUpdate(i, 0);
    editor.draw(cr, 560, 500);
  }
  check(
    refreshes === 0 &&
      editor.form.entries.x.get_text() !== '0' &&
      editor.draft.layout.sticky[0].label === label,
    'Drag reloaded text or lost its source',
  );
  editor.window.destroy();
}

async function checkCapture(window, layout) {
  const app = new WorkspaceLayoutApp(window);
  const capture = app.capturePage;
  const checks = () => controls(capture.previewGroup, Gtk.CheckButton);
  let saved;
  app.client.previewSetup = async () => ({ ok: true, layout });
  app.client.saveSetup = async (selection) => {
    saved = selection;
    return { ok: false, messages: [], errors: ['Test failure'] };
  };
  capture.nameRow.set_text(layout.name);
  capture.setLayouts([], true, true);
  await capture.previewCapture();
  check(checks().length === ITEMS_PER_PAGE, 'Capture rendered every window');
  for (const checkButton of checks()) checkButton.set_active(false);
  check(
    capture.saveButton.sensitive,
    'Capture ignored selected windows on later pages',
  );
  capture.pager.next.emit('clicked');
  checks()[0].set_active(false);
  capture.pager.previous.emit('clicked');
  check(
    checks().every((button) => !button.get_active()),
    'Capture lost earlier selections',
  );
  checks()[0].set_active(true);
  await capture.saveLayout();
  check(
    saved.sticky.length === layout.sticky.length - ITEMS_PER_PAGE &&
      saved.sticky[0].command === '0' &&
      saved.sticky[1].command === String(ITEMS_PER_PAGE + 1),
    'Capture saved a partial selection or changed the order',
  );
  capture.clearPreview();
  check(
    capture.selected.size === 0 && checks().length === 0,
    'Discard retained selection state',
  );
}

async function checkRemap(parentWindow) {
  const missing = Array.from({ length: 40_000 }, (_, index) => 'W' + index);
  // Distinct keys that share the same abbreviated preview must stay distinct.
  missing[0] = 'A'.repeat(150) + 'one';
  missing[ITEMS_PER_PAGE] = 'A'.repeat(150) + 'two';
  const workspaces = Object.fromEntries(
    missing.map((name) => [name, { windows: [] }]),
  );
  workspaces[missing[0]].windows.push({
    command: 'one',
    monitor: 0,
    position: 'left',
  });
  workspaces[missing[ITEMS_PER_PAGE]].windows.push({
    command: 'two',
    monitor: 0,
    position: 'right',
  });
  const layout = { name: 'Large', workspaces };
  checkFixture(layout);
  const workspaceNames = ['G&G', '__proto__'];
  let submitted;
  const dialog = new RemapDialog({
    parentWindow,
    snapshot: { layout, revision: 'initial' },
    missing,
    workspaceNames,
    client: {
      updateLayout: async (_name, updated, revision, names) => {
        submitted = { updated, revision, names };
        return { ok: false, errors: ['Test failure'] };
      },
    },
    onSaved: () => {},
  });
  const choices = () => controls(dialog.window, Gtk.DropDown);
  const first = choices();
  check(
    first.length === ITEMS_PER_PAGE &&
      first.every((item) => item.get_model() === first[0].get_model()),
    'Remap did not bound the controls and share its model',
  );
  for (const item of first) item.set_selected(1);
  await dialog.save();
  check(
    !submitted && dialog.errorRow.visible && dialog.pager.previous.sensitive,
    'Remap did not show the first incomplete page',
  );
  choices()[0].set_selected(2);
  dialog.pager.previous.emit('clicked');
  check(
    choices().every((item) => item.get_selected() === 1),
    'Remap lost first-page choices',
  );
  dialog.pager.next.emit('clicked');
  check(choices()[0].get_selected() === 2, 'Remap lost second-page choices');
  dialog.selections.fill(1, ITEMS_PER_PAGE + 1);
  await dialog.save();
  check(
    submitted.names === workspaceNames &&
      submitted.revision === 'initial' &&
      Object.keys(submitted.updated.workspaces).length === 2 &&
      submitted.updated.workspaces['G&G'].windows[0].command === 'one' &&
      submitted.updated.workspaces['__proto__'].windows[0].command === 'two',
    'Remap used a shortened name or only processed the current page',
  );
  dialog.window.destroy();
}

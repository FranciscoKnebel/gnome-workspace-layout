# Workspace Layout

Workspace Layout is a GNOME Shell 45 to 51 extension plus CLI for Fedora/GNOME Wayland.
It captures the current workspace/window arrangement and reapplies named layouts later.

The command name is `workspace-layout`.

## Status

This is an initial implementation for GNOME Shell 45 to 51 on Fedora/GNOME
Wayland. It intentionally targets Wayland by doing window control inside a
GNOME Shell extension instead of using external X11 tools such as `wmctrl` or
`xdotool`.

## Requirements

- GNOME Shell 45 to 51. GNOME Shell 45 is the minimum because extensions use ESM.
- The bundled CLI targets Node.js 22 or newer.
- For development, use Node.js 22.13 or later in the 22 series, or Node.js
  24 or newer, with npm 10 or newer. The locked tools exclude Node.js 23.
- `gdbus`, available on typical GNOME/Fedora installs.
- Linux with `/proc/self/fd` and GIO for reading layout and desktop files.
- GNU Coreutils `/usr/bin/ln`, `/usr/bin/mkdir` and a layout directory on a filesystem that
  supports hard links. The extension uses them to publish completed files
  without overwriting another process's changes.
- `zip`, `unzip`, and `tar` when building release artifacts.

## Install For Development

```bash
npm install
npm run install:local
```

Then restart GNOME Shell or log out/in, and enable the extension:

```bash
gnome-extensions enable workspace-layout@franciscoknebel.com
```

Make sure `~/.local/bin` is in your `PATH`.

To update, run `npm run install:local` from the source checkout. The installer
checks the entire build and all destinations first. If replacing a file fails,
it rolls back changes to the installation. The standalone CLI
does not include the extension build. The CLI, extension and preferences use
absolute `XDG_CONFIG_HOME` and `XDG_DATA_HOME` paths for layouts and application
data. For each unset, empty or relative path they use the corresponding default
under your home directory, as shown below.

## Usage

### Preferences window

Open the preferences window from GNOME Extensions, or run:

```bash
gnome-extensions prefs workspace-layout@franciscoknebel.com
```

The window has three pages:

- **Layouts** shows up to 128 saved layouts at a time. Use Previous and Next to
  browse them. Each entry shows its window and workspace counts, validity,
  missing destinations and file path. Previews show up to eight destinations
  per list and shorten long names. Remap and Apply use the full names.
  Apply, Remap, Edit, Open, and Delete are separate actions. Capture, remap,
  edit, delete and manual refresh return the list to the first page.
- **Capture** reads the current arrangement, previews the windows found, and lets
  you uncheck windows before saving. It does not close, move, or minimize live
  windows. Capture is preview-first: nothing is written until Save layout.
- **Status** shows the D-Bus connection, the layouts folder, the installed JSON
  Schema, the current named workspaces, and monitor geometry.

Capture, Edit and Remap show up to 50 items per page. Previous and Next keep
your changes. Capture starts with all windows checked and saves the selection
across all pages. Long window labels are shortened for display only.

The visual editor opens from the Edit action on a saved layout. The canvas
shows rectangles for windows on the current page and selected monitor. Selecting
a monitor jumps to its first window if none are on the current page. Changing
pages selects the first window on the new page. Drag a rectangle to move it, drag
the handles to resize it, or enter exact percentages in the side panel. The
Position dropdown applies a preset and stores the same preset string used by the
CLI. The Window monitor dropdown moves the selection and the canvas to another
monitor. If the saved monitor is missing, select the window from the list and
choose a connected monitor before editing its position. The editor checks pending
percentages before changing selection, dragging or saving. It preserves custom
values such as `49.5%` even when close to a preset. A drag that leaves the
rectangle on the same pixels keeps its preset, so it will still adapt to other
monitor sizes. Moving a window preserves its exact dimensions. A window that
extends past the monitor edge can move back gradually or slide along that edge
without moving farther out. Resizing one edge keeps the opposite edge at the same
monitor pixel, even on a scaled canvas or when the rectangle extends beyond
the monitor. Windows smaller than the usual 40-pixel minimum can grow gradually
from their saved size.
The editor and Apply round each dimension to at least one pixel while keeping the
original percentages in the file. Rounding keeps rectangles that fit inside
the monitor visible even at the bottom-right corner. Revert restores the
layout as it was when you opened or last reloaded it.

Apply checks the saved file and current destinations when you click it. If
workspaces or monitors are missing, you can cancel or apply the remaining
windows. If the file or the list of destinations changes while you decide,
the extension stops before opening any windows. Click Apply again to review
the new arrangement. Apply reports a missing workspace once, including
the number of skipped windows when several share it. Long workspace names
can be abbreviated in window lists and messages. Matching and saving always
use the full name.

Apply only launches and positions windows created by that apply run. It does not
rearrange windows that are already open, exactly like the CLI.

Apply and Capture show up to six result entries in Preferences, each up to
256 characters. If details are shortened or omitted, the summary shows the
totals. Choose **Copy details** to copy all original messages and errors,
including complete recovery paths. The CLI retains the full result.

When a layout references a workspace that no longer exists, the Layouts page
reports it as missing and offers **Remap**. Remap maps each missing workspace name
to a current workspace and rewrites the layout file in place. If two old names map
to the same current workspace, their windows are merged in their existing order.
Give each current workspace a unique name before remapping. If the available
workspaces change while the dialog is open, reopen Remap and choose again.
Save remap takes you to the first missing choice if a page is incomplete.
The numbers distinguish rows even when shortened names look alike.

If the file has changed since you opened Edit or Remap, saving fails and keeps
the newer file intact. In Edit, choose Cancel to keep working or Reload from
disk to discard your edits and load the current file. For Remap, close the
dialog and reopen it to start from the latest version.

Delete checks that the file still matches the version listed in Layouts.
If another process replaced the file, review the refreshed list and confirm
deletion again. This also protects files with invalid JSON. Edit, Remap and
Delete all require a fresh revision after a file is replaced, even if a copy
has the same contents and modification time.

If another program claims the same name during Edit, Remap or Delete, check
the recovery paths in the error message before retrying. The extension keeps
the other program's file in place. A private directory can hold `original.json`
for the original file and `new.json` for the edit you submitted. Both files
remain available if the other program blocks publication and restoration of
the original. This also covers writes through a file that was already open
when the change started.
If the original changes while being copied, the extension retries once. If
the copy is still unstable, it stays in the private directory. Check any
reported partial copy before using it. Changes made through an open file
after the last check cannot be recovered automatically.

### CLI

Capture the current visible layout:

```bash
workspace-layout setup trabalho
```

Choose which windows to save using the interactive CLI wizard:

```bash
workspace-layout setup trabalho --configure
```

The wizard lists each window's application, title, workspace, monitor, and
minimized/sticky state. Enter window numbers such as `1,3`, or `all`, review the
selection, then confirm with `y`. Enter `edit` at confirmation to revise the
selection, or `cancel` at selection to quit. No live window is closed or changed.

Combine `--configure` with `--include-minimized` to select minimized windows too,
and with `--force` to replace an existing layout after confirmation. Cancellation,
Ctrl+C, EOF before confirmation, or a capture error leaves layout files unchanged.
Empty and invalid selections cannot be saved. The wizard requires an interactive
terminal on both stdin and stdout; omit `--configure` for scripts and pipes.
Without the flag, capture remains non-interactive.

The wizard checks the encoded selection before asking for confirmation.
If it exceeds the 131,071-byte limit for a single CLI argument, select fewer
windows or use Capture in Preferences to save the complete selection.

See [interactive setup](docs/INTERACTIVE_SETUP.md) for the capture/save protocol
and manual validation steps.

Capture minimized windows too:

```bash
workspace-layout setup trabalho --include-minimized
```

Replace an existing layout with a new capture:

```bash
workspace-layout setup trabalho --force
```

Without `--force`, `setup` rejects an existing layout name. `--force` replaces
the layout file completely only after a valid, complete capture; it does not
create a backup or merge its contents.

Apply a layout:

```bash
workspace-layout apply trabalho
```

Check installation and extension connectivity:

```bash
workspace-layout doctor
```

Layouts default to the following path under the user configuration directory.

```text
~/.config/workspace-layout/layouts/<name>.json
```

The installed JSON Schema defaults to the following path under the user data directory.

```text
~/.local/share/workspace-layout/schema/workspace-layout.schema.json
```

A layout file can contain up to 1 MiB (1,048,576 bytes) of UTF-8 JSON. The
extension saves compact JSON when indentation alone would exceed the limit.
Capture can preview up to 32 MiB of compact layout JSON in Preferences. The CLI
accepts responses up to 16 MiB. For a larger capture, select fewer windows
before saving.

Layouts marks oversized files as invalid. Reduce them in a text editor or move
them out of the layouts directory. Validation shows up to 20 messages and
indicates when more errors were omitted.

Save layouts as UTF-8. If Layouts reports a decoding error, reopen the file
with the correct encoding in a text editor and convert it to UTF-8. Apply,
Edit and Remap refuse files with invalid bytes. Delete remains available
after you confirm the listed version.

Use valid Unicode in all strings, including workspace names. JSON escapes
that produce a NUL (`\u0000`) or an unpaired surrogate (such as `\ud800` on its
own) are invalid. This prevents a command from being truncated or a file name
from changing when GNOME reads it. Emoji and the literal character U+FFFD
are supported.

Layout names must fit in 250 UTF-8 bytes so that the file name fits in 255
bytes with `.json`. For example, 62 four-byte emoji followed by `ab` fit.
Adding a 63rd four-byte emoji in place of `ab` exceeds the limit. The CLI and
preferences check the name before starting a capture. Layouts skips directory
entries whose file names GNOME cannot decode. Rename such files to a valid
UTF-8 name that matches the JSON `name` to make them visible.

When editing JSON by hand, keep the `name` field equal to the file name without
`.json`. For example, `trabalho.json` must contain `"name": "trabalho"`. A mismatch
marks the layout invalid and blocks applying or editing it. Only fields defined
by the schema are accepted. Optional `label` and `title` values must be strings
and `minimized` must be a boolean.

Layouts may also define top-level `sticky` windows. A sticky window is launched
once, positioned, and then marked as visible on every GNOME workspace. Use this
for tools that should follow you across workspaces, such as a terminal, chat,
music player, or monitoring window.

`setup` captures existing sticky windows into the top-level `sticky` array. You
can also edit a layout file manually and move any window entry from a workspace
into `sticky`:

```json
{
  "name": "global-tools",
  "sticky": [
    {
      "appId": "org.gnome.Terminal.desktop",
      "command": "gnome-terminal",
      "monitor": 0,
      "position": "right"
    }
  ],
  "workspaces": {}
}
```

Sticky windows use the same entry format as workspace windows: `label`, `appId`,
`command`, `title`, `match`, `monitor`, `position`, `minimized`, and
`timeoutMs`. Optional `label` and `title` must be strings, and `minimized` must
be a boolean. Validation rejects other types before saving through D-Bus.
`apply` creates workspace-specific windows first, then sticky windows. A layout
with only sticky windows is valid when `workspaces` is `{}`.

Set `timeoutMs` to an integer from 1 to 4,294,967,295 to change how long the
extension waits for each new window, in milliseconds. The default is 10,000
milliseconds. For example, `"timeoutMs": 30000` allows 30 seconds.

Capture records the window state first, then reads each application's desktop
entry once per capture. It accepts regular UTF-8 files up to 256 KiB, including
links to regular files. Missing, invalid, oversized or changing entries leave
the app ID available for GNOME Shell to launch directly.

When capturing a window, `setup` prefers the desktop entry's `new-window`
action when one exists. This avoids desktop launchers that only focus an
existing application window. For Flatpak entries without that action, it uses
`flatpak run` from the desktop `Exec=` line, retaining application/profile/PWA
arguments while removing standalone field codes and empty file-forwarding markers.
Unsupported desktop substitutions fall back to the desktop launcher.
Otherwise it records `gtk-launch <desktop-id>` as
the generic fallback. Raw desktop `Exec=` field codes are not copied into
layout commands without sanitization.

The layout format accepts any non-empty launch command, including these captured
commands and manually supplied custom launchers. Omitting `command` requires
`appId`; `match.wmClass` alone is insufficient.

Electron applications without a readable desktop entry retain their `appId` and
`match.wmClass`, but have no generated `command`. Add a real launch command manually
(e.g. `code --new-window`); a window class is never treated as an executable. With
no command, apply attempts `Shell.App.open_new_window` using `appId`. Windows with
neither an app ID nor a usable command continue to be skipped by capture.

## Design Constraints

- `apply` always launches new windows and only positions windows created by the command it just ran.
- Existing windows are not reused, moved, closed, or minimized.
- Window detection is asynchronous: it listens for new-window events before
  launch, retries incomplete metadata, and performs a final scan at timeout
  with a 150 ms grace period for missed signals. Closed candidates are removed
  immediately. Disabling the extension cancels outstanding waits.
- Capture uses configured GNOME workspace names and requires unique names.
  Apply and the preferences window check for an exact name first. For older
  layouts, `Workspace 2` still addresses the second workspace if no workspace
  has that exact name. A duplicate exact match is ambiguous. Rename the
  duplicates before remapping or applying the affected windows.
- Layout names are 1 to 64 Unicode code points and at most 250 UTF-8 bytes. They cannot start or end with whitespace, be `.` or `..`, or contain path separators or control characters.
- Apply skips windows whose workspace or monitor is missing at the start, even
  if the destination becomes available later. If a destination disappears while
  an app starts, its new window stays where the app opened it. Apply reports
  the problem and continues with the remaining entries.
- Sticky windows are applied after workspace-specific windows and use the same entry format.
- Window matching defaults to `appId`/`wmClass`; titles are captured as information but not used by default.
- Captured windows without an application ID or a usable launch command are skipped.
- A command-only entry is matched to the process started by apply. Add `appId` or `match` when the command delegates window creation to another process.
  When a command starts a process, a matching window from that process
  has priority. Apply gives a possible delegated window a short wait
  (400 ms, bounded by the entry timeout). Multiple matching delegates
  prevent placement while the choice remains ambiguous. After a command
  times out, apply ignores the first late window from its process matching
  that request. Windows with identical metadata can still be ambiguous.
  Use specific match fields and avoid starting the same app manually during
  apply. A single unrelated window can still resemble a delegate.
- Position presets are `full`, `left`, `right`, `top`, `bottom`, and `center`.
- Custom positions are stored as monitor-relative percentages. Each dimension
  resolves to at least one pixel. Rounding keeps fitting rectangles on screen.
  Capture moves a partly visible frame's negative offsets to the top or left
  edge and limits each dimension to the monitor size. Valid right and bottom
  overflow is preserved.
- The visual editor changes only layout files. It never repositions live windows and adds no new layout-format fields.

## Development

```bash
npm run check
```

Useful scripts:

- `npm run build`: compile CLI and extension into `bin/` and `dist/`.
- `npm run test`: run pure TypeScript tests.
- `npm run lint` runs Oxlint.
- `npm run format:check` checks formatting with Oxfmt.
- `npm run install:local`: build and install extension, CLI, and schema under the current user.

## License

GPL-3.0-or-later. See `LICENSE`.

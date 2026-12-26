# Glossary

## Workspace Layout

The product and extension. It captures and applies named arrangements of windows
across GNOME workspaces and monitors.

## Layout

A named JSON file stored at `~/.config/workspace-layout/layouts/<name>.json`.
The file can hold up to 1 MiB of UTF-8 JSON. Its strings must contain valid
Unicode without NUL or unpaired surrogates, including after decoding JSON
escapes. It contains workspaces and the windows to create in each workspace.
It can also contain top-level sticky windows that are global to all workspaces.

## Layout Name

The file stem and `name` field of a layout. It must contain 1 to 64 Unicode code
points and fit in 250 UTF-8 bytes, leaving five bytes for `.json`. The name cannot
start or end with whitespace, cannot be `.` or `..`, and cannot contain path
separators or control characters. A saved layout is valid only when the file
stem matches the JSON `name`. This keeps edits bound to the file that was opened.

## Layout Revision

An opaque version combining the Gio file identity (`id::file`), its ETag and a
checksum of its contents. Edit, Remap and Delete send it back to detect both
in-place edits and replacements, even when the timestamp stays the same. The revision travels over
D-Bus and stays out of the layout JSON. The extension also checks the inode
change time during a read. This time is local to the read because moving a
file can change it even when the contents stay the same. The revision is
computed from the original bytes, so a file with invalid UTF-8 can still be
identified for deletion.

## Layout Recovery

A private directory under `layouts/` that can remain after a conflict.
`original.json` holds the isolated file or its recovered contents. After a
publication conflict, `new.json` holds a separate copy of the submitted layout.
During rollback, the extension keeps `original.json` until it verifies that
the restored file and the private copy still refer to the same inode.
The extension reports the paths and any failure to complete recovery.

## Layout Summary

The read-only description of a saved layout used by the preferences window. It
reports window, workspace, monitor and sticky window counts plus validity,
missing workspaces, missing monitors, file path, and modification time.
Each destination list previews up to eight entries. Counts include all entries.
Only the full layout supplies workspace names for remapping. The time and revision
come from the same open file, even if its JSON is invalid. If the file cannot
be read, the summary shows the directory entry's time and has no revision.
When validation stops at the diagnostic limit, the summary
reports the error and omits window and workspace details.

## Visual Editor

The window opened from a layout's Edit action. Its canvas shows the selected
monitor's windows from the current page of up to 50 entries. All pages share a
draft of the layout. The editor changes `position` and `monitor`. Dragging, resizing,
presets, and percentage entries all produce values already supported by the
layout format. A drag with no change in displayed pixels preserves a preset
for use at other resolutions. Partially visible rectangles can move back into
view gradually without extending farther outside the monitor. The editor does
not move live windows.

## Editor Handle

One of the eight drag points shown around the selected rectangle in the visual
editor. Each dragged edge keeps its opposite edge fixed in monitor pixels,
including an edge beyond the monitor. The usual minimum size is 40 pixels
per axis. An already smaller window keeps its original size
as the minimum for that gesture.

## Preferences Window

The libadwaita window installed as `prefs.js` and opened by GNOME Extensions. It
lists layouts, previews and saves captures, remaps missing workspaces, applies
layouts, edits positions, and shows runtime status. Window operations still
happen inside the extension over D-Bus.

## Workspace

A GNOME workspace identified by its configured name. Capture and remapping require
unique names. Capture handles keys such as `constructor` and `__proto__` literally. Apply and
preflight resolve configured names first, then legacy `Workspace N` keys by
one-based index. A duplicate exact match is ambiguous and prevents fallback.

## Monitor Index

The GNOME monitor index used in layout files. Indexes are simple integers such as
`0`, `1`, `2`, and `3`.

## Window Entry

One desired window in a layout. It can include `label`, `appId`, `command`,
`title`, `match`, `monitor`, `position`, `minimized`, and `timeoutMs`. Both `label`
and `title` are strings. The `minimized` flag is a boolean. The optional
`timeoutMs` sets the per-window wait to an integer from 1 to 4,294,967,295
milliseconds, the positive range of the GLib timer. It defaults to 10,000.
Command-only entries are matched by spawned process ID. Entries whose command
delegates window creation should also define `appId` or `match`. A delegated
window matches those fields but belongs to another process. Apply prefers
the launched process, skips ambiguous delegates and excludes processes
that timed out during the same run.

## Sticky Window

A top-level window entry in `sticky`. Sticky windows are launched once and made
visible on every GNOME workspace.

## Position Preset

A semantic placement value: `full`, `left`, `right`, `top`, `bottom`, or `center`.

## Relative Rectangle

For frames spanning displays, capture uses the assigned monitor. Negative
offsets become zero and dimensions larger than that monitor become one.

A custom position expressed relative to the selected monitor, using `x`, `y`,
`width`, and `height` values between `0` and `1`. Width and height must be
positive. Each resolves to at least one pixel on the target monitor. Pixel
rounding keeps a fitting rectangle inside that monitor. A rectangle extending
past an edge keeps at least one pixel visible on each axis.

## Setup

The command that captures the current window arrangement into a layout file.
For each application, it prefers a usable desktop `new-window` action, then a
sanitized `flatpak run` command from the main desktop `Exec` entry, then a
`gtk-launch` fallback when a desktop entry is available. Sanitization removes
standalone desktop field codes and empty forwarding groups. It preserves literal
file arguments, browser profiles and PWA arguments. Unsupported Exec syntax falls back to the desktop launcher.
Capture reads each regular desktop file once per snapshot, up to 256 KiB.
Named pipes and larger files are treated as unreadable.

## Launch Command

The optional, non-empty `command` string on a window entry. The format accepts
custom launchers as well as captured desktop actions, `flatpak run`, and
`gtk-launch`; validation does not restrict the executable. When a desktop entry
cannot be read (for example, an Electron app without a reliable desktop entry),
capture omits `command` and retains `appId` and `match.wmClass`. Users can supply a
command manually; otherwise apply uses `Shell.App.open_new_window` with `appId`.
Every entry needs `command` or `appId`. A window class identifies a window and is
never executed as a command.

With `--configure`, setup opens a CLI wizard to choose which captured windows
to keep in the layout. Selection changes the saved file, not the live windows.

## Capture Preview

A snapshot of eligible windows returned by the extension without saving a file.
Preferences keeps one selection across all pages of the preview. Both the
interactive setup wizard and Preferences filter the original snapshot. The
extension accepts up to 32 MiB of compact layout JSON in a preview, including
the launch command for each window. The saved file still has a 1 MiB limit.

## Apply

The command that launches and positions new windows according to a layout file.
It does not modify existing windows.

## Application Plan

The ordered list of windows to launch or skip, built once before opening any
windows. A missing destination stays skipped for that run. The extension checks
each planned destination before launch and again before positioning the new
window.

## Preflight

The review shown before applying a layout. It reports missing workspaces and
monitors and offers to remap workspaces first or to apply anyway. The extension
checks the file revision, workspace names and monitor indices again before
launching windows from the preferences window.

## Workspace Remap

The operation that maps each missing workspace name referenced by a layout to a
current GNOME workspace and rewrites the layout file in place. Windows from two
source names mapped to the same workspace are merged. Each page shares the same
list of destinations. Choices refer to complete workspace names. The current names must
remain unique and unchanged while the dialog is open.

## Doctor

The command that checks CLI paths, D-Bus connectivity, extension availability,
layout paths, schema paths, monitors, and workspaces.

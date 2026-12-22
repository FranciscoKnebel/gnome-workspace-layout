# Glossary

## Workspace Layout

The product and extension. It captures and applies named arrangements of windows
across GNOME workspaces and monitors.

## Layout

A named JSON file stored at `~/.config/workspace-layout/layouts/<name>.json`.
It contains workspaces and the windows to create in each workspace.
It can also contain top-level sticky windows that are global to all workspaces.

## Layout Name

The file stem and `name` field of a layout. It must be 1 to 64 Unicode scalar values, cannot
start or end with whitespace, cannot be `.` or `..`, and cannot contain path
separators or control characters.

## Workspace

A GNOME workspace identified by its existing display name. The extension reads
the name configured in GNOME and validates that every workspace referenced by a
layout already exists. Layouts captured by older versions may use the fallback
names `Workspace 1`, `Workspace 2`, and so on; those names remain accepted.

## Monitor Index

The GNOME monitor index used in layout files. Indexes are simple integers such as
`0`, `1`, `2`, and `3`.

## Window Entry

One desired window in a layout. It can include `label`, `appId`, `command`,
`title`, `match`, `monitor`, `position`, `minimized`, and `timeoutMs`.
Command-only entries are matched by spawned process ID. Entries whose command
delegates window creation should also define `appId` or `match`.

## Sticky Window

A top-level window entry in `sticky`. Sticky windows are launched once and made
visible on every GNOME workspace.

## Position Preset

A semantic placement value: `full`, `left`, `right`, `top`, `bottom`, or `center`.

## Relative Rectangle

A custom position expressed relative to the selected monitor, using `x`, `y`,
`width`, and `height` values between `0` and `1`.

## Setup

The command that captures the current window arrangement into a layout file.
For each application, it prefers a desktop `new-window` action and otherwise
records a `gtk-launch` fallback.

With `--configure`, setup opens a CLI wizard to choose which captured windows
to keep in the layout. Selection changes the saved file, not the live windows.

## Capture Preview

A snapshot of eligible windows returned by the extension without saving a file.
The interactive setup wizard displays and filters this snapshot; it does not
recapture windows after the user makes a selection.

## Apply

The command that launches and positions new windows according to a layout file.
It does not modify existing windows.

## Doctor

The command that checks CLI paths, D-Bus connectivity, extension availability,
layout paths, schema paths, monitors, and workspaces.

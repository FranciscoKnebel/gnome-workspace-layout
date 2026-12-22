# Interactive Setup

Use the CLI wizard to save a subset of the current windows:

```bash
workspace-layout setup trabalho --configure
workspace-layout setup trabalho --configure --include-minimized --force
```

## Wizard

Before requesting the preview, the CLI checks that the layout name fits in
64 Unicode code points and 250 UTF-8 bytes. The five bytes of `.json` bring
the maximum file name length to 255 bytes.

1. Capture a preview of eligible windows. Minimized windows are excluded unless
   `--include-minimized` is present. Existing names require `--force`.
2. Show numbered windows with application, title, workspace, monitor, and
   minimized/sticky state. Enter numbers separated by commas or spaces, such as
   `1,3`, or enter `all`. Each window is included at most once.
3. Review the selected windows. Enter `edit` to replace the selection, `y` or
   `yes` to save, or any other response to cancel. Only the selected entries are
   saved. Workspaces with no selected windows and an unselected sticky group are
   omitted. Sticky-only selections are supported.

Enter `cancel` at the selection prompt to exit. Ctrl+C or EOF before confirmation
also cancels, including EOF after typing `y` without pressing Enter. Cancellation
exits unsuccessfully without creating or replacing a
layout. Invalid or empty selections show an error and prompt again; they cannot
be saved. A capture error aborts the wizard without saving, even if some windows
could be captured. Forced replacement never saves an incomplete capture.

The CLI accepts responses up to 16 MiB. Use Capture in Preferences for
larger previews. The extension checks for a maximum of 32 MiB of compact
layout JSON before serializing the preview. Repeated launch commands count
once per window. Before confirmation the CLI measures the UTF-8 byte length of the quoted
`gdbus` argument, including JSON and GVariant escaping. If it exceeds 131,071
bytes the wizard asks for a smaller selection. Capture in Preferences sends
the JSON directly over D-Bus and avoids the CLI argument limit. The selected
layout and the final file must each fit within 1 MiB of UTF-8 JSON.

Both stdin and stdout must be interactive terminals. For automation, omit
`--configure` to retain the original non-interactive setup behavior.

The wizard never closes, moves, minimizes, or otherwise changes any live window.
It saves a snapshot: windows opened, closed, or moved while the wizard is running
do not change that preview. Applying the saved layout is a separate operation.
Wizard selections use the same JSON format and validation as regular captures.

## CLI And D-Bus Protocol

The interface is `com.franciscoknebel.WorkspaceLayout` at object path
`/com/franciscoknebel/WorkspaceLayout`, on the session bus with the same bus name.

- `Setup(name: s, includeMinimized: b)` and
  `SetupForce(name: s, includeMinimized: b)` retain their existing signatures
  and non-interactive behavior.
- `PreviewSetup(name: s, includeMinimized: b, force: b)` returns a JSON string
  containing `ok`, `errors`, `messages`, and, when available, `layout`. No file
  is written. The CLI proceeds only with a successful preview containing a layout.
- `SaveSetup(layout: s, force: b)` accepts the selected layout serialized as JSON
  and returns the usual JSON `ok`, `errors`, and `messages`. The extension parses
  and validates the selection, rejects zero selected windows, checks overwrite
  protection again and creates the file exclusively unless forced. A forced
  replacement writes the complete layout atomically.

Preview takes the window snapshot before reading any desktop entries. The
extension resolves each application once per capture. It reads a regular
desktop file asynchronously from a checked descriptor, up to 256 KiB.
Exported desktop links can point to regular files. A named pipe or an
unreadable launcher leaves the command unset, preserving the app ID. Disabling the extension
cancels pending lookups and prevents saving the partial snapshot.

The preview is read-only. Saving takes the same operation gate as setup and
apply. No gate is held while the CLI
waits for input, and abandoning a preview requires no extension-side cleanup.
If a layout appears after preview, saving without `--force` still rejects the
overwrite. With `--force`, confirmation authorizes replacing the file at save
time, without a backup or merge.

The preferences window uses seven additional methods. Reinstall the extension
and restart GNOME Shell before opening the new preferences window. The client
now requests status and each layout page separately instead of calling
`GetOverview`. Older clients cannot supply the revision required for deletion.

- `ListLayouts()` returns `layouts`, an array of layout summaries with counts,
  validity, missing workspaces and monitors, file path, modification time and
  a file revision. Readable files include a revision even for invalid JSON
  or malformed UTF-8. The extension rejects invalid encoding during reads,
  edits, remapping and application, before any field can be rewritten.
  Delete is unavailable if the file could not be read. Files larger than
  1 MiB have an error and no revision. Validation reports up to 20 messages
  of at most 256 characters each, including a notice if it stopped early.
  It reads the current workspace names and monitor indexes in the same call.
  The extension reads files asynchronously in batches and cancels pending
  listings when disabled. Only the first 128 files are opened. Each destination
  array previews up to eight items with long workspace names abbreviated.
  `workspaceCount`, `monitorCount`, `missingWorkspaceCount` and
  `missingMonitorCount` include targets beyond the previews.
- `ListLayoutsAfter(after: s)` reads the next page. Both list methods return
  `kind: "ListLayouts"` and `nextAfter`, the exact last file stem if there are
  more entries or `null` at the end. Pass the cursor unchanged. The extension
  orders filenames again on each request. Refresh to see files added before
  the current cursor.
- `ReadLayout(name: s)` returns the validated `layout` and its file `revision`.
  It includes full workspace names. The layout name must match the requested file stem.
- `UpdateLayout(name: s, layout: s, revision: s, expectedWorkspaces: as)`
  checks the edited JSON, name and revision from `ReadLayout` before replacing
  the file. Edit sends an empty array. Remap sends the ordered workspace names
  shown in the dialog. The extension verifies that the names are still unique
  and unchanged before writing. Remap also supports workspaces without windows.
  The minimum selection requirement applies only to capture.
- `ApplyChecked(name: s, revision: s, workspaces: as, monitors: au)` checks the
  file revision, workspace names and monitor indices against the preflight
  before launching any windows. The CLI continues to call `Apply(name: s)`.
- `DeleteLayout(name: s, revision: s)` removes a regular file after checking the
  revision from `ListLayouts`. A stale confirmation leaves the file in place.
- `GetStatus()` returns `status` with monitors, workspaces, the active workspace
  index, the layouts directory, and the schema path.

Reads for the list, editor and Apply open a nonblocking file descriptor
without following symbolic links. The extension checks the descriptor against
the requested regular file and reads from that same descriptor. Disabling
the extension cancels pending reads and window waits. Apply waits for each
new window in order while read-only D-Bus requests remain available.
Apply checks the application before installing the wait and yields to GLib
after at most 32 entries, even when each attempt fails immediately. Before
placement, it confirms the new window is still managed, ready and matches
the launch. If it closed, the wait continues within the original timeout.

Preferences limits Apply and Capture results to six entries of up to 256
characters each. Errors have priority, with one slot reserved for messages
when both are present. The summary gives totals and the number of omitted
entries. Copy details assembles the full text only when clicked. This display
limit does not change the D-Bus response.

Each revision includes the file identity, ETag and a digest of its bytes.
A different file at the same path requires a new confirmation even if its
contents and modification time match. Clients must pass the revision back
unchanged.

The extension allows concurrent file reads. A write waits for earlier reads
and listings to finish. Later reads, listings and capture previews wait until
the write finishes or rolls back. An external program reading the directory
directly can briefly see a missing path while the original is isolated.

The extension prepares new layouts in a private directory and publishes each
completed file using an exclusive hard link. For updates and deletions it
moves the original into that directory and checks its revision again.
If another process replaced the file before the move, its version is restored.
Restoration also uses exclusive creation.

The extension keeps the original descriptor open while removing its private
name. It records fresh metadata after removal because unlinking the file
changes its inode change time. It then reads the bytes through that descriptor
and checks that the public path still contains the submitted file (or is
absent for Delete). The extension compares the descriptor's size, ETag and
change time after reading and again after checking the public path. On a
conflict it tries to recover the original from the open descriptor.
A competing program can still modify files after the final check.

Inspect any paths reported in the error message. The recovery directory
`.workspace-layout-*/` can contain `original.json` and, after a publication
conflict, an independent copy of the submitted layout in `new.json`. This
includes a concurrent creation that blocks both the new link and the attempt
to restore the original. If an I/O
error interrupted recovery, verify the contents before restoring any file.
After an interrupted operation, check these directories before recreating a
missing layout.

Both listing methods, `ReadLayout`, and `GetStatus` are read-only and remain available
while another operation runs. The preferences window requests the list and
status concurrently and ignores late responses after the window closes.
`ApplyChecked`, `UpdateLayout`, `DeleteLayout` and `SaveSetup` use the operation gate.
Layout names are validated before any file path is built, so a name cannot
escape the layouts directory.

An older running extension may lack these new methods. Reinstall and log out/in
before using the wizard; the CLI reports this mismatch instead of saving through
the legacy non-interactive path. The preferences window reports the same mismatch
when a method is missing.

## Manual GNOME Validation

After `npm run install:local`, log out/in and enable the extension. Then:

1. Open two windows from the same app and another app on a different workspace
   or monitor. Make one window sticky and minimize another if available.
2. Run setup with `--configure` and a new name. Check that the metadata lets you
   distinguish the windows and that minimized windows are excluded by default.
3. Select a subset, revise it with `edit`, and confirm. Inspect
   `~/.config/workspace-layout/layouts/<name>.json` for only the selected windows.
   Confirm all live windows stayed unchanged.
4. Repeat with `--include-minimized`, including a sticky-only selection, and
   check the saved state and grouping.
5. Repeat with an existing name: without `--force`, expect rejection. With
   `--force`, cancel at each prompt and check that the original file is unchanged;
   only a confirmed valid selection may replace it.
6. Test empty/out-of-range input, Ctrl+C, and Ctrl+D at the prompts. Confirm no
   unexpected file writes. While a wizard waits, run `workspace-layout doctor`
   and a second setup with another new name to confirm input does not block the
   extension operation gate.
7. Try redirecting stdin or stdout. Expect an interactive-terminal error before
   any capture or save. Check the GNOME journal for extension errors.

## Manual Preferences Validation

Open the preferences window with:

```bash
gnome-extensions prefs workspace-layout@franciscoknebel.com
```

Then:

1. Check that Layouts lists every file in the layouts folder, including invalid
   JSON, and that counts, paths, and modification times match the files.
2. Capture a layout from the Capture page, uncheck one window, save it, and
   confirm the file contains only the checked entries. Confirm live windows did
   not change.
3. Rename a workspace in GNOME Settings, refresh Status, and confirm the layout
   reports the old name as missing. Use Remap to choose a current workspace and
   confirm the file is rewritten in place.
4. Open Edit on a layout. Drag a rectangle, resize it with the handles, apply a
   preset, and enter exact percentages. Save and inspect the layout file to
   confirm only `position` and `monitor` changed. Revert and confirm the file is
   unchanged until Save.
5. Apply a layout and confirm new windows are placed on the mapped workspaces and
   monitors. Confirm windows that were already open were not moved or closed.
6. Try Apply on a layout with a missing monitor, then cancel and apply anyway.
   Confirm the result dialog reports which windows could not be placed.
   Reconnect a missing monitor while the first app starts and confirm that
   windows skipped in the preflight stay skipped for this run.
7. Delete a layout and confirm only that file is removed. Open a layout file and
   the layouts folder from the preferences window.
8. Disable the extension and refresh. Confirm the window reports that Workspace
   Layout is not running instead of crashing or writing files.
9. Enter a width of `49.5` on a left-aligned window, select another window
   and save. Verify the width is `0.495` in the file. Try invalid input and
   confirm selection changes and saving are blocked until the input is fixed.
10. With Edit or Remap open, change the layout file in another editor. Confirm
    that saving detects the conflict and preserves the newer file. Check that
    Cancel keeps the pending edits and Reload from disk loads the newer layout
    in Edit.
11. In Edit, Capture and Remap, try a layout or preview with more than 50
    entries. Change an item, visit the next page and go back. Verify the
    original choice remains and Save includes changes from both pages.
    Check that Save remap opens the page of the first unanswered item.

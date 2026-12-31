# Contributing

Thanks for helping improve Workspace Layout.

## Development Requirements

- GNOME Shell 45 to 51 for manual extension testing.
- Node.js 22.13 or later in the 22 series, or Node.js 24 or newer. Use `.nvmrc` for the preferred version.
- npm 10 or newer.
- `zip`, `unzip`, and `tar` for `npm run package:release`.

Install dependencies:

```bash
npm ci
```

Run the full local check before opening a PR:

```bash
npm run check
```

This runs typechecking, linting, formatting checks, tooling checks, tests, and the build.

For faster feedback, use the layered commands:

```bash
npm run check:fast      # typecheck, lint, format and tooling checks
npm run test            # Vitest
npm run test:coverage   # Vitest with text, lcov and cobertura reports
npm run lint:fix        # apply oxlint fixes
npm run format          # apply oxfmt formatting
npm run check:all       # check, coverage and release packaging
```

Lint uses `oxlint` and formatting uses `oxfmt`, configured in `.oxlintrc.json` and `.oxfmtrc.json`. CI runs static checks once, unit tests on Node 22, 24 and 26, then validates the release package. The coverage report is uploaded for Node 26.

## Local Testing

On a graphical session with GJS, GTK 4, libadwaita and `dbus-run-session`,
run the optional integration tests with `npm run test:gjs`. These use a
temporary configuration directory and private session bus to exercise editor
widgets, file conflicts, asynchronous listing and cancellation. They do not
require an installed extension.

Build and install the extension, CLI, and schema for the current user:

```bash
npm run install:local
```

Then restart GNOME Shell or log out/in, enable the extension, and verify D-Bus connectivity:

```bash
gnome-extensions enable workspace-layout@franciscoknebel.com
workspace-layout doctor
```

For the optional setup wizard, follow the
[interactive setup manual checks](docs/INTERACTIVE_SETUP.md#manual-gnome-validation).

## Project Layout

- `src/extension/`: GNOME Shell extension code. This is the only layer that should manipulate GNOME windows through Shell APIs.
- `src/extension/prefs/`: GTK4/libadwaita preferences UI. This is the only layer that should use GNOME preferences APIs.
- `src/cli/`: Node.js CLI that calls the extension over D-Bus and handles installation.
- `src/shared/`: pure TypeScript code shared by the CLI, extension, and preferences UI.
- `schema/`: JSON Schema for layout files.
- `test/`: Vitest tests for pure behavior.
- `docs/`: architecture decisions and domain vocabulary.

## Design Rules

- Keep Wayland window control inside the GNOME Shell extension.
- Keep the CLI scriptable and suitable for custom keyboard shortcuts.
- `apply` must create new windows and must not move, close, reuse, or minimize pre-existing windows.
- Layout files are one JSON file per layout under `~/.config/workspace-layout/layouts/`.
- Workspaces are matched by existing GNOME workspace names.
- Monitors are referenced by GNOME monitor index.
- Prefer pure functions in `src/shared/` for behavior that can be tested without GNOME Shell.

## Pull Requests

- Keep changes focused.
- Update docs when behavior or layout schema changes.
- Add or update tests for pure logic changes.
- Run `npm run check` before requesting review.
- Commit `package-lock.json` when dependencies change.

## License

By contributing, you agree that your contributions are licensed under GPL-3.0-or-later.

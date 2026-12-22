import { describe, expect, it } from 'vitest';
import { buildLaunchCommand } from '../src/shared/launch-command.js';

describe('captured launch command', () => {
  it('prefers a native new-window desktop action', () => {
    expect(
      buildLaunchCommand({
        appId: 'org.gnome.Ptyxis.desktop',
        desktopFile: `[Desktop Entry]
Exec=ptyxis
Actions=new-window;

[Desktop Action new-window]
Exec=ptyxis --new-window
`,
      }),
    ).toBe('ptyxis --new-window');
  });

  it('preserves a Flatpak new-window action', () => {
    expect(
      buildLaunchCommand({
        appId: 'com.google.Chrome.desktop',
        desktopFile: `[Desktop Entry]
Exec=/usr/bin/flatpak run --file-forwarding com.google.Chrome @@u %U @@
Actions=new-window;

[Desktop Action new-window]
Exec=/usr/bin/flatpak run --command=/app/bin/chrome com.google.Chrome
`,
      }),
    ).toBe('/usr/bin/flatpak run --command=/app/bin/chrome com.google.Chrome');
  });

  it('removes desktop field codes from an Electron new-window action', () => {
    expect(
      buildLaunchCommand({
        appId: 'antigravity-ide.desktop',
        desktopFile: `[Desktop Entry]
Exec=/usr/local/bin/antigravity-ide %F
Actions=new-window;

[Desktop Action new-window]
Exec=/usr/local/bin/antigravity-ide --new-window %F %%
`,
      }),
    ).toBe('/usr/local/bin/antigravity-ide --new-window %');
  });

  it('falls back to gtk-launch when no new-window action exists', () => {
    expect(
      buildLaunchCommand({
        appId: 'ai.opencode.desktop.desktop',
        desktopFile: `[Desktop Entry]
Exec=/opt/OpenCode/ai.opencode.desktop %U
`,
      }),
    ).toBe("gtk-launch 'ai.opencode.desktop'");
  });

  it('quotes unusual desktop IDs', () => {
    expect(buildLaunchCommand({ appId: "author's app.desktop" })).toBe(
      "gtk-launch 'author'\\''s app'",
    );
  });

  it('does not treat a window class as an executable', () => {
    expect(buildLaunchCommand({})).toBeUndefined();
  });

  it('ignores an action not announced by the desktop entry', () => {
    expect(
      buildLaunchCommand({
        appId: 'org.example.App.desktop',
        desktopFile: `[Desktop Entry]
Exec=example

[Desktop Action new-window]
Exec=example --new-window
`,
      }),
    ).toBe("gtk-launch 'org.example.App'");
  });

  it('falls back when desktop escaping requires interpretation', () => {
    expect(
      buildLaunchCommand({
        appId: 'org.example.App.desktop',
        desktopFile: `[Desktop Entry]
Actions=new-window;

[Desktop Action new-window]
Exec=example --name=two\\swords
`,
      }),
    ).toBe("gtk-launch 'org.example.App'");
  });

  it('falls back for attached field codes or unclosed quotes', () => {
    const desktopFile = (exec: string) => `[Desktop Entry]
Actions=new-window;

[Desktop Action new-window]
Exec=${exec}
`;

    expect(
      buildLaunchCommand({
        appId: 'org.example.App.desktop',
        desktopFile: desktopFile('example --file=%F'),
      }),
    ).toBe("gtk-launch 'org.example.App'");
    expect(
      buildLaunchCommand({
        appId: 'org.example.App.desktop',
        desktopFile: desktopFile("example 'unclosed"),
      }),
    ).toBe("gtk-launch 'org.example.App'");
  });

  it('falls back for field codes that require expansion', () => {
    expect(
      buildLaunchCommand({
        appId: 'org.example.App.desktop',
        desktopFile: `[Desktop Entry]
Actions=new-window;

[Desktop Action new-window]
Exec=example --name %c
`,
      }),
    ).toBe("gtk-launch 'org.example.App'");
  });
});

it('generates Flatpak commands without new-window actions and strips forwarding placeholders', () => {
  expect(
    buildLaunchCommand({
      appId: 'com.google.Chrome.desktop',
      desktopFile:
        '[Desktop Entry]\nExec=/usr/bin/flatpak run --branch=stable --arch=x86_64 --command=/app/bin/chrome --file-forwarding com.google.Chrome --profile-directory="Profile 1" @@u %U @@',
    }),
  ).toBe(
    '/usr/bin/flatpak run --branch=stable --arch=x86_64 --command=/app/bin/chrome com.google.Chrome --profile-directory="Profile 1"',
  );
});

it('preserves sandboxed browser PWA arguments', () => {
  expect(
    buildLaunchCommand({
      appId: 'pwa.desktop',
      execLine:
        'flatpak run com.google.Chrome --profile-directory=Default --app-id=abc %U',
    }),
  ).toBe(
    'flatpak run com.google.Chrome --profile-directory=Default --app-id=abc',
  );
});

it('leaves commands absent for unavailable Electron desktop entries', () => {
  expect(
    buildLaunchCommand({
      appId: 'electron.desktop',
      desktopFileAvailable: false,
    }),
  ).toBeUndefined();
});

it.each([
  'flatpak run org.gimp.GIMP --name=%c',
  'flatpak run org.gimp.GIMP "unterminated',
  'flatpak run org.gimp.GIMP --file=%F',
])('falls back for unsupported Flatpak Exec syntax: %s', (execLine) => {
  expect(buildLaunchCommand({ appId: 'org.gimp.GIMP.desktop', execLine })).toBe(
    "gtk-launch 'org.gimp.GIMP'",
  );
});

it('preserves marker-like text inside quoted arguments', () => {
  expect(
    buildLaunchCommand({
      execLine: 'flatpak run app --profile="My @@ profile" %U',
    }),
  ).toBe('flatpak run app --profile="My @@ profile"');
});

it('keeps file forwarding when the group contains a literal path', () => {
  expect(
    buildLaunchCommand({
      execLine:
        'flatpak run --file-forwarding org.gnome.TextEditor @@ /home/user/private/notes.txt @@',
    }),
  ).toBe(
    'flatpak run --file-forwarding org.gnome.TextEditor @@ /home/user/private/notes.txt @@',
  );
});

it('drops file forwarding when the group only has field codes', () => {
  expect(
    buildLaunchCommand({
      execLine: 'flatpak run --file-forwarding org.gnome.TextEditor @@ %f @@',
    }),
  ).toBe('flatpak run org.gnome.TextEditor');
});

it('discards groups containing only directory codes', () => {
  expect(
    buildLaunchCommand({
      execLine: 'flatpak run --file-forwarding app @@ %D @@ @@u %U @@',
    }),
  ).toBe('flatpak run app');
});

it('retains literal forwarding and escaped percentages in mixed groups', () => {
  expect(
    buildLaunchCommand({
      execLine:
        'flatpak run --file-forwarding app @@ %D @@ @@ "/a  b/50%%" %F @@',
    }),
  ).toBe('flatpak run --file-forwarding app @@ "/a  b/50%" @@');
});

it.each(['example', 'flatpak run app'])(
  'delegates quoted field codes in %s to the desktop launcher',
  (command) => {
    const exec = command + ' --profile="Work %U Test"';
    expect(
      buildLaunchCommand({
        appId: 'org.example.App.desktop',
        desktopFile:
          '[Desktop Entry]\nActions=new-window;\n[Desktop Action new-window]\nExec=' +
          exec,
      }),
    ).toBe("gtk-launch 'org.example.App'");
  },
);

it('preserves quoted forwarding markers around literal paths', () => {
  const execLine =
    'flatpak run --file-forwarding app "@@" "/path/My Notes.txt" "@@"';
  expect(buildLaunchCommand({ execLine })).toBe(execLine);
});

it('preserves application arguments that resemble launcher options', () => {
  const execLine = 'flatpak run app -- --file-forwarding';
  expect(buildLaunchCommand({ execLine })).toBe(execLine);
});

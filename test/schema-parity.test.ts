import { findWorkspaceIndex } from '../src/shared/workspace-names.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
  parseLayoutDocument,
  validateLayout,
  validateLayoutName,
} from '../src/shared/layout.js';
import type { LayoutFile, LayoutWindow } from '../src/shared/layout.js';
import { buildLaunchCommand } from '../src/shared/launch-command.js';
import { selectCapturedWindows } from '../src/shared/layout-transform.js';

const schema = JSON.parse(
  readFileSync(resolve('schema/workspace-layout.schema.json'), 'utf8'),
) as object;

const ajv = new Ajv2020({ allErrors: true });
const validateSchema = ajv.compile(schema);

const singleWindow = {
  windows: [{ command: 'gnome-terminal', monitor: 0, position: 'left' }],
};

const prototypeLikeWorkspaces = Object.fromEntries(
  ['__proto__', 'constructor', 'toString'].map((name) => [name, singleWindow]),
);

const cases: Array<{ name: string; layout: unknown; valid: boolean }> = [
  {
    name: 'invalid window list even when diagnostics are truncated',
    layout: {
      name: 'broken',
      workspaces: { Dev: { windows: Array(25).fill(null) } },
    },
    valid: false,
  },
  {
    name: 'minimal command layout',
    valid: true,
    layout: {
      name: 'trabalho',
      workspaces: {
        Dev: {
          windows: [
            {
              command: 'gnome-terminal',
              monitor: 0,
              position: 'left',
            },
          ],
        },
      },
    },
  },
  {
    name: 'minimal app id layout',
    valid: true,
    layout: {
      name: 'trabalho',
      workspaces: {
        Dev: {
          windows: [
            {
              appId: 'org.gnome.Terminal.desktop',
              monitor: 0,
              position: 'full',
            },
          ],
        },
      },
    },
  },
  {
    name: 'positive subpixel dimensions remain valid',
    valid: true,
    layout: {
      name: 'tiny',
      workspaces: {
        Dev: {
          windows: [
            {
              command: 'editor',
              monitor: 0,
              position: { x: 0.9999, y: 0.9999, width: 0.0001, height: 0.0001 },
            },
          ],
        },
      },
    },
  },
  {
    name: 'configured and legacy workspace keys',
    valid: true,
    layout: {
      name: 'trabalho',
      workspaces: {
        Principal: singleWindow,
        'Workspace 2': singleWindow,
      },
    },
  },
  {
    name: 'prototype-like workspace keys',
    valid: true,
    layout: {
      name: 'trabalho',
      workspaces: prototypeLikeWorkspaces,
    },
  },
  {
    name: 'custom relative rectangle',
    valid: true,
    layout: {
      name: 'trabalho',
      workspaces: {
        Dev: {
          windows: [
            {
              command: 'firefox',
              monitor: 1,
              position: { x: 0, y: 0.1, width: 0.5, height: 0.8 },
            },
          ],
        },
      },
    },
  },
  {
    name: 'sticky windows only',
    valid: true,
    layout: {
      name: 'global-tools',
      sticky: [
        {
          command: 'gnome-terminal',
          monitor: 0,
          position: 'right',
        },
      ],
      workspaces: {},
    },
  },
  {
    name: 'empty layout',
    valid: false,
    layout: {
      name: 'empty',
      workspaces: {},
    },
  },
  {
    name: 'invalid sticky window',
    valid: false,
    layout: {
      name: 'broken',
      sticky: [{ monitor: 0, position: 'left' }],
      workspaces: {},
    },
  },
  {
    name: 'empty command match',
    valid: false,
    layout: {
      name: 'broken',
      workspaces: {
        Dev: {
          windows: [
            {
              command: 'custom-command',
              match: {},
              monitor: 0,
              position: 'left',
            },
          ],
        },
      },
    },
  },
  {
    name: 'empty command',
    valid: false,
    layout: {
      name: 'broken',
      workspaces: {
        Dev: { windows: [{ command: '', monitor: 0, position: 'left' }] },
      },
    },
  },
  {
    name: 'zero width relative rectangle',
    valid: false,
    layout: {
      name: 'broken',
      workspaces: {
        Dev: {
          windows: [
            {
              command: 'firefox',
              monitor: 0,
              position: { x: 0, y: 0, width: 0, height: 1 },
            },
          ],
        },
      },
    },
  },
  {
    name: 'name with a path separator',
    valid: false,
    layout: {
      name: '../escape',
      workspaces: {
        Dev: {
          windows: [
            { command: 'gnome-terminal', monitor: 0, position: 'left' },
          ],
        },
      },
    },
  },
  {
    name: 'name with surrounding whitespace',
    valid: false,
    layout: {
      name: ' trabalho',
      workspaces: {
        Dev: {
          windows: [
            { command: 'gnome-terminal', monitor: 0, position: 'left' },
          ],
        },
      },
    },
  },
];

describe('layout schema parity', () => {
  it('accepts wizard selections in the existing format, including sticky-only layouts', () => {
    const capture: LayoutFile = {
      name: 'selected',
      workspaces: {
        Code: {
          windows: [
            {
              appId: 'terminal.desktop',
              monitor: 0,
              position: 'left',
              minimized: true,
            },
          ],
        },
      },
      sticky: [{ appId: 'chat.desktop', monitor: 1, position: 'right' }],
    };

    for (const indices of [[0], [1], [0, 1]]) {
      const selected = selectCapturedWindows(capture, indices);
      expect(validateSchema(selected)).toBe(true);
      expect(validateLayout(selected).errors).toEqual([]);
    }
  });

  it.each(cases)('$name', ({ layout, valid }) => {
    const schemaResult = validateSchema(layout);
    const runtimeResult = validateLayout(layout).errors.length === 0;

    expect(schemaResult).toBe(valid);
    expect(runtimeResult).toBe(valid);
  });

  it('keeps layout name rules identical between schema and runtime', () => {
    const names = [
      'trabalho',
      'meu layout',
      'dev.dias',
      'a_b-c',
      'ação',
      'dev\u2028test',
      'a'.repeat(64),
      'a'.repeat(65),
      ' trabalho',
      'trabalho ',
      ' ',
      '.',
      '..',
      '../escape',
      'a/b',
      'b/a',
      '/a',
      'a/',
      '/',
      'a\\b',
      '\\a',
      'a\\',
      '\\',
      'a\u0001',
      '\u0001a',
      'a\u0000b',
      'a\u007fb',
    ];

    for (const name of names) {
      const layout = {
        name,
        workspaces: {
          Dev: {
            windows: [
              { command: 'gnome-terminal', monitor: 0, position: 'left' },
            ],
          },
        },
      };

      expect(
        validateSchema(layout),
        `schema should agree on ${JSON.stringify(name)}`,
      ).toBe(validateLayoutName(name).length === 0);
    }
  });

  it('enforces the filename byte budget for every mix near the limit', () => {
    // At most six bytes need to be saved compared with 64 four-byte symbols.
    for (const length of [62, 63, 64]) {
      for (let ascii = 0; ascii <= 2; ascii++) {
        for (let latin = 0; latin <= 3; latin++) {
          for (let cjk = 0; cjk <= 6; cjk++) {
            const name =
              'a'.repeat(ascii) +
              'é'.repeat(latin) +
              '界'.repeat(cjk) +
              '🪟'.repeat(length - ascii - latin - cjk);
            const valid = Buffer.byteLength(name + '.json') <= 255;
            for (const candidate of [name, [...name].toReversed().join('')]) {
              const layout = {
                name: candidate,
                workspaces: { Dev: { windows: [] } },
              };
              expect(validateSchema(layout), candidate).toBe(valid);
              expect(
                validateLayout(layout).errors.length === 0,
                candidate,
              ).toBe(valid);
            }
          }
        }
      }
    }
  });

  it.each([
    ['\u0000', false],
    ['\ud800', false],
    ['\udfff', false],
    ['\ud800X\udfff', false],
    ['\ud83e\ude9f', true],
    ['\ufffd', true],
  ] as const)(
    'agrees on Unicode in layout strings for %j',
    (fragment, valid) => {
      const text = 'before' + fragment + 'after';
      const entry = { command: 'editor', monitor: 0, position: 'left' };
      const layout = {
        name: 'sample',
        workspaces: { Dev: { windows: [entry] } },
      };
      const withSticky = (window: object) => ({ ...layout, sticky: [window] });
      const texts = [
        { ...layout, name: text },
        { ...layout, $schema: text },
        { ...layout, workspaces: { [text]: { windows: [entry] } } },
        ...['appId', 'command', 'label', 'title'].map((field) =>
          withSticky({ ...entry, [field]: text }),
        ),
        ...['appId', 'wmClass', 'title'].map((field) =>
          withSticky({ ...entry, match: { [field]: text } }),
        ),
      ];
      for (const input of texts) {
        const serialized = JSON.stringify(input);
        const parsed = parseLayoutDocument(
          new TextEncoder().encode(serialized),
        );
        expect(validateLayout(parsed).errors.length === 0, serialized).toBe(
          valid,
        );
        expect(validateSchema(parsed), serialized).toBe(valid);
      }
    },
  );

  it.each([
    [-1, false],
    [0, false],
    [1, true],
    [1.5, false],
    [4_294_967_295, true],
    [4_294_967_296, false],
  ] as const)(
    'agrees with the GLib timer range for timeoutMs %s',
    (timeoutMs, valid) => {
      const entry = {
        appId: 'editor.desktop',
        monitor: 0,
        position: 'right',
        timeoutMs,
      };
      for (const layout of [
        { name: 'sample', workspaces: { Dev: { windows: [entry] } } },
        { name: 'sample', workspaces: {}, sticky: [entry] },
      ]) {
        expect(validateLayout(layout).errors.length === 0).toBe(valid);
        expect(validateSchema(layout)).toBe(valid);
      }
    },
  );

  it('preserves valid Unicode before schema and runtime validation and rejects malformed UTF-8 before either', () => {
    const layout = {
      name: 'Sample',
      workspaces: {
        '🪟': {
          windows: [
            {
              command: 'editor',
              monitor: 0,
              position: 'left',
              title: 'café \uFFFD',
            },
          ],
        },
      },
    };
    const bytes = new TextEncoder().encode(JSON.stringify(layout));
    const parsed = parseLayoutDocument(bytes);
    expect(parsed).toEqual(layout);
    expect(validateSchema(parsed)).toBe(true);
    expect(validateLayout(parsed).errors).toEqual([]);
    bytes[bytes.indexOf(0xf0)] = 0xff;
    expect(() => parseLayoutDocument(bytes)).toThrow('UTF-8');
  });

  it('rejects invalid optional window fields in schema and runtime', () => {
    for (const extra of [
      { label: 123 },
      { title: 42 },
      { title: true },
      { minimized: 'yes' },
      { command: '  ' },
      { appId: '\t' },
      { unknown: true },
      { position: { x: 0, y: 0, width: 1, height: 1, extra: 0 } },
    ]) {
      const layout = {
        name: 'selected',
        workspaces: {
          Dev: {
            windows: [
              {
                command: 'gnome-terminal',
                monitor: 0,
                position: 'left',
                ...extra,
              },
            ],
          },
        },
      };

      const context = JSON.stringify(extra);
      expect(validateSchema(layout), context).toBe(false);
      expect(validateLayout(layout).errors, context).not.toEqual([]);
    }
  });

  it.each([
    { $schema: false },
    { extra: 1 },
    { workspaces: { '  ': { windows: [] } } },
    { workspaces: { Dev: { windows: [], extra: 'a' } } },
  ])('rejects invalid file or workspace fields %j', (overrides) => {
    const layout = {
      name: 'selected',
      workspaces: { Dev: { windows: [] } },
      ...overrides,
    };
    expect(validateSchema(layout)).toBe(false);
    expect(validateLayout(layout).errors).not.toEqual([]);
  });

  it('accepts valid optional window fields in schema and runtime', () => {
    const layout = {
      name: 'selected',
      workspaces: {
        Dev: {
          windows: [
            {
              command: 'gnome-terminal',
              monitor: 0,
              position: 'left',
              label: '',
              title: '',
              minimized: true,
            },
          ],
        },
      },
    };

    expect(validateSchema(layout)).toBe(true);
    expect(validateLayout(layout).errors).toEqual([]);
  });

  it('keeps prototype-like workspace names valid after a JSON round trip', () => {
    for (const name of ['constructor', '__proto__', 'toString']) {
      const layout = JSON.parse(
        JSON.stringify({
          name: 'selected',
          workspaces: {
            [name]: {
              windows: [
                { command: 'gnome-terminal', monitor: 0, position: 'left' },
              ],
            },
          },
        }),
      );

      expect(Object.hasOwn(layout.workspaces, name)).toBe(true);
      expect(validateSchema(layout)).toBe(true);
      expect(validateLayout(layout).errors).toEqual([]);
    }
  });
});

describe('captured launch contract schema parity', () => {
  const launchCases = [
    {
      name: 'desktop new-window action',
      metadata: {
        appId: 'org.gnome.Ptyxis.desktop',
        desktopFile:
          '[Desktop Entry]\nActions=new-window;\n[Desktop Action new-window]\nExec=ptyxis --new-window',
      },
      command: 'ptyxis --new-window',
    },
    {
      name: 'Flatpak browser profile and PWA without an action',
      metadata: {
        appId: 'com.google.Chrome.desktop',
        desktopFile:
          '[Desktop Entry]\nExec=flatpak run --file-forwarding com.google.Chrome --profile-directory="Profile 1" --app-id=abc @@u %U @@',
      },
      command:
        'flatpak run com.google.Chrome --profile-directory="Profile 1" --app-id=abc',
    },
    {
      name: 'native desktop fallback',
      metadata: {
        appId: 'org.example.App.desktop',
        desktopFile: '[Desktop Entry]\nExec=example %U',
      },
      command: "gtk-launch 'org.example.App'",
    },
    {
      name: 'unsupported Flatpak syntax falls back',
      metadata: {
        appId: 'org.example.App.desktop',
        execLine: 'flatpak run org.example.App --name=%c',
      },
      command: "gtk-launch 'org.example.App'",
    },
    {
      name: 'Electron without a readable desktop entry',
      metadata: {
        appId: 'electron.desktop',
        desktopFileAvailable: false,
      },
      command: undefined,
    },
  ];

  for (const group of ['workspace', 'sticky'] as const) {
    const layoutFor = (window: unknown) => ({
      name: 'capture-contract',
      workspaces: group === 'workspace' ? { Dev: { windows: [window] } } : {},
      ...(group === 'sticky' ? { sticky: [window] } : {}),
    });

    it.each(launchCases)(
      `${group}: $name survives JSON persistence`,
      (entry) => {
        const command = buildLaunchCommand(entry.metadata);
        expect(command).toBe(entry.command);
        const window: LayoutWindow = {
          appId: entry.metadata.appId,
          ...(command !== undefined ? { command } : {}),
          match: { wmClass: 'captured-window' },
          monitor: 0,
          position: 'left',
        };
        expect(Object.hasOwn(window, 'command')).toBe(command !== undefined);
        const layout: unknown = JSON.parse(JSON.stringify(layoutFor(window)));
        expect(validateSchema(layout)).toBe(true);
        expect(validateLayout(layout).errors).toEqual([]);
      },
    );

    it(`${group}: accepts a custom command without appId`, () => {
      const layout = layoutFor({
        command: 'custom-launcher --new-window',
        monitor: 0,
        position: 'left',
      });
      expect(validateSchema(layout)).toBe(true);
      expect(validateLayout(layout).errors).toEqual([]);
    });

    it.each(['', '   ', 123, null, []])(
      `${group}: rejects invalid command %j even with appId`,
      (command) => {
        const layout = layoutFor({
          appId: 'org.example.App.desktop',
          command,
          monitor: 0,
          position: 'left',
        });
        expect(validateSchema(layout)).toBe(false);
        expect(validateLayout(layout).errors.length).toBeGreaterThan(0);
      },
    );

    it(`${group}: rejects wmClass without a launch identity`, () => {
      const layout = layoutFor({
        match: { wmClass: 'electron' },
        monitor: 0,
        position: 'left',
      });
      expect(validateSchema(layout)).toBe(false);
      expect(validateLayout(layout).errors.length).toBeGreaterThan(0);
    });
  }
});

it.each([
  { names: ['Dev', 'Workspace 1'], index: 1 },
  { names: ['Dev', 'Chat'], index: 0 },
  { names: ['Workspace 1', 'Workspace 1'], index: null },
])(
  'validates a legacy key independently of the current workspaces $names',
  ({ names, index }) => {
    const layout = {
      name: 'saved',
      workspaces: { 'Workspace 1': singleWindow },
    };
    expect(validateSchema(layout)).toBe(true);
    expect(validateLayout(layout).errors).toEqual([]);
    expect(findWorkspaceIndex(names, 'Workspace 1')).toBe(index);
  },
);

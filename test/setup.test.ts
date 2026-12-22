import { describe, expect, it } from 'vitest';
import { parseSetupOptions } from '../src/cli/setup.js';

describe('parseSetupOptions', () => {
  it('checks the filename byte budget before starting the wizard', () => {
    expect(() => parseSetupOptions(['--configure', '🪟'.repeat(63)])).toThrow(
      '250 UTF-8 bytes',
    );
  });

  it('accepts flags before or after the layout name', () => {
    expect(
      parseSetupOptions(['--force', 'trabalho', '--include-minimized']),
    ).toEqual({
      configure: false,
      force: true,
      includeMinimized: true,
      name: 'trabalho',
    });
  });

  it('enables the wizard together with the other capture flags', () => {
    expect(
      parseSetupOptions([
        '--configure',
        'trabalho',
        '--include-minimized',
        '--force',
      ]),
    ).toEqual({
      configure: true,
      force: true,
      includeMinimized: true,
      name: 'trabalho',
    });
  });

  it('rejects unknown options', () => {
    expect(() => parseSetupOptions(['trabalho', '--overwrite'])).toThrow(
      'Unknown setup option: --overwrite',
    );
  });

  it('rejects multiple layout names', () => {
    expect(() => parseSetupOptions(['trabalho', 'pessoal'])).toThrow(
      'Only one layout name is allowed for setup.',
    );
  });
});

it.each<[string[], boolean, boolean]>([
  [['trabalho'], false, false],
  [['--force', 'trabalho'], true, false],
  [['trabalho', '--force'], true, false],
  [['--include-minimized', '--force', 'trabalho'], true, true],
])(
  'parses force/minimized combinations %j',
  (args, force, includeMinimized) => {
    expect(parseSetupOptions(args)).toMatchObject({
      name: 'trabalho',
      force,
      includeMinimized,
    });
  },
);

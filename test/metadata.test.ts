import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type ExtensionMetadata = {
  'shell-version'?: unknown;
};

function readMetadata(): ExtensionMetadata {
  return JSON.parse(
    readFileSync(
      new URL('../extension/metadata.json', import.meta.url),
      'utf8',
    ),
  ) as ExtensionMetadata;
}

describe('extension metadata', () => {
  it('declares support for GNOME Shell 45 to 51', () => {
    const metadata = readMetadata();

    expect(metadata['shell-version']).toEqual(
      expect.arrayContaining(['45', '46', '47', '48', '49', '50', '51']),
    );
  });
});

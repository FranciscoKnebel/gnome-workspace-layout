import { describeDbusFailure } from '../shared/dbus.js';

export function parseGdbusSingleString(output: string): string {
  const trimmed = output.trim();
  const quote = trimmed[1];
  if (
    trimmed.length < 5 ||
    trimmed[0] !== '(' ||
    (quote !== "'" && quote !== '"') ||
    !trimmed.endsWith(`${quote},)`)
  ) {
    throw new Error('Unexpected gdbus output. Expected a single string tuple.');
  }

  return unescapeGVariantString(trimmed.slice(2, -3), quote);
}

export function describeCliDbusFailure(method: string, stderr: string): string {
  if (
    (method === 'PreviewSetup' || method === 'SaveSetup') &&
    stderr.includes('UnknownMethod')
  ) {
    return 'The running extension does not support --configure. Reinstall the extension and log out/in, then try again.';
  }

  if (method === 'SetupForce' && stderr.includes('UnknownMethod')) {
    return 'The running extension does not support --force. Restart GNOME Shell or log out/in, then try again.';
  }

  return describeDbusFailure(stderr);
}

// Scan once so large previews do not exhaust the regular expression stack.
function unescapeGVariantString(value: string, quote: string): string {
  let result = '';
  let start = 0;

  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === quote) {
      throw new Error('Unexpected gdbus output. Unescaped quote in string.');
    }
    if (char !== '\\') continue;

    result += value.slice(start, index);
    index += 1;
    const next = value[index];
    if (next === undefined) {
      throw new Error('Unexpected gdbus output. Unfinished escape sequence.');
    }

    switch (next) {
      case 'a':
        result += '\x07';
        break;
      case 'b':
        result += '\b';
        break;
      case 'f':
        result += '\f';
        break;
      case 'n':
        result += '\n';
        break;
      case 'r':
        result += '\r';
        break;
      case 't':
        result += '\t';
        break;
      case 'v':
        result += '\v';
        break;
      case '\n':
        break;
      case 'u':
      case 'U': {
        const length = next === 'u' ? 4 : 8;
        const hex = value.slice(index + 1, index + 1 + length);
        const codePoint = Number.parseInt(hex, 16);
        if (
          hex.length !== length ||
          !/^[\da-f]+$/i.test(hex) ||
          codePoint === 0 ||
          codePoint > 0x10ffff ||
          (codePoint >= 0xd800 && codePoint <= 0xdfff)
        ) {
          throw new Error('Invalid Unicode escape in gdbus output');
        }
        result += String.fromCodePoint(codePoint);
        index += length;
        break;
      }
      default:
        result += next;
        break;
    }
    start = index + 1;
  }

  return result + value.slice(start);
}

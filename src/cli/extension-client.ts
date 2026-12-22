import { spawnSync } from 'node:child_process';
import { BUS_NAME, INTERFACE_NAME, OBJECT_PATH } from '../shared/dbus.js';
import { isOperationResult, type OperationResult } from '../shared/result.js';
import { describeCliDbusFailure, parseGdbusSingleString } from './gdbus.js';

const DBUS_TIMEOUT_SECONDS = 900;
const MAX_RESPONSE_MIB = 16;
// Linux with 4 KiB pages accepts 128 KiB per argv string including its NUL.
export const MAX_GDBUS_ARGUMENT_BYTES = 128 * 1024 - 1;

export function callExtension(method: string, args: string[]): OperationResult {
  const response = spawnSync(
    'gdbus',
    [
      'call',
      '--timeout',
      String(DBUS_TIMEOUT_SECONDS),
      '--session',
      '--dest',
      BUS_NAME,
      '--object-path',
      OBJECT_PATH,
      '--method',
      `${INTERFACE_NAME}.${method}`,
      ...args,
    ],
    { encoding: 'utf8', maxBuffer: MAX_RESPONSE_MIB * 1024 * 1024 },
  );

  if (response.error) {
    if (
      method === 'PreviewSetup' &&
      'code' in response.error &&
      response.error.code === 'ENOBUFS'
    ) {
      throw new Error(
        `Capture preview exceeds the ${MAX_RESPONSE_MIB} MiB CLI response limit. Use Capture in Preferences.`,
        { cause: response.error },
      );
    }
    throw response.error;
  }
  if (response.status !== 0) {
    throw new Error(describeCliDbusFailure(method, response.stderr ?? ''));
  }

  const value: unknown = JSON.parse(parseGdbusSingleString(response.stdout));
  if (!isOperationResult(value)) {
    throw new Error('The extension returned an invalid operation result.');
  }
  return value;
}

export function quoteDbusString(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

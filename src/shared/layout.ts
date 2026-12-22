import { abbreviated } from './display.js';
import { isNonNegativeInteger, isRecord } from './objects.js';

export const LAYOUT_SCHEMA_ID =
  'https://franciscoknebel.com/workspace-layout.schema.json';

export const LAYOUT_NAME_MAX_LENGTH = 64;
// Leave room for the extension in a 255-byte Linux filename component.
const LAYOUT_NAME_MAX_BYTES = 255 - '.json'.length;
// GLib.timeout_add takes an unsigned 32-bit interval in milliseconds.
export const MAX_TIMEOUT_MS = 4_294_967_295;
export const MAX_LAYOUT_BYTES = 1024 * 1024;
const MAX_DIAGNOSTICS = 20;
const MAX_DIAGNOSTIC_LENGTH = 256;

const LAYOUT_SIZE_ERROR = 'Layout exceeds the 1 MiB file size limit.';
export function checkLayoutSize(bytes: number): void {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_LAYOUT_BYTES)
    throw new Error(LAYOUT_SIZE_ERROR);
}

export function fitsLayoutFile(document: string): boolean {
  // A UTF-8 encoding always needs at least as many bytes as UTF-16 units.
  return (
    document.length <= MAX_LAYOUT_BYTES &&
    new TextEncoder().encode(document).byteLength <= MAX_LAYOUT_BYTES
  );
}

export function checkLayoutText(document: string): void {
  if (!fitsLayoutFile(document)) throw new Error(LAYOUT_SIZE_ERROR);
}

// Lossy decoding can silently change a command or workspace name on save.
export function parseLayoutDocument(contents: Uint8Array): unknown {
  let document: string;
  try {
    document = new TextDecoder('utf-8', { fatal: true }).decode(contents);
  } catch (error) {
    throw new Error('Layout file must contain valid UTF-8.', { cause: error });
  }
  return JSON.parse(document);
}

class Diagnostics {
  readonly errors: string[] = [];
  truncated = false;

  add(...messages: string[]): void {
    for (const message of messages) {
      if (this.errors.length === MAX_DIAGNOSTICS) {
        this.errors[MAX_DIAGNOSTICS - 1] =
          'Additional validation errors truncated.';
        this.truncated = true;
        return;
      }
      this.errors.push(abbreviated(message, MAX_DIAGNOSTIC_LENGTH));
    }
  }

  result(): LayoutValidationResult {
    return this.truncated
      ? { errors: this.errors, truncated: true }
      : { errors: this.errors };
  }
}

export const POSITION_PRESETS = [
  'full',
  'left',
  'right',
  'top',
  'bottom',
  'center',
] as const;

export type PositionPreset = (typeof POSITION_PRESETS)[number];

// Keep exact relative sizes. Pixel conversion enforces a one-pixel minimum
// and accounts for rounding at the far edges of the monitor.
export type RelativeRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type WindowPosition = PositionPreset | RelativeRect;

export type WindowMatch = {
  appId?: string;
  wmClass?: string;
  title?: string;
};

export type LayoutWindow = {
  label?: string;
  appId?: string;
  /**
   * Non-empty launch command, independent of launcher syntax. Capture prefers a
   * usable new-window action, then sanitized Flatpak Exec, then gtk-launch.
   * Omit when no reliable command is available; appId is then required.
   */
  command?: string;
  title?: string;
  match?: WindowMatch;
  monitor: number;
  position: WindowPosition;
  minimized?: boolean;
  /** Integer milliseconds from 1 through MAX_TIMEOUT_MS. */
  timeoutMs?: number;
};

export type WorkspaceLayout = {
  windows: LayoutWindow[];
};

export type LayoutFile = {
  $schema?: string;
  name: string;
  sticky?: LayoutWindow[];
  /**
   * A unique configured GNOME workspace name wins. Only when no configured
   * name matches does a legacy `Workspace N` key select the one-based index.
   * Duplicate exact matches are ambiguous and cannot be applied.
   */
  workspaces: Record<string, WorkspaceLayout>;
};

export type LayoutWindowTarget =
  | { kind: 'workspace'; workspaceName: string; window: LayoutWindow }
  | { kind: 'sticky'; window: LayoutWindow };

export type LayoutValidationResult = {
  errors: string[];
  truncated?: boolean;
};

// JSON escapes can introduce NUL or unpaired surrogates even in a valid
// UTF-8 document. GLib truncates or replaces them in native strings.
// Unicode mode treats a valid surrogate pair as one code point.
export function isLayoutText(text: string): boolean {
  return !text.includes('\0') && !/[\uD800-\uDFFF]/u.test(text);
}

const TEXT_RULE = 'must be Unicode text without NUL or unpaired surrogates';

export function validateLayoutName(name: string): string[] {
  const errors: string[] = [];

  if (name.trim() === '') {
    return ['name must be a non-empty string'];
  }

  if (name !== name.trim()) {
    errors.push('name must not start or end with whitespace');
  }

  if (
    name.length > LAYOUT_NAME_MAX_LENGTH * 2 ||
    [...name].length > LAYOUT_NAME_MAX_LENGTH
  ) {
    errors.push(
      `name must be at most ${LAYOUT_NAME_MAX_LENGTH} characters long`,
    );
  } else if (
    new TextEncoder().encode(name).byteLength > LAYOUT_NAME_MAX_BYTES
  ) {
    errors.push(
      `name must be at most ${LAYOUT_NAME_MAX_BYTES} UTF-8 bytes long`,
    );
  }

  if (name === '.' || name === '..') {
    errors.push('name must not be . or ..');
  }

  if (/[/\\\p{Cc}]/u.test(name)) {
    errors.push('name must not contain path separators or control characters');
  } else if (!isLayoutText(name)) {
    errors.push(`name ${TEXT_RULE}`);
  }

  return errors;
}

export function assertLayoutName(name: string): void {
  const errors = validateLayoutName(name);

  if (errors.length > 0) {
    throw new Error(`Invalid layout name:\n${errors.join('\n')}`);
  }
}

export function validateLayout(
  layout: unknown,
  expectedName?: string,
): LayoutValidationResult {
  const errors = new Diagnostics();

  if (!isRecord(layout)) {
    return { errors: ['layout must be an object'] };
  }

  validateKeys(
    layout,
    ['name', '$schema', 'workspaces', 'sticky'],
    'layout',
    errors,
  );
  if (layout.$schema !== undefined) {
    if (typeof layout.$schema !== 'string')
      errors.add('$schema must be a string');
    else if (!isLayoutText(layout.$schema)) errors.add(`$schema ${TEXT_RULE}`);
  }

  if (typeof layout.name !== 'string') {
    errors.add('name must be a non-empty string');
  } else {
    errors.add(...validateLayoutName(layout.name));
    if (expectedName !== undefined && layout.name !== expectedName) {
      errors.add(
        `Layout name must match the file name: ${abbreviated(expectedName, 96)}`,
      );
    }
  }

  if (!isRecord(layout.workspaces)) {
    errors.add('workspaces must be an object');
    return errors.result();
  }

  if (layout.sticky !== undefined) {
    if (!Array.isArray(layout.sticky)) {
      errors.add('sticky must be an array');
    } else {
      validateWindows(layout.sticky, 'sticky', errors);
    }
  }

  const workspaceNames = Object.keys(layout.workspaces);
  if (
    workspaceNames.length === 0 &&
    (!Array.isArray(layout.sticky) || layout.sticky.length === 0)
  ) {
    errors.add('layout must define at least one workspace or sticky window');
  }

  for (const name of workspaceNames) {
    if (errors.truncated) break;
    const workspace = layout.workspaces[name];
    if (!isLayoutText(name)) {
      errors.add(`workspace name ${TEXT_RULE}`);
      continue;
    }
    const workspaceName = abbreviated(name, 96);
    if (name.trim() === '') {
      errors.add('workspace names must be non-empty');
    }

    if (!isRecord(workspace)) {
      errors.add(`workspace ${workspaceName} must be an object`);
      continue;
    }

    validateKeys(workspace, ['windows'], `workspace ${workspaceName}`, errors);
    if (!Array.isArray(workspace.windows)) {
      errors.add(`workspace ${workspaceName}.windows must be an array`);
      continue;
    }

    validateWindows(
      workspace.windows,
      `workspace ${workspaceName}.windows`,
      errors,
    );
  }

  return errors.result();
}

export function assertLayout(
  layout: unknown,
  expectedName?: string,
): asserts layout is LayoutFile {
  const { errors } = validateLayout(layout, expectedName);

  if (errors.length > 0) {
    throw new Error(`Invalid workspace layout:\n${errors.join('\n')}`);
  }
}

export function layoutWindowsInApplyOrder(
  layout: LayoutFile,
): LayoutWindowTarget[] {
  const targets: LayoutWindowTarget[] = [];

  for (const [workspaceName, workspace] of Object.entries(layout.workspaces)) {
    for (const window of workspace.windows) {
      targets.push({ kind: 'workspace', workspaceName, window });
    }
  }

  for (const window of layout.sticky ?? []) {
    targets.push({ kind: 'sticky', window });
  }

  return targets;
}

/**
 * Accumulates windows by workspace name. Workspace names are arbitrary strings,
 * so entries are kept in a Map until toRecord creates own properties with
 * Object.fromEntries. That prevents keys such as "__proto__" from reaching a
 * prototype setter.
 */
export class WorkspaceAccumulator {
  private readonly workspaces = new Map<string, WorkspaceLayout>();

  add(workspaceName: string, windows: readonly LayoutWindow[]): void {
    const workspace = this.workspaces.get(workspaceName) ?? { windows: [] };
    for (const entry of windows) workspace.windows.push(entry);
    this.workspaces.set(workspaceName, workspace);
  }

  toRecord(): LayoutFile['workspaces'] {
    return Object.fromEntries(this.workspaces);
  }
}

function validateKeys(
  value: Record<string, unknown>,
  allowed: string[],
  path: string,
  errors: Diagnostics,
): void {
  for (const key of Object.keys(value)) {
    if (errors.truncated) break;
    if (!allowed.includes(key)) {
      const field = abbreviated(key, 96);
      errors.add(
        `${path} contains an unsupported field: ${isLayoutText(field) ? field : JSON.stringify(field)}`,
      );
    }
  }
}

function validateWindows(
  entries: unknown[],
  path: string,
  errors: Diagnostics,
): void {
  for (let index = 0; index < entries.length && !errors.truncated; index++) {
    validateWindow(entries[index], `${path}[${index}]`, errors);
  }
}

function validateWindow(
  entry: unknown,
  path: string,
  errors: Diagnostics,
): void {
  if (!isRecord(entry)) {
    errors.add(`${path} must be an object`);
    return;
  }

  validateKeys(
    entry,
    [
      'label',
      'title',
      'command',
      'appId',
      'match',
      'monitor',
      'position',
      'minimized',
      'timeoutMs',
    ],
    path,
    errors,
  );
  for (const field of ['label', 'title', 'command', 'appId'] as const) {
    const value = entry[field];
    if (value === undefined) continue;
    const nonBlank = field === 'command' || field === 'appId';
    if (typeof value !== 'string' || (nonBlank && value.trim() === '')) {
      errors.add(
        `${path}.${field} must be ${nonBlank ? 'a non-empty string' : 'a string'}`,
      );
    } else if (!isLayoutText(value)) {
      errors.add(`${path}.${field} ${TEXT_RULE}`);
    }
  }

  if (entry.minimized !== undefined && typeof entry.minimized !== 'boolean') {
    errors.add(`${path}.minimized must be a boolean`);
  }

  if (entry.command === undefined && entry.appId === undefined) {
    errors.add(`${path} must define command or appId`);
  }

  if (!isNonNegativeInteger(entry.monitor)) {
    errors.add(`${path}.monitor must be a non-negative integer`);
  }

  if (!isPosition(entry.position)) {
    errors.add(`${path}.position must be a supported preset or relative rect`);
  }

  if (entry.match !== undefined && !isMatch(entry.match)) {
    errors.add(
      `${path}.match must contain non-blank appId, wmClass, or title strings without NUL or unpaired surrogates`,
    );
  }

  if (
    entry.timeoutMs !== undefined &&
    (typeof entry.timeoutMs !== 'number' ||
      !Number.isInteger(entry.timeoutMs) ||
      entry.timeoutMs < 1 ||
      entry.timeoutMs > MAX_TIMEOUT_MS)
  ) {
    errors.add(
      `${path}.timeoutMs must be an integer from 1 to ${MAX_TIMEOUT_MS}`,
    );
  }
}

function isPosition(position: unknown): position is WindowPosition {
  if (typeof position === 'string') {
    return POSITION_PRESETS.includes(position as PositionPreset);
  }

  return isRelativeRect(position);
}

export function isRelativeRect(position: unknown): position is RelativeRect {
  return (
    isRecord(position) &&
    Object.keys(position).length === 4 &&
    isUnitNumber(position.x) &&
    isUnitNumber(position.y) &&
    isPositiveUnitNumber(position.width) &&
    isPositiveUnitNumber(position.height)
  );
}

function isMatch(match: unknown): match is WindowMatch {
  if (!isRecord(match)) {
    return false;
  }

  const supportedKeys = ['appId', 'wmClass', 'title'];
  const keys = Object.keys(match);
  if (keys.length === 0 || keys.some((key) => !supportedKeys.includes(key))) {
    return false;
  }

  const values = keys.map((key) => match[key]);

  return values.every(
    (value) =>
      typeof value === 'string' && value.trim() !== '' && isLayoutText(value),
  );
}

function isUnitNumber(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= 1;
}

function isPositiveUnitNumber(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && value <= 1;
}

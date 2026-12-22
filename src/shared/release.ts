import { isRecord } from './objects.js';

export type ReleaseValidationResult = {
  errors: string[];
};

export type ReleaseArchiveEntry = {
  path: string;
  mode: string;
};

const CLI_RELEASE_ROOT = 'workspace-layout';
const CLI_RELEASE_EXECUTABLE = `${CLI_RELEASE_ROOT}/workspace-layout`;
const CLI_RELEASE_SCHEMA = `${CLI_RELEASE_ROOT}/schema/workspace-layout.schema.json`;

export function parseCliTarListing(listing: string): ReleaseArchiveEntry[] {
  const entries: ReleaseArchiveEntry[] = [];

  for (const line of listing.split('\n')) {
    if (line === '') {
      continue;
    }

    const match =
      /^([bcdlps-][rwxstST-]{9})[+.@]?\s+\S+\s+\d+\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)? (.+)$/.exec(
        line,
      );
    if (match === null) {
      throw new Error(`Could not parse tar listing entry: ${line}`);
    }

    entries.push({ mode: match[1], path: match[2] });
  }

  return entries;
}

export function validateCliRelease(
  entries: ReleaseArchiveEntry[],
): ReleaseValidationResult {
  const errors: string[] = [];
  const entriesByPath = new Map<string, ReleaseArchiveEntry>();

  for (const entry of entries) {
    const path = normalizeArchivePath(entry.path);
    if (path === undefined) {
      errors.push(`Invalid CLI archive path: ${entry.path}`);
      continue;
    }

    if (path !== CLI_RELEASE_ROOT && !path.startsWith(`${CLI_RELEASE_ROOT}/`)) {
      errors.push(`CLI archive entry is outside ${CLI_RELEASE_ROOT}/: ${path}`);
      continue;
    }

    if (entriesByPath.has(path)) {
      errors.push(`Duplicate CLI archive entry: ${path}`);
      continue;
    }

    const fileType = entry.mode[0];
    if (fileType !== 'd' && fileType !== '-') {
      errors.push(
        `CLI archive entry must be a regular file or directory: ${path}`,
      );
      continue;
    }

    entriesByPath.set(path, entry);
  }

  requireDirectory(entriesByPath, CLI_RELEASE_ROOT, errors);
  const executable = requireFile(entriesByPath, CLI_RELEASE_EXECUTABLE, errors);
  if (
    executable !== undefined &&
    executable.mode[3] !== 'x' &&
    executable.mode[3] !== 's'
  ) {
    errors.push(`${CLI_RELEASE_EXECUTABLE} must be executable in the archive`);
  }
  requireFile(entriesByPath, CLI_RELEASE_SCHEMA, errors);

  return { errors };
}

function normalizeArchivePath(path: string): string | undefined {
  if (path.startsWith('/') || /^[a-z]:/i.test(path) || path.includes('\\')) {
    return undefined;
  }

  const normalized = path.replace(/\/$/, '');
  if (normalized === '') {
    return undefined;
  }

  const segments = normalized.split('/');
  if (
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..',
    )
  ) {
    return undefined;
  }

  return normalized;
}

function requireDirectory(
  entries: Map<string, ReleaseArchiveEntry>,
  path: string,
  errors: string[],
): void {
  const entry = entries.get(path);
  if (entry === undefined) {
    errors.push(`${path}/ must exist in the CLI archive`);
  } else if (entry.mode[0] !== 'd') {
    errors.push(`${path}/ must be a directory in the CLI archive`);
  }
}

function requireFile(
  entries: Map<string, ReleaseArchiveEntry>,
  path: string,
  errors: string[],
): ReleaseArchiveEntry | undefined {
  const entry = entries.get(path);
  if (entry === undefined) {
    errors.push(`${path} must exist in the CLI archive`);
    return undefined;
  }

  if (entry.mode[0] !== '-') {
    errors.push(`${path} must be a regular file in the CLI archive`);
    return undefined;
  }

  return entry;
}

export function validateExtensionRelease(
  files: string[],
  metadata: unknown,
  expectedUuid: string,
): ReleaseValidationResult {
  const errors: string[] = [];

  if (!files.includes('extension.js')) {
    errors.push('extension.js must exist at the ZIP root');
  }

  if (!files.includes('prefs.js')) {
    errors.push('prefs.js must exist at the ZIP root');
  }

  if (!files.includes('metadata.json')) {
    errors.push('metadata.json must exist at the ZIP root');
  }

  const seen = new Set<string>();
  const paths = new Set(files);
  for (const file of files) {
    if (seen.has(file)) errors.push(`Duplicate ZIP entry: ${file}`);
    seen.add(file);
    const path = normalizeArchivePath(file);
    if (path === undefined) {
      errors.push(`ZIP entry must use a relative canonical path: ${file}`);
    } else {
      // Each slash requires a directory, including the last one in "icons/".
      for (let i = file.indexOf('/'); i !== -1; i = file.indexOf('/', i + 1)) {
        if (paths.has(file.slice(0, i))) {
          errors.push(`ZIP entry conflicts with a file: ${file}`);
          break;
        }
      }
    }
    if (isDevelopmentOnly(file)) {
      errors.push(
        `Development-only file is not allowed in the extension ZIP: ${file}`,
      );
    }
  }

  if (!isRecord(metadata)) {
    errors.push('metadata.json must contain a JSON object');
    return { errors };
  }

  if (metadata.uuid !== expectedUuid) {
    errors.push(`metadata.json uuid must be ${expectedUuid}`);
  }

  if (!isNonEmptyString(metadata.name)) {
    errors.push('metadata.json name must be a non-empty string');
  }

  if (!isNonEmptyString(metadata.description)) {
    errors.push('metadata.json description must be a non-empty string');
  }

  if (
    typeof metadata.version !== 'number' ||
    !Number.isInteger(metadata.version) ||
    metadata.version <= 0
  ) {
    errors.push('metadata.json version must be a positive integer');
  }

  if (
    !Array.isArray(metadata['shell-version']) ||
    metadata['shell-version'].length === 0 ||
    !metadata['shell-version'].every(isShellVersion)
  ) {
    errors.push(
      'metadata.json shell-version must be a non-empty array of GNOME Shell version strings',
    );
  }

  return { errors };
}

function isShellVersion(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    /^(?:3\.[0-9]+|[4-9][0-9]|[1-9][0-9]{2,})(?:\.(?:alpha|beta|rc))?$/.test(
      value,
    )
  );
}

function isDevelopmentOnly(file: string): boolean {
  const parts = file.split('/').filter((part) => part !== '');
  const basename = parts.at(-1) ?? '';
  const developmentDirectories = [
    '.github',
    'node_modules',
    'scripts',
    'src',
    'test',
    'tests',
  ];

  return (
    parts.some((part) => developmentDirectories.includes(part)) ||
    basename.endsWith('.ts') ||
    /^tsconfig(?:\.|$)/.test(basename) ||
    /^package(?:-lock)?\.json$/.test(basename) ||
    /^(?:eslint|oxlint|oxfmt|vitest)\./.test(basename) ||
    basename.startsWith('.prettier') ||
    /^\.ox(?:lint|fmt)rc\.json$/.test(basename)
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

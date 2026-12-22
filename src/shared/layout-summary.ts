import type { RuntimeStatus } from './status.js';
import { findWorkspaceIndex } from './workspace-names.js';
import { isNonNegativeInteger, isRecord } from './objects.js';
import { isLayoutText, validateLayout } from './layout.js';

export type LayoutEnvironment = {
  workspaces: string[];
  monitors: number[];
};

export function layoutEnvironment(status: RuntimeStatus): LayoutEnvironment {
  return {
    workspaces: status.workspaces.map((workspace) => workspace.name),
    monitors: status.monitors.map((monitor) => monitor.index),
  };
}

export type ApplyPreflight = {
  name: string;
  revision: string;
  environment: LayoutEnvironment;
};

export function sameLayoutEnvironment(
  a: LayoutEnvironment,
  b: LayoutEnvironment,
): boolean {
  return (
    a.workspaces.length === b.workspaces.length &&
    a.workspaces.every((name, index) => name === b.workspaces[index]) &&
    a.monitors.length === b.monitors.length &&
    a.monitors.every((monitor, index) => monitor === b.monitors[index])
  );
}

export type LayoutSummary = {
  revision: string | null;
  name: string;
  path?: string;
  windowCount: number;
  workspaceCount: number;
  stickyCount: number;
  workspaces: string[];
  monitors: number[];
  valid: boolean;
  errors: string[];
  missingWorkspaces: string[];
  missingMonitors: number[];
  modifiedAt: number | null;
};

export type LayoutSummaryMetadata = {
  revision?: string;
  name?: string;
  path?: string;
  modifiedAt?: number | null;
};

export function summarizeLayout(
  layout: unknown,
  environment: LayoutEnvironment,
  metadata: LayoutSummaryMetadata = {},
): LayoutSummary {
  const validation = validateLayout(layout, metadata.name);
  // Don't scan, duplicate or render the rest of a malformed document after
  // validation has stopped at its diagnostic limit.
  const details = validation.truncated ? null : layout;
  const workspaces = readWorkspaceNames(details);
  const windows = readWindows(details);
  const monitors = [
    ...new Set(
      windows.map((window) => window.monitor).filter(isNonNegativeInteger),
    ),
  ].sort((left, right) => left - right);
  const name =
    metadata.name ??
    (isRecord(layout) && typeof layout.name === 'string' ? layout.name : '');

  return {
    name,
    revision: metadata.revision ?? null,
    ...(metadata.path === undefined ? {} : { path: metadata.path }),
    windowCount: windows.length,
    workspaceCount: workspaces.length,
    stickyCount: readStickyEntries(details).length,
    workspaces,
    monitors,
    valid: validation.errors.length === 0,
    errors: validation.errors,
    missingWorkspaces: workspaces.filter(
      (workspace) =>
        findWorkspaceIndex(environment.workspaces, workspace) === null,
    ),
    missingMonitors: monitors.filter(
      (monitor) => !environment.monitors.includes(monitor),
    ),
    modifiedAt: metadata.modifiedAt ?? null,
  };
}

function readWorkspaceNames(layout: unknown): string[] {
  if (!isRecord(layout) || !isRecord(layout.workspaces)) {
    return [];
  }

  // Invalid names must not reach the native widgets in the layout list.
  return Object.keys(layout.workspaces).filter(isLayoutText);
}

function readWindows(layout: unknown): Array<{ monitor?: unknown }> {
  if (!isRecord(layout)) {
    return [];
  }

  const windows: Array<{ monitor?: unknown }> = [];

  if (isRecord(layout.workspaces)) {
    for (const workspace of Object.values(layout.workspaces)) {
      if (!isRecord(workspace) || !Array.isArray(workspace.windows)) {
        continue;
      }

      for (const window of workspace.windows) {
        if (isRecord(window)) {
          windows.push(window);
        }
      }
    }
  }

  for (const window of readStickyEntries(layout)) {
    if (isRecord(window)) {
      windows.push(window);
    }
  }

  return windows;
}

function readStickyEntries(layout: unknown): unknown[] {
  if (!isRecord(layout) || !Array.isArray(layout.sticky)) {
    return [];
  }

  return layout.sticky;
}

export function validateLayoutSummary(value: unknown): string[] {
  if (!isRecord(value)) {
    return ['layout summary must be an object'];
  }

  const errors: string[] = [];

  if (
    value.revision !== null &&
    (typeof value.revision !== 'string' || !value.revision)
  ) {
    errors.push('layout summary.revision must be a nonempty string or null');
  }

  if (typeof value.name !== 'string') {
    errors.push('layout summary.name must be a string');
  }

  if (!isNonNegativeInteger(value.windowCount)) {
    errors.push('layout summary.windowCount must be a non-negative integer');
  }

  if (!isNonNegativeInteger(value.workspaceCount)) {
    errors.push('layout summary.workspaceCount must be a non-negative integer');
  }

  if (!isNonNegativeInteger(value.stickyCount)) {
    errors.push('layout summary.stickyCount must be a non-negative integer');
  }

  if (
    !Array.isArray(value.workspaces) ||
    !value.workspaces.every((name) => typeof name === 'string')
  ) {
    errors.push('layout summary.workspaces must contain strings');
  }

  if (
    !Array.isArray(value.monitors) ||
    !value.monitors.every(isNonNegativeInteger)
  ) {
    errors.push('layout summary.monitors must contain non-negative integers');
  }

  if (typeof value.valid !== 'boolean') {
    errors.push('layout summary.valid must be a boolean');
  }

  if (
    !Array.isArray(value.errors) ||
    !value.errors.every((error) => typeof error === 'string')
  ) {
    errors.push('layout summary.errors must contain strings');
  }

  if (
    !Array.isArray(value.missingWorkspaces) ||
    !value.missingWorkspaces.every((name) => typeof name === 'string')
  ) {
    errors.push('layout summary.missingWorkspaces must contain strings');
  }

  if (
    !Array.isArray(value.missingMonitors) ||
    !value.missingMonitors.every(isNonNegativeInteger)
  ) {
    errors.push(
      'layout summary.missingMonitors must contain non-negative integers',
    );
  }

  if (value.path !== undefined && typeof value.path !== 'string') {
    errors.push('layout summary.path must be a string when present');
  }

  if (
    value.modifiedAt !== null &&
    (typeof value.modifiedAt !== 'number' || !Number.isFinite(value.modifiedAt))
  ) {
    errors.push('layout summary.modifiedAt must be a number or null');
  }

  return errors;
}

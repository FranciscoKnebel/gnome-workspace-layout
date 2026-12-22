import { workspaceDisplayName } from './display.js';
import type { RuntimeStatus } from './status.js';
import { isNonNegativeInteger, isRecord, isStringArray } from './objects.js';
import { isLayoutText, validateLayout } from './layout.js';
import { findWorkspaceIndex } from './workspace-names.js';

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

// These arrays are display previews. Match and remap only with the keys
// from the original layout, never with an abbreviated name.
const TARGET_PREVIEW_LIMIT = 8;

export type LayoutSummary = {
  name: string;
  revision: string | null;
  path?: string;
  windowCount: number;
  workspaceCount: number;
  monitorCount: number;
  missingWorkspaceCount: number;
  missingMonitorCount: number;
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
  const missingWorkspaces = workspaces.filter(
    (workspace) =>
      findWorkspaceIndex(environment.workspaces, workspace) === null,
  );
  const missingMonitors = monitors.filter(
    (monitor) => !environment.monitors.includes(monitor),
  );

  return {
    name,
    revision: metadata.revision ?? null,
    ...(metadata.path === undefined ? {} : { path: metadata.path }),
    windowCount: windows.length,
    workspaceCount: workspaces.length,
    monitorCount: monitors.length,
    missingWorkspaceCount: missingWorkspaces.length,
    missingMonitorCount: missingMonitors.length,
    stickyCount: readStickyEntries(details).length,
    workspaces: workspaces
      .slice(0, TARGET_PREVIEW_LIMIT)
      .map(workspaceDisplayName),
    monitors: monitors.slice(0, TARGET_PREVIEW_LIMIT),
    valid: validation.errors.length === 0,
    errors: validation.errors,
    missingWorkspaces: missingWorkspaces
      .slice(0, TARGET_PREVIEW_LIMIT)
      .map(workspaceDisplayName),
    missingMonitors: missingMonitors.slice(0, TARGET_PREVIEW_LIMIT),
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

function readWindows(layout: unknown): Record<string, unknown>[] {
  if (!isRecord(layout)) {
    return [];
  }

  const windows: Record<string, unknown>[] = [];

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

export function isLayoutSummary(value: unknown): value is LayoutSummary {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    (value.revision === null ||
      (typeof value.revision === 'string' && value.revision.length > 0)) &&
    (value.path === undefined || typeof value.path === 'string') &&
    isNonNegativeInteger(value.windowCount) &&
    isNonNegativeInteger(value.stickyCount) &&
    isStringArray(value.workspaces) &&
    validPreview(value.workspaces, value.workspaceCount) &&
    Array.isArray(value.monitors) &&
    value.monitors.every(isNonNegativeInteger) &&
    validPreview(value.monitors, value.monitorCount) &&
    typeof value.valid === 'boolean' &&
    isStringArray(value.errors) &&
    isStringArray(value.missingWorkspaces) &&
    validPreview(value.missingWorkspaces, value.missingWorkspaceCount) &&
    value.missingWorkspaceCount <= value.workspaceCount &&
    Array.isArray(value.missingMonitors) &&
    value.missingMonitors.every(isNonNegativeInteger) &&
    validPreview(value.missingMonitors, value.missingMonitorCount) &&
    value.missingMonitorCount <= value.monitorCount &&
    (value.modifiedAt === null || Number.isFinite(value.modifiedAt))
  );
}

function validPreview(values: unknown[], count: unknown): count is number {
  return (
    isNonNegativeInteger(count) &&
    values.length === Math.min(count, TARGET_PREVIEW_LIMIT)
  );
}

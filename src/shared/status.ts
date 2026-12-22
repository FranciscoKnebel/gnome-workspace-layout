import { isNonNegativeInteger, isRecord } from './objects.js';

export type WorkspaceStatus = {
  index: number;
  name: string;
  active: boolean;
};

export type MonitorStatus = {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type RuntimeStatus = {
  monitors: MonitorStatus[];
  workspaces: WorkspaceStatus[];
  activeWorkspaceIndex: number;
  layoutsDir: string;
  schemaPath: string;
};

export function isRuntimeStatus(value: unknown): value is RuntimeStatus {
  return (
    isRecord(value) &&
    Array.isArray(value.monitors) &&
    value.monitors.every(isMonitor) &&
    Array.isArray(value.workspaces) &&
    value.workspaces.every(isWorkspace) &&
    isNonNegativeInteger(value.activeWorkspaceIndex) &&
    typeof value.layoutsDir === 'string' &&
    typeof value.schemaPath === 'string'
  );
}

function isMonitor(value: unknown): value is MonitorStatus {
  return (
    isRecord(value) &&
    isNonNegativeInteger(value.index) &&
    Number.isInteger(value.x) &&
    Number.isInteger(value.y) &&
    isNonNegativeInteger(value.width) &&
    value.width > 0 &&
    isNonNegativeInteger(value.height) &&
    value.height > 0
  );
}

function isWorkspace(value: unknown): value is WorkspaceStatus {
  return (
    isRecord(value) &&
    isNonNegativeInteger(value.index) &&
    typeof value.name === 'string' &&
    typeof value.active === 'boolean'
  );
}

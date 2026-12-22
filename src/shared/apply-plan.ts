import { windowDisplayName, workspaceDisplayName } from './display.js';
import {
  layoutWindowsInApplyOrder,
  type LayoutFile,
  type LayoutWindow,
} from './layout.js';
import type { LayoutEnvironment } from './layout-summary.js';
import { findWorkspaceIndex } from './workspace-names.js';

export type LaunchTarget =
  | {
      kind: 'workspace';
      window: LayoutWindow;
      workspaceName: string;
      workspaceIndex: number;
    }
  | { kind: 'sticky'; window: LayoutWindow };

type ApplyStep = LaunchTarget | { kind: 'skip'; error: string };

// Resolve every entry before the first launch. The Shell can process changes
// to workspaces and monitors while waiting for a window to appear.
export function planApplication(
  layout: LayoutFile,
  environment: LayoutEnvironment,
): ApplyStep[] {
  const steps: ApplyStep[] = [];
  const missing = new Set<string>();
  for (const target of layoutWindowsInApplyOrder(layout)) {
    const { window } = target;
    let launch: LaunchTarget;
    if (target.kind === 'sticky') {
      launch = target;
    } else {
      const { workspaceName } = target;
      // Report a missing destination once, even if thousands of windows share it.
      if (missing.has(workspaceName)) continue;
      const workspaceIndex = findWorkspaceIndex(
        environment.workspaces,
        workspaceName,
      );
      if (workspaceIndex === null) {
        missing.add(workspaceName);
        const count = layout.workspaces[workspaceName].windows.length;
        const detail = count > 1 ? ` (${count} windows skipped)` : '';
        steps.push({
          kind: 'skip',
          error: `Workspace not found: ${workspaceDisplayName(workspaceName)}${detail}`,
        });
        continue;
      }
      launch = { ...target, workspaceIndex };
    }
    if (!environment.monitors.includes(window.monitor)) {
      steps.push({
        kind: 'skip',
        error: `Monitor ${window.monitor} not found for ${windowDisplayName(window)}`,
      });
    } else {
      steps.push(launch);
    }
  }
  return steps;
}

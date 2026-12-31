import type { LayoutWindow } from '../shared/layout.js';
import { resolvePosition } from '../shared/geometry.js';
import { windowDisplayName, workspaceDisplayName } from '../shared/display.js';
import { planApplication, type LaunchTarget } from '../shared/apply-plan.js';
import {
  layoutEnvironment,
  sameLayoutEnvironment,
  type ApplyPreflight,
} from '../shared/layout-summary.js';
import { runtimeStatus } from './status-service.js';
import { readLayout } from './layout-store.js';
import type { OperationResult } from '../shared/result.js';
import { result } from '../shared/result.js';
import {
  findWorkspaceByName,
  getActiveWorkspaceIndex,
  getMonitorRect,
  launchAndWaitForNewWindow,
  makeStickyWindow,
  placeWindow,
  yieldToShell,
} from './shell.js';

// Awaiting an already rejected promise does not let GLib dispatch events.
const APPLY_BATCH_SIZE = 32;

export async function applyLayout(
  name: string,
  preflight?: Omit<ApplyPreflight, 'name'>,
  cancellable: any = null,
): Promise<OperationResult> {
  const errors: string[] = [];
  const messages: string[] = [];

  try {
    const { layout, revision } = await readLayout(name, cancellable);
    if (cancellable?.is_cancelled())
      return result(['Layout application cancelled.'], []);
    const environment = layoutEnvironment(runtimeStatus());
    if (
      preflight &&
      (preflight.revision !== revision ||
        !sameLayoutEnvironment(preflight.environment, environment))
    ) {
      return result(
        [
          'The layout, workspaces or monitors changed. Review the layout and try Apply again.',
        ],
        [],
      );
    }

    const timedOutLaunches = new Map<number, LayoutWindow>();
    let processed = 0;
    for (const step of planApplication(layout, environment)) {
      if (processed === APPLY_BATCH_SIZE) {
        await yieldToShell();
        processed = 0;
      }
      if (cancellable?.is_cancelled())
        return result([...errors, 'Layout application cancelled.'], messages);
      processed++;
      if (step.kind === 'skip') {
        errors.push(step.error);
        continue;
      }
      const placement = await launchAndPlaceWindow(
        step,
        cancellable,
        timedOutLaunches,
      );
      errors.push(...placement.errors);
      messages.push(...placement.messages);
    }
  } catch (error) {
    errors.push(String(error));
  }

  return result(errors, messages);
}

function resolveDestination(target: LaunchTarget) {
  const monitor = getMonitorRect(target.window.monitor);
  if (!monitor)
    throw new Error(`Monitor ${target.window.monitor} is no longer available`);
  if (target.kind === 'sticky') {
    return {
      monitor,
      index: getActiveWorkspaceIndex(),
      name: 'sticky windows',
      assign: makeStickyWindow,
    };
  }
  const workspace = findWorkspaceByName(target.workspaceName);
  if (!workspace || workspace.index() !== target.workspaceIndex) {
    throw new Error(
      `Workspace changed or is no longer available: ${workspaceDisplayName(target.workspaceName)}`,
    );
  }
  return {
    monitor,
    index: target.workspaceIndex,
    name: workspaceDisplayName(target.workspaceName),
    assign: (created: any) => created.change_workspace(workspace),
  };
}

async function launchAndPlaceWindow(
  target: LaunchTarget,
  cancellable: any,
  timedOutLaunches: Map<number, LayoutWindow>,
): Promise<OperationResult> {
  const displayName = windowDisplayName(target.window);
  try {
    const { index, name } = resolveDestination(target);
    const placed = await launchAndWaitForNewWindow(
      target.window,
      index,
      (created) => {
        if (cancellable?.is_cancelled())
          throw new Error('Layout application cancelled.');
        const destination = resolveDestination(target);
        destination.assign(created);
        placeWindow(
          created,
          resolvePosition(target.window.position, destination.monitor),
        );
        if (target.window.minimized) created.minimize();
      },
      timedOutLaunches,
    );
    if (!placed) return result([`Timed out waiting for ${displayName}`], []);
    return result([], [`Placed ${displayName} on ${name}`]);
  } catch (error) {
    return result([`Could not place ${displayName}: ${String(error)}`], []);
  }
}

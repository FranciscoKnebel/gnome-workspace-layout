import { detectPosition } from '../shared/geometry.js';
import { fitsCapture } from '../shared/capture-size.js';
import { abbreviated } from '../shared/display.js';
import type { CapturePreview } from '../shared/dbus-responses.js';
import { capturePreviewResult } from '../shared/dbus-responses.js';
import type {
  LayoutFile,
  LayoutWindow,
  WindowMatch,
} from '../shared/layout.js';
import {
  assertLayout,
  checkLayoutText,
  layoutWindowsInApplyOrder,
  validateLayout,
  validateLayoutName,
  WorkspaceAccumulator,
} from '../shared/layout.js';
import type { OperationResult } from '../shared/result.js';
import { result } from '../shared/result.js';
import { duplicateWorkspaceNames } from '../shared/workspace-names.js';
import { layoutExists, writeLayout } from './layout-store.js';
import { schemaUri } from './paths.js';
import { launchCommandForApp } from './desktop-entry.js';
import {
  capturedWindowDetails,
  getMonitorRect,
  getWindows,
  getWorkspaceNames,
  isStickyWindow,
} from './shell.js';

export async function captureLayout(
  name: string,
  includeMinimized: boolean,
  force: boolean,
  cancellable: any = null,
): Promise<OperationResult> {
  const preview = await previewCapture(
    name,
    includeMinimized,
    force,
    cancellable,
  );
  if (preview.layout === undefined) {
    return result(preview.errors, preview.messages);
  }

  try {
    const path = await writeLayout(
      preview.layout,
      force && preview.ok,
      cancellable,
    );
    return result(preview.errors, [...preview.messages, `Wrote ${path}`]);
  } catch (error) {
    return result([...preview.errors, String(error)], []);
  }
}

export async function previewCapture(
  name: string,
  includeMinimized: boolean,
  force: boolean,
  cancellable: any = null,
): Promise<CapturePreview> {
  const errors: string[] = [];
  const messages: string[] = [];
  const nameErrors = validateLayoutName(name);

  if (nameErrors.length > 0) {
    return capturePreviewResult(undefined, nameErrors, []);
  }

  try {
    checkCaptureActive(cancellable);
    const replacing = layoutExists(name);
    if (replacing && !force) {
      return capturePreviewResult(undefined, [existingLayoutError(name)], []);
    }

    const workspaceNames = getWorkspaceNames();
    const duplicates = duplicateWorkspaceNames(workspaceNames);
    if (duplicates.length > 0) {
      return capturePreviewResult(undefined, [
        `Duplicate workspace names: ${duplicates.join(', ')}. Give each workspace a unique name before capturing.`,
      ]);
    }

    const layout = snapshotWindows(
      name,
      includeMinimized,
      workspaceNames,
      errors,
    );
    if (replacing && errors.length > 0) {
      return capturePreviewResult(undefined, errors, messages);
    }

    await addLaunchCommands(layout, cancellable);
    checkCaptureActive(cancellable);
    if (!fitsCapture(layout)) {
      return capturePreviewResult(undefined, [
        'Capture exceeds the 32 MiB preview limit. Capture fewer windows or shorten the desktop launch commands.',
      ]);
    }
    const validationErrors = validateLayout(layout).errors;
    errors.push(...validationErrors);
    if (validationErrors.length > 0) {
      return capturePreviewResult(undefined, errors, messages);
    }

    return capturePreviewResult(layout, errors, messages);
  } catch (error) {
    errors.push(String(error));
  }

  return capturePreviewResult(undefined, errors, messages);
}

// Capture all Shell state in one turn. Windows may close or move while the
// desktop entries are loading, so only plain data crosses that boundary.
function snapshotWindows(
  name: string,
  includeMinimized: boolean,
  workspaceNames: string[],
  errors: string[],
): LayoutFile {
  const workspaces = new WorkspaceAccumulator();
  const sticky: LayoutWindow[] = [];

  for (const window of getWindows()) {
    if (window.skip_taskbar || (!includeMinimized && window.minimized)) {
      continue;
    }

    const entry = captureWindow(window, errors);
    if (entry === null) {
      continue;
    }

    if (isStickyWindow(window)) {
      sticky.push(entry);
      continue;
    }

    const workspaceName = workspaceNames[window.get_workspace().index()];
    if (workspaceName === undefined) {
      throw new Error('The workspace changed during capture. Try again.');
    }
    workspaces.add(workspaceName, [entry]);
  }

  return {
    $schema: schemaUri(),
    name,
    workspaces: workspaces.toRecord(),
    ...(sticky.length > 0 ? { sticky } : {}),
  };
}

function checkCaptureActive(cancellable: any): void {
  if (cancellable?.is_cancelled()) throw new Error('Capture cancelled.');
}

async function addLaunchCommands(layout: LayoutFile, cancellable: any) {
  const commands = new Map<string, string | undefined>();
  for (const { window } of layoutWindowsInApplyOrder(layout)) {
    checkCaptureActive(cancellable);
    const { appId } = window;
    if (!appId) continue;
    if (!commands.has(appId)) {
      commands.set(appId, await launchCommandForApp(appId, cancellable));
    }
    const command = commands.get(appId);
    if (command) window.command = command;
  }
}

export async function saveCapture(
  serializedLayout: string,
  force: boolean,
  cancellable: any = null,
): Promise<OperationResult> {
  try {
    checkLayoutText(serializedLayout);
    const layout: unknown = JSON.parse(serializedLayout);
    assertLayout(layout);
    if (layoutWindowsInApplyOrder(layout).length === 0) {
      return result(['Select at least one window.'], []);
    }
    if (layoutExists(layout.name) && !force) {
      return result([existingLayoutError(layout.name)], []);
    }

    const path = await writeLayout(layout, force, cancellable);
    return result([], [`Wrote ${path}`]);
  } catch (error) {
    return result([String(error)], []);
  }
}

function existingLayoutError(name: string): string {
  return `Layout already exists: ${name}. Use --force to replace it or choose another name.`;
}

function captureWindow(window: any, errors: string[]): LayoutWindow | null {
  const details = capturedWindowDetails(window);
  const monitor = getMonitorRect(details.monitorIndex);

  if (monitor === null) {
    errors.push(
      `Skipped window on unavailable monitor ${details.monitorIndex}: ${abbreviated(details.title, 256)}`,
    );
    return null;
  }

  if (!details.appId) {
    errors.push(
      `Skipped window without app id or command: ${abbreviated(details.title, 256)}`,
    );
    return null;
  }

  const match = buildMatch(details.appId, details.wmClass);

  return {
    label: makeLabel(details.appName, details.title),
    appId: details.appId,
    title: details.title,
    ...(match ? { match } : {}),
    monitor: details.monitorIndex,
    position: detectPosition(details.rect, monitor),
    ...(window.minimized ? { minimized: true } : {}),
  };
}

function buildMatch(
  appId: string | undefined,
  wmClass: string | undefined,
): WindowMatch | undefined {
  const match = {
    ...(appId ? { appId } : {}),
    ...(wmClass ? { wmClass } : {}),
  };

  return Object.keys(match).length > 0 ? match : undefined;
}

function makeLabel(appName: string | undefined, title: string): string {
  if (appName !== undefined && title !== '') {
    return `${appName} - ${title}`;
  }
  return appName ?? title ?? 'Window';
}

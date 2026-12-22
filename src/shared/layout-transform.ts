import { copyLayout } from './copy.js';
import type { LayoutFile, WindowPosition } from './layout.js';
import { layoutWindowsInApplyOrder } from './layout.js';

/**
 * Indices follow layoutWindowsInApplyOrder and are zero-based.
 */
export function selectCapturedWindows(
  layout: LayoutFile,
  indices: readonly number[],
): LayoutFile {
  const selected = new Set(indices);
  const targets = layoutWindowsInApplyOrder(layout);
  if (selected.size === 0) {
    throw new Error('Select at least one window.');
  }
  if (
    indices.some(
      (index) =>
        !Number.isInteger(index) || index < 0 || index >= targets.length,
    )
  ) {
    throw new Error('Selection contains an invalid window number.');
  }

  const workspaces: LayoutFile['workspaces'] = Object.create(null);
  const sticky: NonNullable<LayoutFile['sticky']> = [];

  targets.forEach((target, index) => {
    if (!selected.has(index)) {
      return;
    }

    if (target.kind === 'sticky') {
      sticky.push(target.window);
    } else {
      workspaces[target.workspaceName] ??= { windows: [] };
      workspaces[target.workspaceName].windows.push(target.window);
    }
  });

  return {
    ...(layout.$schema === undefined ? {} : { $schema: layout.$schema }),
    name: layout.name,
    workspaces,
    ...(sticky.length > 0 ? { sticky } : {}),
  };
}

export function remapLayoutWorkspaces(
  layout: LayoutFile,
  mapping: Readonly<Record<string, string>>,
): LayoutFile {
  const workspaces: LayoutFile['workspaces'] = Object.create(null);

  for (const [workspaceName, workspace] of Object.entries(layout.workspaces)) {
    const targetName = Object.hasOwn(mapping, workspaceName)
      ? mapping[workspaceName]
      : workspaceName;
    workspaces[targetName] ??= { windows: [] };
    workspaces[targetName].windows.push(...workspace.windows);
  }

  return {
    ...(layout.$schema === undefined ? {} : { $schema: layout.$schema }),
    name: layout.name,
    workspaces,
    ...(layout.sticky === undefined ? {} : { sticky: layout.sticky }),
  };
}

export function withEditorPosition(
  layout: LayoutFile,
  index: number,
  position: WindowPosition,
): LayoutFile {
  return updateEditorTarget(layout, index, (target) => {
    target.window.position = position;
  });
}

export function withEditorMonitor(
  layout: LayoutFile,
  index: number,
  monitor: number,
): LayoutFile {
  return updateEditorTarget(layout, index, (target) => {
    target.window.monitor = monitor;
  });
}

function updateEditorTarget(
  layout: LayoutFile,
  index: number,
  update: (target: {
    window: { monitor: number; position: WindowPosition };
  }) => void,
): LayoutFile {
  const copy = copyLayout(layout);
  const target = layoutWindowsInApplyOrder(copy)[index];

  if (target === undefined) {
    throw new Error(`Window ${index} does not exist in this layout.`);
  }

  update(target);
  return copy;
}

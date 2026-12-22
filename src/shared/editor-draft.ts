import type { LayoutFile, LayoutWindow, WindowPosition } from './layout.js';
import { editorTargets, type EditorTarget } from './layout-editor.js';

function copyWindow(window: LayoutWindow): LayoutWindow {
  return {
    ...window,
    position:
      typeof window.position === 'string'
        ? window.position
        : { ...window.position },
    ...(window.match ? { match: { ...window.match } } : {}),
  };
}

// An editor session changes only placement. Its window order stays fixed, so
// each target can point directly at its entry in the private working copy.
export class EditorDraft {
  readonly layout: LayoutFile;
  readonly targets: EditorTarget[];

  constructor(source: LayoutFile) {
    this.layout = {
      ...source,
      workspaces: Object.fromEntries(
        Object.entries(source.workspaces).map(([name, workspace]) => [
          name,
          { windows: workspace.windows.map(copyWindow) },
        ]),
      ),
      ...(source.sticky ? { sticky: source.sticky.map(copyWindow) } : {}),
    };
    this.targets = editorTargets(this.layout);
  }

  setPosition(index: number, position: WindowPosition): void {
    this.windowAt(index).position = position;
  }

  setMonitor(index: number, monitor: number): void {
    this.windowAt(index).monitor = monitor;
  }

  private windowAt(index: number): LayoutWindow {
    const target = this.targets[index];
    if (!target)
      throw new Error(`Window ${index} does not exist in this layout.`);
    return target.window;
  }
}

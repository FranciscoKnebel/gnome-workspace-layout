import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import {
  dragEditorPosition,
  editorRect,
  hitEditorHandle,
  hitEditorRect,
  visibleEditorTargets,
  type EditorHandle,
  type EditorRect,
  type EditorTarget,
} from '../../shared/layout-editor.js';
import { EditorDraft } from '../../shared/editor-draft.js';
import type { WindowPosition } from '../../shared/layout.js';
import type { MonitorStatus, RuntimeStatus } from '../../shared/status.js';
import { WindowRequests } from './window-requests.js';
import type { ExtensionClient } from './client.js';
import {
  canvasHandleRadius,
  canvasToMonitorPoint,
  drawEditorCanvas,
  type CanvasEntry,
  type CanvasMetrics,
} from './editor-canvas.js';
import { EditorForm } from './editor-form.js';
import { EditorWindowList } from './editor-window-list.js';
import {
  buildMonitorDropdown,
  setMonitorSelection,
} from './monitor-widgets.js';
import type { LayoutSnapshot } from '../../shared/dbus-responses.js';
import { confirmDestructive, showResult } from './ui.js';

type EditorWindowOptions = {
  parentWindow: any;
  client: ExtensionClient;
  status: RuntimeStatus;
  snapshot: LayoutSnapshot;
  onSaved: () => void;
};

type DragState = {
  handle: EditorHandle | null;
  start: WindowPosition;
};

export class EditorWindow {
  private readonly options: EditorWindowOptions;
  private readonly window: any;
  private readonly requests: WindowRequests;
  private readonly drawing: any;
  private readonly monitors: MonitorStatus[];
  private readonly viewDropdown: any;
  private readonly form: EditorForm;
  private readonly windowList: EditorWindowList;
  private readonly saveButton: any;
  private source: LayoutSnapshot;
  private draft: EditorDraft;
  private monitor: MonitorStatus;
  private selectedIndex: number | null = null;
  private pageTargets: EditorTarget[] = [];
  private visible: CanvasEntry[] = [];
  private drag: DragState | null = null;
  private metrics: CanvasMetrics = { scale: 1, offsetX: 0, offsetY: 0 };
  private updating = false;

  constructor(options: EditorWindowOptions) {
    this.options = options;
    this.monitors = options.status.monitors;
    this.monitor = this.monitors[0];
    this.source = options.snapshot;
    this.draft = new EditorDraft(this.source.layout);

    this.window = new Adw.Window({
      title: `Edit ${this.source.layout.name}`,
      default_width: 1100,
      default_height: 720,
    });
    this.window.set_transient_for(options.parentWindow);
    this.window.set_modal(true);
    this.window.set_destroy_with_parent(true);
    this.requests = new WindowRequests(this.window, (busy) => {
      this.window.set_sensitive(!busy);
      this.saveButton.set_label(busy ? 'Saving...' : 'Save layout');
    });

    const toolbar = new Adw.ToolbarView();
    const header = new Adw.HeaderBar();
    const cancelButton = new Gtk.Button({ label: 'Cancel' });
    cancelButton.connect('clicked', () => this.window.destroy());
    const revertButton = new Gtk.Button({ label: 'Revert' });
    revertButton.connect('clicked', () => this.revert());
    this.saveButton = new Gtk.Button({ label: 'Save layout' });
    this.saveButton.add_css_class('suggested-action');
    this.saveButton.connect('clicked', () => this.save());
    header.pack_start(cancelButton);
    header.pack_start(revertButton);
    header.pack_end(this.saveButton);
    toolbar.add_top_bar(header);

    const paned = new Gtk.Paned({
      orientation: Gtk.Orientation.HORIZONTAL,
      wide_handle: true,
      position: 560,
    });
    paned.set_resize_start_child(true);
    paned.set_resize_end_child(false);
    paned.set_shrink_start_child(true);
    paned.set_shrink_end_child(false);

    this.drawing = new Gtk.DrawingArea({
      hexpand: true,
      vexpand: true,
    });
    this.drawing.set_draw_func(
      (_area: any, cr: any, width: number, height: number) =>
        this.draw(cr, width, height),
    );
    this.addDragGesture();

    const leftBox = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 12,
    });
    const viewGroup = new Adw.PreferencesGroup({
      title: 'Monitor',
      description:
        'The canvas shows windows on the current page for this monitor.',
    });
    const viewRow = new Adw.ActionRow({ title: 'View' });
    this.viewDropdown = buildMonitorDropdown(
      this.monitors,
      (index) => this.changeViewMonitor(index),
      () => this.updating,
    );
    viewRow.add_suffix(this.viewDropdown);
    viewGroup.add(viewRow);
    leftBox.append(viewGroup);
    leftBox.append(this.drawing);

    this.form = new EditorForm({
      monitors: this.monitors,
      onMonitorChange: (monitor) => this.changeWindowMonitor(monitor),
      onPositionChange: (position) => this.changePosition(position),
    });
    this.windowList = new EditorWindowList((index) => this.setSelection(index));

    const page = new Adw.PreferencesPage();
    page.add(this.form.group);
    page.add(this.windowList.group);

    paned.set_start_child(leftBox);
    paned.set_end_child(page);
    toolbar.set_content(paned);
    this.window.set_content(toolbar);

    this.renderSelection(null);
  }

  present(): void {
    this.window.present();
  }

  private addDragGesture(): void {
    const gesture = new Gtk.GestureDrag();
    gesture.set_button(1);
    gesture.connect(
      'drag-begin',
      (_gesture: any, startX: number, startY: number) =>
        this.onDragBegin(startX, startY),
    );
    gesture.connect(
      'drag-update',
      (_gesture: any, offsetX: number, offsetY: number) =>
        this.onDragUpdate(offsetX, offsetY),
    );
    gesture.connect('drag-end', () => this.onDragEnd());
    this.drawing.add_controller(gesture);
  }

  private monitorSize(): { width: number; height: number } {
    const { width, height } = this.monitor;
    return { width, height };
  }

  private draw(cr: any, width: number, height: number): void {
    // Only the selected entry can change between frames. Keep its old
    // rectangle available for hit testing until Cairo paints the new one.
    const selected = this.visible.at(-1);
    if (selected && selected.index === this.selectedIndex) {
      selected.rect = editorRect(
        this.draft.targets[selected.index].window.position,
        this.monitorSize(),
      );
    }
    this.metrics = drawEditorCanvas(cr, width, height, {
      monitor: this.monitorSize(),
      entries: this.visible,
      selectedIndex: this.selectedIndex,
      selectedRect: this.selectedRect(),
    });
  }

  private selectedRect(): EditorRect | null {
    const top = this.visible.at(-1);
    return top?.index === this.selectedIndex ? top.rect : null;
  }

  private toMonitorPoint(
    widgetX: number,
    widgetY: number,
  ): { x: number; y: number } {
    return canvasToMonitorPoint(this.metrics, widgetX, widgetY);
  }

  private onDragBegin(startX: number, startY: number): void {
    this.drag = null;
    // Leaving a field may have queued a redraw just before the gesture.
    // Hit-test the frame under the pointer, then use the committed position.
    const point = this.toMonitorPoint(startX, startY);
    const selected = this.selectedRect();
    const handleRadius = canvasHandleRadius(this.metrics);
    const handle =
      selected === null ? null : hitEditorHandle(selected, point, handleRadius);

    const index =
      handle === null ? hitEditorRect(this.visible, point) : this.selectedIndex;
    if (!this.form.commitFields()) return;
    if (index !== this.selectedIndex) this.renderSelection(index);
    if (index !== null) {
      this.drag = { handle, start: this.draft.targets[index].window.position };
    }
  }

  private onDragUpdate(offsetX: number, offsetY: number): void {
    if (this.drag === null) {
      return;
    }

    this.changePosition(
      dragEditorPosition(
        this.drag.start,
        this.drag.handle,
        offsetX / this.metrics.scale,
        offsetY / this.metrics.scale,
        this.monitorSize(),
      ),
    );
  }

  private onDragEnd(): void {
    this.drag = null;
  }

  private changeViewMonitor(index: number): void {
    if (!this.form.commitFields()) {
      this.syncViewDropdown();
      return;
    }
    const monitor = this.monitors.find((item) => item.index === index);
    if (monitor) {
      this.monitor = monitor;
      const matches = (target: EditorTarget) => target.window.monitor === index;
      const first =
        this.pageTargets.find(matches) ?? this.draft.targets.find(matches);
      this.renderSelection(first?.index ?? null);
    }
  }

  private changeWindowMonitor(monitorIndex: number): void {
    if (this.selectedIndex === null) {
      return;
    }
    this.draft.setMonitor(this.selectedIndex, monitorIndex);
    this.renderSelection(this.selectedIndex);
  }

  private changePosition(position: WindowPosition): void {
    if (this.selectedIndex === null) {
      return;
    }
    this.draft.setPosition(this.selectedIndex, position);
    this.drawing.queue_draw();
    this.form.syncPosition();
  }

  private setSelection(index: number | null): void {
    if (this.form.commitFields()) this.renderSelection(index);
  }

  private renderSelection(index: number | null): void {
    this.drag = null;
    this.selectedIndex = index;
    const targets = this.draft.targets;
    const target = index === null ? undefined : targets[index];
    const monitor = this.monitors.find(
      (item) => item.index === target?.window.monitor,
    );
    if (monitor) {
      this.monitor = monitor;
    }
    this.syncViewDropdown();
    this.pageTargets = this.windowList.render(targets, index);
    this.refreshCanvas(this.pageTargets);
    this.form.setTarget(target);
  }

  private syncViewDropdown(): void {
    this.updating = true;
    try {
      setMonitorSelection(this.viewDropdown, this.monitors, this.monitor.index);
    } finally {
      this.updating = false;
    }
  }

  private refreshCanvas(targets: EditorTarget[]): void {
    const size = this.monitorSize();
    this.visible = visibleEditorTargets(
      targets,
      this.monitor.index,
      this.selectedIndex,
    ).map((target) => ({
      index: target.index,
      rect: editorRect(target.window.position, size),
      label: target.canvasLabel,
    }));
    this.drawing.queue_draw();
  }

  private revert(): void {
    this.draft = new EditorDraft(this.source.layout);
    this.monitor = this.monitors[0];
    this.renderSelection(null);
  }

  private async save(): Promise<void> {
    if (!this.form.commitFields()) {
      return;
    }
    const response = await this.requests.run(() =>
      this.options.client.updateLayout(
        this.source.layout.name,
        this.draft.layout,
        this.source.revision,
      ),
    );
    if (!response) return;

    if (!response.ok) {
      confirmDestructive(
        this.window,
        'Could not save layout',
        `${response.errors.join('\n')}\n\nReloading from disk discards your unsaved edits.`,
        'Reload from disk',
        () => this.reload(),
      );
      return;
    }

    this.window.destroy();
    this.options.onSaved();
    showResult(this.options.parentWindow, 'Layout updated', response);
  }

  private async reload(): Promise<void> {
    const response = await this.requests.run(() =>
      this.options.client.readLayout(this.source.layout.name),
    );
    if (!response) return;
    if (!response.ok) {
      showResult(this.window, 'Could not reload layout', response);
      return;
    }
    this.source = response;
    this.revert();
  }
}

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import {
  formatPercent,
  parsePercentFields,
} from '../../shared/editor-percentages.js';
import {
  relativePosition,
  type EditorTarget,
} from '../../shared/layout-editor.js';
import {
  POSITION_PRESETS,
  type RelativeRect,
  type WindowPosition,
} from '../../shared/layout.js';
import type { MonitorStatus } from '../../shared/status.js';
import {
  buildMonitorDropdown,
  setMonitorSelection,
} from './monitor-widgets.js';
import { singleLine } from './ui.js';

type EditorFormOptions = {
  monitors: MonitorStatus[];
  onMonitorChange: (monitor: number) => void;
  onPositionChange: (position: WindowPosition) => void;
};

export class EditorForm {
  readonly group: any;
  private readonly options: EditorFormOptions;
  private readonly selectionRow: any;
  private readonly workspaceRow: any;
  private readonly monitorDropdown: any;
  private readonly presetDropdown: any;
  private readonly entries: Record<string, any>;
  private readonly statusRow: any;
  private target: EditorTarget | undefined;
  private original: RelativeRect | null = null;
  private dirty = false;
  private updating = false;

  constructor(options: EditorFormOptions) {
    this.options = options;
    this.group = new Adw.PreferencesGroup({
      title: 'Selected window',
      description:
        'Drag a rectangle to move it, drag its handles to resize it, or enter exact percentages below.',
    });
    this.selectionRow = new Adw.ActionRow({
      title: 'Window',
      subtitle: 'No window selected',
    });
    this.workspaceRow = new Adw.ActionRow({
      title: 'Workspace',
      subtitle: 'None',
    });

    const monitorRow = new Adw.ActionRow({ title: 'Window monitor' });
    this.monitorDropdown = buildMonitorDropdown(
      this.options.monitors,
      (monitor) => {
        if (this.commitFields()) options.onMonitorChange(monitor);
        else this.syncMonitor();
      },
      () => this.updating,
    );
    monitorRow.add_suffix(this.monitorDropdown);

    const presetRow = new Adw.ActionRow({ title: 'Position' });
    const presetModel = new Gtk.StringList({
      strings: ['Custom', ...POSITION_PRESETS],
    });
    this.presetDropdown = new Gtk.DropDown({
      model: presetModel,
      valign: Gtk.Align.CENTER,
    });
    this.presetDropdown.connect('notify::selected', () => {
      if (this.updating) {
        return;
      }

      const position = this.presetDropdown.get_selected() - 1;
      const preset = POSITION_PRESETS[position];
      if (!this.commitFields()) {
        this.syncPreset();
        return;
      }
      if (preset !== undefined) {
        options.onPositionChange(preset);
      } else if (this.original !== null) {
        options.onPositionChange(this.original);
      }
    });
    presetRow.add_suffix(this.presetDropdown);

    this.entries = {
      x: this.buildPercentEntry(),
      y: this.buildPercentEntry(),
      width: this.buildPercentEntry(),
      height: this.buildPercentEntry(),
    };

    this.statusRow = new Adw.ActionRow({ title: 'Message', subtitle: '' });
    this.statusRow.visible = false;

    for (const row of [
      this.selectionRow,
      this.workspaceRow,
      monitorRow,
      presetRow,
      this.buildPercentRow('X', this.entries.x),
      this.buildPercentRow('Y', this.entries.y),
      this.buildPercentRow('Width', this.entries.width),
      this.buildPercentRow('Height', this.entries.height),
      this.statusRow,
    ]) {
      this.group.add(row);
    }
  }

  setTarget(target: EditorTarget | undefined): void {
    this.target = target;
    this.syncMonitor();
    this.selectionRow.set_subtitle(
      target ? singleLine(target.label) : 'No window selected',
    );
    this.workspaceRow.set_subtitle(
      target ? singleLine(target.workspaceLabel) : 'None',
    );
    this.monitorDropdown.set_sensitive(target !== undefined);
    this.syncPosition();
    this.presetDropdown.set_sensitive(this.original !== null);
    for (const entry of Object.values(this.entries)) {
      entry.set_sensitive(this.original !== null);
    }
  }

  syncPosition(): void {
    const target = this.target;
    const monitor = this.options.monitors.find(
      (entry) => entry.index === target?.window.monitor,
    );
    this.statusRow.visible = false;
    this.dirty = false;
    this.original =
      target && monitor
        ? relativePosition(target.window.position, monitor)
        : null;
    this.syncPreset();
    this.updateControls(() => {
      for (const key of ['x', 'y', 'width', 'height'] as const) {
        const text = this.original ? formatPercent(this.original[key]) : '';
        if (this.entries[key].get_text() !== text)
          this.entries[key].set_text(text);
      }
    });
    if (target && !monitor) {
      this.showStatus(
        `Monitor ${target.window.monitor} is unavailable. Choose a window monitor.`,
      );
    }
  }

  private updateControls(update: () => void): void {
    this.updating = true;
    try {
      update();
    } finally {
      this.updating = false;
    }
  }

  private syncMonitor(): void {
    this.updateControls(() =>
      setMonitorSelection(
        this.monitorDropdown,
        this.options.monitors,
        this.target?.window.monitor,
      ),
    );
  }

  private syncPreset(): void {
    const position = this.target?.window.position;
    const selected =
      typeof position === 'string' ? POSITION_PRESETS.indexOf(position) + 1 : 0;
    if (selected !== this.presetDropdown.get_selected()) {
      this.updateControls(() => this.presetDropdown.set_selected(selected));
    }
  }

  commitFields(): boolean {
    if (this.updating || !this.dirty || this.original === null) {
      return true;
    }
    const position = parsePercentFields(
      {
        x: this.entries.x.get_text(),
        y: this.entries.y.get_text(),
        width: this.entries.width.get_text(),
        height: this.entries.height.get_text(),
      },
      this.original,
    );
    if (position === null) {
      this.showStatus(
        'Enter percentages from 0 to 100. Width and height must be greater than zero.',
      );
      return false;
    }
    this.options.onPositionChange(position);
    return true;
  }

  private showStatus(message: string): void {
    this.statusRow.set_subtitle(singleLine(message));
    this.statusRow.visible = true;
  }

  private buildPercentEntry(): any {
    const entry = new Gtk.Entry({
      width_chars: 7,
      valign: Gtk.Align.CENTER,
    });
    entry.connect('changed', () => {
      if (!this.updating) {
        this.dirty = true;
      }
    });
    entry.connect('activate', () => this.commitFields());
    const focus = new Gtk.EventControllerFocus();
    focus.connect('leave', () => this.commitFields());
    entry.add_controller(focus);
    return entry;
  }

  private buildPercentRow(title: string, entry: any): any {
    const row = new Adw.ActionRow({ title: `${title} (%)` });
    row.add_suffix(entry);
    return row;
  }
}

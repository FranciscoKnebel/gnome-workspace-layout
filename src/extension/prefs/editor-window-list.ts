import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import type { EditorTarget } from '../../shared/layout-editor.js';
import { ItemPager } from './item-pager.js';
import { RowGroup, singleLine } from './ui.js';

type WindowRow = {
  target: EditorTarget;
  row: any;
  marker: any;
  monitor: number;
};

export class EditorWindowList {
  readonly group: any;
  private readonly rows: RowGroup;
  private readonly pager: ItemPager;
  private entries: WindowRow[] = [];
  private targets: EditorTarget[] = [];

  constructor(private readonly onSelect: (index: number) => void) {
    this.group = new Adw.PreferencesGroup({
      title: 'Windows in this layout',
      description: 'Select a window to edit its placement.',
    });
    this.pager = new ItemPager(this.group, onSelect);
    this.rows = new RowGroup(this.group);
  }

  render(
    targets: EditorTarget[],
    selectedIndex: number | null,
  ): EditorTarget[] {
    const changed = targets !== this.targets;
    const page = this.pager.show(
      targets,
      selectedIndex ?? (changed ? 0 : undefined),
    );
    if (changed || this.entries[0]?.target !== page.items[0]) {
      this.targets = targets;
      this.rows.clear();
      this.entries = page.items.map((target) => this.buildRow(target));
    }

    for (const entry of this.entries) {
      entry.marker.visible = entry.target.index === selectedIndex;
      if (entry.monitor !== entry.target.window.monitor) {
        entry.monitor = entry.target.window.monitor;
        entry.row.set_subtitle(subtitle(entry.target));
      }
    }
    return page.items;
  }

  private buildRow(target: EditorTarget): WindowRow {
    const row = new Adw.ActionRow({
      title: singleLine(target.label),
      subtitle: subtitle(target),
      activatable: true,
      subtitle_lines: 2,
    });
    const marker = new Gtk.Image({ icon_name: 'emblem-default-symbolic' });
    row.add_prefix(marker);
    row.connect('activated', () => this.onSelect(target.index));
    this.rows.add(row);
    return { target, row, marker, monitor: target.window.monitor };
  }
}

function subtitle(target: EditorTarget): string {
  return `${singleLine(target.workspaceLabel)} | Monitor ${target.window.monitor}`;
}

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import { plainTextLine, workspaceDisplayName } from '../../shared/display.js';
import { remapLayoutWorkspaces } from '../../shared/layout-transform.js';
import type { LayoutSnapshot } from '../../shared/dbus-responses.js';
import { ItemPager } from './item-pager.js';
import { WindowRequests } from './window-requests.js';
import type { ExtensionClient } from './client.js';
import { RowGroup, showResult, singleLine } from './ui.js';

type RemapDialogOptions = {
  parentWindow: any;
  client: ExtensionClient;
  snapshot: LayoutSnapshot;
  missing: string[];
  workspaceNames: string[];
  onSaved: () => void;
};

export class RemapDialog {
  private readonly options: RemapDialogOptions;
  private readonly window: any;
  private readonly requests: WindowRequests;
  private readonly pager: ItemPager;
  private readonly rows: RowGroup;
  private readonly destinations: any;
  private readonly selections: Uint32Array;
  private readonly errorRow: any;
  private readonly saveButton: any;
  private readonly cancelButton: any;

  constructor(options: RemapDialogOptions) {
    this.options = options;
    this.window = new Adw.Window({
      title: 'Remap workspaces',
      default_width: 620,
      default_height: 480,
    });
    this.window.set_transient_for(options.parentWindow);
    this.window.set_modal(true);
    this.window.set_destroy_with_parent(true);
    this.requests = new WindowRequests(this.window, (busy) => {
      this.window.set_sensitive(!busy);
      this.saveButton.set_label(busy ? 'Saving...' : 'Save remap');
    });

    const toolbar = new Adw.ToolbarView();
    const header = new Adw.HeaderBar();
    this.cancelButton = new Gtk.Button({ label: 'Cancel' });
    this.cancelButton.connect('clicked', () => this.window.destroy());
    this.saveButton = new Gtk.Button({ label: 'Save remap' });
    this.saveButton.add_css_class('suggested-action');
    this.saveButton.connect('clicked', () => this.save());
    header.pack_start(this.cancelButton);
    header.pack_end(this.saveButton);
    toolbar.add_top_bar(header);

    const page = new Adw.PreferencesPage();
    const group = new Adw.PreferencesGroup({
      title: 'Missing workspaces',
      description:
        'Choose a current workspace for each name used by the layout. The layout file is updated in place.',
    });
    page.add(group);

    this.errorRow = new Adw.ActionRow({
      title: 'Status',
      subtitle: '',
      visible: false,
    });
    this.errorRow.add_prefix(
      new Gtk.Image({ icon_name: 'dialog-error-symbolic' }),
    );
    group.add(this.errorRow);
    this.pager = new ItemPager(group, (index) => this.showPage(index));
    this.rows = new RowGroup(group);
    this.destinations = new Gtk.StringList({
      strings: [
        'Select a workspace',
        ...options.workspaceNames.map(
          (name, index) =>
            `${index + 1}. ${plainTextLine(workspaceDisplayName(name))}`,
        ),
      ],
    });
    this.selections = new Uint32Array(options.missing.length);
    if (this.options.workspaceNames.length === 0) {
      group.add(
        new Adw.ActionRow({
          title: 'Current workspaces are unavailable',
          subtitle:
            'Refresh the status page and start the extension before remapping.',
        }),
      );
      this.saveButton.set_sensitive(false);
    } else {
      this.showPage(0);
    }

    toolbar.set_content(page);
    this.window.set_content(toolbar);
  }

  private showPage(index: number): void {
    const page = this.pager.show(this.options.missing, index);
    this.rows.clear();
    for (const [offset, source] of page.items.entries()) {
      const item = page.first + offset;
      const row = new Adw.ActionRow({
        title: `${item + 1}. ${singleLine(workspaceDisplayName(source))}`,
        subtitle: 'Missing workspace referenced by this layout',
      });
      const dropDown = new Gtk.DropDown({
        model: this.destinations,
        valign: Gtk.Align.CENTER,
      });
      dropDown.set_selected(this.selections[item]);
      dropDown.connect('notify::selected', () => {
        this.selections[item] = dropDown.get_selected();
        this.errorRow.visible = false;
      });
      row.add_suffix(dropDown);
      this.rows.add(row);
    }
  }

  present(): void {
    this.window.present();
  }

  private async save(): Promise<void> {
    const mapping = new Map<string, string>();

    for (const [index, source] of this.options.missing.entries()) {
      const destination =
        this.options.workspaceNames[this.selections[index] - 1];
      if (destination === undefined) {
        this.showPage(index);
        this.showError(
          `Choose a workspace for item ${index + 1} (${workspaceDisplayName(source)}).`,
        );
        return;
      }

      mapping.set(source, destination);
    }

    const { layout, revision } = this.options.snapshot;
    const remapped = remapLayoutWorkspaces(layout, mapping);
    const saved = await this.requests.run(() =>
      this.options.client.updateLayout(
        layout.name,
        remapped,
        revision,
        this.options.workspaceNames,
      ),
    );
    if (!saved) return;

    if (!saved.ok) {
      this.showError(saved.errors.join('\n'));
      return;
    }

    this.window.destroy();
    this.options.onSaved();
    showResult(this.options.parentWindow, 'Workspaces remapped', saved);
  }

  private showError(message: string): void {
    this.errorRow.set_subtitle(singleLine(message));
    this.errorRow.set_subtitle_selectable(true);
    this.errorRow.visible = true;
  }
}

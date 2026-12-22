import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import { plural, workspaceDisplayName } from '../../shared/display.js';
import { selectCapturedWindows } from '../../shared/layout-transform.js';
import {
  layoutWindowsInApplyOrder,
  validateLayoutName,
  type LayoutFile,
  type LayoutWindowTarget,
} from '../../shared/layout.js';
import type { LayoutSummary } from '../../shared/layout-summary.js';
import type { OperationResult } from '../../shared/result.js';
import { previewResult } from '../../shared/result-preview.js';
import type { WindowRequests } from './window-requests.js';
import type { ExtensionClient } from './client.js';
import { ItemPager } from './item-pager.js';
import {
  copyDetailsButton,
  formatWindowDetails,
  formatWindowTitle,
  RowGroup,
  singleLine,
} from './ui.js';

type CapturePageOptions = {
  client: ExtensionClient;
  requests: WindowRequests;
  onSaved: (result: OperationResult) => void;
};

export class CapturePage {
  readonly page: any;
  private readonly options: CapturePageOptions;
  private readonly formGroup: any;
  private readonly previewGroup: any;
  private readonly saveGroup: any;
  private readonly resultGroup: any;
  private readonly nameRow: any;
  private readonly includeMinimizedRow: any;
  private readonly forceRow: any;
  private readonly nameStatusRow: any;
  private readonly previewButton: any;
  private readonly saveButton: any;
  private readonly discardButton: any;
  private readonly resultRows: RowGroup;
  private readonly pager: ItemPager;
  private readonly previewRows: RowGroup;
  private targets: LayoutWindowTarget[] = [];
  private selected = new Set<number>();
  private preview: LayoutFile | null = null;
  private layouts: LayoutSummary[] = [];
  private completeList = false;
  private connected = false;
  private busy = false;

  constructor(options: CapturePageOptions) {
    this.options = options;
    this.page = new Adw.PreferencesPage({
      title: 'Capture',
      icon_name: 'camera-photo-symbolic',
    });
    this.formGroup = new Adw.PreferencesGroup({
      title: 'Capture the current arrangement',
      description:
        'The preview is a snapshot. It does not close, move, or minimize any live window.',
    });
    this.previewGroup = new Adw.PreferencesGroup({
      title: 'Windows to keep',
      description: 'Unchecked windows are left out of the saved layout.',
    });
    this.previewGroup.visible = false;
    this.pager = new ItemPager(this.previewGroup, (index) =>
      this.showPage(index),
    );
    this.previewRows = new RowGroup(this.previewGroup);
    this.saveGroup = new Adw.PreferencesGroup();
    this.saveGroup.visible = false;
    this.resultGroup = new Adw.PreferencesGroup({ title: 'Result' });
    this.resultGroup.visible = false;
    this.resultRows = new RowGroup(this.resultGroup);

    this.nameRow = new Adw.EntryRow({ title: 'Layout name' });
    this.includeMinimizedRow = new Adw.SwitchRow({
      title: 'Include minimized windows',
      subtitle: 'Captured minimized windows stay minimized in the layout.',
    });
    this.forceRow = new Adw.SwitchRow({
      title: 'Replace an existing layout',
      subtitle: 'Overwrites the layout file with the same name.',
    });
    this.nameStatusRow = new Adw.ActionRow({
      title: 'Name',
      subtitle: 'Enter a name for the new layout.',
    });

    const previewActionRow = new Adw.ActionRow({
      title: 'Preview current windows',
      subtitle: 'Reads the arrangement without saving anything.',
    });
    this.previewButton = new Gtk.Button({
      label: 'Preview',
      valign: Gtk.Align.CENTER,
    });
    this.previewButton.add_css_class('suggested-action');
    this.previewButton.connect('clicked', () => this.previewCapture());
    previewActionRow.add_suffix(this.previewButton);

    const saveActionRow = new Adw.ActionRow({
      title: 'Save layout',
      subtitle: 'Only the checked windows are written to the layout file.',
    });
    this.saveButton = new Gtk.Button({
      label: 'Save layout',
      valign: Gtk.Align.CENTER,
    });
    this.saveButton.add_css_class('suggested-action');
    this.saveButton.connect('clicked', () => this.saveLayout());
    saveActionRow.add_suffix(this.saveButton);

    const discardActionRow = new Adw.ActionRow({
      title: 'Discard preview',
      subtitle: 'Keeps the current layout files unchanged.',
    });
    this.discardButton = new Gtk.Button({
      label: 'Discard',
      valign: Gtk.Align.CENTER,
    });
    this.discardButton.connect('clicked', () => this.clearPreview());
    discardActionRow.add_suffix(this.discardButton);

    this.saveGroup.add(saveActionRow);
    this.saveGroup.add(discardActionRow);

    this.formGroup.add(this.nameRow);
    this.formGroup.add(this.includeMinimizedRow);
    this.formGroup.add(this.forceRow);
    this.formGroup.add(this.nameStatusRow);
    this.formGroup.add(previewActionRow);

    this.page.add(this.formGroup);
    this.page.add(this.previewGroup);
    this.page.add(this.saveGroup);
    this.page.add(this.resultGroup);

    this.nameRow.connect('notify::text', () => this.onNameChanged());
    this.includeMinimizedRow.connect('notify::active', () =>
      this.clearPreview(),
    );
    this.forceRow.connect('notify::active', () => this.onNameChanged());
  }

  setBusy(busy: boolean): void {
    this.busy = busy;
    this.updateSensitivity();
  }

  setLayouts(
    layouts: LayoutSummary[],
    connected: boolean,
    complete: boolean,
  ): void {
    this.layouts = layouts;
    this.connected = connected;
    this.completeList = connected && complete;
    this.updateNameStatus();
    this.updateSensitivity();
  }

  focusName(): void {
    this.nameRow.grab_focus();
  }

  startCapture(): void {
    this.clearPreview();
    this.resultGroup.visible = false;
    this.focusName();
  }

  private onNameChanged(): void {
    this.clearPreview();
    this.updateNameStatus();
  }

  private updateNameStatus(): void {
    const name = this.nameRow.get_text();
    const nameErrors = validateLayoutName(name);

    if (nameErrors.length > 0) {
      this.nameStatusRow.set_subtitle(nameErrors[0]);
    } else if (this.layouts.some((layout) => layout.name === name)) {
      this.nameStatusRow.set_subtitle(
        this.forceRow.get_active()
          ? 'The existing layout with this name will be replaced.'
          : 'This name already exists. Enable Replace an existing layout to overwrite it.',
      );
    } else if (!this.completeList) {
      this.nameStatusRow.set_subtitle(
        'Preview will check whether this name already exists.',
      );
    } else {
      this.nameStatusRow.set_subtitle('New layout.');
    }
  }

  private updateSensitivity(): void {
    this.previewGroup.set_sensitive(!this.busy);
    this.nameRow.set_sensitive(!this.busy);
    this.includeMinimizedRow.set_sensitive(!this.busy);
    this.forceRow.set_sensitive(!this.busy);
    this.previewButton.set_sensitive(!this.busy && this.connected);
    this.saveButton.set_sensitive(
      !this.busy &&
        this.connected &&
        this.preview !== null &&
        this.selected.size > 0,
    );
    this.discardButton.set_sensitive(!this.busy && this.preview !== null);
  }

  private async previewCapture(): Promise<void> {
    const name = this.nameRow.get_text();
    const nameErrors = validateLayoutName(name);

    if (nameErrors.length > 0) {
      this.showMessages({
        ok: false,
        errors: nameErrors,
        messages: [],
      });
      return;
    }

    this.clearPreview();
    const preview = await this.options.requests.run(() =>
      this.options.client.previewSetup(
        name,
        this.includeMinimizedRow.get_active(),
        this.forceRow.get_active(),
      ),
    );
    if (!preview) return;

    if (!preview.ok || preview.layout === undefined) {
      this.showMessages(preview);
      return;
    }

    this.preview = preview.layout;
    this.targets = layoutWindowsInApplyOrder(preview.layout);
    this.selected = new Set(this.targets.keys());
    this.showPage(0);
    this.previewGroup.visible = true;
    this.saveGroup.visible = true;
    this.resultGroup.visible = false;
    this.updateSensitivity();
  }

  private showPage(index: number): void {
    this.previewRows.clear();

    const page = this.pager.show(this.targets, index);
    const groups = new Map<
      string | null,
      Array<{ index: number; target: LayoutWindowTarget }>
    >();

    page.items.forEach((target, offset) => {
      const label = target.kind === 'sticky' ? null : target.workspaceName;
      const group = groups.get(label) ?? [];
      group.push({ index: page.first + offset, target });
      groups.set(label, group);
    });

    for (const [label, entries] of groups) {
      const expander = new Adw.ExpanderRow({
        title: singleLine(
          label === null
            ? 'All workspaces (sticky)'
            : workspaceDisplayName(label),
        ),
        subtitle: plural(entries.length, 'window'),
      });
      expander.set_expanded(true);

      for (const entry of entries) {
        const windowRow = new Adw.ActionRow({
          title: formatWindowTitle(entry.target.window),
          subtitle: formatWindowDetails(entry.target.window),
        });
        windowRow.set_subtitle_lines(2);
        const check = new Gtk.CheckButton({
          active: this.selected.has(entry.index),
          valign: Gtk.Align.CENTER,
        });
        check.connect('toggled', () => {
          if (check.get_active()) this.selected.add(entry.index);
          else this.selected.delete(entry.index);
          this.updateSensitivity();
        });
        windowRow.add_suffix(check);
        expander.add_row(windowRow);
      }

      this.previewRows.add(expander);
    }
  }

  private async saveLayout(): Promise<void> {
    if (this.preview === null) {
      return;
    }

    let selected: LayoutFile;
    try {
      selected = selectCapturedWindows(this.preview, [...this.selected]);
    } catch (error) {
      this.showMessages({
        ok: false,
        errors: [error instanceof Error ? error.message : String(error)],
        messages: [],
      });
      return;
    }

    const response = await this.options.requests.run(() =>
      this.options.client.saveSetup(selected, this.forceRow.get_active()),
    );
    if (!response) return;

    if (!response.ok) {
      this.showMessages(response);
      return;
    }

    this.clearPreview();
    this.options.onSaved(response);
  }

  private clearPreview(): void {
    this.preview = null;
    this.previewRows.clear();
    this.selected.clear();
    this.targets = [];
    this.previewGroup.visible = false;
    this.saveGroup.visible = false;
    this.updateSensitivity();
  }

  private showMessages(messageResult: OperationResult): void {
    this.resultRows.clear();
    const { summary, messages, errors } = previewResult(messageResult);
    this.resultGroup.visible = messages.length + errors.length > 0;
    if (summary) {
      const row = new Adw.ActionRow({ title: 'Summary', subtitle: summary });
      row.add_suffix(copyDetailsButton(messageResult));
      this.resultRows.add(row);
    }

    for (const message of messages) {
      const row = new Adw.ActionRow({
        title: 'Message',
        subtitle: singleLine(message),
      });
      row.add_prefix(new Gtk.Image({ icon_name: 'emblem-ok-symbolic' }));
      this.resultRows.add(row);
    }

    for (const error of errors) {
      const row = new Adw.ActionRow({
        title: 'Error',
        subtitle: singleLine(error),
      });
      row.set_subtitle_selectable(true);
      row.add_prefix(new Gtk.Image({ icon_name: 'dialog-error-symbolic' }));
      this.resultRows.add(row);
    }
  }
}

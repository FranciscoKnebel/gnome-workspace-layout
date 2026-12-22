import { createAlert } from './alert.js';
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {
  duplicateWorkspaceNames,
  findWorkspaceIndex,
} from '../../shared/workspace-names.js';
import {
  layoutEnvironment,
  summarizeLayout,
  type ApplyPreflight,
  type LayoutSummary,
} from '../../shared/layout-summary.js';
import type { RuntimeStatus } from '../../shared/status.js';
import { layoutsDir } from '../paths.js';
import { CapturePage } from './capture-page.js';
import { WindowRequests } from './window-requests.js';
import { ExtensionClient } from './client.js';
import { EditorWindow } from './editor-window.js';
import { LayoutsPage } from './layouts-page.js';
import { RemapDialog } from './remap-dialog.js';
import { StatusPage } from './status-page.js';
import {
  confirmDestructive,
  showError,
  showResult,
  targetPreview,
} from './ui.js';

export class WorkspaceLayoutApp {
  private readonly window: any;
  private readonly client: ExtensionClient;
  private readonly layoutsPage: LayoutsPage;
  private readonly capturePage: CapturePage;
  private readonly statusPage: StatusPage;
  private status: RuntimeStatus | null = null;
  private cursors: string[] = [];
  private readonly requests: WindowRequests;

  constructor(window: any) {
    this.window = window;
    this.client = new ExtensionClient();
    this.requests = new WindowRequests(window, (busy) => this.setBusy(busy));
    this.layoutsPage = new LayoutsPage({
      onApply: (name) => this.onApply(name),
      onRemap: (summary) => this.onRemap(summary),
      onEdit: (summary) => this.onEdit(summary),
      onDelete: (summary) => this.onDelete(summary),
      onOpenLayout: (summary) => this.onOpenLayout(summary),
      onCapture: () => this.showCapture(),
      onRefresh: () => this.refresh(),
      onPrevious: () => this.refresh(this.cursors.slice(0, -1)),
      onNext: (after) => this.refresh([...this.cursors, after]),
    });
    this.capturePage = new CapturePage({
      client: this.client,
      requests: this.requests,
      onSaved: (response) => {
        this.window.set_visible_page(this.layoutsPage.page);
        this.refresh();
        showResult(this.window, 'Layout saved', response);
      },
    });
    this.statusPage = new StatusPage({
      onRefresh: () => this.refresh(),
      onOpenLayoutsFolder: () => this.openLayoutsFolder(),
    });
  }

  attach(): void {
    this.window.add(this.layoutsPage.page);
    this.window.add(this.capturePage.page);
    this.window.add(this.statusPage.page);
    this.refresh();
  }

  async refresh(cursors: string[] = []): Promise<void> {
    const responses = await this.requests.run(() =>
      Promise.all([
        this.client.getStatus(),
        this.client.listLayouts(cursors.at(-1) ?? null),
      ]),
    );
    if (!responses) {
      return;
    }
    const [statusResponse, layoutsResponse] = responses;

    this.status = statusResponse.status;
    this.cursors = layoutsResponse.ok ? cursors : [];
    this.layoutsPage.setLayouts(layoutsResponse, this.cursors.length + 1);
    this.capturePage.setLayouts(
      layoutsResponse.layouts,
      layoutsResponse.ok,
      this.cursors.length === 0 && layoutsResponse.nextAfter === null,
    );
    this.statusPage.setStatus(
      this.status,
      statusResponse.ok ? null : statusResponse.errors.join('\n'),
    );
  }

  private showCapture(): void {
    this.capturePage.startCapture();
    this.window.set_visible_page(this.capturePage.page);
  }

  private async onApply(name: string): Promise<void> {
    const context = await this.readCurrentLayout(name);
    if (!context) return;
    const { snapshot, status } = context;
    const environment = layoutEnvironment(status);
    const summary = summarizeLayout(snapshot.layout, environment, { name });
    const preflight = { name, revision: snapshot.revision, environment };

    if (summary.missingWorkspaceCount > 0 || summary.missingMonitorCount > 0) {
      this.showPreflightDialog(summary, preflight);
      return;
    }

    await this.applyLayout(preflight);
  }

  private showPreflightDialog(
    summary: LayoutSummary,
    preflight: ApplyPreflight,
  ): void {
    const lines: string[] = [];

    if (summary.missingWorkspaceCount > 0) {
      lines.push(
        `Missing workspaces: ${targetPreview(summary.missingWorkspaces, summary.missingWorkspaceCount)}.`,
      );
    }

    if (summary.missingMonitorCount > 0) {
      lines.push(
        `Missing monitors: ${targetPreview(summary.missingMonitors, summary.missingMonitorCount)}.`,
      );
    }

    lines.push(
      'Applying now will skip the affected windows and report errors. Remap workspaces first to use the current workspace names.',
    );

    const { dialog, present } = createAlert(this.window, {
      heading: 'Layout needs attention',
      body: lines.join('\n'),
    });
    dialog.add_response('cancel', 'Cancel');

    if (summary.missingWorkspaceCount > 0) {
      dialog.add_response('remap', 'Remap workspaces');
      dialog.set_response_appearance('remap', Adw.ResponseAppearance.SUGGESTED);
      dialog.set_default_response('remap');
    } else {
      dialog.set_default_response('cancel');
    }

    dialog.add_response('apply', 'Apply anyway');
    dialog.set_response_appearance('apply', Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.set_close_response('cancel');
    dialog.connect('response', (_dialog: any, response: string) => {
      if (response === 'remap') {
        this.onRemap(summary);
      } else if (response === 'apply') {
        this.applyLayout(preflight);
      }
    });
    present();
  }

  private async applyLayout(preflight: ApplyPreflight): Promise<void> {
    const response = await this.requests.run(() => {
      this.layoutsPage.setApplying(preflight.name);
      return this.client.apply(preflight);
    });
    if (response) {
      showResult(
        this.window,
        response.ok ? 'Layout applied' : 'Layout applied with errors',
        response,
      );
    }
  }

  private async onRemap(summary: LayoutSummary): Promise<void> {
    const context = await this.readCurrentLayout(summary.name);
    if (!context) return;
    const { snapshot, status } = context;
    const names = status.workspaces.map((workspace) => workspace.name);
    const duplicates = duplicateWorkspaceNames(names);
    if (duplicates.length > 0) {
      showError(
        this.window,
        'Duplicate workspace names',
        `Give each workspace a unique name before remapping. Duplicates: ${duplicates.join(', ')}.`,
      );
      return;
    }

    const missing = Object.keys(snapshot.layout.workspaces).filter(
      (name) => findWorkspaceIndex(names, name) === null,
    );
    if (missing.length === 0) {
      showError(
        this.window,
        'Nothing to remap',
        'This layout does not reference missing workspaces.',
      );
      return;
    }

    const dialog = new RemapDialog({
      parentWindow: this.window,
      client: this.client,
      snapshot,
      missing,
      workspaceNames: names,
      onSaved: () => this.refresh(),
    });
    dialog.present();
  }

  private async onEdit(summary: LayoutSummary): Promise<void> {
    const context = await this.readCurrentLayout(summary.name);
    if (!context) return;
    const { snapshot, status } = context;
    if (status.monitors.length === 0) {
      showError(
        this.window,
        'Monitors unavailable',
        'Refresh the status page and make sure the extension is running before editing positions.',
      );
      return;
    }

    const editor = new EditorWindow({
      parentWindow: this.window,
      client: this.client,
      snapshot,
      status,
      onSaved: () => this.refresh(),
    });
    editor.present();
  }

  private async readCurrentLayout(name: string) {
    const responses = await this.requests.run(() =>
      Promise.all([this.client.readLayout(name), this.client.getStatus()]),
    );
    if (!responses) return;
    const [response, statusResponse] = responses;
    if (!statusResponse.status) {
      showError(
        this.window,
        'Could not read the current monitors and workspaces',
        statusResponse.errors.join('\n'),
      );
      return;
    }

    if (!response.ok) {
      showError(
        this.window,
        'Could not read layout',
        response.errors.join('\n') ||
          'The extension did not return the layout.',
      );
      return;
    }

    return { snapshot: response, status: statusResponse.status };
  }

  private onDelete(summary: LayoutSummary): void {
    const { name, revision } = summary;
    if (!revision) {
      showError(
        this.window,
        'Could not verify the file',
        'Refresh the list before deleting this layout.',
      );
      return;
    }
    confirmDestructive(
      this.window,
      'Delete layout?',
      `This removes ${name}.json from disk. This action cannot be undone.`,
      'Delete',
      async () => {
        const response = await this.requests.run(() =>
          this.client.deleteLayout(name, revision),
        );
        if (!response) {
          return;
        }

        this.refresh();
        showResult(
          this.window,
          response.ok ? 'Layout deleted' : 'Could not delete layout',
          response,
        );
      },
    );
  }

  private onOpenLayout(summary: LayoutSummary): void {
    if (summary.path === undefined) {
      showError(
        this.window,
        'Layout file unavailable',
        'The extension did not return the layout file path.',
      );
      return;
    }

    this.openUri(Gio.File.new_for_path(summary.path).get_uri());
  }

  private openLayoutsFolder(): void {
    const directory = this.status?.layoutsDir ?? layoutsDir();

    if (!GLib.file_test(directory, GLib.FileTest.IS_DIR)) {
      showError(
        this.window,
        'Layouts folder not found',
        `No layouts folder exists yet at ${directory}. Capture a layout first.`,
      );
      return;
    }

    this.openUri(Gio.File.new_for_path(directory).get_uri());
  }

  private openUri(uri: string): void {
    try {
      Gio.AppInfo.launch_default_for_uri(uri, null);
    } catch (error) {
      showError(
        this.window,
        'Could not open file',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private setBusy(busy: boolean): void {
    if (!busy) this.layoutsPage.setApplying(null);
    this.layoutsPage.setBusy(busy);
    this.capturePage.setBusy(busy);
    this.statusPage.setBusy(busy);
  }
}

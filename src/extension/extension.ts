import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { assertRemapWorkspaces } from '../shared/workspace-names.js';
import { layoutEnvironment } from '../shared/layout-summary.js';
import { LAYOUT_SCHEMA_ID } from '../shared/layout.js';
import {
  listLayoutsResult,
  readLayoutResult,
  readLayoutFailure,
  statusResult,
} from '../shared/dbus-responses.js';
import { applyLayout } from './apply-service.js';
import { BUS_NAME, DBUS_XML, OBJECT_PATH } from './constants.js';
import {
  captureLayout,
  previewCapture,
  saveCapture,
} from './capture-service.js';
import { layoutAccess } from './layout-file.js';
import { listLayouts } from './layout-list.js';
import { deleteLayout, readLayout, updateLayout } from './layout-store.js';
import { OperationGate } from './operation-gate.js';
import { layoutsDir } from './paths.js';
import { result, type OperationResult } from '../shared/result.js';
import { runtimeStatus } from './status-service.js';
import {
  cancelWindowWaits,
  enableWindowWaits,
  getMonitorCount,
  getWorkspaceCount,
  getWorkspaceNames,
} from './shell.js';

export default class WorkspaceLayoutExtension extends Extension {
  private dbusObject: any = null;
  private busOwnerId = 0;
  private operations = new OperationGate();
  private fileRequests: any;

  override enable(): void {
    enableWindowWaits();
    this.fileRequests = new Gio.Cancellable();

    const iface = Gio.DBusExportedObject.wrapJSObject(DBUS_XML, this);
    iface.export(Gio.DBus.session, OBJECT_PATH);
    this.dbusObject = iface;
    this.busOwnerId = Gio.bus_own_name_on_connection(
      Gio.DBus.session,
      BUS_NAME,
      Gio.BusNameOwnerFlags.REPLACE,
      null,
      null,
    );
    console.log('Workspace Layout enabled');
  }

  override disable(): void {
    cancelWindowWaits();
    this.fileRequests.cancel();

    if (this.dbusObject !== null) {
      this.dbusObject.unexport();
      this.dbusObject = null;
    }

    if (this.busOwnerId !== 0) {
      Gio.bus_unown_name(this.busOwnerId);
      this.busOwnerId = 0;
    }

    console.log('Workspace Layout disabled');
  }

  ApplyAsync([name]: [string], invocation: any): Promise<void> {
    return this.runGated(invocation, () =>
      applyLayout(name, undefined, this.fileRequests),
    );
  }

  ApplyCheckedAsync(
    [name, revision, workspaces, monitors]: [
      string,
      string,
      string[],
      number[],
    ],
    invocation: any,
  ): Promise<void> {
    return this.runGated(invocation, () =>
      applyLayout(
        name,
        { revision, environment: { workspaces, monitors } },
        this.fileRequests,
      ),
    );
  }

  SetupAsync(
    [name, includeMinimized]: [string, boolean],
    invocation: any,
  ): Promise<void> {
    return this.runGated(invocation, () =>
      captureLayout(name, includeMinimized, false, this.fileRequests),
    );
  }

  SetupForceAsync(
    [name, includeMinimized]: [string, boolean],
    invocation: any,
  ): Promise<void> {
    return this.runGated(invocation, () =>
      captureLayout(name, includeMinimized, true, this.fileRequests),
    );
  }

  PreviewSetupAsync(
    [name, includeMinimized, force]: [string, boolean, boolean],
    invocation: any,
  ): Promise<void> {
    const requests = this.fileRequests;
    return this.reply(invocation, () =>
      layoutAccess.read(() =>
        previewCapture(name, includeMinimized, force, requests),
      ),
    );
  }

  SaveSetupAsync(
    [layout, force]: [string, boolean],
    invocation: any,
  ): Promise<void> {
    return this.runGated(invocation, () =>
      saveCapture(layout, force, this.fileRequests),
    );
  }

  Doctor(): string {
    return this.runRead(() => ({
      ok: true,
      errors: [],
      messages: [
        `D-Bus name: ${BUS_NAME}`,
        `D-Bus object path: ${OBJECT_PATH}`,
        `Layouts directory: ${layoutsDir()}`,
        `Schema id: ${LAYOUT_SCHEMA_ID}`,
        `Monitors detected: ${getMonitorCount()}`,
        `Workspaces detected: ${getWorkspaceCount()}`,
      ],
    }));
  }

  ListLayoutsAsync(_parameters: [], invocation: any): Promise<void> {
    return this.listPage(invocation, null);
  }

  ListLayoutsAfterAsync([after]: [string], invocation: any): Promise<void> {
    return this.listPage(invocation, after);
  }

  private listPage(invocation: any, after: string | null): Promise<void> {
    return this.reply(
      invocation,
      async () => {
        const page = await listLayouts(
          layoutEnvironment(runtimeStatus()),
          this.fileRequests,
          after,
        );
        return listLayoutsResult(page);
      },
      (error) => listLayoutsResult(undefined, [String(error)]),
    );
  }

  UpdateLayoutAsync(
    [name, layout, revision, expectedWorkspaces]: [
      string,
      string,
      string,
      string[],
    ],
    invocation: any,
  ): Promise<void> {
    return this.runGated(invocation, async () => {
      const checkDestinations = () => {
        if (expectedWorkspaces.length > 0) {
          assertRemapWorkspaces(expectedWorkspaces, getWorkspaceNames());
        }
      };
      checkDestinations();
      const path = await updateLayout(
        name,
        layout,
        revision,
        checkDestinations,
        this.fileRequests,
      );
      return result([], [`Updated ${path}`]);
    });
  }

  ReadLayoutAsync([name]: [string], invocation: any): Promise<void> {
    return this.reply(
      invocation,
      async () => readLayoutResult(await readLayout(name, this.fileRequests)),
      (error) => readLayoutFailure([String(error)]),
    );
  }

  DeleteLayoutAsync(
    [name, revision]: [string, string],
    invocation: any,
  ): Promise<void> {
    return this.runGated(invocation, async () => {
      const path = await deleteLayout(name, revision, this.fileRequests);
      return result([], [`Deleted ${path}`]);
    });
  }

  GetStatus(): string {
    return this.runRead(
      () => statusResult(runtimeStatus()),
      (error) => statusResult(null, [String(error)]),
    );
  }

  private runGated(
    invocation: any,
    factory: () => Promise<OperationResult>,
  ): Promise<void> {
    return this.reply(invocation, () => this.operations.run(factory));
  }

  private async reply(
    invocation: any,
    operation: () => Promise<OperationResult>,
    fallback: (error: unknown) => OperationResult = (error) =>
      result([String(error)], []),
  ): Promise<void> {
    let response: OperationResult;
    try {
      response = await operation();
    } catch (error) {
      response = fallback(error);
    }
    invocation.return_value(
      new GLib.Variant('(s)', [JSON.stringify(response)]),
    );
  }

  private runRead(
    factory: () => OperationResult,
    fallback: (error: unknown) => OperationResult = (error) =>
      result([String(error)], []),
  ): string {
    try {
      return JSON.stringify(factory());
    } catch (error) {
      return JSON.stringify(fallback(error));
    }
  }
}

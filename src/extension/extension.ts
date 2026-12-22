import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { assertLayout, LAYOUT_SCHEMA_ID } from '../shared/layout.js';
import { overviewResult, readLayoutResult } from '../shared/dbus-responses.js';
import { applyLayout } from './apply-service.js';
import { BUS_NAME, DBUS_XML, OBJECT_PATH } from './constants.js';
import {
  captureLayout,
  previewCapture,
  saveCapture,
} from './capture-service.js';
import { deleteLayout, listLayouts, readLayout } from './layout-store.js';
import { OperationGate } from './operation-gate.js';
import { layoutsDir } from './paths.js';
import {
  operationFailure,
  result,
  type OperationResult,
} from '../shared/result.js';
import { runtimeStatus } from './status-service.js';
import {
  cancelWindowWaits,
  enableWindowWaits,
  getMonitorCount,
  getWorkspaceCount,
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
      applyLayout(name, this.fileRequests),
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
      previewCapture(name, includeMinimized, force, requests),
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

  ReadLayout(name: string): string {
    return this.runRead(
      () => {
        const layout = readLayout(name);
        assertLayout(layout);
        return readLayoutResult(layout);
      },
      (error) => readLayoutResult(null, [String(error)]),
    );
  }

  DeleteLayoutAsync([name]: [string], invocation: any): Promise<void> {
    return this.runGated(invocation, async () => {
      const path = deleteLayout(name);
      return result([], [`Deleted ${path}`]);
    });
  }

  GetOverview(): string {
    return this.runRead(
      () => {
        const status = runtimeStatus();
        return overviewResult(
          status,
          listLayouts({
            workspaces: status.workspaces.map((workspace) => workspace.name),
            monitors: status.monitors.map((monitor) => monitor.index),
          }),
        );
      },
      (error) => overviewResult(null, [], [String(error)]),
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
    fallback: (error: unknown) => OperationResult = operationFailure,
  ): string {
    return JSON.stringify(this.withFallback(factory, fallback));
  }

  private withFallback(
    factory: () => OperationResult,
    fallback: (error: unknown) => OperationResult,
  ): OperationResult {
    try {
      return factory();
    } catch (error) {
      return fallback(error);
    }
  }
}

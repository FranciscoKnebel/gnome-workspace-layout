import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {
  BUS_NAME,
  describeDbusFailure,
  INTERFACE_NAME,
  OBJECT_PATH,
} from '../../shared/dbus.js';
import {
  capturePreviewResult,
  isCapturePreview,
  isListLayoutsResponse,
  isReadLayoutResponse,
  isStatusResponse,
  listLayoutsResult,
  readLayoutFailure,
  statusResult,
  type CapturePreview,
  type ListLayoutsResponse,
  type ReadLayoutResponse,
  type StatusResponse,
} from '../../shared/dbus-responses.js';
import type { ApplyPreflight } from '../../shared/layout-summary.js';
import type { LayoutFile } from '../../shared/layout.js';
import {
  isOperationResult,
  result,
  type OperationResult,
} from '../../shared/result.js';

const APPLY_TIMEOUT_MS = 600_000;
const DEFAULT_TIMEOUT_MS = 30_000;

export class ExtensionClient {
  listLayouts(after: string | null = null): Promise<ListLayoutsResponse> {
    return request(
      after === null ? 'ListLayouts' : 'ListLayoutsAfter',
      after === null ? null : new GLib.Variant('(s)', [after]),
      isListLayoutsResponse,
      (errors) => listLayoutsResult(undefined, errors),
    );
  }

  readLayout(name: string): Promise<ReadLayoutResponse> {
    return request(
      'ReadLayout',
      new GLib.Variant('(s)', [name]),
      (value) => isReadLayoutResponse(value, name),
      readLayoutFailure,
    );
  }

  getStatus(): Promise<StatusResponse> {
    return request('GetStatus', null, isStatusResponse, (errors) =>
      statusResult(null, errors),
    );
  }

  previewSetup(
    name: string,
    includeMinimized: boolean,
    force: boolean,
  ): Promise<CapturePreview> {
    return request(
      'PreviewSetup',
      new GLib.Variant('(sbb)', [name, includeMinimized, force]),
      (value) => isCapturePreview(value, name),
      (errors) => capturePreviewResult(undefined, errors),
    );
  }

  saveSetup(layout: LayoutFile, force: boolean): Promise<OperationResult> {
    return request(
      'SaveSetup',
      new GLib.Variant('(sb)', [JSON.stringify(layout), force]),
      isOperationResult,
      result,
    );
  }

  updateLayout(
    name: string,
    layout: LayoutFile,
    revision: string,
    expectedWorkspaces: string[] = [],
  ): Promise<OperationResult> {
    return request(
      'UpdateLayout',
      new GLib.Variant('(sssas)', [
        name,
        JSON.stringify(layout),
        revision,
        expectedWorkspaces,
      ]),
      isOperationResult,
      result,
    );
  }

  deleteLayout(name: string, revision: string): Promise<OperationResult> {
    return request(
      'DeleteLayout',
      new GLib.Variant('(ss)', [name, revision]),
      isOperationResult,
      result,
    );
  }

  apply({
    name,
    revision,
    environment,
  }: ApplyPreflight): Promise<OperationResult> {
    return request(
      'ApplyChecked',
      new GLib.Variant('(ssasau)', [
        name,
        revision,
        environment.workspaces,
        environment.monitors,
      ]),
      isOperationResult,
      result,
      APPLY_TIMEOUT_MS,
    );
  }
}

async function request<T>(
  method: string,
  parameters: unknown,
  guard: (value: unknown) => value is T,
  failure: (errors: string[], messages: string[]) => T,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  try {
    const serialized = await new Promise<string>((resolve, reject) => {
      Gio.DBus.session.call(
        BUS_NAME,
        OBJECT_PATH,
        INTERFACE_NAME,
        method,
        parameters,
        new GLib.VariantType('(s)'),
        Gio.DBusCallFlags.NONE,
        timeoutMs,
        null,
        (connection: any, pending: any) => {
          try {
            const [reply] = connection.call_finish(pending).deep_unpack();
            resolve(reply);
          } catch (error) {
            reject(error);
          }
        },
      );
    });
    const value: unknown = JSON.parse(serialized);
    if (!guard(value)) {
      throw new Error(`The extension returned an invalid ${method} response.`);
    }
    return value;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return failure([describeDbusFailure(message)], []);
  }
}

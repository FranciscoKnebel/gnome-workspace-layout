import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {
  BUS_NAME,
  describeDbusFailure,
  INTERFACE_NAME,
  OBJECT_PATH,
} from '../shared/dbus.js';
import {
  capturePreviewResult,
  isCapturePreview,
  isOverviewResponse,
  isReadLayoutResponse,
  overviewResult,
  readLayoutResult,
  type CapturePreview,
  type OverviewResponse,
  type ParsedOperationResult,
  type ReadLayoutResponse,
} from '../shared/dbus-responses.js';
import {
  isOperationResult,
  operationFailure,
  type OperationResult,
} from '../shared/result.js';

export const APPLY_TIMEOUT_MS = 600_000;

const DEFAULT_TIMEOUT_MS = 30_000;

export class ExtensionClient {
  private proxy: any = null;

  readLayout(name: string): ReadLayoutResponse {
    return this.request(
      'ReadLayout',
      's',
      [name],
      (value) => {
        if (!isReadLayoutResponse(value)) {
          throw new Error('The extension returned an invalid layout.');
        }

        return value;
      },
      (error) => readLayoutResult(null, [describe(error)]),
    );
  }

  getOverview(): OverviewResponse {
    return this.request(
      'GetOverview',
      '',
      [],
      (value) => {
        if (!isOverviewResponse(value)) {
          throw new Error('The extension returned an invalid overview.');
        }

        return value;
      },
      (error) => overviewResult(null, [], [describe(error)]),
    );
  }

  previewSetup(
    name: string,
    includeMinimized: boolean,
    force: boolean,
  ): CapturePreview {
    return this.request(
      'PreviewSetup',
      'sbb',
      [name, includeMinimized, force],
      (value) => {
        if (!isCapturePreview(value)) {
          throw new Error('The extension returned an invalid capture preview.');
        }

        return value;
      },
      (error) => capturePreviewResult(undefined, [describe(error)]),
    );
  }

  saveSetup(layout: string, force: boolean): OperationResult {
    return this.operation('SaveSetup', 'sb', [layout, force]);
  }

  deleteLayout(name: string): OperationResult {
    return this.operation('DeleteLayout', 's', [name]);
  }

  apply(
    name: string,
    timeoutMs: number,
    callback: (response: OperationResult) => void,
  ): void {
    this.requestAsync('Apply', 's', [name], timeoutMs, callback, (error) =>
      callback(operationFailure(error, describe)),
    );
  }

  private request<T>(
    method: string,
    signature: string,
    values: unknown[],
    decode: (value: ParsedOperationResult) => T,
    fallback: (error: unknown) => T,
  ): T {
    try {
      const reply = this.getProxy().call_sync(
        method,
        makeParameters(signature, values),
        Gio.DBusCallFlags.NONE,
        DEFAULT_TIMEOUT_MS,
        null,
      );
      return decode(parseRawReply(reply));
    } catch (error) {
      return fallback(error);
    }
  }

  private operation(
    method: string,
    signature: string,
    values: unknown[],
  ): OperationResult {
    return this.request(
      method,
      signature,
      values,
      (value) => value,
      (error) => operationFailure(error, describe),
    );
  }

  private requestAsync(
    method: string,
    signature: string,
    values: unknown[],
    timeoutMs: number,
    onValue: (value: OperationResult) => void,
    onError: (error: unknown) => void,
  ): void {
    let parameters: any;

    try {
      parameters = makeParameters(signature, values);
    } catch (error) {
      onError(error);
      return;
    }

    try {
      this.getProxy().call(
        method,
        parameters,
        Gio.DBusCallFlags.NONE,
        timeoutMs,
        null,
        (proxy: any, callResult: any) => {
          try {
            onValue(parseRawReply(proxy.call_finish(callResult)));
          } catch (error) {
            onError(error);
          }
        },
      );
    } catch (error) {
      onError(error);
    }
  }

  private getProxy(): any {
    if (this.proxy === null) {
      this.proxy = Gio.DBusProxy.new_for_bus_sync(
        Gio.BusType.SESSION,
        Gio.DBusProxyFlags.NONE,
        null,
        BUS_NAME,
        OBJECT_PATH,
        INTERFACE_NAME,
        null,
      );
    }

    return this.proxy;
  }
}

function makeParameters(signature: string, values: unknown[]): any {
  if (signature === '') {
    return null;
  }

  return new GLib.Variant(`(${signature})`, values);
}

function parseRawReply(reply: any): ParsedOperationResult {
  const [serialized] = reply.deep_unpack();

  if (typeof serialized !== 'string') {
    throw new Error('The extension returned an unexpected D-Bus response.');
  }

  const parsed: unknown = JSON.parse(serialized);
  if (!isOperationResult(parsed)) {
    throw new Error('The extension returned an invalid operation result.');
  }

  return parsed;
}

function describe(error: unknown): string {
  return describeDbusFailure(
    error instanceof Error ? error.message : String(error),
  );
}

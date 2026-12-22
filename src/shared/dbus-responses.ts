import type { LayoutFile } from './layout.js';
import { validateLayout } from './layout.js';
import { isLayoutSummary } from './layout-summary.js';
import { LAYOUT_PAGE_SIZE, type LayoutPage } from './layout-page.js';
import { isOperationResult, result, type OperationResult } from './result.js';
import type { RuntimeStatus } from './status.js';
import { isRuntimeStatus } from './status.js';

export type CapturePreview = OperationResult & {
  // The original CLI wizard predates tagged D-Bus replies.
  kind?: 'PreviewSetup';
  layout?: LayoutFile;
};

export type ListLayoutsResponse = OperationResult &
  LayoutPage & {
    kind: 'ListLayouts';
  };

export type LayoutSnapshot = { layout: LayoutFile; revision: string };

export type ReadLayoutResponse = OperationResult & { kind: 'ReadLayout' } & (
    | ({ ok: true } & LayoutSnapshot)
    | { ok: false; layout: null; revision: null }
  );

export type StatusResponse = OperationResult & {
  kind: 'GetStatus';
  status: RuntimeStatus | null;
};

export function capturePreviewResult(
  layout: LayoutFile | undefined,
  errors: string[] = [],
  messages: string[] = [],
): CapturePreview {
  return {
    ...result(errors, messages),
    kind: 'PreviewSetup',
    ...(layout === undefined ? {} : { layout }),
  };
}

export function listLayoutsResult(
  page: LayoutPage = { layouts: [], nextAfter: null },
  errors: string[] = [],
): ListLayoutsResponse {
  return {
    ...result(errors, []),
    kind: 'ListLayouts',
    ...page,
  };
}

export function readLayoutResult(snapshot: LayoutSnapshot): ReadLayoutResponse {
  return {
    ...snapshot,
    ok: true,
    kind: 'ReadLayout',
    errors: [],
    messages: [],
  };
}

export function readLayoutFailure(errors: string[]): ReadLayoutResponse {
  return {
    ok: false,
    kind: 'ReadLayout',
    errors,
    messages: [],
    layout: null,
    revision: null,
  };
}

export function statusResult(
  status: RuntimeStatus | null,
  errors: string[] = [],
  messages: string[] = [],
): StatusResponse {
  return {
    ...result(errors, messages),
    kind: 'GetStatus',
    status,
  };
}

export function isCapturePreview(
  value: unknown,
  name?: string,
): value is CapturePreview {
  return (
    isOperationResult(value) &&
    (value.kind === 'PreviewSetup' || value.kind === undefined) &&
    (value.layout === undefined
      ? !value.ok
      : validateLayout(value.layout, name).errors.length === 0)
  );
}

export function isListLayoutsResponse(
  value: unknown,
): value is ListLayoutsResponse {
  return (
    isOperationResult(value) &&
    value.kind === 'ListLayouts' &&
    Array.isArray(value.layouts) &&
    value.layouts.length <= LAYOUT_PAGE_SIZE &&
    value.layouts.every(isLayoutSummary) &&
    (value.ok || value.layouts.length === 0) &&
    (value.nextAfter === null ||
      (value.layouts.length === LAYOUT_PAGE_SIZE &&
        value.nextAfter === value.layouts.at(-1)?.name))
  );
}

export function isReadLayoutResponse(
  value: unknown,
  name?: string,
): value is ReadLayoutResponse {
  return (
    isOperationResult(value) &&
    value.kind === 'ReadLayout' &&
    (value.ok
      ? typeof value.revision === 'string' &&
        value.revision.length > 0 &&
        validateLayout(value.layout, name).errors.length === 0
      : value.layout === null && value.revision === null)
  );
}

export function isStatusResponse(value: unknown): value is StatusResponse {
  return (
    isOperationResult(value) &&
    value.kind === 'GetStatus' &&
    (value.ok ? isRuntimeStatus(value.status) : value.status === null)
  );
}

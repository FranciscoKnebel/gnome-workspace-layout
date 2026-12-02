import type { LayoutFile } from './layout.js';
import { validateLayout } from './layout.js';
import { validateLayoutSummary } from './layout-summary.js';
import type { LayoutSummary } from './layout-summary.js';
import { isRecord } from './objects.js';
import { result, type OperationResult } from './result.js';
import type { RuntimeStatus } from './status.js';
import { validateStatus } from './status.js';

export type ParsedOperationResult = Record<string, unknown> & OperationResult;

export type CapturePreview = OperationResult & {
  layout?: LayoutFile;
};

export type ReadLayoutResponse = OperationResult & {
  layout: LayoutFile | null;
};

export type OverviewResponse = OperationResult & {
  status: RuntimeStatus | null;
  layouts: LayoutSummary[];
};

function response<T extends object>(
  payload: T,
  errors: string[] = [],
  messages: string[] = [],
): OperationResult & T {
  return { ...payload, ...result(errors, messages) };
}

export function capturePreviewResult(
  layout: LayoutFile | undefined,
  errors: string[] = [],
  messages: string[] = [],
): CapturePreview {
  const payload: Pick<CapturePreview, 'layout'> =
    layout === undefined ? {} : { layout };
  return response(payload, errors, messages);
}

export function readLayoutResult(
  layout: LayoutFile | null,
  errors: string[] = [],
  messages: string[] = [],
): ReadLayoutResponse {
  return response({ layout }, errors, messages);
}

export function overviewResult(
  status: RuntimeStatus | null,
  layouts: LayoutSummary[] = [],
  errors: string[] = [],
  messages: string[] = [],
): OverviewResponse {
  return response({ status, layouts }, errors, messages);
}

export function isCapturePreview(
  value: ParsedOperationResult,
): value is CapturePreview {
  return (
    value.layout === undefined ||
    (isRecord(value.layout) && validateLayout(value.layout).errors.length === 0)
  );
}

export function isReadLayoutResponse(
  value: ParsedOperationResult,
): value is ReadLayoutResponse {
  return (
    'layout' in value &&
    (value.layout === null ||
      (isRecord(value.layout) &&
        validateLayout(value.layout).errors.length === 0))
  );
}

export function isOverviewResponse(
  value: ParsedOperationResult,
): value is OverviewResponse {
  const statusValid =
    value.status === null ||
    (isRecord(value.status) && validateStatus(value.status).length === 0);
  const layoutsValid =
    Array.isArray(value.layouts) &&
    value.layouts.every((layout) => validateLayoutSummary(layout).length === 0);

  return statusValid && layoutsValid;
}

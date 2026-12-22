import { describe, expect, it } from 'vitest';
import {
  capturePreviewResult,
  isCapturePreview,
  isListLayoutsResponse,
  isReadLayoutResponse,
  isStatusResponse,
  listLayoutsResult,
  readLayoutResult,
  readLayoutFailure,
  statusResult,
} from '../src/shared/dbus-responses.js';
import { summarizeLayout } from '../src/shared/layout-summary.js';
import type { LayoutFile } from '../src/shared/layout.js';
import { isOperationResult, result } from '../src/shared/result.js';

const layout: LayoutFile = {
  name: 'A',
  workspaces: {},
  sticky: [{ command: 'editor', monitor: 0, position: 'full' }],
};
const summary = summarizeLayout(layout, { workspaces: [], monitors: [0] });
const monitor = { index: 0, x: -1920, y: -100, width: 1920, height: 1080 };
const status = {
  monitors: [monitor],
  workspaces: [{ index: 0, name: 'Dev', active: true }],
  activeWorkspaceIndex: 0,
  layoutsDir: '/layouts',
  schemaPath: '/schema',
};

describe('D-Bus response validation', () => {
  it('requires string messages and consistent success flags', () => {
    expect(isOperationResult(result([], ['written']))).toBe(true);
    expect(
      isOperationResult({ ok: true, messages: [], errors: ['failed'] }),
    ).toBe(false);
    expect(isOperationResult({ ok: true, messages: [null], errors: [] })).toBe(
      false,
    );
  });

  it('checks the complete response of each read method', () => {
    expect(isCapturePreview(capturePreviewResult(layout), 'A')).toBe(true);
    expect(
      isReadLayoutResponse(
        readLayoutResult({ layout, revision: 'snapshot' }),
        'A',
      ),
    ).toBe(true);
    expect(
      isListLayoutsResponse(
        listLayoutsResult({ layouts: [summary], nextAfter: null }),
      ),
    ).toBe(true);
    expect(isStatusResponse(statusResult(status))).toBe(true);
    expect(isCapturePreview(capturePreviewResult(undefined))).toBe(false);
    expect(
      isReadLayoutResponse(readLayoutResult({ layout, revision: '' })),
    ).toBe(false);
    expect(isStatusResponse(statusResult(null))).toBe(false);
    expect(isCapturePreview(capturePreviewResult(layout), 'B')).toBe(false);
    expect(
      isReadLayoutResponse(
        readLayoutResult({ layout, revision: 'snapshot' }),
        'B',
      ),
    ).toBe(false);
    expect(isReadLayoutResponse(capturePreviewResult(layout))).toBe(false);
  });

  it.each([
    { modifiedAt: 'yesterday' },
    { workspaces: [1, 2] },
    { revision: '' },
  ])('rejects invalid metadata from the list %j', (invalid) => {
    const response = listLayoutsResult({ layouts: [summary], nextAfter: null });
    expect(
      isListLayoutsResponse({
        ...response,
        layouts: [{ ...summary, ...invalid }],
      }),
    ).toBe(false);
  });

  it('requires a cursor to identify the last file of a full page', () => {
    const layouts = Array.from({ length: 128 }, (_, index) => ({
      ...summary,
      name: 'Layout' + index,
    }));
    const page = listLayoutsResult({ layouts, nextAfter: 'Layout127' });
    expect(isListLayoutsResponse(page)).toBe(true);
    expect(isListLayoutsResponse({ ...page, nextAfter: null })).toBe(true);
    expect(isListLayoutsResponse({ ...page, nextAfter: 'Layout99' })).toBe(
      false,
    );
    expect(isListLayoutsResponse({ ...page, layouts: layouts.slice(1) })).toBe(
      false,
    );
    expect(
      isListLayoutsResponse({ ...page, layouts: [summary, ...layouts] }),
    ).toBe(false);
    expect(
      isListLayoutsResponse(listLayoutsResult(undefined, ['Unavailable'])),
    ).toBe(true);
  });

  it('accepts failed operations without a payload and incomplete captures with warnings', () => {
    const errors = ['incomplete'];
    expect(isCapturePreview(capturePreviewResult(undefined, errors))).toBe(
      true,
    );
    expect(isCapturePreview(capturePreviewResult(layout, errors))).toBe(true);
    expect(isReadLayoutResponse(readLayoutFailure(errors))).toBe(true);
    expect(isStatusResponse(statusResult(null, errors))).toBe(true);
  });

  it.each([
    null,
    {},
    { ...summary, errors: [123] },
    { ...summary, path: 123 },
    { ...summary, revision: 123 },
    { ...summary, revision: '' },
    { ...summary, missingMonitors: [-1] },
    { ...summary, missingMonitorCount: 1 },
    { ...summary, missingWorkspaceCount: null },
    { ...summary, monitorCount: -1 },
    { ...summary, workspaceCount: 2 },
    { ...summary, missingWorkspaces: null },
    { ...summary, workspaceCount: 0.5 },
    { ...summary, modifiedAt: 'today' },
  ])('rejects malformed layout summaries %j', (invalid) => {
    expect(
      isListLayoutsResponse({
        ...listLayoutsResult(),
        layouts: [summary, invalid],
      }),
    ).toBe(false);
  });

  it.each([{ index: 0.25 }, { width: 0 }, { height: -1 }, { x: Infinity }])(
    'rejects unusable monitor data %j',
    (overrides) => {
      expect(
        isStatusResponse(
          statusResult({ ...status, monitors: [{ ...monitor, ...overrides }] }),
        ),
      ).toBe(false);
    },
  );
});

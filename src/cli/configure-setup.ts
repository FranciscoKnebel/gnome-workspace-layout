import { createInterface } from 'node:readline/promises';
import type { Readable, Writable } from 'node:stream';
import {
  plainTextLine,
  windowDisplayName,
  workspaceDisplayName,
} from '../shared/display.js';
import { selectCapturedWindows } from '../shared/layout-transform.js';
import { isCapturePreview } from '../shared/dbus-responses.js';
import {
  layoutWindowsInApplyOrder,
  type LayoutFile,
} from '../shared/layout.js';
import { result, type OperationResult } from '../shared/result.js';
import {
  callExtension,
  MAX_GDBUS_ARGUMENT_BYTES,
  quoteDbusString,
} from './extension-client.js';
import type { SetupOptions } from './setup.js';

type Terminal = {
  input: Readable & { isTTY?: boolean };
  output: Writable & { isTTY?: boolean };
};

export async function configureSetup(
  options: SetupOptions,
  { input, output }: Terminal = {
    input: process.stdin,
    output: process.stdout,
  },
): Promise<OperationResult> {
  if (!input.isTTY || !output.isTTY) {
    return result(
      ['--configure requires an interactive terminal (stdin and stdout).'],
      [],
    );
  }

  const preview = callExtension('PreviewSetup', [
    quoteDbusString(options.name),
    String(options.includeMinimized),
    String(options.force),
  ]);
  if (!preview.ok) {
    return preview;
  }
  if (
    !isCapturePreview(preview, options.name) ||
    preview.layout === undefined
  ) {
    return result(['The extension returned an invalid capture preview.'], []);
  }

  const terminal = createInterface({ input, output, terminal: true });
  const pending: string[] = [];
  let waiting: ((value: string | null) => void) | null = null;
  let closed = false;

  terminal.on('line', (line) => {
    // readline emits a partial final line on EOF, without an Enter key.
    if (input.readableEnded) {
      return;
    }

    const value = line.trim();
    if (waiting !== null) {
      const resolve = waiting;
      waiting = null;
      resolve(value);
    } else {
      pending.push(value);
    }
  });
  terminal.on('close', () => {
    closed = true;
    if (waiting !== null) {
      const resolve = waiting;
      waiting = null;
      resolve(null);
    }
  });
  terminal.on('SIGINT', () => {
    output.write('\n');
    terminal.close();
  });
  const ask = (prompt: string): Promise<string | null> =>
    new Promise((resolve) => {
      terminal.setPrompt(prompt);
      output.write(prompt);
      if (pending.length > 0) {
        resolve(pending.shift() ?? null);
        return;
      }

      if (closed) {
        resolve(null);
        return;
      }

      waiting = resolve;
    });

  try {
    output.write(
      `Configure layout "${plainTextLine(options.name)}". Live windows will not be changed.\n`,
    );
    while (true) {
      printWindows(preview.layout, output);
      const answer = await ask('Windows to keep (e.g. 1,3; all; cancel): ');
      if (answer === null || answer.toLowerCase() === 'cancel') {
        return cancelled();
      }

      let selected: LayoutFile;
      try {
        selected = selectCapturedWindows(
          preview.layout,
          selectionIndices(
            answer,
            layoutWindowsInApplyOrder(preview.layout).length,
          ),
        );
      } catch (error) {
        output.write(
          `${plainTextLine(error instanceof Error ? error.message : String(error))}\n`,
        );
        continue;
      }

      const argument = quoteDbusString(JSON.stringify(selected));
      const bytes = Buffer.byteLength(argument, 'utf8');
      if (bytes > MAX_GDBUS_ARGUMENT_BYTES) {
        output.write(
          `Selection needs ${bytes} bytes. The CLI limit is ${MAX_GDBUS_ARGUMENT_BYTES} bytes. Select fewer windows or use Capture in Preferences.\n`,
        );
        continue;
      }

      output.write(
        `\nSelected ${layoutWindowsInApplyOrder(selected).length} window(s):\n`,
      );
      printWindows(selected, output);
      const confirmation = await ask('Save this layout? [y/N/edit]: ');
      if (confirmation?.toLowerCase() === 'edit') {
        continue;
      }
      if (confirmation === null || !/^(y|yes)$/i.test(confirmation)) {
        return cancelled();
      }

      return callExtension('SaveSetup', [argument, String(options.force)]);
    }
  } finally {
    terminal.close();
  }
}

function selectionIndices(answer: string, count: number): number[] {
  if (answer.toLowerCase() === 'all') {
    return Array.from({ length: count }, (_, index) => index);
  }
  if (answer === '') {
    return [];
  }
  return answer
    .split(/[,\s]+/)
    .map((number) => (/^\d+$/.test(number) ? Number(number) - 1 : NaN));
}

function printWindows(layout: LayoutFile, output: Writable): void {
  layoutWindowsInApplyOrder(layout).forEach((target, index) => {
    const window = target.window;
    const application = windowDisplayName({
      appId: window.appId,
      command: window.command,
    });
    const title =
      plainTextLine(window.title ?? '') ||
      plainTextLine(window.label ?? '') ||
      '(untitled)';
    const workspace =
      target.kind === 'sticky'
        ? 'all workspaces (sticky)'
        : workspaceDisplayName(target.workspaceName);
    output.write(
      `  ${index + 1}. ${application} | ${title} | ${plainTextLine(workspace)} | monitor ${window.monitor} | ${window.minimized ? 'minimized' : 'visible'}\n`,
    );
  });
}

function cancelled(): OperationResult {
  return result(['Setup cancelled. No layout was written.'], []);
}

import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { callExtension } from '../src/cli/extension-client.js';
import { configureSetup } from '../src/cli/configure-setup.js';
import { buildLaunchCommand } from '../src/shared/launch-command.js';

const { spawnSync } = vi.hoisted(() => ({ spawnSync: vi.fn() }));
vi.mock('node:child_process', () => ({ spawnSync }));

describe('setup wizard D-Bus transport', () => {
  it.each([
    { force: true, includeMinimized: false },
    { force: false, includeMinimized: true },
  ])(
    'preserves quotes and independent wizard options %j',
    async ({ force, includeMinimized }) => {
      // Actual (s) tuple formatting from GLib.g_variant_print(), not JSON quoting.
      const stdout = String.raw`("{\"ok\":true,\"errors\":[],\"messages\":[],\"layout\":{\"name\":\"trabalho\",\"workspaces\":{\"Code\":{\"windows\":[{\"appId\":\"org.gnome.Calculator.desktop\",\"command\":\"gtk-launch 'org.gnome.Calculator'\",\"title\":\"Francisco's Calculator\",\"monitor\":0,\"position\":\"left\"}]}}}}",)`;
      spawnSync
        .mockReset()
        .mockReturnValueOnce({ status: 0, stdout, stderr: '' })
        .mockReturnValueOnce({
          status: 0,
          stdout: `('{"ok":true,"errors":[],"messages":["Wrote /layouts/trabalho.json"]}',)`,
          stderr: '',
        });
      const input = Object.assign(new PassThrough(), { isTTY: true });
      const output = Object.assign(new PassThrough(), { isTTY: true });
      let text = '';
      output.on('data', (chunk) => {
        text += chunk.toString();
      });
      input.end('1\ny\n');

      const response = await configureSetup(
        {
          name: 'trabalho',
          configure: true,
          force,
          includeMinimized,
        },
        { input, output },
      );

      expect(response).toEqual({
        ok: true,
        errors: [],
        messages: ['Wrote /layouts/trabalho.json'],
      });
      expect(text).toContain("Francisco's Calculator");
      expect(text).toContain('Save this layout?');
      expect(spawnSync).toHaveBeenCalledTimes(2);
      const preview = spawnSync.mock.calls[0][1];
      expect(preview.slice(preview.indexOf('--method') + 1)).toEqual([
        'com.franciscoknebel.WorkspaceLayout.PreviewSetup',
        '"trabalho"',
        String(includeMinimized),
        String(force),
      ]);
      const [command, args] = spawnSync.mock.calls[1];
      expect(command).toBe('gdbus');
      const methodIndex = args.indexOf('--method') + 1;
      expect(args[methodIndex]).toBe(
        'com.franciscoknebel.WorkspaceLayout.SaveSetup',
      );
      expect(args[methodIndex + 2]).toBe(String(force));
      const saved = JSON.parse(JSON.parse(args[methodIndex + 1]));
      expect(saved.workspaces.Code.windows).toEqual([
        {
          appId: 'org.gnome.Calculator.desktop',
          command: buildLaunchCommand({
            appId: 'org.gnome.Calculator.desktop',
          }),
          title: "Francisco's Calculator",
          monitor: 0,
          position: 'left',
        },
      ]);
    },
  );
});

describe('CLI transport limits', () => {
  it('reports a preview exceeding the response buffer before showing the wizard', () => {
    spawnSync.mockReset().mockReturnValueOnce({
      error: Object.assign(new Error('spawnSync gdbus ENOBUFS'), {
        code: 'ENOBUFS',
      }),
    });
    expect(() => callExtension('PreviewSetup', [])).toThrow('16 MiB');
    expect(spawnSync).toHaveBeenCalledTimes(1);
  });
});

describe('untrusted wizard replies', () => {
  it.each([
    { ok: true },
    { ok: true, errors: [], messages: [false] },
    { ok: true, errors: ['incomplete'], messages: [] },
  ])(
    'rejects malformed results before displaying a prompt %j',
    async (value) => {
      spawnSync.mockReset().mockReturnValueOnce({
        status: 0,
        stdout: `('${JSON.stringify(value)}',)`,
      });
      const input = Object.assign(new PassThrough(), { isTTY: true });
      const output = Object.assign(new PassThrough(), { isTTY: true });
      input.end('all\ny\n');
      await expect(
        configureSetup(
          { name: 'A', configure: true, includeMinimized: false, force: true },
          { input, output },
        ),
      ).rejects.toThrow('invalid operation result');
      expect(spawnSync).toHaveBeenCalledTimes(1);
    },
  );
});

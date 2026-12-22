import GLib from 'gi://GLib';
import { assertLayoutName } from '../shared/layout.js';
import { joinPath, workspaceLayoutPaths } from '../shared/paths.js';

export function layoutPath(name: string): string {
  assertLayoutName(name);
  return joinPath(layoutsDir(), `${name}.json`);
}

export function userPaths() {
  return workspaceLayoutPaths(
    GLib.get_home_dir(),
    GLib.get_user_config_dir(),
    GLib.get_user_data_dir(),
  );
}

export function layoutsDir(): string {
  return userPaths().layoutsDir;
}

export function schemaUri(): string {
  return GLib.filename_to_uri(schemaPath(), null);
}

export function schemaPath(): string {
  return userPaths().schemaPath;
}

export function ensureDirectory(path: string): void {
  GLib.mkdir_with_parents(path, 0o755);
}

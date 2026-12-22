export type WorkspaceLayoutPaths = {
  dataDir: string;
  layoutsDir: string;
  schemaDir: string;
  schemaPath: string;
};

export function workspaceLayoutPaths(
  home: string,
  configHome?: string,
  dataHome?: string,
): WorkspaceLayoutPaths {
  if (!home.startsWith('/')) throw new Error('HOME must be an absolute path');
  // GLib can return a relative XDG override. Resolve the defaults identically
  // in all processes, independently of their working directories.
  const configDir = configHome?.startsWith('/')
    ? configHome
    : joinPath(home, '.config');
  const dataDir = dataHome?.startsWith('/')
    ? dataHome
    : joinPath(home, '.local/share');
  const layoutsDir = joinPath(configDir, 'workspace-layout', 'layouts');
  const schemaDir = joinPath(dataDir, 'workspace-layout', 'schema');

  return {
    dataDir,
    layoutsDir,
    schemaDir,
    schemaPath: joinPath(schemaDir, 'workspace-layout.schema.json'),
  };
}

export function joinPath(...parts: string[]): string {
  const root = parts[0]?.startsWith('/') ? '/' : '';
  const path = parts
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter((part) => part !== '')
    .join('/');
  return root + path;
}

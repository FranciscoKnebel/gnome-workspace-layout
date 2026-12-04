export function legacyWorkspaceName(index: number): string {
  return `Workspace ${index + 1}`;
}

export function findWorkspaceIndex(
  workspaceNames: string[],
  requestedName: string,
): number | null {
  const configuredIndex = workspaceNames.indexOf(requestedName);
  if (configuredIndex !== -1) {
    return configuredIndex;
  }

  for (let index = 0; index < workspaceNames.length; index += 1) {
    if (legacyWorkspaceName(index) === requestedName) {
      return index;
    }
  }

  return null;
}

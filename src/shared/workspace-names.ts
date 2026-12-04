export function legacyWorkspaceName(index: number): string {
  return `Workspace ${index + 1}`;
}

export function duplicateWorkspaceNames(names: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();

  for (const name of names) {
    if (seen.has(name)) {
      duplicates.add(name);
    } else {
      seen.add(name);
    }
  }

  return [...duplicates];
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

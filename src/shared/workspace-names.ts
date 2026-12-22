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
    return configuredIndex === workspaceNames.lastIndexOf(requestedName)
      ? configuredIndex
      : null;
  }

  for (let index = 0; index < workspaceNames.length; index += 1) {
    if (legacyWorkspaceName(index) === requestedName) {
      return index;
    }
  }

  return null;
}

// A remap refers to the exact names and order offered in the dialog. A rename
// can even leave a legacy Workspace N alias pointing at a different workspace.
export function assertRemapWorkspaces(
  expected: string[],
  current: string[],
): void {
  const duplicates = duplicateWorkspaceNames(current);
  if (duplicates.length > 0) {
    throw new Error(
      `Duplicate workspace names: ${duplicates.join(', ')}. Give each workspace a unique name and reopen Remap.`,
    );
  }
  if (
    current.length !== expected.length ||
    expected.some((name, index) => name !== current[index])
  ) {
    throw new Error(
      'Workspaces changed. Reopen Remap to choose from the current workspaces.',
    );
  }
}

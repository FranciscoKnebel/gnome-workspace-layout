export function legacyWorkspaceName(index: number): string {
  return `Workspace ${index + 1}`;
}

export function workspaceMatchesName(
  workspaceName: string,
  index: number,
  requestedName: string,
): boolean {
  return (
    workspaceName === requestedName ||
    legacyWorkspaceName(index) === requestedName
  );
}

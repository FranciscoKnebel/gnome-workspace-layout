export type LaunchMetadata = {
  appId?: string;
  desktopFile?: string;
  desktopFileAvailable?: boolean;
  execLine?: string;
};

export function buildLaunchCommand(
  metadata: LaunchMetadata,
): string | undefined {
  const newWindowExec = readDesktopActionExec(
    metadata.desktopFile,
    'new-window',
  );
  if (newWindowExec !== undefined) {
    return newWindowExec;
  }

  const flatpakExec =
    metadata.execLine ?? readDesktopEntryExec(metadata.desktopFile);
  if (flatpakExec !== undefined && isFlatpakRun(flatpakExec)) {
    const command = sanitizeDesktopExec(flatpakExec);
    if (command !== undefined) return command;
  }

  if (metadata.appId !== undefined && metadata.desktopFileAvailable !== false) {
    return `gtk-launch ${shellQuote(metadata.appId.replace(/\.desktop$/, ''))}`;
  }

  return undefined;
}

function readDesktopEntryExec(
  desktopFile: string | undefined,
): string | undefined {
  let section = '';
  for (const rawLine of desktopFile?.split(/\r?\n/) ?? []) {
    const line = rawLine.trim();
    const group = /^\[([^\]]+)]$/.exec(line);
    if (group !== null) section = group[1];
    else if (section === 'Desktop Entry' && line.startsWith('Exec='))
      return line.slice(5);
  }
  return undefined;
}

function isFlatpakRun(exec: string): boolean {
  return /^(?:\/usr\/bin\/)?flatpak\s+run(?:\s|$)/.test(exec);
}

function desktopTokens(exec: string): string[] | undefined {
  if (exec.includes('\\')) return undefined;
  // Do not remove marker-like text inside quoted browser/profile arguments.
  const tokens: string[] = [];
  let token = '';
  let quote: string | null = null;
  for (const character of exec) {
    if (character === "'" || character === '"') {
      if (quote === null) quote = character;
      else if (quote === character) quote = null;
    }
    if (quote === null && /\s/.test(character)) {
      if (token !== '') tokens.push(token);
      token = '';
    } else token += character;
  }
  if (quote !== null) return undefined;
  if (token !== '') tokens.push(token);

  return tokens;
}

function sanitizeDesktopExec(exec: string): string | undefined {
  const tokens = desktopTokens(exec);
  if (!tokens) return undefined;

  let launcherOptions = isFlatpakRun(exec);
  const forwardingFlags = new Set<number>();
  const kept: string[] = [];
  let groupStart: number | undefined;
  let hasLiteralForwarding = false;
  for (const token of tokens) {
    const argument = token.replace(/^(['"])(.*)\1$/su, '$2');
    if (launcherOptions && kept.length >= 2) {
      if (argument === '--file-forwarding') forwardingFlags.add(kept.length);
      if (argument === '--' || !argument.startsWith('-'))
        launcherOptions = false;
    }
    if (forwardingFlags.size && (argument === '@@' || argument === '@@u')) {
      if (groupStart === undefined) {
        groupStart = kept.length;
        kept.push(token);
      } else {
        if (kept.length === groupStart + 1) kept.pop();
        else {
          hasLiteralForwarding = true;
          kept.push(token);
        }
        groupStart = undefined;
      }
      continue;
    }
    // Remove only complete field arguments. Embedded substitutions need the
    // desktop launcher, even when surrounded by spaces inside a quoted value.
    if (/^%[dDfFmnNuUv]$/.test(token)) continue;
    if (token.replaceAll('%%', '').includes('%')) return undefined;
    kept.push(token.replaceAll('%%', '%'));
  }
  if (groupStart !== undefined) return undefined;
  const args = hasLiteralForwarding
    ? kept
    : kept.filter((_, index) => !forwardingFlags.has(index));
  return args.length ? args.join(' ') : undefined;
}

function readDesktopActionExec(
  desktopFile: string | undefined,
  action: string,
): string | undefined {
  if (desktopFile === undefined) {
    return undefined;
  }

  const lines = desktopFile.split(/\r?\n/);
  let section = '';
  let announced = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const sectionMatch = /^\[([^\]]+)]$/.exec(line);
    if (sectionMatch !== null) {
      section = sectionMatch[1];
      continue;
    }

    if (section === 'Desktop Entry' && line.startsWith('Actions=')) {
      announced = line.slice('Actions='.length).split(';').includes(action);
    }
  }

  if (!announced) {
    return undefined;
  }

  section = '';
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const sectionMatch = /^\[([^\]]+)]$/.exec(line);
    if (sectionMatch !== null) {
      section = sectionMatch[1];
      continue;
    }

    if (section === `Desktop Action ${action}` && line.startsWith('Exec=')) {
      const exec = line.slice('Exec='.length);
      return sanitizeDesktopExec(exec);
    }
  }

  return undefined;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

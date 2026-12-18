import { t } from "./localization";
import * as cp from "child_process";
import * as fs from "fs/promises";
import * as path from "path";
import { stripVTControlCharacters } from "node:util";
import * as vscode from "vscode";
import { CHINESE_PYPI_MIRROR, shouldUseChinesePypiMirror } from "./papperToolPolicy";
import { PapperInstallProgressTracker, type NotificationProgress } from "./papperInstallProgress";

export type PandocManuscriptProject = { rootUri: vscode.Uri };
export type InstallOrUpdatePapperOptions = {
  /** Whether to advance the progress bar to 100% before returning (defaults to true). */
  completeProgress?: boolean;
};
export type RunProcessOptions = {
  cwd?: string;
  output?: vscode.OutputChannel;
  captureStdout?: boolean;
  env?: NodeJS.ProcessEnv;
  progress?: NotificationProgress;
  onProgressChunk?: (completedLines: string[], latestLine: string | undefined) => void;
};

/** Splits streamed stdout/stderr chunks into cleaned lines for plain or stage-tracked progress reporting. */
function createProcessProgressReporter(
  progress: NotificationProgress | undefined,
  onProgressChunk?: (completedLines: string[], latestLine: string | undefined) => void,
): { push: (text: string) => void; flush: () => void } {
  let partialLine = "";
  let lastMessage = "";
  return {
    push: (text) => {
      if (!progress && !onProgressChunk) return;
      const lines = `${partialLine}${text}`.split(/\r\n|[\r\n]/);
      partialLine = lines[lines.length - 1].slice(-8192);
      const cleaned = lines.map((line) => stripVTControlCharacters(line).trim());
      const latestLine = cleaned.filter(Boolean).pop()?.slice(-500);
      if (onProgressChunk) {
        const completedLines = cleaned.slice(0, -1).filter(Boolean).map((line) => line.slice(-500));
        if (completedLines.length > 0 || latestLine) {
          onProgressChunk(completedLines, latestLine);
        }
        return;
      }
      if (latestLine && latestLine !== lastMessage) {
        lastMessage = latestLine;
        progress?.report({ message: latestLine });
      }
    },
    flush: () => {
      if (!onProgressChunk) return;
      const remaining = stripVTControlCharacters(partialLine).trim().slice(-500);
      partialLine = "";
      if (remaining) {
        onProgressChunk([remaining], remaining);
      }
    },
  };
}

let cachedPapperExecutable: string | undefined;
let papperResolutionPromise: Promise<string> | undefined;

/** Resolves the nearest style.yml project, falling back to the source directory for standalone Markdown. */
export async function findPandocManuscriptProject(markdownUri: vscode.Uri): Promise<PandocManuscriptProject> {
  const workspaceFolder = vscode.workspace.getWorkspaceFolder(markdownUri);
  const stopAtPath = workspaceFolder ? workspaceFolder.uri.fsPath : undefined;
  const sourceDirectory = path.dirname(markdownUri.fsPath);
  let currentPath = sourceDirectory;

  while (true) {
    const project = await readPandocManuscriptProject(vscode.Uri.file(currentPath));
    if (project) {
      return project;
    }

    if (stopAtPath && isSameFsPath(currentPath, stopAtPath)) {
      break;
    }

    const parentPath = path.dirname(currentPath);
    if (parentPath === currentPath) {
      break;
    }
    currentPath = parentPath;
  }

  // Missing style.yml must not disable builds; all callers share the same standalone root.
  return { rootUri: vscode.Uri.file(sourceDirectory) };
}

/**
 * Returns manuscript project metadata when a directory has the required layout.
 *
 * `style.yml` marks the main manuscript directory in current templates, so
 * builds can retain project configuration even for sources in subdirectories.
 *
 * @param rootUri Candidate project root.
 */
async function readPandocManuscriptProject(rootUri: vscode.Uri) {
  if (!(await pathExists(vscode.Uri.joinPath(rootUri, "style.yml")))) {
    return undefined;
  }

  return { rootUri };
}

/**
 * Checks whether a file or directory exists.
 *
 * @param uri File or directory URI.
 */
export async function pathExists(uri: vscode.Uri) {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

export async function isPapperBuildAvailable() {
  if (cachedPapperExecutable && await isExecutableFile(cachedPapperExecutable)) {
    return true;
  }
  if (await findExecutableOnPath("papper")) {
    return true;
  }
  return Boolean(await findExecutableOnPath("uv"));
}

/** Describes an available Papper update reported by uv. */
export type PapperUpdateInfo = { summary: string };

/**
 * Checks uv's installed-tool list without changing any environment.
 *
 * @returns Papper update details, or `undefined` when no update is reported.
 */
export async function checkForPapperUpdate(): Promise<PapperUpdateInfo | undefined> {
  const uvExecutable = await findExecutableOnPath("uv");
  if (!uvExecutable) {
    return undefined;
  }

  try {
    const toolBinDirectory = await runProcess(uvExecutable, ["tool", "dir", "--bin"], { captureStdout: true });
    const uvPapperExecutable = toolBinDirectory ? await findExecutableInDirectory("papper", toolBinDirectory) : undefined;
    if (!uvPapperExecutable) {
      return undefined;
    }
    const pathPapperExecutable = await findExecutableOnPath("papper");
    if (pathPapperExecutable && !isSameFsPath(pathPapperExecutable, uvPapperExecutable)) {
      return undefined;
    }

    const outdated = await runProcess(uvExecutable, ["tool", "list", "--outdated"], { captureStdout: true });
    const papperLine = outdated
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => /^(?:[-*]\s*)?papper\b/i.test(line));
    return papperLine ? { summary: papperLine } : undefined;
  } catch {
    // Network failures and older uv versions must not disturb the editor.
    return undefined;
  }
}

/**
 * Upgrades the installed Papper uv tool after the user has confirmed.
 */
export async function upgradePapper(output?: vscode.OutputChannel, progress?: NotificationProgress | PapperInstallProgressTracker) {
  const tracker = progress instanceof PapperInstallProgressTracker ? progress : new PapperInstallProgressTracker(progress);
  if (papperResolutionPromise) {
    // A manual maintenance command already covers this automatic upgrade request.
    tracker.advanceTo(5, t("Checking uv and Papper installation…"));
    await papperResolutionPromise;
    tracker.complete();
    return;
  }
  tracker.advanceTo(5, t("Checking uv and Papper installation…"));
  const uvExecutable = await findExecutableOnPath("uv");
  if (!uvExecutable) {
    throw new Error(t("`uv` is not available to upgrade Papper."));
  }

  output?.appendLine("[Papper] Updating with `uv tool upgrade papper`.");
  tracker.beginUvAttempt(t("Resolving Papper packages…"), 10);
  await runProcess(uvExecutable, ["tool", "upgrade", "papper"], {
    output,
    onProgressChunk: (completedLines, latestLine) => tracker.handleUvOutput(completedLines, latestLine),
  });
  cachedPapperExecutable = undefined;
  tracker.complete();
}

/**
 * Installs Papper when absent, or upgrades the uv-managed installation.
 *
 * @param output Output channel receiving the uv command and its progress.
 * @returns The executable installed or refreshed by uv.
 */
export async function installOrUpdatePapper(
  output: vscode.OutputChannel,
  progress?: NotificationProgress | PapperInstallProgressTracker,
  options?: InstallOrUpdatePapperOptions,
): Promise<string> {
  const tracker = progress instanceof PapperInstallProgressTracker ? progress : new PapperInstallProgressTracker(progress);
  if (papperResolutionPromise) {
    // Let a build's first-time installation finish before requesting an upgrade.
    tracker.advanceTo(5, t("Checking uv and Papper installation…"));
    await papperResolutionPromise;
  }
  papperResolutionPromise = installPapperTool(output, true, tracker, options?.completeProgress ?? true).finally(() => {
    papperResolutionPromise = undefined;
  });
  return papperResolutionPromise;
}

/**
 * Finds Papper only when it is already installed, without starting a tool installation.
 */
export async function findExistingPapperExecutable() {
  const pathExecutable = await findExecutableOnPath("papper");
  if (pathExecutable) {
    cachedPapperExecutable = pathExecutable;
    return pathExecutable;
  }
  if (cachedPapperExecutable && await isExecutableFile(cachedPapperExecutable)) {
    return cachedPapperExecutable;
  }

  const uvExecutable = await findExecutableOnPath("uv");
  if (!uvExecutable) {
    return undefined;
  }

  try {
    const toolBinDirectory = await runProcess(uvExecutable, ["tool", "dir", "--bin"], { captureStdout: true });
    const installedExecutable = toolBinDirectory ? await findExecutableInDirectory("papper", toolBinDirectory) : undefined;
    if (installedExecutable) {
      cachedPapperExecutable = installedExecutable;
      return installedExecutable;
    }
  } catch {
    // Missing or unavailable uv tool metadata means background hints should stay idle.
  }
  return undefined;
}

/**
 * Resolves a direct Papper executable, installing the uv tool only when needed.
 *
 * @param output Build log channel.
 */
export async function resolvePapperExecutable(output: vscode.OutputChannel) {
  if (papperResolutionPromise) {
    // Builds must not use an executable while the manual command is replacing it.
    return papperResolutionPromise;
  }
  const pathExecutable = await findExecutableOnPath("papper");
  if (pathExecutable) {
    cachedPapperExecutable = pathExecutable;
    return pathExecutable;
  }
  if (cachedPapperExecutable && await isExecutableFile(cachedPapperExecutable)) {
    return cachedPapperExecutable;
  }

  if (!papperResolutionPromise) {
    papperResolutionPromise = installPapperTool(output).finally(() => {
      papperResolutionPromise = undefined;
    });
  }
  return papperResolutionPromise;
}

/**
 * Finds an existing uv tool install, or installs Papper and resolves its launcher.
 *
 * @param output Build log channel.
 * @param upgrade Whether to refresh an already installed uv tool.
 */
async function installPapperTool(
  output: vscode.OutputChannel,
  upgrade = false,
  tracker?: PapperInstallProgressTracker,
  completeProgress = true,
) {
  tracker?.advanceTo(5, t("Checking uv and Papper installation…"));
  const uvExecutable = await findExecutableOnPath("uv");
  if (!uvExecutable) {
    throw new Error(t("`uv` is not available to install or update Papper. Install uv and reload VS Code before retrying."));
  }

  let toolBinDirectory = await runProcess(uvExecutable, ["tool", "dir", "--bin"], { captureStdout: true });
  let installedExecutable = toolBinDirectory ? await findExecutableInDirectory("papper", toolBinDirectory) : undefined;
  if (upgrade) {
    const pathExecutable = await findExecutableOnPath("papper");
    if (pathExecutable && (!installedExecutable || !isSameFsPath(pathExecutable, installedExecutable))) {
      // Updating a hidden uv copy would leave the active Papper version unchanged.
      throw new Error(t("The Papper executable on PATH is not managed by uv. Update it with its original package manager."));
    }
  }
  if (installedExecutable && !upgrade) {
    cachedPapperExecutable = installedExecutable;
    if (completeProgress) {
      tracker?.complete();
    }
    return installedExecutable;
  }

  const installArgs = ["tool", "install", "papper"];
  if (upgrade) {
    installArgs.push("--upgrade");
  }
  const systemLocale = Intl.DateTimeFormat().resolvedOptions().locale;
  const useMirror = shouldUseChinesePypiMirror(systemLocale, -new Date().getTimezoneOffset());
  const indexes = useMirror ? [CHINESE_PYPI_MIRROR, undefined] : [undefined];
  let mirrorFailure: string | undefined;
  for (const index of indexes) {
    const args = index ? [...installArgs, "--default-index", index] : installArgs;
    output.appendLine(`[Papper] ${upgrade ? "Installing or updating" : "Installing"} with \`uv ${args.join(" ")}\`.`);
    tracker?.beginUvAttempt(
      mirrorFailure === undefined
        ? t("Resolving Papper packages…")
        : t("CERNET mirror failed; retrying with uv's usual index…"),
      10,
    );
    try {
      await runProcess(uvExecutable, args, {
        output,
        onProgressChunk: tracker
          ? (completedLines, latestLine) => tracker.handleUvOutput(completedLines, latestLine)
          : undefined,
      });
      break;
    } catch (error) {
      const reason = summarizeInstallAttemptError(error);
      if (index) {
        // Keep the mirror failure even if the fallback also fails.
        mirrorFailure = reason;
        output.appendLine(`[Papper] Mirror installation failed; retrying without a custom index. ${String(error)}`);
        continue;
      }
      output.appendLine(`[Papper] Installation without a custom index failed: ${String(error)}`);
      const mirrorHost = new URL(CHINESE_PYPI_MIRROR).hostname;
      const message = mirrorFailure === undefined
        ? t("CERNET mirror ({0}) skipped (requires a Simplified Chinese system locale and UTC+8). Install via uv's usual index failed: {1}", mirrorHost, reason)
        : t("Install via CERNET mirror ({0}) failed: {1}. Install via uv's usual index also failed: {2}", mirrorHost, mirrorFailure, reason);
      throw new Error(message, { cause: error });
    }
  }

  tracker?.advanceTo(95, t("Verifying installed Papper executable…"));
  toolBinDirectory = await runProcess(uvExecutable, ["tool", "dir", "--bin"], { captureStdout: true });
  installedExecutable = toolBinDirectory ? await findExecutableInDirectory("papper", toolBinDirectory) : undefined;
  installedExecutable ||= await findExecutableOnPath("papper");
  if (!installedExecutable) {
    throw new Error(t("uv installed Papper, but its `papper` executable could not be found on PATH or in uv's tool bin directory."));
  }

  cachedPapperExecutable = installedExecutable;
  if (completeProgress) {
    tracker?.complete();
  }
  return installedExecutable;
}

/** Keeps uv's deepest reported cause short enough to show alongside another attempt. */
function summarizeInstallAttemptError(error: unknown): string {
  const message = stripVTControlCharacters(error instanceof Error ? error.message : String(error)).trim();
  const lastLine = message.split(/\r\n|[\r\n]/).at(-1)?.trim() ?? "";
  const reason = lastLine.replace(/^(?:Caused by:\s*|.*? exited with code \d+: (?:error:\s*)?)/i, "");
  return reason.length > 120 ? `${reason.slice(0, 119)}…` : reason;
}

/**
 * Finds a named executable in the current process PATH.
 *
 * @param executable Executable basename without its platform suffix.
 */
async function findExecutableOnPath(executable: string) {
  const pathValue = process.env.PATH || process.env.Path || "";
  for (const entry of pathValue.split(path.delimiter)) {
    const directory = entry.trim().replace(/^"(.*)"$/, "$1");
    if (!directory) {
      continue;
    }
    const found = await findExecutableInDirectory(executable, directory);
    if (found) {
      return found;
    }
  }
  return undefined;
}

/**
 * Finds an executable file by name in one directory, honoring Windows PATHEXT.
 *
 * @param executable Executable basename without its platform suffix.
 * @param directory Directory to inspect.
 */
async function findExecutableInDirectory(executable: string, directory: string) {
  const suffixes = process.platform === "win32"
    ? [...(process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";"), ""]
    : [""];
  for (const suffix of suffixes) {
    const candidate = path.join(directory, `${executable}${suffix}`);
    if (await isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Checks that a path points to a runnable file for the current platform.
 *
 * @param filePath Candidate executable path.
 */
async function isExecutableFile(filePath: string) {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() && (process.platform === "win32" || (stat.mode & 0o111) !== 0);
  } catch {
    return false;
  }
}

/**
 * Adds discoverable system Pandoc tool directories to Papper's child environment.
 *
 * VS Code can keep an older PATH than the shell that launched Scoop. In that
 * case Papper cannot see an already installed Pandoc and may enter its network
 * installation path on every preview refresh. The ancestor scan covers Scoop's
 * `persist\\uv\\tools\\shims` and sibling `shims` layout without hard-coding a
 * user-specific drive or installation root.
 *
 * @param papperExecutable Resolved Papper executable path.
 */
export async function preparePapperEnvironment(papperExecutable: string) {
  const environment: NodeJS.ProcessEnv = { ...process.env };
  const existingPath = environment.PATH || environment.Path || "";
  const existingEntries = existingPath
    .split(path.delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
  const candidateEntries = new Map<string, string>();
  const rememberCandidate = (entry: string) => {
    const normalized = path.resolve(entry);
    const key = process.platform === "win32" ? normalized.toLowerCase() : normalized;
    if (!candidateEntries.has(key)) {
      candidateEntries.set(key, normalized);
    }
  };

  if (process.env.SCOOP) {
    rememberCandidate(path.join(process.env.SCOOP, "shims"));
  }

  let ancestor = path.dirname(papperExecutable);
  for (let depth = 0; depth < 8; depth += 1) {
    rememberCandidate(path.join(ancestor, "shims"));
    const parent = path.dirname(ancestor);
    if (parent === ancestor) {
      break;
    }
    ancestor = parent;
  }

  const toolPathEntries: string[] = [];
  const prependEntries: string[] = [];
  for (const candidate of candidateEntries.values()) {
    const hasPandoc = Boolean(await findExecutableInDirectory("pandoc", candidate));
    const hasCrossref = Boolean(await findExecutableInDirectory("pandoc-crossref", candidate));
    if (!hasPandoc && !hasCrossref) {
      continue;
    }
    toolPathEntries.push(candidate);
    const alreadyPresent = existingEntries.some((entry) => isSameFsPath(entry, candidate));
    if (!alreadyPresent) {
      prependEntries.push(candidate);
    }
  }

  const combinedPath = [...prependEntries, ...existingEntries].join(path.delimiter);
  if (combinedPath) {
    environment.PATH = combinedPath;
    if (environment.Path !== undefined) {
      environment.Path = combinedPath;
    }
  }
  return { env: environment, toolPathEntries };
}

/**
 * Runs a child process and optionally streams output to the extension channel.
 *
 * @param command Command executable.
 * @param args Command arguments.
 * @param options Process options.
 * @returns Captured stdout when requested; otherwise an empty string.
 */
export function runProcess(command: string, args: string[], options: RunProcessOptions) {
  return new Promise<string>((resolve, reject) => {
    const child = cp.spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: process.platform === "win32" && /\.(?:bat|cmd)$/i.test(command),
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    const reportStdout = createProcessProgressReporter(options.progress, options.onProgressChunk);
    const reportStderr = createProcessProgressReporter(options.progress, options.onProgressChunk);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (text: string) => {
      if (options.captureStdout) {
        stdout += text;
      }
      options.output?.append(text);
      reportStdout.push(text);
    });
    child.stderr.on("data", (text: string) => {
      stderr = `${stderr}${text}`.slice(-8192);
      options.output?.append(text);
      reportStderr.push(text);
    });

    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        reportStdout.flush();
        reportStderr.flush();
        resolve(stdout.trim());
      } else {
        reject(new Error(`${command} exited with code ${code}${stderr.trim() ? `: ${stderr.trim()}` : ""}`));
      }
    });
  });
}

/**
 * Compares filesystem paths with Windows casing rules.
 *
 * @param left Left path.
 * @param right Right path.
 */
function isSameFsPath(left: string, right: string) {
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  if (process.platform === "win32") {
    return normalizedLeft.toLowerCase() === normalizedRight.toLowerCase();
  }
  return normalizedLeft === normalizedRight;
}

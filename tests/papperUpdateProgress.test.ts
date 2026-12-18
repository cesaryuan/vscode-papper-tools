import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import type * as vscode from "vscode";
import type * as BuildUtils from "../src/papperBuildUtils";
import type { PapperUpdateChecker } from "../src/papperUpdateChecker";
import { SourceModuleFixture } from "./helpers/sourceModule";

type Child = EventEmitter & { stdout: PassThrough; stderr: PassThrough };
type ProgressUpdate = { message?: string; increment?: number };

function totalIncrement(updates: ProgressUpdate[]): number {
  return updates.reduce((sum, entry) => sum + (entry.increment ?? 0), 0);
}

function processFixture(run: (child: Child, args: string[]) => void, replacements: Record<string, unknown> = {}) {
  const messages: string[] = [];
  const updates: ProgressUpdate[] = [];
  const logs: string[] = [];
  const calls: string[][] = [];
  const progress = {
    report: (update: ProgressUpdate) => {
      updates.push(update);
      if (update.message !== undefined) {
        messages.push(update.message);
      }
    },
  };
  const output = {
    append: (text: string) => { logs.push(text); },
    appendLine: (text: string) => { logs.push(`${text}\n`); },
  } as vscode.OutputChannel;
  const fixture = new SourceModuleFixture({
    vscode: {},
    child_process: {
      spawn: (_command: string, args: string[]) => {
        calls.push(args);
        const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
        queueMicrotask(() => run(child, args));
        return child;
      },
    },
    ...replacements,
  });
  const utils = fixture.load<typeof BuildUtils>("src/papperBuildUtils.ts");
  const installProgress = fixture.load<typeof import("../src/papperInstallProgress")>("src/papperInstallProgress.ts");
  return { utils, installProgress, messages, updates, logs, calls, progress, output };
}

test("streams stdout and stderr into progress while retaining captured output and complete logs", async () => {
  const fixture = processFixture((child) => {
    child.stdout.write("Resolved 3 packages\n");
    child.stderr.write("Downloading papper\n");
    child.stdout.write("Installed papper\n");
    child.emit("close", 0);
  });
  const result = await fixture.utils.runProcess("uv", [], { ...fixture, captureStdout: true });
  assert.equal(result, "Resolved 3 packages\nInstalled papper");
  assert.deepEqual(fixture.messages, ["Resolved 3 packages", "Downloading papper", "Installed papper"]);
  assert.equal(fixture.logs.join(""), "Resolved 3 packages\nDownloading papper\nInstalled papper\n");
});

test("keeps partial lines separate per stream and handles ANSI colors, carriage returns and blank lines", async () => {
  const fixture = processFixture((child) => {
    child.stdout.write("Resol");
    child.stderr.write("\u001b[32mDownload");
    child.stdout.write("ved 3 packages\r\n");
    child.stderr.write("ing papper\u001b[0m\rDownloaded papper\r\n\n");
    child.emit("close", 0);
  });
  await fixture.utils.runProcess("uv", [], fixture);
  assert.deepEqual(fixture.messages, ["Resol", "Download", "Resolved 3 packages", "Downloaded papper"]);
});

test("decodes split UTF-8 output without corrupting notification messages or logs", async () => {
  const text = "正在更新 Papper\n";
  const fixture = processFixture((child) => {
    const bytes = Buffer.from(text);
    child.stderr.write(bytes.subarray(0, 2));
    child.stderr.write(bytes.subarray(2));
    child.emit("close", 0);
  });
  await fixture.utils.runProcess("uv", [], fixture);
  assert.deepEqual(fixture.messages, [text.trim()]);
  assert.equal(fixture.logs.join(""), text);
});

test("bounds long notification lines and keeps the unabridged output log", async () => {
  const text = "x".repeat(20_000);
  const fixture = processFixture((child) => {
    child.stderr.write(text);
    child.emit("close", 0);
  });
  await fixture.utils.runProcess("uv", [], fixture);
  assert.equal(fixture.messages[0].length, 500);
  assert.equal(fixture.logs.join(""), text);
});

test("still rejects failed commands with stderr after reporting their output", async () => {
  const fixture = processFixture((child) => {
    child.stderr.write("Network unavailable\n");
    child.emit("close", 1);
  });
  await assert.rejects(fixture.utils.runProcess("uv", [], fixture), /exited with code 1: Network unavailable/);
  assert.deepEqual(fixture.messages, ["Network unavailable"]);
});

test("preserves process execution without a progress reporter", async () => {
  const fixture = processFixture((child) => {
    child.stdout.write("tool-bin\n");
    child.emit("close", 0);
  });
  assert.equal(await fixture.utils.runProcess("uv", [], { captureStdout: true }), "tool-bin");
  assert.deepEqual(fixture.messages, []);
});

/** Simulates uv-managed maintenance with optional failures or custom stderr streams. */
function maintenanceFixture(
  useMirror = false,
  usualIndexFailure?: string,
  emitInstallOutput?: (child: Child, args: string[]) => void,
) {
  const bin = path.join(path.parse(process.cwd()).root, "papper-progress-fixture-bin");
  return processFixture((child, args) => {
    if (args.includes("dir")) {
      child.stdout.write(`${bin}\n`);
    } else {
      const failure = args.includes("--default-index") ? "Mirror unavailable" : usualIndexFailure;
      if (failure) {
        child.stderr.write(`${failure}\n`);
        child.emit("close", 1);
        return;
      }
      if (emitInstallOutput) {
        emitInstallOutput(child, args);
      } else {
        child.stderr.write("Updated papper\n");
      }
    }
    child.emit("close", 0);
  }, {
    "fs/promises": {
      stat: async (filename: string) => {
        const name = path.basename(filename).toLowerCase();
        const uv = name === (process.platform === "win32" ? "uv.exe" : "uv");
        const papper = path.dirname(filename) === bin && name === (process.platform === "win32" ? "papper.exe" : "papper");
        if (!uv && !papper) throw new Error("ENOENT");
        return { isFile: () => true, mode: 0o755 };
      },
    },
    "src/papperToolPolicy.ts": {
      CHINESE_PYPI_MIRROR: "https://mirror.example/simple",
      shouldUseChinesePypiMirror: () => useMirror,
    },
  });
}

test("manual installation/update reports determinate progress increments through uv milestones to 100%", async () => {
  const fixture = maintenanceFixture(false, undefined, (child) => {
    child.stderr.write("Resolved 2 packages in 250ms\n");
    child.stderr.write("Downloading small (5.0MiB)\nDownloading papper (15.0MiB)\n");
    child.stderr.write("Downloaded small\n");
    child.stderr.write("Downloaded papper\n");
    child.stderr.write("Prepared 2 packages in 4.1s\n");
    child.stderr.write("Uninstalled 1 package in 25ms\n");
    child.stderr.write("Installed 2 packages in 80ms\n");
    child.stderr.write("Installed 1 executable: papper.exe\n");
  });
  const executable = await fixture.utils.installOrUpdatePapper(fixture.output, fixture.progress);
  assert.match(executable, /papper(?:\.exe)?$/i);
  assert.ok(fixture.calls.some((args) => args.join(" ") === "tool install papper --upgrade"));
  assert.ok(fixture.logs.join("").includes("Installed 1 executable: papper.exe"));
  assert.equal(totalIncrement(fixture.updates), 100);
  assert.ok(fixture.updates.every((entry) => entry.increment === undefined || entry.increment > 0));
  const cumulativeByMessage = new Map<string, number>();
  let running = 0;
  for (const entry of fixture.updates) {
    running += entry.increment ?? 0;
    if (entry.message) cumulativeByMessage.set(entry.message, running);
  }
  assert.equal(cumulativeByMessage.get("Resolved 2 packages in 250ms"), 25);
  assert.equal(cumulativeByMessage.get("Downloading papper (15.0MiB)"), 30);
  assert.equal(cumulativeByMessage.get("Downloaded small"), 40);
  assert.equal(cumulativeByMessage.get("Downloaded papper"), 70);
  assert.equal(cumulativeByMessage.get("Prepared 2 packages in 4.1s"), 75);
  assert.equal(cumulativeByMessage.get("Uninstalled 1 package in 25ms"), 80);
  assert.equal(cumulativeByMessage.get("Installed 2 packages in 80ms"), 86);
  assert.equal(cumulativeByMessage.get("Installed 1 executable: papper.exe"), 92);
});

test("manual installation/update reserves the final slice when caller refreshes configuration", async () => {
  const fixture = maintenanceFixture();
  const tracker = new fixture.installProgress.PapperInstallProgressTracker(fixture.progress);
  await fixture.utils.installOrUpdatePapper(fixture.output, tracker, { completeProgress: false });
  assert.equal(totalIncrement(fixture.updates), 95);
  tracker.advanceTo(97, "Refreshing Papper configuration…");
  tracker.complete();
  assert.equal(totalIncrement(fixture.updates), 100);
});

test("mirror fallback keeps progress monotonic and finishes at 100% on the retried installation", async () => {
  const fixture = maintenanceFixture(true);
  await fixture.utils.installOrUpdatePapper(fixture.output, fixture.progress);
  assert.ok(fixture.messages.includes("Mirror unavailable"));
  assert.ok(fixture.messages.includes("CERNET mirror failed; retrying with uv's usual index…"));
  assert.ok(fixture.messages.includes("Updated papper"));
  assert.equal(totalIncrement(fixture.updates), 100);
  assert.ok(fixture.updates.every((entry) => entry.increment === undefined || entry.increment > 0));
  assert.ok(fixture.calls.some((args) => args.includes("--default-index")));
  assert.ok(fixture.calls.some((args) => args.join(" ") === "tool install papper --upgrade"));
});

test("inline byte ratios, managed Python downloads and error lines update progress accurately", () => {
  const fixture = maintenanceFixture();
  const tracker = new fixture.installProgress.PapperInstallProgressTracker(fixture.progress);
  tracker.advanceTo(5, "Checking uv and Papper installation…");
  tracker.beginUvAttempt("Resolving Papper packages…", 10);
  tracker.handleUvOutput(["Downloading cpython-3.12.8-windows-x86_64-none (21.5MiB)"], "Downloading cpython-3.12.8-windows-x86_64-none (21.5MiB)");
  assert.equal(totalIncrement(fixture.updates), 14);
  tracker.handleUvOutput(["Downloaded cpython-3.12.8-windows-x86_64-none"], "Downloaded cpython-3.12.8-windows-x86_64-none");
  assert.equal(totalIncrement(fixture.updates), 20);
  tracker.handleUvOutput(["Resolved 1 package in 120ms"], "Resolved 1 package in 120ms");
  assert.equal(totalIncrement(fixture.updates), 25);
  tracker.handleUvOutput(["Downloading papper 11.0 MiB / 22.0 MiB"], "Downloading papper 11.0 MiB / 22.0 MiB");
  assert.equal(totalIncrement(fixture.updates), 50);
  tracker.handleUvOutput(["error: 100% failed"], "error: 100% failed");
  assert.equal(totalIncrement(fixture.updates), 50);
  tracker.handleUvOutput(["`papper` v0.12.4 is already installed"], "`papper` v0.12.4 is already installed");
  assert.equal(totalIncrement(fixture.updates), 92);
  tracker.complete();
  assert.equal(totalIncrement(fixture.updates), 100);
});

test("failed maintenance reports both index failures without losing the full uv output", async () => {
  const fixture = maintenanceFixture(true, "error: Failed to fetch https://pypi.org/simple/papper/\n  Caused by: tls handshake eof");
  await assert.rejects(fixture.utils.installOrUpdatePapper(fixture.output, fixture.progress), (error: Error) => {
    assert.match(error.message, /mirror\.example.*Mirror unavailable/);
    assert.match(error.message, /usual index.*tls handshake eof/);
    assert.doesNotMatch(error.message, /Failed to fetch|exited with code/);
    return true;
  });
  assert.match(fixture.logs.join(""), /Failed to fetch https:\/\/pypi\.org\/simple\/papper\//);
});

test("failed maintenance explains when the CERNET mirror was skipped", async () => {
  const fixture = maintenanceFixture(false, "Network unavailable");
  await assert.rejects(fixture.utils.installOrUpdatePapper(fixture.output, fixture.progress),
    /mirror\.example.*skipped.*UTC\+8.*Network unavailable/);
});

test("automatic upgrade reports determinate progress to notification and the output channel", async () => {
  const fixture = maintenanceFixture();
  await fixture.utils.upgradePapper(fixture.output, fixture.progress);
  assert.ok(fixture.messages.includes("Updated papper"));
  assert.equal(totalIncrement(fixture.updates), 100);
  assert.ok(fixture.updates.every((entry) => entry.increment === undefined || entry.increment > 0));
  assert.deepEqual(fixture.calls, [["tool", "upgrade", "papper"]]);
  assert.ok(fixture.logs.join("").includes("Updated papper"));
});

test("confirmed automatic updates pass the notification reporter and shared output channel to the upgrade", async () => {
  const progress = { report: () => {} };
  const output = {} as vscode.OutputChannel;
  const notifications: string[] = [];
  let upgraded = false;
  const { PapperUpdateChecker: Checker } = new SourceModuleFixture({
    vscode: {
      ProgressLocation: { Notification: 15 },
      window: {
        showInformationMessage: async (message: string, ...actions: string[]) => {
          notifications.push(message);
          return actions[0];
        },
        withProgress: async (options: { location: number; title: string }, task: (reporter: typeof progress) => Promise<void>) => {
          assert.equal(options.location, 15);
          assert.equal(options.title, "Updating Papper");
          await task(progress);
        },
      },
    },
    "src/papperBuildUtils.ts": {
      checkForPapperUpdate: async () => ({ summary: "papper v1 -> v2" }),
      upgradePapper: async (channel: vscode.OutputChannel, reporter: typeof progress) => {
        assert.equal(channel, output);
        assert.equal(reporter, progress);
        upgraded = true;
      },
    },
  }).load<{ PapperUpdateChecker: typeof PapperUpdateChecker }>("src/papperUpdateChecker.ts");
  const checker = new Checker({ get: () => 0, update: async () => {} } as unknown as vscode.Memento, output);
  await (checker as unknown as { check: () => Promise<void> }).check();
  assert.equal(upgraded, true);
  assert.equal(notifications.at(-1), "Papper has been updated.");
});

/** Tracks determinate stage progress for uv-based Papper installation and updates. */
import type * as vscode from "vscode";

export type NotificationProgress = vscode.Progress<{ message?: string; increment?: number }>;

const UNIT_BYTES: Record<string, number> = {
  b: 1,
  kb: 1_000,
  kib: 1_024,
  mb: 1_000 ** 2,
  mib: 1_024 ** 2,
  gb: 1_000 ** 3,
  gib: 1_024 ** 3,
};

const DEFAULT_PACKAGE_WEIGHT = 1_024 ** 2;
const BYTE_RATIO_PATTERN = /(\d+(?:\.\d+)?)\s*(B|Ki?B|Mi?B|Gi?B)\s*\/\s*(\d+(?:\.\d+)?)\s*(B|Ki?B|Mi?B|Gi?B)/i;
const PAREN_SIZE_PATTERN = /\((\d+(?:\.\d+)?)\s*(B|Ki?B|Mi?B|Gi?B)\)/i;
const PERCENT_PATTERN = /\b(\d+(?:\.\d+)?)%/;
const PYTHON_RUNTIME_PATTERN = /^(?:cpython|pypy|graalpy)-/i;
const DIAGNOSTIC_PREFIX_PATTERN = /^(?:error|warning|hint|caused by):/i;

/** Converts a size value and unit from uv output into bytes. */
function parseSizeBytes(value: string, unit: string): number | undefined {
  const numeric = Number(value);
  const multiplier = UNIT_BYTES[unit.toLowerCase()];
  if (!Number.isFinite(numeric) || numeric < 0 || !multiplier) {
    return undefined;
  }
  return numeric * multiplier;
}

/** Parses an inline byte transfer ratio such as `11.0 MiB / 22.0 MiB`. */
function parseByteRatio(line: string): { fraction: number; totalBytes: number } | undefined {
  const match = BYTE_RATIO_PATTERN.exec(line);
  if (!match) {
    return undefined;
  }
  const current = parseSizeBytes(match[1], match[2]);
  const total = parseSizeBytes(match[3], match[4]);
  if (current === undefined || total === undefined || total <= 0) {
    return undefined;
  }
  return { fraction: Math.max(0, Math.min(1, current / total)), totalBytes: total };
}

/** Parses a percentage token such as `45%` into a `[0, 1]` fraction. */
function parsePercentFraction(line: string): number | undefined {
  const match = PERCENT_PATTERN.exec(line);
  if (!match) {
    return undefined;
  }
  const value = Number(match[1]);
  if (!Number.isFinite(value)) {
    return undefined;
  }
  return Math.max(0, Math.min(1, value / 100));
}

/** Normalizes a package label from uv lines so `Downloading` and `Downloaded` match the same key. */
function normalizePackageKey(raw: string): string {
  const cleaned = raw
    .replace(BYTE_RATIO_PATTERN, "")
    .replace(PERCENT_PATTERN, "")
    .replace(/(?:\s*\([^)]*\))+$/, "")
    .replace(/(?:==|@).*$/, "")
    .trim()
    .toLowerCase();
  return cleaned || raw.trim().toLowerCase();
}

/**
 * Translates Papper maintenance phases and uv stdout/stderr lines into
 * monotonic integer increments (`0..100`) for VS Code notification progress.
 */
export class PapperInstallProgressTracker {
  private reported = 0;
  private lastMessage = "";
  private downloads = new Map<string, { weight: number; fraction: number }>();
  private builds = new Map<string, boolean>();

  /** Creates a tracker bound to an optional VS Code progress reporter. */
  constructor(private readonly progress?: NotificationProgress) {}

  /** Advances the progress bar monotonically to `percent` and optionally updates the status message. */
  advanceTo(percent: number, message?: string): void {
    if (!this.progress) {
      return;
    }
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    const increment = clamped > this.reported ? clamped - this.reported : 0;
    const nextMessage = message && message !== this.lastMessage ? message : undefined;
    if (increment === 0 && !nextMessage) {
      return;
    }
    if (increment > 0) {
      this.reported += increment;
    }
    if (nextMessage) {
      this.lastMessage = nextMessage;
    }
    if (increment > 0 && nextMessage) {
      this.progress.report({ message: nextMessage, increment });
    } else if (increment > 0) {
      this.progress.report({ increment });
    } else if (nextMessage) {
      this.progress.report({ message: nextMessage });
    }
  }

  /** Updates the notification message without changing the current percentage. */
  reportMessage(message: string): void {
    this.advanceTo(this.reported, message);
  }

  /** Resets per-attempt uv package counters for a fresh or retried uv invocation without rewinding progress. */
  beginUvAttempt(message?: string, minPercent = 10): void {
    this.downloads.clear();
    this.builds.clear();
    this.advanceTo(Math.max(this.reported, minPercent), message);
  }

  /** Consumes completed uv output lines from a chunk and emits a single progress update. */
  handleUvOutput(completedLines: string[], latestLine: string | undefined): void {
    const target = this.consumeUvLines(completedLines);
    if (target !== undefined) {
      this.advanceTo(target, latestLine);
    } else if (latestLine) {
      this.reportMessage(latestLine);
    }
  }

  /** Finishes the progress bar at 100%. */
  complete(message?: string): void {
    this.advanceTo(100, message);
  }

  /** Updates internal stage state from completed uv lines and returns the resulting target percentage. */
  private consumeUvLines(lines: string[]): number | undefined {
    let milestone: number | undefined;
    let downloadTouched = false;
    let buildTouched = false;

    const noteMilestone = (value: number) => {
      milestone = milestone === undefined ? value : Math.max(milestone, value);
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || DIAGNOSTIC_PREFIX_PATTERN.test(line)) {
        continue;
      }

      const downloadingMatch = /^Downloading\s+(.+)$/i.exec(line);
      if (downloadingMatch) {
        const rest = downloadingMatch[1].trim();
        if (PYTHON_RUNTIME_PATTERN.test(rest)) {
          const ratio = parseByteRatio(rest);
          const fraction = ratio?.fraction ?? parsePercentFraction(rest) ?? 0;
          noteMilestone(14 + 6 * fraction);
          continue;
        }
        const ratio = parseByteRatio(rest);
        const sizeMatch = PAREN_SIZE_PATTERN.exec(rest);
        const parsedSize = sizeMatch ? parseSizeBytes(sizeMatch[1], sizeMatch[2]) : undefined;
        const fraction = ratio?.fraction ?? parsePercentFraction(rest) ?? 0;
        const weight = ratio?.totalBytes ?? parsedSize ?? DEFAULT_PACKAGE_WEIGHT;
        const key = normalizePackageKey(rest);
        const existing = this.downloads.get(key);
        this.downloads.set(key, {
          weight: Math.max(existing?.weight ?? 0, weight),
          fraction: Math.max(existing?.fraction ?? 0, fraction),
        });
        downloadTouched = true;
        continue;
      }

      if (/^Downloaded\s+\d+\s+packages?\b/i.test(line)) {
        for (const entry of this.downloads.values()) {
          entry.fraction = 1;
        }
        noteMilestone(70);
        continue;
      }

      const downloadedMatch = /^Downloaded\s+(.+)$/i.exec(line);
      if (downloadedMatch) {
        const rest = downloadedMatch[1].trim();
        if (PYTHON_RUNTIME_PATTERN.test(rest)) {
          noteMilestone(20);
          continue;
        }
        const key = normalizePackageKey(rest);
        const existing = this.downloads.get(key);
        this.downloads.set(key, {
          weight: existing?.weight ?? DEFAULT_PACKAGE_WEIGHT,
          fraction: 1,
        });
        downloadTouched = true;
        continue;
      }

      if (/^Installed\s+Python\b/i.test(line)) {
        noteMilestone(20);
        continue;
      }

      if (/^(?:Resolved|Audited)\s+\d+\s+packages?\b/i.test(line)) {
        noteMilestone(25);
        continue;
      }

      const buildingMatch = /^Building\s+(.+)$/i.exec(line);
      if (buildingMatch) {
        const key = normalizePackageKey(buildingMatch[1]);
        if (!this.builds.has(key)) {
          this.builds.set(key, false);
        }
        buildTouched = true;
        continue;
      }

      const builtMatch = /^Built\s+(.+)$/i.exec(line);
      if (builtMatch) {
        const key = normalizePackageKey(builtMatch[1]);
        this.builds.set(key, true);
        buildTouched = true;
        continue;
      }

      if (/^Prepared\s+\d+\s+packages?\b/i.test(line)) {
        noteMilestone(75);
        continue;
      }

      if (/^Uninstalled\s+\d+\s+packages?\b/i.test(line)) {
        noteMilestone(80);
        continue;
      }

      if (/^Installed\s+\d+\s+packages?\b/i.test(line)) {
        noteMilestone(86);
        continue;
      }

      if (
        /^Installed\s+\d+\s+executables?\b/i.test(line)
        || /^Updated\b/i.test(line)
        || /^Nothing to upgrade\b/i.test(line)
        || /\bis already installed\b/i.test(line)
      ) {
        noteMilestone(92);
        continue;
      }

      if (/^Installed\s+\S+/i.test(line)) {
        noteMilestone(88);
        continue;
      }

      // Support inline byte ratios or percentages when emitted on progress bar lines.
      const ratio = parseByteRatio(line);
      if (ratio && this.reported < 70) {
        noteMilestone(30 + 40 * ratio.fraction);
        continue;
      }
      const percent = parsePercentFraction(line);
      if (percent !== undefined && this.reported < 70) {
        noteMilestone(30 + 40 * percent);
      }
    }

    if (downloadTouched && this.downloads.size > 0) {
      let totalWeight = 0;
      let doneWeight = 0;
      for (const entry of this.downloads.values()) {
        totalWeight += entry.weight;
        doneWeight += entry.weight * entry.fraction;
      }
      const fraction = totalWeight > 0 ? doneWeight / totalWeight : 0;
      noteMilestone(30 + 40 * fraction);
    }

    if (buildTouched && this.builds.size > 0) {
      let completed = 0;
      for (const done of this.builds.values()) {
        if (done) {
          completed += 1;
        }
      }
      noteMilestone(65 + 8 * (completed / this.builds.size));
    }

    return milestone;
  }
}

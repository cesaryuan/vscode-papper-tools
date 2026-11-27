import * as path from "path";
import type * as vscode from "vscode";
import { resolveRelativePreviewResource } from "../imagePreview/pathResolver";

/** Decodes HTML character entities in a resource attribute before URL/path parsing. */
export function decodeHtmlResourceAttribute(value: string): string {
  return value.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[0-9a-f]+);/gi, (entity) => {
    const named: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&apos;": "'", "&lt;": "<", "&gt;": ">" };
    const normalized = entity.toLowerCase();
    if (named[normalized]) return named[normalized];
    const hexadecimal = normalized.startsWith("&#x");
    const code = Number.parseInt(normalized.slice(hexadecimal ? 3 : 2, -1), hexadecimal ? 16 : 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : entity;
  });
}

/** Tests whether a filesystem path is the root itself or resides within it. */
export function isPathInsideDirectory(rootDirectory: string, filePath: string): boolean {
  const relativePath = path.relative(path.resolve(rootDirectory), path.resolve(filePath));
  return relativePath === "" || (!path.isAbsolute(relativePath) && relativePath !== ".." && !relativePath.startsWith(`..${path.sep}`));
}

/** Normalizes, deduplicates, and removes child directories already covered by a parent root. */
export function normalizePreviewResourceRoots(roots: readonly string[]): string[] {
  const uniqueByKey = new Map<string, string>();
  for (const root of roots) {
    if (!root) continue;
    const resolved = path.resolve(root);
    const key = normalizeComparisonKey(resolved);
    if (!uniqueByKey.has(key)) {
      uniqueByKey.set(key, resolved);
    }
  }
  const unique = Array.from(uniqueByKey.values());
  return unique.filter((candidate, index) => !unique.some((other, otherIndex) =>
    otherIndex !== index && isPathInsideDirectory(other, candidate),
  ));
}

/**
 * Collects minimal local resource roots covering base roots plus directories of
 * local embedded resources (such as `../` images, media, and stylesheets) referenced by the HTML.
 */
export function collectHtmlPreviewResourceRoots(
  html: string,
  sourceDirectory: string,
  baseRoots: readonly string[],
): string[] {
  const candidates = [...baseRoots];
  for (const tagMatch of html.matchAll(/<([a-z][a-z0-9-]*)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi)) {
    const tagName = tagMatch[1].toLowerCase();
    const attributes = tagMatch[2];
    if (!attributes) continue;
    for (const attributeMatch of attributes.matchAll(/\b([a-z][a-z0-9-]*)\s*=\s*(["'])(.*?)\2/gi)) {
      const attributeName = attributeMatch[1].toLowerCase();
      if (!isEmbeddedResourceAttribute(tagName, attributeName)) continue;
      const resource = resolveRelativePreviewResource(sourceDirectory, decodeHtmlResourceAttribute(attributeMatch[3]));
      if (resource) {
        candidates.push(path.dirname(resource.filePath));
      }
    }
  }
  return normalizePreviewResourceRoots(candidates);
}

/** Compares existing Webview localResourceRoots URIs with normalized directory paths. */
export function areResourceRootsEqual(current: readonly vscode.Uri[] | undefined, nextPaths: readonly string[]): boolean {
  if (!current || current.length !== nextPaths.length) {
    return false;
  }
  return current.every((uri, index) => normalizeComparisonKey(path.resolve(uri.fsPath)) === normalizeComparisonKey(path.resolve(nextPaths[index])));
}

/** Matches attributes that cause the Webview to fetch local resources (excluding navigation `<a href>`). */
function isEmbeddedResourceAttribute(tagName: string, attributeName: string): boolean {
  if (attributeName === "src") return true;
  if (tagName === "link" && attributeName === "href") return true;
  if (tagName === "video" && attributeName === "poster") return true;
  if (tagName === "object" && attributeName === "data") return true;
  return false;
}

/** Normalizes a resolved filesystem path for platform-aware equality checks. */
function normalizeComparisonKey(filePath: string): string {
  return process.platform === "win32" ? filePath.toLowerCase() : filePath;
}

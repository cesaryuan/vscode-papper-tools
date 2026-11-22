/** Shared physical layout model for the SVG editor, saved figures and PNG exports. */
import { arrangePanelTree, type PanelTree } from "./panelTree";
import { DEFAULT_CHINESE_FONT } from "./fonts";
import { newElementId } from "./ids";
export const PT_PER_MM = 72 / 25.4;
export const A4 = { width: 210 * PT_PER_MM, height: 297 * PT_PER_MM };
export type RichRun = { text: string; bold?: boolean; italic?: boolean; script?: "super" | "sub" };
export type TextStyle = { family: string; cjkFamily?: string; size: number; color: string; align: "left" | "center" | "right" };
export type TextLine = { runs: RichRun[]; width: number };
export type Crop = { left: number; top: number; right: number; bottom: number };
export type Panel = {
  kind: "panel"; id: string; source: string; linkedSource?: string; name: string; ratio: number;
  x: number; y: number; width: number; height: number;
  label: string; labelPosition: "below" | "top-left" | "top-right" | "none"; repeatLabel?: boolean;
  caption: RichRun[]; style: TextStyle; lines?: TextLine[]; crop: Crop; gap: number; captionOffset?: number;
};
export type SharedText = {
  kind: "text"; id: string; x: number; y: number; width: number;
  runs: RichRun[]; style: TextStyle; lines?: TextLine[];
};
export type FigureElement = Panel | SharedText;
export type FigureDocument = {
  format: "papper-subfigure"; version: 1; width: number; height: number; autoHeight: boolean; embedded: boolean; autoRenumber?: boolean;
  showPanelLabels?: boolean;
  background: "white" | "transparent"; font: TextStyle;
  layout: { mode?: "rows" | "panels" | "free"; tree?: PanelTree; columns: number; rows: number[]; weights: number[]; gap: number; rowGap: number; padding: number };
  elements: FigureElement[];
};
export type MeasureText = (run: RichRun, style: TextStyle) => number;

/** Makes a new editable figure in physical points, independent of screen zoom or DPI. */
export function createFigure(width = 160 * PT_PER_MM): FigureDocument {
  return { format: "papper-subfigure", version: 1, width, height: 85 * PT_PER_MM,
    autoHeight: true, embedded: false, autoRenumber: true, background: "white", font: { family: "Times New Roman", cjkFamily: DEFAULT_CHINESE_FONT, size: 10, color: "#000000", align: "center" },
    layout: { mode: "rows", columns: 2, rows: [], weights: [], gap: 4, rowGap: 6, padding: 2 }, elements: [] };
}

/** Builds one intact source image with editable crop and attached caption. */
export function createPanel(figure: FigureDocument, source: string, name: string, ratio = 1.5): Panel {
  const index = figure.elements.filter((element) => element.kind === "panel").length;
  return { kind: "panel", id: newElementId(figure), source, name, ratio, x: 8, y: 8, width: 180, height: 120,
    label: figure.showPanelLabels === false ? "" : panelLetter(index), labelPosition: "below", caption: [], style: { ...figure.font },
    crop: { left: 0, right: 0, top: 0, bottom: 0 }, gap: 5 };
}

/** Continues alphabetic labels past z without silently duplicating existing labels. */
export function panelLetter(index: number): string {
  let label = "";
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) label = String.fromCharCode(97 + (value - 1) % 26) + label;
  return label;
}

/** Returns an image's visible aspect ratio after non-destructive cropping. */
export function visibleRatio(panel: Panel): number {
  return panel.ratio * (100 - panel.crop.left - panel.crop.right) / (100 - panel.crop.top - panel.crop.bottom);
}

/** Adds the current panel label to both languages without putting it into their editable text. */
export function captionRuns(panel: Panel, showLabels = true): RichRun[] {
  if (!showLabels || panel.labelPosition !== "below" || !panel.label) return panel.caption;
  const prefix = { text: `(${panel.label})${panel.caption.length ? " " : ""}` };
  const index = panel.repeatLabel ? panel.caption.findIndex(run => run.text.includes("\n")) : -1;
  if (index < 0) return [prefix, ...panel.caption];
  const line = panel.caption[index];
  const split = line.text.indexOf("\n") + 1;
  const rest = line.text.slice(split);
  const following = rest ? [{ ...line, text: rest }, ...panel.caption.slice(index + 1)] : panel.caption.slice(index + 1);
  if (!following.some(run => run.text.trim())) return [prefix, ...panel.caption.slice(0, index), { ...line, text: line.text.slice(0, split - 1) }];
  return [prefix, ...panel.caption.slice(0, index), { ...line, text: line.text.slice(0, split) }, prefix, ...following];
}

/** Measures fallback layouts before a browser has supplied actual selected-font metrics. */
export function estimateText(run: RichRun, style: TextStyle): number {
  return Array.from(run.text).reduce((sum, character) => sum + (/[^\u0000-\u02ff]/.test(character) ? 1 : /\s/.test(character) ? .25 : .49), 0)
    * style.size * (run.script ? .7 : 1);
}

/** Wraps formatted text using actual font measurements, preserving line breaks and run styles. */
export function wrapText(runs: RichRun[], width: number, style: TextStyle, measure: MeasureText = estimateText): TextLine[] {
  const lines: TextLine[] = [];
  let current: TextLine = { runs: [], width: 0 };
  /** Appends a measured text fragment while merging adjacent fragments with identical formatting. */
  const append = (run: RichRun): void => {
    const previous = current.runs.at(-1);
    if (previous && previous.bold === run.bold && previous.italic === run.italic && previous.script === run.script) previous.text += run.text;
    else current.runs.push({ ...run });
    current.width += measure(run, style);
  };
  /** Publishes a line, including explicit blank lines. */
  const flush = (): void => { lines.push(current); current = { runs: [], width: 0 }; };
  for (const run of runs) {
    for (const token of run.text.split(/(\n|[ \t]+|[^\u0000-\u02ff])/u).filter(Boolean)) {
      if (token === "\n") { flush(); continue; }
      const fragment = { ...run, text: token };
      if (current.width > 0 && current.width + measure(fragment, style) > width && !/^\s+$/.test(token)) flush();
      // A long word must not overflow narrow captions even when it has no whitespace.
      if (measure(fragment, style) > width && !/^\s+$/.test(token)) {
        for (const character of token) {
          const part = { ...run, text: character };
          if (current.width > 0 && current.width + measure(part, style) > width) flush();
          append(part);
        }
      } else if (current.width > 0 || !/^\s+$/.test(token)) append(fragment);
    }
  }
  if (current.runs.length || !lines.length && runs.some((run) => run.text.length)) flush();
  return lines;
}

/** Finds the minimum space before and after the first caption baseline. */
export function captionSpace(panel: Panel, lineCount: number): { leading: number; trailing: number } {
  return lineCount ? { leading: panel.gap + panel.style.size, trailing: (lineCount * 1.25 - 1) * panel.style.size }
    : { leading: 0, trailing: 0 };
}

/** Returns the text origin shared by the preview, inline editor and SVG export. */
export function captionTop(panel: Panel): number {
  return panel.y + panel.height + panel.gap + (panel.captionOffset ?? 0);
}

/** Aligns first baselines without moving or stretching the pictures. */
function alignCaptionRow(row: Panel[]): void {
  const visible = row.filter(panel => panel.lines?.length);
  if (visible.length === 0) return;
  const baseline = Math.max(...row.map(panel => panel.y + panel.height))
    + Math.max(...visible.map(panel => captionSpace(panel, panel.lines.length).leading));
  for (const panel of visible) {
    const offset = baseline - (panel.y + panel.height + captionSpace(panel, panel.lines.length).leading);
    if (offset > .00001) panel.captionOffset = offset;
  }
}

/** Expands legacy row counts without relying on visual positions. */
export function panelRows(figure: FigureDocument): Panel[][] {
  const panels = figure.elements.filter((item): item is Panel => item.kind === "panel"), rows: Panel[][] = [];
  for (let index = 0; index < panels.length;) {
    const count = figure.layout.rows[rows.length] || figure.layout.columns;
    rows.push(panels.slice(index, index + count));
    index += count;
  }
  return rows;
}

/** Recomputes alignment for structured rows; a vertical split starts independent rows. */
export function alignFigureCaptions(figure: FigureDocument): void {
  if (figure.layout.mode === "free") return;
  const panels = new Map<string, Panel>();
  for (const element of figure.elements) if (element.kind === "panel") {
    delete element.captionOffset;
    panels.set(element.id, element);
  }
  /** Collects neighboring panels through horizontal splits without aligning across a stack. */
  const collect = (node: PanelTree, row: Panel[]): void => {
    if (node.kind === "panel") {
      const panel = panels.get(node.id);
      if (panel) row.push(panel);
    }
    else if (node.axis === "x") node.children.forEach(child => collect(child, row));
    else for (const child of node.children) {
      const independent: Panel[] = [];
      collect(child, independent);
      alignCaptionRow(independent);
    }
  };
  if (figure.layout.mode === "panels" && figure.layout.tree) {
    const row: Panel[] = [];
    collect(figure.layout.tree, row);
    alignCaptionRow(row);
  } else panelRows(figure).forEach(alignCaptionRow);
}

/** Recomputes caption geometry without changing any manually placed picture coordinates. */
export function reflowFigure(figure: FigureDocument, measure: MeasureText = estimateText): void {
  for (const element of figure.elements) {
    element.lines = wrapText(element.kind === "panel" ? captionRuns(element, figure.showPanelLabels) : element.runs, element.width, element.style, measure);
  }
  alignFigureCaptions(figure);
  if (figure.autoHeight && figure.elements.length) {
    figure.height = Math.max(30, ...figure.elements.map((element) => element.y + elementHeight(element))) + figure.layout.padding;
  }
}

/** Includes attached text when aligning panels, finding overlaps or fitting the canvas. */
export function elementHeight(element: FigureElement): number {
  const textHeight = (element.lines?.length ?? 0) * element.style.size * 1.25;
  return element.kind === "panel" ? (textHeight ? captionTop(element) - element.y + textHeight : element.height) : Math.max(element.style.size * 1.25, textHeight);
}

/** Arranges panels by explicit rows or column count, with optional per-panel width weights. */
export function arrangePanels(figure: FigureDocument, measure: MeasureText = estimateText): void {
  if (figure.layout.mode === "panels") { arrangePanelTree(figure, measure); return; }
  const { padding, gap, rowGap, weights } = figure.layout;
  let index = 0, y = padding;
  for (const row of panelRows(figure)) {
    // Unspecified shares follow the cropped aspect ratio, giving actual images equal heights.
    const factors = row.map((panel, offset) => weights[index + offset] || visibleRatio(panel));
    const available = Math.max(row.length, figure.width - 2 * padding - gap * (row.length - 1));
    const total = factors.reduce((a, b) => a + b, 0);
    const rowHeight = Math.max(...row.map((panel, offset) => available * factors[offset] / total / visibleRatio(panel)));
    let x = padding;
    for (let offset = 0; offset < row.length; offset++) {
      Object.assign(row[offset], { x, y, width: available * factors[offset] / total, height: rowHeight });
      row[offset].lines = wrapText(captionRuns(row[offset], figure.showPanelLabels), row[offset].width, row[offset].style, measure);
      delete row[offset].captionOffset;
      x += row[offset].width + gap;
    }
    if (figure.layout.mode !== "free") alignCaptionRow(row);
    y += Math.max(...row.map(elementHeight)) + rowGap;
    index += row.length;
  }
  reflowFigure(figure, measure);
}

/** Changes physical width while preserving manual positions and physical type sizes. */
export function resizeFigure(figure: FigureDocument, width: number, measure: MeasureText = estimateText): void {
  const scale = width / figure.width;
  for (const element of figure.elements) {
    element.x *= scale; element.y *= scale; element.width *= scale;
    if (element.kind === "panel") element.height *= scale;
  }
  if (!figure.autoHeight) figure.height *= scale;
  figure.width = width;
  reflowFigure(figure, measure);
}

/** Assigns sequential letters in the current top-to-bottom, left-to-right visual order. */
export function renumberPanels(figure: FigureDocument): void {
  if (figure.showPanelLabels === false) return;
  figure.elements.filter((element): element is Panel => element.kind === "panel")
    .sort((a, b) => Math.abs(a.y - b.y) < 4 ? a.x - b.x : a.y - b.y)
    .forEach((panel, index) => { panel.label = panelLetter(index); });
}

/** Updates labels after an edit by default, preserving custom labels when automatic numbering is disabled. */
export function autoRenumberPanels(figure: FigureDocument): boolean {
  if (figure.showPanelLabels === false || figure.autoRenumber === false) return false;
  const panels = figure.elements.filter((element): element is Panel => element.kind === "panel"), labels = panels.map((panel) => panel.label);
  renumberPanels(figure);
  return panels.some((panel, index) => panel.label !== labels[index]);
}

/** Aligns or distributes selected elements in physical coordinates, including attached captions. */
export function alignElements(elements: FigureElement[], mode: string): void {
  if (elements.length < 2) return;
  const left = Math.min(...elements.map((item) => item.x)), right = Math.max(...elements.map((item) => item.x + item.width));
  const top = Math.min(...elements.map((item) => item.y)), bottom = Math.max(...elements.map((item) => item.y + elementHeight(item)));
  if (mode === "horizontal" || mode === "vertical") {
    const horizontal = mode === "horizontal";
    const sorted = [...elements].sort((a, b) => horizontal ? a.x - b.x : a.y - b.y);
    const span = horizontal ? right - left : bottom - top;
    const occupied = sorted.reduce((sum, item) => sum + (horizontal ? item.width : elementHeight(item)), 0);
    const gap = (span - occupied) / (sorted.length - 1);
    let cursor = horizontal ? left : top;
    for (const item of sorted) {
      if (horizontal) item.x = cursor; else item.y = cursor;
      cursor += (horizontal ? item.width : elementHeight(item)) + gap;
    }
    return;
  }
  for (const item of elements) {
    if (mode === "left") item.x = left;
    if (mode === "center") item.x = (left + right - item.width) / 2;
    if (mode === "right") item.x = right - item.width;
    if (mode === "top") item.y = top;
    if (mode === "middle") item.y = (top + bottom - elementHeight(item)) / 2;
    if (mode === "bottom") item.y = bottom - elementHeight(item);
  }
}

/** Rejects malformed editable metadata before it can overwrite an existing document. */
export function validateFigure(value: unknown): asserts value is FigureDocument {
  const figure = value as FigureDocument;
  if (figure?.format !== "papper-subfigure" || figure.version !== 1 || !Array.isArray(figure.elements)) throw new Error("Unsupported combination figure format");
  if (figure.autoRenumber !== undefined && typeof figure.autoRenumber !== "boolean") throw new Error("Invalid automatic numbering setting");
  if (figure.showPanelLabels !== undefined && typeof figure.showPanelLabels !== "boolean") throw new Error("Invalid panel label visibility setting");
  /** Validates physical sizes entered through numeric controls. */
  const positive = (number: number): boolean => Number.isFinite(number) && number > 0;
  if (!positive(figure.width) || !positive(figure.height)) throw new Error("Figure dimensions must be positive");
  if (!positive(figure.font?.size) || !Number.isInteger(figure.layout?.columns) || figure.layout.columns < 1
    || figure.layout.mode !== undefined && !["rows", "panels", "free"].includes(figure.layout.mode)
    || figure.layout.rows.some((number) => !Number.isInteger(number) || number < 1)
    || figure.layout.weights.some((number) => !positive(number))
    || [figure.layout.gap, figure.layout.rowGap, figure.layout.padding].some((number) => !Number.isFinite(number) || number < 0)) throw new Error("Invalid layout settings");
  const ids = new Set<string>();
  for (const element of figure.elements) {
    if (!element.id || ids.has(element.id) || !["panel", "text"].includes(element.kind)) throw new Error("Invalid figure element");
    ids.add(element.id);
    if (![element.x, element.y].every(Number.isFinite) || !positive(element.width) || !positive(element.style?.size)) throw new Error("Invalid element dimensions");
    if (element.kind === "panel" && (!positive(element.height) || !positive(element.ratio) || !element.source
      || element.repeatLabel !== undefined && typeof element.repeatLabel !== "boolean"
      || Object.values(element.crop).some((number) => !Number.isFinite(number) || number < 0)
      || element.crop.left + element.crop.right >= 100 || element.crop.top + element.crop.bottom >= 100)) throw new Error("Invalid image crop or size");
  }
  if (figure.layout.tree) {
    const panelIds = new Set(figure.elements.filter((element) => element.kind === "panel").map((element) => element.id)), seen = new Set<string>();
    /** Rejects duplicate or missing leaves so saving cannot silently discard panels in nested layouts. */
    const checkTree = (node: PanelTree): void => {
      if (!node?.id || seen.has(node.id)) throw new Error("Invalid panel layout tree");
      if (node.widthFraction !== undefined && (!positive(node.widthFraction) || node.widthFraction > 1)) throw new Error("Invalid panel row width");
      seen.add(node.id);
      if (node.kind === "panel") { if (!panelIds.delete(node.id)) throw new Error("Unknown panel in layout"); }
      else if (node.kind === "split" && ["x", "y"].includes(node.axis) && node.children.length >= 2
        && (!node.weights || node.weights.length === node.children.length && node.weights.every(positive))) node.children.forEach(checkTree);
      else throw new Error("Invalid panel layout split");
    };
    checkTree(figure.layout.tree);
    if (panelIds.size) throw new Error("Panels missing from layout");
  }
}

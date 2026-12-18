# Changelog

All notable changes to Papper Tools are documented in this file.

## Unreleased

### Changed

- Report determinate stage-based progress (0–100%) during Papper installation and updates instead of an indeterminate looping progress bar.
- Resize the right edge of a panel row with snapping, and preserve narrower rows from Word imports.

- Use 4 pt panel gaps, 6 pt row gaps, and 2 pt padding for new layouts, and add a toolbar toggle for the dashed layout guides.
- Preserve unnumbered layouts from `papper convert --svg` and let the editor show or hide panel labels for the whole figure.
- Show the panel letter on both lines of bilingual subcaptions. An authored differing English letter stays in the caption.

- Preserve Chinese and English panel captions when converting a Crossref group in the editor, and keep the overall English caption on the manuscript figure.
- Convert a crossref subfigure group and rewrite its manuscript references immediately when editing it. Open the saved SVG from the manuscript’s workspace root.
- Reduce combination SVG metadata by reading image sources and rendered lines from SVG artwork and omitting unchanged element styles and zero crops. Existing files migrate on save.
- Use short, figure-local SVG element IDs, including on resave of legacy figures, and narrow the layout editor’s properties panel.
- Save combination SVGs with indented markup and readable JSON metadata for line-by-line diffs.
- Start new combination figures at the effective DOCX text width and open the layout editor beside the source. Fit the initial paper view to the split width and collapse properties in narrow splits.

- Edit subcaptions, shared text and manual panel labels directly on the figure canvas with a single click.
- Format selected caption or shared text with a floating toolbar. Set separate Western and Chinese fonts; Chinese text defaults to SimSun (宋体).
- Group source-hover commands on one Papper Tools row. On editable combination images, **Edit subfigure layout** follows the caption and figure style actions.
- Fix a duplicate undo or redo request when a combination-figure keyboard shortcut also reaches the VS Code workbench.
- Keep panels stationary while dragging. Highlight direct swaps at image centres, local edge splits, insertion between nested rows or columns, and whole-layout drops on the paper margins.
- Offer editing directly from Markdown image hovers for recognized combination SVGs. Renumber panels automatically after edits by default, with a persisted opt-out and one-time manual action. Add reversible outer-whitespace trimming to the crop toolbar, including transparent backgrounds, content previews, cancellation and undo.
- Accept Panel docking throughout the A4 paper whitespace, including the sheet bottom far below a short figure, with explicit top/bottom row and left/right column hints. Side whitespace adds columns throughout the full paper height, including its corners. Preserve local panel splits and reject drops outside the canvas.
- Upgrade combination figures to nested Panel layout, with local four-sided docking, horizontal/vertical dividers, asymmetric three-panel presets and preserved legacy row geometry. Add a floating crop toolbar with edge/corner handles, shaded source preview, image panning, reset, cancellation and one-step undo.
- Snap combination-figure width dividers to common canvas fractions, equal adjacent widths or image heights, and other rows' dividers. Show temporary alignment guides for divider resizing and free movement, including selection edges and centres, with zoom-independent tolerance and Alt bypass.
- Smooth combination-figure dragging by retaining image nodes and updating once per animation frame; show a continuous translucent panel copy while docking. Use gray dashed width dividers, disable Auto arrange in Panel rows, and default row widths to equal cropped-image heights while preserving manual proportions.
- Make combination-figure layout visual: drag panels beside one another or above/below rows with live previews, resize adjacent widths with dividers, use quick row presets, and retain a separate free-positioning mode. Clarify grid counts and alignment controls, add descriptions to every editor button, and keep toolbar history focused on the active figure with availability feedback.
- Fix conversion of bare child-figure citations (including parenthesized citations), add pointer-anchored Ctrl+wheel canvas zoom, an edit-layout hover action on supported subfigure groups and their local references, and official VS Code Codicons on the combination-editor toolbar.
- Match the DOCX preview to the image preview's themed icon toolbar, with actual-size/fit-width actions, page and zoom boundary feedback, and pointer-anchored Ctrl+wheel zoom that keeps page images visible while redrawing.
- Translate paragraph hovers using Papper's rendered cross-reference and citation text, including lists, tables and diff previews; share version-checked build results even when inlay hints are hidden.
- Stream Papper installation and update command output into notification progress messages for manual and confirmed automatic updates, retaining full logs in the Papper Tools output channel.
- Standardize English command names, CodeLens and hover actions with the `Papper Tools:` prefix, preserving command IDs and existing keybindings.
- Follow VS Code's display language with English defaults and Simplified Chinese translations for command titles, settings, notifications, diagnostics, completion/hover help and preview controls, including dynamically generated Webview content.

- Organize Papper settings into themed cards and named groups with short titles, separate descriptions, visible inheritance badges and aligned controls; collapse field paths, complete YAML editors and legacy DOCX options, and adapt navigation and bibliography previews to narrow windows.

### Added

- Add a structured SVG combination-figure editor with automatic rows, manual layout, A4 size reference, fixed-point rich text, non-destructive image cropping, linked/embedded assets and physical-resolution PNG export. Create figures from Explorer or Markdown, and convert supported `pandoc-crossref` groups on first save with an undoable manuscript/reference replacement.

- Add an independent experimental DOCX paginated preview using Papper's resident build/PDF service and bundled offline PDF.js, with debounced unsaved-buffer updates, manual/save refresh, bounded visible-page rendering, zoom, page navigation, position retention and preservation of the previous preview on failure. Embed Docxide in Papper instead of requiring its CLI, and use static cross-references in previews while preserving ordinary export settings.

- Warn in Problems about figure/table labels without a cross reference in the current document, updating as references are edited.
- Add **Open with Default Application** to the editor toolbar, file context menu and Command Palette, including binary/custom editor tabs and Unicode Windows paths.
- Add table-caption and empty `[]{t="..."}` attribute completion/hover from Papper's exported catalog, with exact per-type options, value choices, accepted aliases and offline fallback.

- Search Zotero Chinese community journal and thesis styles alongside the official repository, label each result's source, show community-generated citation/bibliography previews and download community CSL files into the workspace; keep either library usable when the other fails and retry failed sources on later searches.
- Add a unified **Papper Tools: Open Settings** window with formula/MathType, table, named DOCX style, bibliography, image, page-layout and cross-reference sections; edit manuscript/project and reply scopes with apply/reset controls and protection against stale configuration edits.
- Route **Set Citation Style** commands and hover actions to the unified settings window's bibliography section, retaining Zotero search/previews and downloading only on confirmation without closing the settings window.
- Expose **Papper Tools: Set Citation Style** in the Command Palette and on YAML `csl` key/value hovers in manuscript headers and project style files; update and reveal the selected metadata scope, including reply overrides.
- Replace the CSL quick picker with a searchable journal page containing Zotero's formatted Citations and Bibliography previews; support click/keyboard comparison, explicit confirmation and cancellation of obsolete preview requests.
- Add a bibliography inlay-hint action to search Zotero's journal styles, download a usable local CSL into the manuscript workspace, and set/reveal its `csl` header path; remove build-explanation text from number-hint tooltips.
- Add inlay-hint hover actions for reference prefixes and figure/table caption titles, prefilled from effective build metadata and applied to the source manuscript's YAML header as one undoable edit.
- Show actual built bibliography and cross-reference text after source citations, including grouped citations, locators and subfigure references; consolidate the provider, JSON build and AST/source mapping under `src/inlayHints/`.
- Show both Image Caption and Figure style settings actions when hovering over an image.
- Extend configuration completion and hover help to leading Markdown/MDX YAML headers, including manuscript metadata, author lists and `papperSettings` overrides.
- Add source-element style hover buttons that fill missing heading, body, table-text and image-caption settings with inline descriptions in the current Markdown YAML header, using actual reference DOCX defaults with persistent caching and preservation of existing overrides.
- Add extra style actions for Pandoc spans and fenced Divs with `custom-style`, including nested elements; span actions use character-style defaults and omit paragraph-only settings while retaining contextual inheritance.
- Show source style actions in one row with a shared `Papper Tools:` prefix; styles absent from the reference DOCX inherit actual body defaults, filtered to supported character fields for spans.

- Show Papper configuration hover help for existing style YAML fields and values, including nested styles, aliases and inline mappings.
- Add context-aware Papper style YAML completions and a top-of-editor CodeLens action that merges the bundled example without overwriting existing values or enabling commented settings.
- Translate nearby English code comment paragraphs using built-in and installed language extensions' comment delimiters, without querying language servers or parsing whole documents.
- Support standalone and trailing line comments, block comment paragraphs, and Python triple-quoted text, including short English comments.

### Changed

- Use a book icon for Papper Markdown preview to distinguish it from VS Code's built-in preview.
- Simplify YAML configuration hover help to descriptions and value hints.
- Check for uv-managed Papper updates every three hours instead of daily.
- Use existing label/reference maps for document lookups and diagnostics.
- Bound image and translation caches by recency and retained character count, and discard superseded image versions.
- Log translation timing and character counts by default; full text requires `debugParagraphHoverTranslation`.

### Fixed

- Share literal Markdown context across references, labels, highlights, style actions and attribute help; ignore code/comments/math/attribute values, accept both YAML closers and preserve multiline span/formula positions.
- Parse span, Div, heading and custom-style attributes with shared quote-aware rules, keeping extra heading properties out of section IDs and quoted lookalikes out of inline folding.
- Avoid repeated suffix and range scans on code-heavy, backslash-heavy and unfinished-attribute lines; release closed buffers and prevent reopened documents from reusing stale version-matched definitions.
- Keep bracketed-span highlights through the complete attribute block when quoted headers or footers contain nested page-number spans, braces or escaped quotes.
- Let CSL bibliography preview number columns grow with their labels, preventing long or bracketed numbers from wrapping or overlapping the reference text.
- Preserve configured chapter separators in figure/table numbering hints, so Chinese captions such as `图 3-1`, `图 3-2` and `图 3-3` no longer collapse to `图 3`.
- Resolve Papper project roots centrally for DOCX, HTML preview, numbering hints and style actions, using the source directory when no `style.yml` is found.
- Use processed Pandoc caption prefixes and spacing for figure/table inlay hints instead of hard-coded English prefixes.
- Reuse the visible Markdown source editor when a style hover action is clicked with preview focus, revealing the YAML style settings without opening a duplicate source tab in the preview group.
- Keep the latest HTML preview request when switching documents, and reject obsolete results after asynchronous resource processing or panel disposal.
- Refresh expired Microsoft translation tokens and retry rejected authorization once.
- Decode local HTML resource paths while preserving query strings, fragments, and attribute escaping.
- Remove deleted manuscript definition sources from the index and refresh reviewer diagnostics after external file changes.
- Respect code-fence length and closing-line boundaries in both Pandoc parsing and fenced-div highlighting.
- Open DOCX files with Chinese and other Unicode Windows paths through the native file association, avoiding encoded file-URI launch failures.
- Show display-math hover previews for same-line `$$...$$` formulas, including trailing equation labels, while ignoring literal code and escaped delimiters.

## 0.3.0 - 2026-07-06

### Added

- Add hover previews for local SVG, EMF, and WMF image references in Markdown and MDX files.
- Add a side-preview command and read-only metafile preview editor for SVG, EMF, and WMF files.
- Support inline-SVG preview rendering for SVG assets, including local nested `<image href>` references, and keep WMF previews on the same inline-SVG display path.
- Render WMF previews through the bundled libemf2svg WASM renderer instead of the older PNG wrapper path.
- Support paragraph translation hovers inside standalone HTML comment blocks.
- Highlight Pandoc `fenced_divs` blocks in Markdown editors with subtle nesting-aware whole-line backgrounds.
- Highlight Pandoc bracketed spans such as `[Get out]{custom-style="Emphatically"}` with subtle inline backgrounds.

### Fixed

- Scale converted EMF and WMF SVG previews as a complete rendered image so shadows and other SVG effects stay aligned while zooming.

## 0.2.0 - 2026-06-13

### Added

- Show the actual Google Translate or Microsoft Translator engine used in paragraph translation hovers.
- Add an opt-in `pandocManuscriptTools.enableInlineMathParagraphHover` setting that shows a paragraph-level hover preview for Markdown paragraphs containing inline math.
- Add `pandocManuscriptTools.inlineMathParagraphHoverMaxCharacters` to suppress paragraph-level inline math hover previews for long paragraphs.
- Add opt-in Chinese translations for short English paragraph hovers.
- Fall back to Microsoft Translator for paragraph hover translations when Google Translate is unavailable at startup.
- Render inline math spans that remain in translated paragraph hover previews.

### Fixed

- Render MathJax hover previews for formulas with stretchy operators such as `\xleftarrow` by ignoring nested SVG fragments inside the complete preview.
- Scope Pandoc label definitions, references, completions, hover counts, and diagnostics to the active Markdown document so multiple open manuscripts do not share duplicate-label or reference statistics.

## 0.1.0 - 2026-06-01

### Added

- Add DOCX build button and functionality for Markdown files in Pandoc projects

### Changed

- Open DOCX build outputs from remote workspaces through a forwarded one-shot download URL so local Word can fetch and open the generated file.

### Fixed

- Use Word's read-only URL open mode and support HTTP `OPTIONS`, minimal WebDAV `PROPFIND`, and byte-range requests for forwarded remote DOCX downloads, improving SSH Remote compatibility.

## 0.0.6 - 2026-06-01

### Changed

- Expanded bundled MathJax newcm SVG dynamic module loading from the previously handled font chunks to all known newcm SVG dynamic chunks, so bundled hover previews can render formulas that need additional alphabets, symbols, arrows, and variant glyphs.
- Kept the Markdown profiling script aligned with the extension's bundled MathJax dynamic font loading path, so profile runs exercise the same fallback behavior as runtime hovers.

## 0.0.5 - 2026-06-01

### Added

- Added an editor-title button that appears for saved Markdown files in a detected Pandoc manuscript template project when `uv` is available, then runs the DOCX build and opens the generated Word file.
- 
### Changed

- Switched math hover rendering to MathJax's direct Node API so bundled VSIX builds can render previews without relying on the component loader startup path.
- Updated the Markdown profiling script to use the same MathJax renderer setup as the extension, keeping hover timing and bundled-font checks aligned with runtime behavior.

### Fixed

- Improved MathJax hover failures by logging the TeX source and SVG-level render errors when MathJax returns an error fragment instead of a usable preview.
- Kept wide inline formulas as a single hover image by disabling inline SVG linebreaking during MathJax rendering.
- Show the rendered equation preview when hovering Pandoc-crossref equation labels on display math delimiters, such as `{#eq:linear}`.

## 0.0.4 - 2026-06-01

### Fixed

- Fixed MathJax hover preview initialization in the Extension Development Host by loading the liteDOM adaptor through MathJax's component loader.
- Made MathJax hover preview SVG backgrounds transparent.

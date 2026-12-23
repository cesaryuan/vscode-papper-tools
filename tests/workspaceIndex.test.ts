import assert from "node:assert/strict";
import * as path from "node:path";
import test from "node:test";
import type * as vscode from "vscode";
import type { PandocWorkspaceIndex } from "../src/workspaceIndex";
import { SourceModuleFixture } from "./helpers/sourceModule";

/** Supplies definition files and editor buffers independently of each other. */
class IndexFixture {
  readonly index: PandocWorkspaceIndex;
  readonly updateDiagnostics: typeof import("../src/providers").updateDiagnostics;
  readonly documents: vscode.TextDocument[] = [];
  source = "![Manuscript](image.png){#fig:source}";
  failure: string | undefined;

  /** Models filesystem deletion and transient failure while executing real indexing code. */
  constructor() {
    const fixture = this;
    const host = {
      DiagnosticSeverity: { Warning: 1, Information: 2 },
      Diagnostic: class {
        /** Retains the diagnostic payload emitted to Problems. */
        constructor(public range: unknown, public message: string, public severity: number) {}
      },
      Position: class {
        /** Preserves editor coordinates for diagnostic location assertions. */
        constructor(public line: number, public character: number) {}
      },
      Range: class {
        /** Retains the highlighted definition or reference range. */
        constructor(public start: unknown, public end: unknown) {}
      },
      workspace: {
        textDocuments: this.documents,
        /** Resolves the reviewer's workspace-level manuscript source. */
        getWorkspaceFolder: () => ({ uri: IndexFixture.uri("") }),
        fs: { /** Makes filesystem failures explicit without creating repository fixtures. */
          async readFile() {
            if (fixture.failure) throw Object.assign(new Error(fixture.failure), { code: fixture.failure });
            return Buffer.from(fixture.source);
          } },
      },
      Uri: { /** Resolves the root manuscript path as the production code requests it. */
        joinPath: (_root: vscode.Uri, name: string) => IndexFixture.uri(name) },
    };
    const modules = new SourceModuleFixture({ vscode: host,
      "src/configuration.ts": { /** Disables optional workspace preloading in this definition-scope fixture. */
        getConfiguration: () => ({ /** Uses defaults for diagnostics and workspace preloading. */ get: (_key: string, fallback: unknown) => fallback }) },
    });
    const module = modules.load<{ PandocWorkspaceIndex: typeof PandocWorkspaceIndex }>("src/workspaceIndex.ts");
    this.updateDiagnostics = modules.load<typeof import("../src/providers")>("src/providers.ts").updateDiagnostics;
    this.index = new module.PandocWorkspaceIndex({ /** Suppresses expected missing-file diagnostics. */ appendLine() {} } as unknown as vscode.OutputChannel);
  }

  /** Provides a consistent workspace-relative file identity. */
  static uri(name: string): vscode.Uri {
    const fsPath = path.resolve("index-fixture", name);
    return { scheme: "file", fsPath, path: fsPath.replace(/\\/g, "/"),
      /** Provides the same key for cache reads and writes. */ toString: () => `file:${fsPath}` } as vscode.Uri;
  }

  /** Creates a Markdown buffer and adds it to the host's open documents. */
  document(name: string, text: string): vscode.TextDocument {
    const document = { uri: IndexFixture.uri(name), languageId: "markdown", version: 1,
      /** Keeps source text separate from the filesystem manuscript. */ getText: () => text } as vscode.TextDocument;
    this.documents.push(document);
    return document;
  }
}

/** Deleted reviewer sources must stop contributing definitions and recover when recreated. */
async function removesDeletedManuscriptDefinitions(): Promise<void> {
  for (const code of ["ENOENT", "ENOTDIR", "FileNotFound"]) {
    const fixture = new IndexFixture();
    const reply = fixture.document("reply_to_reviewers.md", "See @fig:source");
    await fixture.index.refreshWorkspace();
    assert.equal(fixture.index.getDefinitions(reply, "fig:source").length, 1);
    fixture.failure = code;
    await fixture.index.refreshWorkspace();
    assert.equal(fixture.index.getDefinitions(reply, "fig:source").length, 0);
    fixture.failure = undefined;
    fixture.source = "![New](new.png){#fig:new}";
    await fixture.index.refreshWorkspace();
    assert.equal(fixture.index.getDefinitions(reply, "fig:new").length, 1);
    assert.equal(fixture.index.getDefinitions(reply, "fig:source").length, 0);
  }
}

/** Temporary access failures preserve known definitions instead of producing false warnings. */
async function preservesDefinitionsOnTransientFailures(): Promise<void> {
  const fixture = new IndexFixture();
  const reply = fixture.document("reply_to_reviewers.md", "See @fig:source");
  await fixture.index.refreshWorkspace();
  fixture.failure = "EACCES";
  await fixture.index.refreshWorkspace();
  assert.equal(fixture.index.getDefinitions(reply, "fig:source").length, 1);
}

/** Map lookups retain local precedence, duplicate counts, source locations, and reference ordering. */
async function preservesIndexedLookupSemantics(): Promise<void> {
  const fixture = new IndexFixture();
  const reply = fixture.document("reply_to_reviewers.md", "![Local](local.png){#fig:source}\n\nSee @fig:source and @fig:source\n\n![Duplicate](other.png){#fig:source}");
  const ordinary = fixture.document("ordinary.md", "See @fig:source");
  await fixture.index.refreshWorkspace();
  const definitions = fixture.index.getDefinitions(reply, "fig:source");
  assert.equal(definitions.length, 2);
  assert.ok(definitions.every((entry) => entry.uriText === reply.uri.toString()));
  assert.deepEqual(fixture.index.getReferences(reply, "fig:source").map((entry) => entry.line), [2, 2]);
  assert.deepEqual(fixture.index.getDocumentEntriesByLabel(reply, "labels", "fig:source"), definitions);
  assert.equal(fixture.index.getDefinitionMap(reply).get("fig:source")?.length, 2);
  assert.deepEqual(fixture.index.getDefinitions(ordinary, "fig:source"), []);
}

test("Reviewer definitions disappear after manuscript deletion and follow recreation", removesDeletedManuscriptDefinitions);
test("Reviewer definitions survive transient manuscript read failures", preservesDefinitionsOnTransientFailures);
test("Indexed lookups preserve document scope, duplicates and reviewer precedence", preservesIndexedLookupSemantics);

/** Reopened buffers can reuse version 1 but must expose their new definitions instead of old cached text. */
async function releasesClosedDocumentVersions(): Promise<void> {
  const fixture = new IndexFixture();
  const original = fixture.document("ordinary.md", "![Old](old.png){#fig:old}");
  assert.equal(fixture.index.getDefinitions(original, "fig:old").length, 1);
  fixture.documents.splice(fixture.documents.indexOf(original), 1);
  await fixture.index.closeDocument(original);
  assert.equal(fixture.index.documents.has(original.uri.toString()), false);
  const reopened = fixture.document("ordinary.md", "![New](new.png){#fig:new}");
  assert.equal(fixture.index.getDefinitions(reopened, "fig:new").length, 1);
  assert.equal(fixture.index.getDefinitions(reopened, "fig:old").length, 0);
  // A delayed close notification for the old buffer must not release its replacement.
  await fixture.index.closeDocument(original);
  assert.equal(fixture.index.getDefinitions(reopened, "fig:new").length, 1);
}

/** Closing an unsaved manuscript restores saved reviewer definitions without retaining discarded labels. */
async function reloadsSavedReviewerDefinitionsOnClose(): Promise<void> {
  const fixture = new IndexFixture();
  const manuscript = fixture.document("manuscript.md", "![Unsaved](plot.png){#fig:unsaved}");
  const reply = fixture.document("reply_to_reviewers.md", "See @fig:source");
  await fixture.index.prepareDocument(reply);
  assert.equal(fixture.index.getDefinitions(reply, "fig:unsaved").length, 1);
  fixture.documents.splice(fixture.documents.indexOf(manuscript), 1);
  await fixture.index.closeDocument(manuscript);
  assert.equal(fixture.index.getDefinitions(reply, "fig:unsaved").length, 0);
  assert.equal(fixture.index.getDefinitions(reply, "fig:source").length, 1);
}

test("closed/reopened buffers cannot reuse stale definitions with the same version", releasesClosedDocumentVersions);
test("closing discarded manuscript edits restores saved reviewer definitions", reloadsSavedReviewerDefinitionsOnClose);

/** Problems warn at unused figure/table definitions and follow real reference edits, excluding literal examples. */
function diagnosesUnreferencedFiguresAndTables(): void {
  const fixture = new IndexFixture();
  const source = [
    "![Plot](plot.png){#fig:plot}", "", "Table: Results {#tbl:results}", "",
    "# Section {#sec:intro}", "", "$$x$$ {#eq:value}", "",
    "`@fig:plot`", "<!-- @tbl:results -->", "```md", "@fig:plot", "```",
  ].join("\n");
  const document = fixture.document("manuscript.md", source);
  // Another document's references do not satisfy this manuscript's citation requirement.
  fixture.index.updateDocument(fixture.document("other.md", "See @fig:plot and @tbl:results"));
  let problems: readonly vscode.Diagnostic[] = [];
  const collection = {
    /** Captures the complete Problems replacement on each editor refresh. */
    set(_uri: vscode.Uri, entries: readonly vscode.Diagnostic[]) { problems = entries; },
  } as vscode.DiagnosticCollection;
  fixture.updateDiagnostics(document, fixture.index, collection);
  assert.equal(problems.length, 2);
  assert.ok(problems.every((problem) => problem.severity === 1));
  assert.deepEqual(problems.map((problem) => problem.range.start.line), [0, 2]);
  assert.ok(problems[0].message.includes("fig:plot"));
  assert.ok(problems[1].message.includes("tbl:results"));

  const edited = document as unknown as { version: number; getText: () => string };
  edited.version += 1;
  /** Adds grouped prose references to the unsaved editor buffer. */
  edited.getText = () => `${source}\nSee [@fig:plot; @tbl:results].`;
  fixture.updateDiagnostics(document, fixture.index, collection);
  assert.equal(problems.length, 0);

  edited.version += 1;
  /** Removes the references so both warnings must return. */
  edited.getText = () => source;
  fixture.updateDiagnostics(document, fixture.index, collection);
  assert.equal(problems.length, 2);
}

test("Problems warn for unused figures/tables and clear after prose references are added", diagnosesUnreferencedFiguresAndTables);

/** Subfigures inside HTML or fenced figure containers never report unreferenced warnings and satisfy their parent figure when cited. */
function skipsUnreferencedWarningsForSubfigures(): void {
  const fixture = new IndexFixture();
  const base = [
    '<div id="fig:html-group">',
    "![A](a.png){#fig:html-group-a}",
    "![B](b.png){#fig:html-group-b}",
    "",
    "HTML subfigure caption.",
    "</div>",
    "",
    "::: {#fig:fenced-group}",
    "![A](a.png){#fig:fenced-group-a}",
    "![B](b.png){#fig:fenced-group-b}",
    "",
    "Fenced subfigure caption.",
    ":::",
    "",
    "::: {#sec:appendix}",
    "![Standalone](standalone.png){#fig:standalone}",
    ":::",
  ].join("\n");
  const document = fixture.document("subfigures.md", base);
  let problems: readonly vscode.Diagnostic[] = [];
  const collection = {
    /** Captures the complete Problems replacement on each editor refresh. */
    set(_uri: vscode.Uri, entries: readonly vscode.Diagnostic[]) { problems = entries; },
  } as vscode.DiagnosticCollection;

  // When nothing is referenced, warn only on top-level parent/standalone figures, never on subfigures.
  fixture.updateDiagnostics(document, fixture.index, collection);
  assert.deepEqual(
    problems.map((problem) => problem.message),
    [
      "Unreferenced Pandoc figure or table: fig:html-group",
      "Unreferenced Pandoc figure or table: fig:fenced-group",
      "Unreferenced Pandoc figure or table: fig:standalone",
    ],
  );

  // Referencing the parent or any child subfigure clears the parent warning without warning on sibling subfigures.
  const edited = document as unknown as { version: number; getText: () => string };
  edited.version += 1;
  edited.getText = () => `${base}\nSee @fig:html-group and @fig:fenced-group-a.`;
  fixture.updateDiagnostics(document, fixture.index, collection);
  assert.deepEqual(
    problems.map((problem) => problem.message),
    ["Unreferenced Pandoc figure or table: fig:standalone"],
  );
}

test("Subfigures never trigger unreferenced warnings and child references satisfy their parent figure", skipsUnreferencedWarningsForSubfigures);

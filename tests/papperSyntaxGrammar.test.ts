import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

interface GrammarRule {
  name?: string;
  contentName?: string;
  match?: string;
  begin?: string;
  end?: string;
  include?: string;
  captures?: Record<string, { name?: string }>;
  beginCaptures?: Record<string, { name?: string }>;
  endCaptures?: Record<string, { name?: string }>;
  patterns?: GrammarRule[];
}

interface TextMateGrammar {
  name: string;
  scopeName: string;
  injectionSelector?: string;
  patterns: GrammarRule[];
  repository: Record<string, GrammarRule>;
}

const ROOT = path.resolve(__dirname, "..");

/** Collects every pattern rule recursively for reference and regex validation. */
function collectRules(rule: GrammarRule, out: GrammarRule[] = []): GrammarRule[] {
  out.push(rule);
  for (const child of rule.patterns ?? []) {
    collectRules(child, out);
  }
  return out;
}

test("package.json registers and packages the Papper Markdown directive grammar", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
    files: string[];
    contributes: { grammars?: Array<{ scopeName: string; path: string; injectTo?: string[] }> };
  };
  assert(manifest.files.includes("syntaxes/**"), "VSIX files list must include syntaxes/**");
  const entry = manifest.contributes.grammars?.find(
    (grammar) => grammar.scopeName === "markdown.papper.directives.injection",
  );
  assert(entry, "Expected markdown.papper.directives.injection grammar contribution");
  assert.deepEqual(entry.injectTo, ["text.html.markdown"]);
  assert(fs.existsSync(path.join(ROOT, entry.path)), `Missing grammar file: ${entry.path}`);
});

test("directive TextMate grammar has valid references, scopes, and key/value patterns", () => {
  const grammarPath = path.join(ROOT, "syntaxes", "papper-markdown.tmLanguage.json");
  const grammar = JSON.parse(fs.readFileSync(grammarPath, "utf8")) as TextMateGrammar;
  assert.equal(grammar.scopeName, "markdown.papper.directives.injection");
  assert(grammar.injectionSelector?.startsWith("L:text.html.markdown "));
  for (const excluded of ["-markup.fenced_code", "-markup.inline.raw", "-markup.raw.block", "-meta.embedded"]) {
    assert(grammar.injectionSelector?.includes(excluded), `Missing selector exclusion ${excluded}`);
  }

  const allRules = [
    ...grammar.patterns.flatMap((rule) => collectRules(rule)),
    ...Object.values(grammar.repository).flatMap((rule) => collectRules(rule)),
  ];
  for (const rule of allRules) {
    if (rule.include?.startsWith("#")) {
      const target = rule.include.slice(1);
      assert(target in grammar.repository, `Unresolved repository include: ${rule.include}`);
    }
    for (const field of ["match", "begin", "end"] as const) {
      const pattern = rule[field];
      if (pattern !== undefined) {
        assert.doesNotThrow(() => new RegExp(pattern), `Invalid regex in ${field}: ${pattern}`);
        // Oniguruma rejects variable-length lookbehind alternations such as (?<=^|\s).
        assert(!/\(\?<[=!][^)]*\|[^)]*\)/.test(pattern), `Avoid alternation in lookbehind for Oniguruma: ${pattern}`);
      }
    }
  }

  const emptySpanBegin = new RegExp(grammar.repository["papper-empty-span"].begin!);
  assert(emptySpanBegin.test('[]{t="sectionBreak" pageStart="1"}'));
  assert(emptySpanBegin.test('**[]{t="meta" key="thesis.author"}**'));
  assert(!emptySpanBegin.test('\\[]{t="toc"}'));
  assert(!emptySpanBegin.test('![]{t="toc"}'));

  const divBegin = new RegExp(grammar.repository["papper-fenced-div-opener"].begin!, "m");
  assert(divBegin.test('::: {t="toc" title="" depth="3"}'));
  assert(divBegin.test('> ::: {custom-style="封面主标题" before="24pt"}'));
  assert(!divBegin.test('plain text ::: {t="toc"}'));

  const directiveType = new RegExp(grammar.repository["papper-directive-type"].match!);
  const typeMatch = directiveType.exec('t="sectionBreak"');
  assert.equal(typeMatch?.[1], "t");
  assert.equal(typeMatch?.[2], "=");
  assert.equal(typeMatch?.[4], "sectionBreak");

  const boolAttr = new RegExp(grammar.repository["papper-attribute-boolean"].match!);
  const boolMatch = boolAttr.exec('differentFirstPage="false"');
  assert.equal(boolMatch?.[1], "differentFirstPage");
  assert.equal(boolMatch?.[4], "false");

  const numAttr = new RegExp(grammar.repository["papper-attribute-numeric"].match!);
  assert.equal(numAttr.exec('headerDistance="2.7cm"')?.[4], "2.7cm");
  assert.equal(numAttr.exec('before="0.8 lines"')?.[4], "0.8 lines");
  assert.equal(numAttr.exec('depth="3"')?.[4], "3");

  const singleAttrBegin = new RegExp(grammar.repository["papper-attribute-single-quoted"].begin!);
  const nestedExample = `headerDefault='[]{t="field" instruction="STYLEREF 1 \\n" result="第 1 章"}'`;
  const singleMatch = singleAttrBegin.exec(nestedExample);
  assert.equal(singleMatch?.[1], "headerDefault");
  assert(grammar.repository["papper-attribute-single-quoted"].patterns?.some((p) => p.include === "#papper-empty-span"));

  const escapedAttr = new RegExp(grammar.repository["papper-attributes-escaped"].patterns![0].match!);
  const escapedMatch = escapedAttr.exec('t=\\"pageNum\\"');
  assert.equal(escapedMatch?.[1], "t");
  assert.equal(escapedMatch?.[4], "pageNum");
});

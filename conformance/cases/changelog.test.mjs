import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("../../tools/check-changelog.mjs", import.meta.url));
const current = "## [0.3.0] - 2026-12-10\n\n### Added\n\n- Edit order line items.";
const previous = "## [0.2.0] - 2026-12-10\n\n- Update contractor payouts.";
const history = `# Changelog\n\n## Unreleased\n\n${current}\n\n${previous}\n`;

function check(t, markdown, tag = "v0.3.0") {
  const cwd = mkdtempSync(join(tmpdir(), "aryeo-changelog-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "CHANGELOG.md"), markdown);
  const result = spawnSync(process.execPath, [checker, tag], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

describe("release changelog", () => {
  it("accepts two releases on the same date with an empty Unreleased section", t => {
    const result = check(t, history.replaceAll("\n", "\r\n"));
    assert.equal(result.status, 0, result.stderr);
  });

  it("ignores draft comments and fenced examples without hiding real notes", t => {
    const draft = "## Unreleased\n\n<!--\n- Draft only.\n-->\n\n```md\n<!--\n```";
    const result = check(t, history.replace("## Unreleased", draft));
    assert.equal(result.status, 0, result.stderr);
  });

  it("allows closed comments in raw HTML and still checks the release notes", t => {
    const details = "<details>\n<summary>Example</summary>\n<!-- maintainer note -->\n</details>";
    const result = check(t, history.replace("- Edit", details + "\n\n- Edit"));
    assert.equal(result.status, 0, result.stderr);
  });

  it("rejects hidden notes and unfinished comments in raw HTML", t => {
    const block = "<details>\n<!--\n- Only a draft.\n-->\n</details>";
    const markdown = history.replace("- Edit order line items.", block);
    const hidden = check(t, markdown);
    assert.equal(hidden.status, 1);
    assert.match(hidden.stderr, /at least one release note/);
    const unfinished = check(t, markdown.replace("-->", ""));
    assert.equal(unfinished.status, 1);
    assert.match(unfinished.stderr, /unclosed HTML comment/i);
  });

  it("allows a longer closing fence, but keeps shorter and mismatched fences inside", t => {
    for (const example of ["````md\n```\n<!--\n`````", "~~~md\n```\n<!--\n~~~~"]) {
      const result = check(t, history.replace("- Edit", example + "\n\n- Edit"));
      assert.equal(result.status, 0, result.stderr);
    }
  });

  it("ignores literal comment markers in indented examples before a release note", t => {
    for (const example of ["    <article>\n    <!--", "\t<!--"]) {
      const result = check(t, history.replace("- Edit", example + "\n- Edit"));
      assert.equal(result.status, 0, result.stderr);
    }
    const nested = check(t, history.replace("line items.", "line items.\n\n      <!--"));
    assert.equal(nested.status, 0, nested.stderr);
  });

  it("recognizes fenced examples inside lists and block quotes", t => {
    for (const example of [
      "    ~~~html\n    <!--\n    ~~~",
      "  1. Sample\n\n     ```html\n     <!--\n     ````",
      "  > ~~~html\n  > <!--\n  > ~~~",
    ]) {
      const note = "- Document comment markers:\n" + example;
      const result = check(t, history.replace("- Edit order line items.", note));
      assert.equal(result.status, 0, result.stderr);
    }
  });

  it("still rejects an unclosed comment on a continuation of a release note", t => {
    for (const ending of ["", " <!-- editor -->"]) {
      const result = check(t, history.replace("line items.", `line items.${ending}\n    <!-- draft`));
      assert.equal(result.status, 1);
      assert.match(result.stderr, /unclosed HTML comment/i);
    }
  });

  it("keeps literal comment markers in inline code and link titles", t => {
    for (const note of [
      '- See [sample](https://example.org "<!--").',
      "- Support `<!--` markers in descriptions.",
      "- Keep `item`-<!-- separator -->level changes together.",
      "- ``Use ` and <!-- together``",
      "- Document the `<!--\n  marker` sequence.",
      "- Document the `<!--\nmarker` sequence.",
      "- Document the `<!--\r\nmarker` sequence.",
    ]) {
      const result = check(t, history.replace("- Edit order line items.", note));
      assert.equal(result.status, 0, result.stderr);
    }
  });

  it("keeps escaped comment openers visible in release notes", t => {
    for (const note of [
      String.raw`- Fix rendering of \<!-- in descriptions.`,
      String.raw`- Preserve \\\<!-- with a literal backslash.`,
    ]) {
      const result = check(t, history.replace("- Edit order line items.", note));
      assert.equal(result.status, 0, result.stderr);
    }
  });

  it("still rejects real unclosed comments after escaped punctuation", t => {
    for (const note of [String.raw`- Show \\<!-- draft`, "- Show \\`<!-- draft`"]) {
      const result = check(t, history.replace("- Edit order line items.", note));
      assert.equal(result.status, 1);
      assert.match(result.stderr, /unclosed HTML comment/i);
    }
  });

  it("still rejects a real unclosed comment after inline code", t => {
    const result = check(t, history.replace("- Edit", "- Document `<!--` markers. <!--\n- Edit"));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /unclosed HTML comment/i);
  });

  it("does not pair backticks across release notes", t => {
    const result = check(t, history.replace("- Edit", "- A lone ` character.\n- <!-- hidden `"));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /unclosed HTML comment/i);
  });

  it("rejects notes left under Unreleased even when the tag has a section", t => {
    for (const pending of ["- Delete order items.", "<!-- draft --> Visible change"]) {
      const result = check(t, history.replace("## Unreleased", "## Unreleased\n\n" + pending));
      assert.equal(result.status, 1);
      assert.match(result.stderr, /leave ## Unreleased empty/);
    }
  });

  it("requires the exact tag in the first release heading", t => {
    for (const tag of ["v0.4.0", "v0.2.0", "v0.3.0-rc.1"]) {
      const result = check(t, history, tag);
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes(tag), result.stderr);
    }
  });

  const draft = "<!-- - planned -->\n\n- TBD\n\n```md\n- example\n```";
  for (const [problem, markdown, message] of [
    ["duplicate version", history + current, /Duplicate release/],
    ["invalid date", history.replace("2026-12-10", "2026-02-30"), /Invalid date/],
    ["placeholder notes", history.replace("- Edit order line items.", draft), /at least one release note/],
    ["only a raw example", history.replace("- Edit order line items.", "<pre>\n- example\n</pre>"), /at least one release note/],
    ["version split by a comment", history.replace("0.3.0", "0.<!-- draft -->3.0"), /first release/],
    ["unclosed comment", history.replace("- Edit", "<!--\n- Edit"), /unclosed HTML comment/i],
    ["second unclosed comment", history.replace("- Edit", "<!-- draft --> <!--\n- Edit"), /unclosed HTML comment/i],
    ["comment after a bare bullet", history.replace("- Edit", "-<!-- draft -->Edit"), /marker/],
    ["comment after a bare heading", history.replace("## Unreleased", "##<!-- draft -->Unreleased"), /marker/],
  ]) {
    it(`rejects a release with ${problem}`, t => {
      const result = check(t, markdown);
      assert.equal(result.status, 1);
      assert.match(result.stderr, message);
    });
  }
});

import { readFileSync } from "node:fs";
import { parser } from "@lezer/markdown";

function fail(message) {
  console.error(`CHANGELOG.md: ${message}`);
  process.exit(1);
}

const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/.test(tag ?? "")) {
  fail("Run node tools/check-changelog.mjs vX.Y.Z with the intended release tag.");
}

const examples = new Set(["FencedCode", "CodeBlock"]);
const literal = new Set(["InlineCode", "Escape", "HTMLTag", "URL", "LinkTitle"]);

// The parser leaves comments inside raw HTML blocks and unfinished inline
// comments in ordinary text. Check both outside code and escaped markers.
function withoutComments(text) {
  const parts = [];
  let start = 0;
  for (let open = text.indexOf("<!--"); open !== -1; open = text.indexOf("<!--", start)) {
    const close = text.indexOf("-->", open + 4);
    if (close === -1) fail("Unclosed HTML comment.");
    // Check the actual line start, even when two comments share a line.
    const prefix = text.slice(Math.max(0, open - 3), open);
    if (/(?:^|\n)(?:##|-)$/.test(prefix)) {
      fail("Leave a space after a heading or list marker before a comment.");
    }
    parts.push(text.slice(start, open));
    start = close + 3;
  }
  parts.push(text.slice(start));
  // A removed comment must never join two fragments of a version.
  return parts.join(" ");
}

function visibleMarkdown(markdown) {
  const parts = [];
  let start = 0;
  parser.parse(markdown).iterate({
    enter({ name, from, to }) {
      // Keep inline content visible without interpreting its syntax. Raw HTML
      // can contain comments, but its lines cannot start Markdown sections.
      let replacement;
      if (examples.has(name)) replacement = " ";
      else if (literal.has(name)) replacement = "\uFFFC";
      else if (name === "HTMLBlock") replacement = markdown.slice(from, to).replaceAll("\n", " ");
      else return;
      parts.push(markdown.slice(start, from), replacement);
      start = to;
      return false;
    },
  });
  parts.push(markdown.slice(start));
  return withoutComments(parts.join(""));
}

const version = tag.slice(1);
// Normalize line endings so the gap between CR and LF cannot look like a blank line.
const text = visibleMarkdown(readFileSync("CHANGELOG.md", "utf8").replace(/\r\n?/g, "\n"));
const [, pending, ...releases] = text.split(/^##[ \t]+/m);
if (pending?.trim() !== "Unreleased") {
  fail(`Move all Unreleased notes into the dated section for ${tag} and leave ## Unreleased empty.`);
}
if (!releases[0]?.startsWith(`[${version}] - `)) {
  fail(`The first release after Unreleased must be ## [${version}] - YYYY-MM-DD for tag ${tag}.`);
}

const seen = new Set();
for (const section of releases) {
  const [heading, ...notes] = section.trim().split("\n");
  const match = /^\[([^\]]+)\] - (\d{4}-\d{2}-\d{2})$/.exec(heading);
  if (!match) fail(`Expected a heading like ## [${version}] - YYYY-MM-DD.`);

  const [, number, date] = match;
  const timestamp = Date.parse(date);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
    fail(`Invalid date for ${number}: ${date}.`);
  }
  if (seen.has(number)) fail(`Duplicate release section for ${number}.`);
  seen.add(number);
  if (!notes.some(line => /^-\s+\S/.test(line) && !/^-\s+(?:TBD|TODO|\.\.\.)\s*$/i.test(line))) {
    fail(`Add at least one release note starting with "- " under ${number}.`);
  }
}

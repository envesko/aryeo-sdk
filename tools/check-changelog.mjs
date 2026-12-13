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

function prose(text) {
  // Markdown treats an unfinished inline comment as text. Release notes reject it.
  if (text.includes("<!--")) fail("Unclosed HTML comment.");
  return text;
}

function visiblePart(markdown, { name, from, to }) {
  if (examples.has(name)) return " ";
  if (literal.has(name)) return markdown.slice(from, to);
  if (name !== "Comment" && name !== "CommentBlock") return;

  const prefix = markdown.slice(markdown.lastIndexOf("\n", from - 1) + 1, from);
  if (prefix === "##" || prefix === "-") {
    fail("Leave a space after a heading or list marker before a comment.");
  }
  // A comment block includes the rest of its closing line. Keep any visible suffix
  // and leave a gap so hidden text cannot join two fragments of a version.
  return prose(markdown.slice(from, to).split(/<!--.*?-->/s).join(" "));
}

function visibleMarkdown(markdown) {
  const parts = [];
  let start = 0;
  parser.parse(markdown).iterate({
    enter(node) {
      const part = visiblePart(markdown, node);
      if (part === undefined) return;
      parts.push(prose(markdown.slice(start, node.from)), part);
      start = node.to;
      return false;
    },
  });
  parts.push(prose(markdown.slice(start)));
  return parts.join("");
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
  if (!match) fail(`Expected a heading like ## [${version}] - YYYY-MM-DD. Found "${heading}".`);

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

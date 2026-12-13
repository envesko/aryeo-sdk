import { readFileSync } from "node:fs";

function fail(message) {
  console.error(`CHANGELOG.md: ${message}`);
  process.exit(1);
}

const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/.test(tag ?? "")) {
  fail("Run node tools/check-changelog.mjs vX.Y.Z with the intended release tag.");
}

function visibleMarkdown(markdown) {
  // The first opening marker wins. Only an equal-length backtick run closes a span.
  const fence = /^(?<fence>`{3,}|~{3,})[^\n]*\n.*?^\k<fence>[ \t]*\r?$/;
  // A wrapped note can continue on an indented line, but not across separate bullets.
  const inline = /(?<!`)(?<ticks>`+)(?!`)(?:[^\n]|\n(?=[ \t]+\S))*?(?<!`)\k<ticks>(?!`)/;
  const comment = /<!--.*?-->|<!--/;
  const tokens = new RegExp([fence.source, inline.source, comment.source].join("|"), "gms");
  const parts = [];
  let start = 0;
  for (const match of markdown.matchAll(tokens)) {
    // Inline code is visible text. Skip over it without removing it from the note.
    if (match.groups.ticks) continue;
    if (match[0] === "<!--") fail("Unclosed HTML comment.");
    const part = markdown.slice(start, match.index);
    if (/(?:^|\n)(?:##|-)$/.test(part)) {
      fail("Leave a space after a heading or list marker before a comment.");
    }
    parts.push(part);
    start = match.index + match[0].length;
  }
  parts.push(markdown.slice(start));
  // Keep adjacent fragments separate so they cannot form a version or heading.
  return parts.join(" ");
}

const version = tag.slice(1);
const text = visibleMarkdown(readFileSync("CHANGELOG.md", "utf8"));
const [, pending, ...releases] = text.split(/^##[ \t]+/m);
if (pending?.trim() !== "Unreleased") {
  fail(`Move all Unreleased notes into the dated section for ${tag} and leave ## Unreleased empty.`);
}
if (!releases[0]?.startsWith(`[${version}] - `)) {
  fail(`The first release after Unreleased must be ## [${version}] - YYYY-MM-DD for tag ${tag}.`);
}

const seen = new Set();
for (const section of releases) {
  const [heading, ...notes] = section.trim().split(/\r?\n/);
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

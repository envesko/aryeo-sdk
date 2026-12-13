import { readFileSync } from "node:fs";

function fail(message) {
  console.error(`CHANGELOG.md: ${message}`);
  process.exit(1);
}

const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/.test(tag ?? "")) {
  fail("Run node tools/check-changelog.mjs vX.Y.Z with the intended release tag.");
}

function fenceEnd(markdown, from, opening) {
  const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/gm;
  closing.lastIndex = from;
  for (const match of markdown.matchAll(closing)) {
    // The closing run must use the same character and be at least as long.
    if (match[1].startsWith(opening)) return match.index + match[0].length;
  }
  return markdown.length;
}

function spanEnd(markdown, from, opening) {
  // Unindented continuations belong to the note. Stop at a new Markdown block.
  const markers = /^(?<block>[ \t]*$| {0,3}(?:#{1,6}|[-+*]|\d+[.)])(?:[ \t]|$)| {0,3}(?:>|`{3,}|~{3,}))|`+/gm;
  markers.lastIndex = from;
  for (const match of markdown.matchAll(markers)) {
    if (match.groups.block !== undefined) break;
    if (match[0] === opening) return match.index + opening.length;
  }
  return from; // Unmatched backticks are literal text.
}

function indentedCodeEnd(markdown, index, afterCode) {
  // Indentation alone cannot interrupt a wrapped release note.
  if (index !== afterCode) {
    const previous = markdown.slice(markdown.lastIndexOf("\n", index - 2) + 1, index - 1);
    if (previous.trim() && !/^ {0,3}(?:#{1,6}(?:[ \t]|$)|<!--)/.test(previous)) return null;
  }
  const end = markdown.indexOf("\n", index);
  return end < 0 ? markdown.length : end;
}

function tokenEnd(markdown, match, afterCode) {
  const { ticks, fence, indent } = match.groups;
  const from = match.index + match[0].length;
  if (ticks) return spanEnd(markdown, from, ticks);
  if (fence) return fenceEnd(markdown, from, fence);
  if (indent) return indentedCodeEnd(markdown, match.index, afterCode);
  if (match[0] === "<!--") fail("Unclosed HTML comment.");
  return from;
}

function* hiddenRanges(markdown) {
  const fenceStart = /^ {0,3}(?<fence>`{3,}(?=[^`\n]*$)|~{3,})[^\n]*/;
  const indentStart = /^(?<indent> {4}| {0,3}\t)/;
  // Consume backslashes in pairs. A single remaining backslash escapes the marker.
  const inline = /(?<escape>\\[\\<`])|(?<ticks>`+)|<!--.*?-->|<!--/;
  const tokens = new RegExp([fenceStart.source, indentStart.source, inline.source].join("|"), "gms");
  let afterCode = 0;
  let match;
  while ((match = tokens.exec(markdown))) {
    if (match.groups.escape) continue;
    const end = tokenEnd(markdown, match, afterCode);
    if (end === null) continue; // The indentation continues the release note.
    tokens.lastIndex = end;
    if (match.groups.ticks) continue; // Keep the span and skip its literal markers.
    if (match.groups.fence || match.groups.indent) afterCode = end + 1;
    yield [match.index, end];
  }
}

function visibleMarkdown(markdown) {
  const parts = [];
  let start = 0;
  for (const [from, to] of hiddenRanges(markdown)) {
    const part = markdown.slice(start, from);
    if (/(?:^|\n)(?:##|-)$/.test(part)) {
      fail("Leave a space after a heading or list marker before a comment.");
    }
    parts.push(part);
    start = to;
  }
  parts.push(markdown.slice(start));
  // Keep adjacent fragments separate so they cannot form a version or heading.
  return parts.join(" ");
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

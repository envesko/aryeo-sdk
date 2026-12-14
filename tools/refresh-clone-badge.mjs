// Run with a GitHub CLI login that can read the SDK's traffic. Review the SVG
// with the next docs PR. No token, daily breakdown or unique counts go in it.
import { execFileSync } from "node:child_process";
import { closeSync, openSync, renameSync, unlinkSync, writeFileSync } from "node:fs";

const { count, clones } = JSON.parse(execFileSync("gh", [
  "api", "--hostname", "github.com", "repos/envesko/aryeo-sdk/traffic/clones?per=day",
], { encoding: "utf8" }));

// Leave the previous snapshot intact on incomplete or inconsistent responses.
const day = 86_400_000;
const start = Date.parse(clones?.[0]?.timestamp);
if (!Number.isSafeInteger(count) || count < 0 || !Array.isArray(clones) || clones.length !== 14 ||
    !clones.every((row, i) => Date.parse(row.timestamp) === start + i * day &&
      Number.isSafeInteger(row.count) && row.count >= 0) ||
    clones.reduce((sum, row) => sum + row.count, 0) !== count) {
  throw new Error("Expected a complete 14-day GitHub clone report. No badge was written.");
}

const end = new Date(clones.at(-1).timestamp);
const date = end.toLocaleDateString("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
});
const label = `${count} GitHub clones in the 14 days ending ${date} (UTC)`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="250" height="20" role="img" aria-label="${label}">
  <title>${label}</title>
  <clipPath id="badge"><rect width="250" height="20" rx="3"/></clipPath>
  <g clip-path="url(#badge)">
    <rect width="92" height="20" fill="#303841"/>
    <rect x="92" width="158" height="20" fill="#166fba"/>
  </g>
  <g fill="white" font-family="Verdana, Geneva, DejaVu Sans, sans-serif" font-size="11" text-anchor="middle">
    <text x="46" y="14">GitHub clones</text>
    <text x="171" y="14">${count} · 14d to ${date}</text>
  </g>
</svg>
`;

// Only replace the published snapshot once the entire new SVG is on disk.
const target = new URL("../.github/readme/clones.svg", import.meta.url);
const pending = new URL("clones.svg.tmp", target);
const fd = openSync(pending, "wx");
try {
  try {
    writeFileSync(fd, svg);
  } finally {
    closeSync(fd);
  }
  renameSync(pending, target);
} catch (error) {
  unlinkSync(pending);
  throw error;
}
console.log(label);

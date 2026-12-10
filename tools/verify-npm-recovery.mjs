import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const { tag, tarball, bundle } = JSON.parse(event.inputs.recovery);
assert.equal(tag, "v0.2.0", "Recovery is limited to the signed release from the OIDC migration");
const ref = `refs/tags/${tag}`;
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const commit = git("rev-parse", "--verify", `${ref}^{commit}`);
assert.equal(commit, "132137bba975f3a90178c9573240f81a95b81cc0", "The original v0.2.0 tag moved");
git("merge-base", "--is-ancestor", commit, "HEAD");

const dest = process.argv[2];
const archivePath = join(dest, "release.tgz");
const provenancePath = join(dest, "provenance.json");
const archive = Buffer.from(tarball, "base64");
writeFileSync(archivePath, archive);
writeFileSync(provenancePath, JSON.stringify(bundle));

const repo = "envesko/aryeo-sdk";
execFileSync("gh", [
  "attestation", "verify", archivePath, "--bundle", provenancePath,
  "--repo", repo, "--digest-alg", "sha512", "--source-digest", commit, "--source-ref", ref,
  "--cert-identity", `https://github.com/${repo}/.github/workflows/release.yml@${ref}`,
  "--cert-oidc-issuer", "https://token.actions.githubusercontent.com", "--deny-self-hosted-runners",
], { stdio: "inherit" });

const version = tag.slice(1);
const manifest = JSON.parse(git("show", `${commit}:packages/client-ts/package.json`));
assert.equal(manifest.name, "@envesko/aryeo-client");
const payload = JSON.parse(Buffer.from(bundle.dsseEnvelope.payload, "base64"));
assert.deepEqual(payload.subject, [{
  name: `pkg:npm/%40envesko/aryeo-client@${version}`,
  digest: { sha512: createHash("sha512").update(archive).digest("hex") },
}]);

// The release workflow sets the client version from the tag before packing.
const packed = execFileSync("tar", ["-xOzf", archivePath, "package/package.json"], { encoding: "utf8" });
assert.deepEqual(JSON.parse(packed), { ...manifest, version }, "Package manifest differs from the tagged source");
console.log(`Verified ${manifest.name}@${version} from ${commit}.`);

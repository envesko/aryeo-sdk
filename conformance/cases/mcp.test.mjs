/**
 * Conformance cases for the MCP server.
 *
 * The server is thin on purpose: it maps MCP calls onto the client and gets
 * out of the way. What these cases guard is that it stays thin, that the tool
 * surface tracks the manifest, and that the two things an MCP server can get
 * dangerously wrong are right: it must not be open to whoever finds the URL,
 * and it must not let a write through without confirmation.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { OPERATIONS } from "../../packages/client-ts/dist/index.js";

const source = readFileSync(
  new URL("../../packages/mcp-worker/src/generated/tools.v1.ts", import.meta.url),
  "utf8",
);
const TOOLS = JSON.parse(
  /export const TOOLS: ToolDefinition\[\] = (\[[\s\S]*?\]);\r?\n\r?\nexport const/.exec(source)[1],
);

const byName = new Map(TOOLS.map((t) => [t.name, t]));
const available = Object.entries(OPERATIONS).filter(([, d]) => d.availability === "available");

describe("the tool surface tracks the manifest", () => {
  it("explains the verified order confirmation for payouts and delivery", () => {
    for (const name of ["payroll_items_create", "orders_deliver"]) {
      const { description, inputSchema } = byName.get(name);
      assert.match(description, /current order number/i);
      assert.ok(inputSchema.required.includes("confirm"));
    }
  });

  it("exposes one tool per callable operation and no others", () => {
    assert.equal(TOOLS.length, available.length);
    for (const [id] of available) {
      assert.ok(
        TOOLS.some((t) => t.operationId === id),
        `${id} is callable but has no tool`,
      );
    }
  });

  it("exposes nothing the API will not serve", () => {
    for (const tool of TOOLS) {
      assert.equal(
        OPERATIONS[tool.operationId].availability,
        "available",
        `${tool.name} points at an operation that cannot be called`,
      );
    }
  });

  it("gives every tool a description worth reading", () => {
    for (const tool of TOOLS) {
      assert.ok(tool.description.length > 30, `${tool.name} has a thin description`);
    }
  });
});

describe("a tool never advertises a parameter the API ignores", () => {
  for (const tool of TOOLS) {
    const descriptor = OPERATIONS[tool.operationId];
    const dead = Object.entries(descriptor.filters ?? {}).filter(
      ([, f]) => (f.state === "ignored" && f.strategy !== "client-side") || f.state === "rejected",
    );
    if (dead.length === 0) continue;

    it(`${tool.name} omits ${dead.map(([n]) => n).join(", ")}`, () => {
      for (const [name] of dead) {
        assert.equal(
          Object.hasOwn(tool.inputSchema.properties, name),
          false,
          `${tool.name} offers ${name}, which the API accepts and ignores`,
        );
        // And the description should say why, so an agent stops looking.
        assert.match(tool.description, new RegExp(`Do not look for ${name}`));
      }
    });
  }
});

describe("writes are unmistakable", () => {
  for (const tool of TOOLS.filter((t) => t.mutates)) {
    it(`${tool.name} demands confirmation and says what it does`, () => {
      assert.ok(
        tool.inputSchema.required?.includes("confirm"),
        `${tool.name} is a write and must require confirm`,
      );
      assert.match(tool.description, /^|WRITE/);
      assert.ok(
        tool.description.includes("WRITE"),
        `${tool.name} must announce itself as a write in its description`,
      );
    });
  }

  it("no read is marked as a write, and no write as a read", () => {
    for (const tool of TOOLS) {
      const mutates = Boolean(OPERATIONS[tool.operationId].mutates);
      assert.equal(Boolean(tool.mutates), mutates, `${tool.name} disagrees with the manifest`);
    }
  });

  it("declares the exact targets and writable order item arguments", () => {
    for (const [name, target] of [
      ["order_items_create", "order_id"], ["order_items_update", "orderItemId"], ["order_items_delete", "orderItemId"],
    ]) {
      const tool = byName.get(name);
      assert.deepEqual(new Set(tool.inputSchema.required), new Set(["confirm", target]));
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.match(tool.description, new RegExp(`exact ${target}`));
    }
    const create = byName.get("order_items_create").inputSchema;
    assert.deepEqual(create.if.required, ["product_variant_id"]);
    assert.deepEqual(new Set(create.else.if.required), new Set(["title", "subtitle", "description", "unit_price_amount"]));
    assert.equal(create.else.else, false);
    for (const field of ["title", "subtitle", "description"]) {
      const nonblank = new RegExp(create.else.if.properties[field].pattern);
      assert.equal(nonblank.test(" "), false);
      assert.equal(nonblank.test("Print"), true);
    }
    const edit = byName.get("order_items_update").inputSchema;
    assert.equal(edit.minProperties, 3);
    assert.deepEqual(edit.properties.appointment_id.type, ["string", "null"]);
    assert.equal(edit.properties.quantity.minimum, 1);
  });

  it("exposes confirmed payroll updates and deletions with their verified inputs", () => {
    const update = byName.get("payroll_items_update");
    const remove = byName.get("payroll_items_delete");
    for (const tool of [update, remove]) {
      assert.ok(tool);
      assert.equal(tool.mutates, true);
      assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: true });
      assert.match(tool.description, /exact payRunItemId/);
      assert.match(tool.description, /development account/);
    }
    assert.deepEqual(new Set(update.inputSchema.required), new Set([
      "payRunItemId", "confirm", "amount", "title", "submitted_date", "order_id", "company_team_member_id",
    ]));
    assert.equal(update.inputSchema.properties.amount.type, "integer");
    assert.deepEqual(new Set(remove.inputSchema.required), new Set(["payRunItemId", "confirm"]));
    assert.deepEqual(new Set(Object.keys(remove.inputSchema.properties)), new Set(remove.inputSchema.required));
  });
});

describe("client-side filtering is disclosed to the agent", () => {
  for (const tool of TOOLS) {
    const descriptor = OPERATIONS[tool.operationId];
    const clientSide = Object.entries(descriptor.filters ?? {}).filter(
      ([, f]) => f.state === "ignored" && f.strategy === "client-side",
    );
    if (clientSide.length === 0) continue;

    it(`${tool.name} warns that ${clientSide.map(([n]) => n).join(", ")} is scanned, not queried`, () => {
      assert.match(tool.description, /applied after fetching/i);
      // An agent that cannot tell a complete answer from a partial one will
      // present a truncated scan as fact.
      assert.match(tool.description, /meta\.truncated/);
    });
  }
});

describe("tool names are stable and well formed", () => {
  it("are lowercase with underscores, and unique", () => {
    const seen = new Set();
    for (const tool of TOOLS) {
      assert.match(tool.name, /^[a-z][a-z0-9_]*$/, `${tool.name} is not a usable tool name`);
      assert.equal(seen.has(tool.name), false, `${tool.name} is duplicated`);
      seen.add(tool.name);
    }
  });

  it("keep the manifest id recoverable", () => {
    for (const tool of TOOLS) {
      assert.ok(byName.has(tool.name));
      assert.ok(typeof tool.operationId === "string" && tool.operationId.includes("."));
    }
  });
});

describe("the server cannot be reached without authorisation", () => {
  const worker = readFileSync(
    new URL("../../packages/mcp-worker/src/oauth-routing.ts", import.meta.url),
    "utf8",
  );
  const oauth = readFileSync(
    new URL("../../packages/mcp-worker/src/oauth.ts", import.meta.url),
    "utf8",
  );

  it("checks a token on every MCP request", () => {
    assert.match(worker, /await isAuthorised\(request, env\)/);
  });

  it("answers an unauthorised request with a 401 and points at the metadata", () => {
    assert.match(worker, /status: 401/);
    assert.match(worker, /WWW-Authenticate/);
    assert.match(worker, /oauth-protected-resource/);
  });

  it("requires PKCE with S256, so an intercepted code is useless alone", () => {
    assert.match(oauth, /method !== "S256"/);
    assert.match(oauth, /code_challenge_methods_supported: \["S256"\]/);
  });

  it("allowlists where a code may be delivered", () => {
    assert.match(oauth, /DEFAULT_ALLOWED_REDIRECT_HOSTS/);
    assert.match(oauth, /isAllowedRedirect/);
    // Dynamic registration means anyone can register a client, so the
    // redirect target is what actually protects this.
    assert.match(oauth, /invalid_redirect_uri/);
  });

  it("lets a deployer add a host without editing the source", async () => {
    const { allowedRedirectHosts, isAllowedRedirect } = await import(
      "../../packages/mcp-worker/src/oauth.ts"
    );

    // Nothing configured: the built-in defaults only.
    assert.equal(isAllowedRedirect("https://claude.ai/cb", {}), true);
    assert.equal(isAllowedRedirect("https://example.invalid/cb", {}), false);

    const env = { ALLOWED_REDIRECT_HOSTS: "chatgpt.com, Example.Invalid " };
    assert.equal(isAllowedRedirect("https://example.invalid/cb", env), true);
    assert.equal(isAllowedRedirect("https://chatgpt.com/cb", env), true);
    // The defaults survive being extended.
    assert.equal(isAllowedRedirect("https://claude.ai/cb", env), true);
    assert.ok(allowedRedirectHosts(env).has("chatgpt.com"));
  });

  it("refuses a wildcard, because naming the host is the point", async () => {
    const { allowedRedirectHosts, isAllowedRedirect } = await import(
      "../../packages/mcp-worker/src/oauth.ts"
    );
    const env = { ALLOWED_REDIRECT_HOSTS: "*" };
    assert.equal(allowedRedirectHosts(env).has("*"), false);
    assert.equal(isAllowedRedirect("https://anything.invalid/cb", env), false);
  });

  it("does not trust multi-tenant Cloudflare callback hosts by default", async () => {
    const { isAllowedRedirect } = await import("../../packages/mcp-worker/src/oauth.ts");
    assert.equal(isAllowedRedirect("https://dash.cloudflare.com/another-account/one/access-controls/ai-controls/mcp-server/oauth-callback/server", {}), false);
    assert.equal(isAllowedRedirect("https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback", {}), false);
  });

  it("still requires https except on loopback", async () => {
    const { isAllowedRedirect } = await import("../../packages/mcp-worker/src/oauth.ts");
    const env = { ALLOWED_REDIRECT_HOSTS: "chatgpt.com" };
    assert.equal(isAllowedRedirect("http://chatgpt.com/cb", env), false);
    assert.equal(isAllowedRedirect("http://localhost:8787/cb", env), true);
  });

  it("tells the deployer which host was refused and how to allow it", () => {
    assert.match(oauth, /does not accept authorisation codes at/);
    assert.match(oauth, /wrangler secret put ALLOWED_REDIRECT_HOSTS/);
  });

  it("compares the approval code in constant time", () => {
    assert.match(oauth, /diff \|= a\.charCodeAt\(i\) \^ b\.charCodeAt\(i\)/);
  });

  it("stores access tokens as hashes, not as usable credentials", () => {
    assert.match(oauth, /token:\$\{await sha256Hex\(accessToken\)\}/);
    assert.match(oauth, /token:\$\{await sha256Hex\(presented\)\}/);
  });

  it("routes code consumption to the authorization store before validating it", () => {
    const consume = oauth.indexOf('codeStoreRequest(env, code, "consume")');
    const verify = oauth.indexOf("The code verifier does not match");
    assert.ok(consume > 0 && verify > consume, "consumption must precede validation");
  });

  it("never renders an approval code back into the page", () => {
    assert.match(oauth, /if \(key === "approval_code"\) return;/);
  });
});

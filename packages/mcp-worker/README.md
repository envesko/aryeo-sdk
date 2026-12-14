# Aryeo MCP server

Lets Claude and other agents work an Aryeo account directly, over the Model Context Protocol. Runs on Cloudflare Workers. Check the account's current Workers and storage pricing before deployment.

**You host this yourself.** One deployment serves one Aryeo account: yours. Nobody operates a shared instance, and there is no account to sign up for. The whole thing is about a hundred lines on top of `@envesko/aryeo-client`, because every tool is generated from the same description of the API the clients are.

The tools cover orders, listings, appointments, scheduling, customers, the catalogue, team members, tags, tasks and payroll.

## Deploy it

**Every command below runs on your own machine, in a terminal.** Nothing is typed into the Cloudflare dashboard. `wrangler` is a command line tool that talks to Cloudflare's API for you; the worker itself then runs on Cloudflare's network, not on your machine.

You need [Node.js 22.19.0 or newer](https://nodejs.org) for Wrangler, a Cloudflare account with Workers, KV, Durable Objects and rate limiting available, and an Aryeo API token.

**Reading the commands:** anything in `<angle brackets>` is yours to replace. Everything else, including names in capitals like `ARYEO_API_TOKEN`, is typed exactly as written. Secret values are never part of a command; you paste them at a prompt.

**1. Get the code and build it.**

```bash
git clone https://github.com/envesko/aryeo-sdk
cd aryeo-sdk
npm install
npm run build
cd packages/mcp-worker
```

The build step matters: the worker imports the TypeScript client from this same repository, so the client has to be compiled first.

**2. Log in to Cloudflare.** This opens a browser and asks you to authorise wrangler.

```bash
npx wrangler login
```

**3. Configure an isolated Worker and KV namespace.** Give this deployment a distinct Worker name and its own KV namespace. The namespace holds registered clients and access token hashes. This template explicitly sets `OAUTH_CODE_STORE=atomic`; its SQLite-backed Durable Object stores authorisation codes and provides atomic redemption. Existing configurations without that setting use legacy KV code storage for compatibility, whose separate read and delete operations cannot guarantee single-use redemption under concurrency.

`OAUTH_KV` here is a literal name, typed as written. It is what the worker calls this store in code.

```bash
npx wrangler kv namespace create OAUTH_KV
```

Recent wrangler versions then ask two things:

- *"Would you like Wrangler to add it on your behalf?"* Either answer works. **Yes** writes a new binding into `wrangler.jsonc`, so delete the placeholder entry that ships with this repo or you will have two bindings with the same name. **No** leaves you to paste the printed `id` over `replace-with-your-own-namespace-id` in the existing entry, which is the tidier result.
- *"For local dev, do you want to connect to the remote resource instead of a local resource?"* Answer **N**. That only affects `wrangler dev`, and a local store means testing never writes clients and tokens into your deployed namespace.

Check you ended up with exactly one:

```bash
grep -c '"binding": "OAUTH_KV"' wrangler.jsonc   # must print 1
```

Choose three rate-limit namespace IDs that are not shared with other Workers in the account. Bindings sharing a namespace ID share counters. Keep the `OAUTH_CODES` binding and its Durable Object migration when `OAUTH_CODE_STORE=atomic`; a missing or failed binding causes authorization to fail closed. Moving an existing deployment from legacy KV to atomic mode needs a separately reviewed cutover because in-flight KV codes will not carry over.

The template disables `workers.dev` and defines no route. To use a `workers.dev` URL for the examples below, explicitly set `"workers_dev": true` in `wrangler.jsonc` before deploying. Alternatively configure a Cloudflare route or Custom Domain and use that hostname in place of `<worker-hostname>` below. Keep preview URLs disabled unless you have secured them separately. Do not open a route until the Worker has the intended authentication configuration.

### Upgrading an existing OAuth deployment

OAuth registration, approval and token exchange support three rate-limit bindings: `RATE_LIMIT_REGISTER`, `RATE_LIMIT_APPROVE` and `RATE_LIMIT_TOKEN`. Existing deployments created from older versions may have none. With `OAUTH_RATE_LIMIT_MODE` omitted or set to `legacy`, a deployment with no limiter bindings retains its previous unthrottled OAuth behavior. Add all three bindings with distinct namespace IDs and set `OAUTH_RATE_LIMIT_MODE=required` to enable fail-closed rate limiting. Do not replace the existing KV namespace or secrets.

If any limiter binding is configured, all three must be present: partial configuration returns HTTP 503 for each protected OAuth route. In `required` mode, missing bindings also return 503. A limiter failure or unknown mode fails closed. Existing access tokens can continue to authenticate MCP requests while OAuth routes are unavailable.

Keep the existing `OAUTH_CODE_STORE` setting during this upgrade. Adding rate limiting does not require changing from legacy KV to atomic Durable Object storage; that migration needs its own cutover plan.

**4. Set the two secrets.**

Wrangler's `secret put` creates and deploys a Worker version. Check the account and Worker name carefully before running it, and treat secret provisioning as a deployment action.

> **Type the names exactly as written.** `ARYEO_API_TOKEN` and `MCP_APPROVAL_CODE` are literal names, not placeholders. They are the labels Cloudflare files the secrets under, and the worker looks them up by those exact strings. Do not substitute your token into the command.
>
> Throughout this guide, anything you should replace is written in `<angle brackets>`. Everything else is typed as-is.

Run the first command. It will print `Enter a secret value:` and wait. **Paste your Aryeo token at that prompt**, then press Enter once.

```bash
npx wrangler secret put ARYEO_API_TOKEN
```

Then the second, and paste an approval code you have generated:

```bash
npx wrangler secret put MCP_APPROVAL_CODE
```

Generate that one rather than choosing it:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Confirm both landed. This prints names only, never values:

```bash
npx wrangler secret list
```

You want exactly these two:

```
ARYEO_API_TOKEN
MCP_APPROVAL_CODE
```

If you see anything unexpected, inspect the target Worker and review the secret's purpose before changing it. Do not delete an existing secret based only on its name.

### On Windows, if the paste misbehaves

In `cmd`, pasting a value that carries a trailing newline submits it early and the rest of the paste falls through to the shell, which then tries to run your token as a command and puts it in your shell history. If that happens, clear the history line and set the secret again.

Use PowerShell and paste the value into Wrangler's interactive secret prompt. Do not put the value in a command, shell history, or a plaintext temporary file. If the prompt does not accept it reliably, stop and choose a secure secret-provisioning method before continuing.

**5. Deploy.**

```bash
npx wrangler deploy
```

Check the configured `workers.dev` URL, route or Custom Domain. If no route was enabled in step 3, there is no public URL to test:

```bash
curl https://<worker-hostname>/health
# {"ok":true,"server":"aryeo","tools":42}
```

**6. Connect Claude.** Add a custom connector pointing at that URL. Claude registers itself, sends you to an approval page, and you paste the approval code from step 4. That is the only time you need it.

### If something goes wrong

`wrangler deploy` fails with a KV error: the namespace id in `wrangler.jsonc` is still the placeholder, or belongs to a different account than the one you logged into.

`/health` works but Claude cannot connect: check you gave it the full `https://` URL, and that step 4 actually set both secrets (`npx wrangler secret list`).

Every tool returns an authorisation error: the Aryeo token is wrong or lacks access. `npx wrangler tail` shows live logs without exposing the token.

## Cloudflare Access service-token mode

For a dedicated Worker protected by a Cloudflare Access Service Auth policy,
`src/access-entry.ts` requires `MCP_AUTH_MODE=access_only`,
`MCP_REQUIRE_ACCESS_ONLY=true`, and the dedicated application's audience in
`MCP_ACCESS_AUDIENCE`. The platform Access context must match that audience;
caller-supplied identity headers cannot replace it. The Worker serves only POST
`/mcp` and does not expose OAuth endpoints. A service-token holder can call the
direct URL, so protect the token and verify the Access policy covers every route.
This mode offers the `2025-06-18` handshake and rejects mismatched Origin and
unsupported MCP protocol version headers. It acknowledges `notifications/initialized`
and `notifications/cancelled` with HTTP 202. Cancellation does not interrupt an
already running request. The existing OAuth entrypoint retains its previous protocol version.

## Restricted portal bearer mode

The default Worker uses OAuth. For a dedicated Cloudflare MCP Portal deployment,
`src/portal-entry.ts` provides a separate entrypoint that refuses to fall back to
OAuth if its required configuration is missing. Set `MCP_AUTH_MODE` to
`portal_bearer`, `MCP_REQUIRE_PORTAL_BEARER` to `true`, and
`MCP_ACCESS_AUDIENCE` to the dedicated Worker Access application's audience.
Protect all Worker routes with an Access Service Auth policy, and keep preview
and unprotected alternate URLs disabled. The Worker requires the platform Access
context with that audience; caller-supplied identity headers are not sufficient.

Set `MCP_PORTAL_TOKEN` as a separate secret from `ARYEO_API_TOKEN`. Generate it
from 32 cryptographically random bytes encoded as unpadded base64url. The Worker
checks the 43-character encoding shape, but that check cannot prove randomness.
In the portal's bearer authentication configuration, provide the Access service
token headers and the separate Worker bearer. This mode serves only POST `/mcp`,
does not expose upstream OAuth endpoints, and needs no OAuth KV, authorization
code Durable Object, or OAuth rate-limit bindings.

The portal uses a shared upstream credential; per-user authorization occurs at
the portal, not through separate upstream OAuth grants. Anyone holding both the
Access service token and Worker bearer can access the direct Worker URL. Verify
the actual Access policy, portal header forwarding, route coverage, rotation and
direct-access rejection with synthetic credentials before relying on this mode.

## Connecting a client other than Claude

The server only hands an authorisation code to a host it recognises. Claude's domains and loopback are built in; anything else is refused, because dynamic client registration lets anybody register a client and the redirect target is the only thing deciding where a code can land.

To connect a different client, add its callback host:

```bash
npx wrangler secret put ALLOWED_REDIRECT_HOSTS
```

Paste a comma separated list of hostnames. No scheme, no path, no wildcard:

```
chatgpt.com,chat.openai.com
```

Then redeploy. The defaults stay in place; this only adds to them.

### Finding the host a client actually uses

Do not guess. Attempt the connection and read the host out of the refusal, which names it:

```
This server does not accept authorisation codes at chatgpt.com.
If you trust that client, add the host with:
wrangler secret put ALLOWED_REDIRECT_HOSTS
```

If the client swallows the error, watch the worker while you retry:

```bash
npx wrangler tail
```

The registration attempt appears there with the exact `redirect_uris` the client sent.

### What you are agreeing to

A host on this list can receive authorisation codes for your Aryeo account. Add the specific host a client uses, never a wildcard, and remove it when you stop using that client. `*` is ignored on purpose.

Do not allowlist multi-tenant callback hosts such as `dash.cloudflare.com` or
`oauth-callbacks.cloudflareaccess.com`: a hostname does not identify your
Cloudflare account or portal. This hostname-only configuration cannot pin a
Cloudflare callback to your tenant.

## What the approval code is for

This server has exactly one user, so there is no login. Authorisation is you proving the deployment is yours by pasting a code only you have.

It is not a password you share. Anybody who has it can connect a client that then acts with full access to your Aryeo account: orders, listings, customers, media, and the writes below.

The token a client receives lasts 30 days and is stored as a hash. Rotating the approval code prevents new authorizations with the old code, but does not revoke existing bearer tokens. Revocation requires a separately reviewed operation against the correct Worker's token records; listing keys alone does not revoke them. KV changes may take time to propagate between Cloudflare locations.

## Writes

These tools change data in Aryeo. For order items, echo the parent `order_id` when creating and the selected `orderItemId` when editing or deleting. For payroll item updates and deletions, `confirm` must match `payRunItemId`.

For `orders_deliver` and `payroll_items_create`, supply the current order number as a string in `confirm`. The Worker reads the order and, for payroll creation, the team member. It rejects conflicting company IDs. Verify ownership separately if Aryeo omits the company IDs. Other writes require a nonempty acknowledgement.

Simultaneous calls sharing one Worker environment can detect overlapping writes. Separate isolates and deployments can still submit the same operation. Reconcile an uncertain outcome before trying again.

If a payroll creation times out or returns an uncertain result, call `payroll_items_list` with the order ID in `orderIds` and `include: ["order", "company_team_member"]`. Check every page for the team member ID, amount, submitted date and title. Order details alone cannot confirm a payout. Do not resubmit if a match exists or the result is unclear.

```
appointments_cancel   appointments_create   appointments_reschedule
orders_deliver        orders_tags_add       orders_tags_remove
order_items_create    order_items_update    order_items_delete
customers_create      payroll_items_create
payroll_items_update  payroll_items_delete
```

`orders_deliver` publishes a listing and emails the agent. `appointments_cancel` tells whoever holds the slot that it is gone. Neither can be undone from here.

With Contractor Payroll enabled, use `payroll_items_list` with `orderIds` and `include: ["order", "company_team_member"]` to identify the outstanding item. For `payroll_items_update`, supply its existing `title`, `submitted_date`, `order_id`, and `company_team_member_id` with the new `amount` in integer cents. For `payroll_items_delete`, supply only `payRunItemId` and its matching `confirm`. List the order again to check the updated amount on the same ID. After deletion, check every page for that ID.

If you would rather run read-only, do not grant those: deploy with an Aryeo token that lacks write permission. The server does not restrict by tool, and pretending otherwise would be security theatre when the token behind it can do everything.

## Security notes

The Aryeo token exists only as a Worker secret and never appears in a response, an error message or a log line.

Authorisation uses PKCE with S256, so an intercepted code cannot be exchanged without the verifier. Redirect targets are allowlisted to Claude's domains and loopback, which matters because dynamic client registration means anyone can register a client. Authorisation codes expire in ten minutes. Atomic mode guarantees single-use redemption; legacy KV mode cannot guarantee it under concurrent exchange.

The worker refuses every MCP request without a valid token, and there is no configuration in which it serves unauthenticated traffic.

## Endpoints

| | |
|---|---|
| `POST /mcp` and `POST /` | MCP, bearer protected |
| `GET /health` | liveness, no auth |
| `GET /.well-known/oauth-authorization-server` | discovery |
| `GET /.well-known/oauth-protected-resource` | discovery |
| `POST /register` | dynamic client registration |
| `GET POST /authorize` | approval |
| `POST /token` | code exchange |

## Local development

```bash
npx wrangler dev
```

`wrangler dev` uses local KV, so register and approve against `http://localhost:8787` the same way.

MIT, copyright Envesko. An independent project, not affiliated with Aryeo.

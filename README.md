<h1 align="center">
  <img src=".github/readme/envesko.svg" alt="Envesko" width="52" height="52" align="absmiddle">
  Aryeo SDK
</h1>

<p align="center">
  TypeScript and PHP clients for <a href="https://www.aryeo.com">Aryeo</a>, plus a self-hosted MCP server.
</p>

<p align="center">
  <a href="https://github.com/envesko/aryeo-sdk/actions/workflows/ci.yml?query=branch%3Amain"><img alt="CI on main" src="https://img.shields.io/github/actions/workflow/status/envesko/aryeo-sdk/ci.yml?branch=main&amp;label=CI&amp;logo=githubactions&amp;logoColor=white&amp;labelColor=303841"></a>
  <a href="https://github.com/envesko/aryeo-sdk/actions/workflows/release.yml?query=event%3Apush"><img alt="Release workflow" src="https://img.shields.io/github/actions/workflow/status/envesko/aryeo-sdk/release.yml?event=push&amp;label=release&amp;logo=github&amp;logoColor=white&amp;labelColor=303841"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/envesko/aryeo-sdk?label=license&amp;labelColor=303841&amp;color=576679"></a>
  <!-- Refresh the dated snapshot with node tools/refresh-clone-badge.mjs -->
  <a href="https://docs.github.com/en/repositories/viewing-activity-and-data-for-your-repository/viewing-traffic-to-a-repository"><img alt="GitHub clones over 14 days" src=".github/readme/clones.svg"></a>
</p>

<p align="center">
  <a href="packages/client-ts/README.md">TypeScript</a> ·
  <a href="packages/client-php/README.md">PHP</a> ·
  <a href="packages/mcp-worker/README.md">MCP setup</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

## Install

### TypeScript <a href="https://www.npmjs.com/package/@envesko/aryeo-client"><img align="absmiddle" alt="npm version" src="https://img.shields.io/npm/v/%40envesko/aryeo-client?logo=npm&amp;logoColor=white&amp;label=npm&amp;labelColor=303841&amp;color=C33F36"></a>&nbsp;<a href="https://www.npmjs.com/package/@envesko/aryeo-client"><img align="absmiddle" alt="Monthly npm downloads" src="https://img.shields.io/npm/dm/%40envesko/aryeo-client?label=downloads&amp;labelColor=303841&amp;color=087F76"></a>

```bash
npm install @envesko/aryeo-client
```

### PHP <a href="https://packagist.org/packages/envesko/aryeo-php"><img align="absmiddle" alt="Packagist version" src="https://img.shields.io/packagist/v/envesko/aryeo-php?logo=php&amp;logoColor=white&amp;label=Packagist&amp;labelColor=303841&amp;color=646CAC"></a>&nbsp;<a href="https://packagist.org/packages/envesko/aryeo-php"><img align="absmiddle" alt="Monthly Packagist downloads" src="https://img.shields.io/packagist/dm/envesko/aryeo-php?label=downloads&amp;labelColor=303841&amp;color=087F76"></a>

```bash
composer require envesko/aryeo-php
```

## Packages

The clients share a map of Aryeo's parameters, relationships, paging limits and response formats. We measured paging and filter behaviour on enterprise accounts with thousands of orders, listings and appointments.

| Package | What it is |
|---|---|
| `@envesko/aryeo-client` | TypeScript client. Node, Bun, Cloudflare Workers, browser. Retries, paging helpers, full types. |
| `envesko/aryeo-php` | The same surface for PHP, method for method. PSR-18 transport, PSR-3 logging, no framework required. |
| `aryeo-mcp-worker` | Model Context Protocol server, so Claude and other agents can work an account directly. You host it yourself on Cloudflare Workers: see [the deployment guide](packages/mcp-worker/README.md). |
| `@envesko/aryeo-manifest` | The API description the other three are generated from. Useful on its own if you are writing a client in a language we do not ship yet. |

## Get started

```ts
const aryeo = createClient({ apiKey });

// every shoot booked this week, with the photographer attached
const shoots = await aryeo.orders.list({
  appointmentStartAtGte: monday,
  appointmentStartAtLte: sunday,
  include: ["listing", "customer", "appointments.users"],
});
```

```php
$shoots = $aryeo->orders()->list(
    appointmentStartAtGte: $monday,
    appointmentStartAtLte: $sunday,
    include: ['listing', 'customer', 'appointments.users'],
);
```

## What the client handles

Each endpoint expands a different set of relationships, and the valid names are not always the obvious ones. They ship as enums, so your editor offers the right list and a wrong one never reaches the wire.

Unsupported filters such as `companyId` on order lists raise an error. When Aryeo ignores a supported filter, the client can scan pages and apply it locally. Check `meta.truncated` in TypeScript or `isTruncated()` in PHP before treating an empty result as evidence that a record is missing. A listing scan starts on page one and includes the listing relationship.

Date windows are converted to the instants the API compares against, so a query for one local day returns that day and not a window shifted by your offset.

Rate limit backoff, the hard page size ceiling, and the handful of endpoints that behave unlike the rest are handled for you.

### Confirming writes

For delivery and payroll creation, pass the current order number as a string in `confirm`. The client reads the order to verify its ID and number. Payroll creation also reads the team member and rejects conflicting company IDs. Both reads use the same credential as the write. If Aryeo omits the company IDs, the caller must verify ownership from its own trusted records.

Writes are sent once. Reconcile an uncertain result with Aryeo before submitting another request. Reuse a client to block simultaneous edits and deletions of the same item, duplicate deliveries and overlapping creates of the same kind on one order. Coordinate separate clients and processes in your application.

## Run the MCP server

One deployment serves one Aryeo account. Each deployment needs its own Worker name and Aryeo credential. OAuth deployments also need isolated storage and rate-limit namespaces; the restricted portal credential mode has different requirements. The checked-in configuration is a template and does not expose a public route by default.

Read the [deployment guide](packages/mcp-worker/README.md) before creating resources or setting secrets. It covers the storage bindings, client authorization, write access, and revocation limitations.

## Coverage

Aryeo is a media management platform, so orders and listings are the centre of it. Those two get the deepest treatment: every filter, every relationship, every sub-resource. Everything else hangs off them. See [docs/coverage.md](docs/coverage.md).

### Order line items

| Action | TypeScript | PHP | MCP |
| --- | --- | --- | --- |
| Add | `orderItems.create` | `orderItems()->create()` | `order_items_create` |
| Edit | `orderItems.update` | `orderItems()->update()` | `order_items_update` |
| Remove | `orderItems.delete` | `orderItems()->delete()` | `order_items_delete` |

For creation, confirm the parent `order_id`. Supply either `product_variant_id` or the custom item's title, subtitle, description and unit price in cents. For edits and deletion, confirm the `orderItemId` from the order's items. A partial edit keeps omitted fields. Read the order with `include: ["items"]` to verify the result. [Development verification](evidence/2026-12-10-order-items.json)

### Existing order fulfillment

In development, `PUT /orders/{orderId}` rejected a request to set an existing order to `FULFILLED` with HTTP 422. The route required customer assignment fields. The order still read `UNFULFILLED` with a null `fulfilled_at`. The test used an empty order with notifications disabled and never called delivery. A status-only operation has yet to be verified. [Development verification](evidence/2026-12-10-order-items.json)

### Contractor payroll

The SDK can list, create, update and delete contractor pay-run items. Updates and deletes require the item ID in both `payRunItemId` and `confirm`. These routes were tested on one outstanding item in a dev account with Contractor Payroll enabled. Before enablement, the same credential received HTTP 403 on both list and create.

| Operation | TypeScript | PHP | MCP tool |
| --- | --- | --- | --- |
| Update an existing payout | `aryeo.payroll.items.update(...)` | `$aryeo->payroll()->itemsUpdate(...)` | `payroll_items_update` |
| Remove an existing payout | `aryeo.payroll.items.delete(...)` | `$aryeo->payroll()->itemsDelete(...)` | `payroll_items_delete` |

| Method on `/v1/payroll/pay-run-items/{id}` | Tested request | Response and order read-back |
| --- | --- | --- |
| `PUT` | Send the original `title`, `submitted_date` (YYYY-MM-DD), `order_id`, and `company_team_member_id`, plus the new `amount` in integer cents. | HTTP 200. The same item ID held the new amount. Payee, order, title, date and outstanding status were preserved. |
| `DELETE` | Empty request body. | HTTP 204 with an empty response body. The item disappeared from the order's payroll list. |
| `PATCH` | Amount only, `{"amount":2}`. | HTTP 401 for the tested credential. The original amount remained on the same ID. |

To verify a write, call `GET /v1/payroll/pay-run-items` with `filter[order_ids][0]` set to the order ID and `include=order,company_team_member`. Match the item ID and amount after an update. After a delete, check through `meta.last_page` before treating the item as absent. The successful PUT used all five fields above. Amount-only PUT and changes to submitted items remain unverified. [Dev account test results](evidence/2026-12-10-payroll.json)

The SDK sends an absolute amount without a version precondition. When several writers can edit the same item, coordinate those edits and read the current fields before calculating a new payout. The dev test did not establish how Aryeo handles concurrent updates.

If the SDK reports an unknown outcome, Aryeo may already have applied the write. List every page of payroll items for that order using `orderIds` and `include: ["order", "company_team_member"]`. For a create, compare the team member ID, amount, submitted date and title. Do not resubmit if a match exists or the result is unclear. For an update, compare the amount on the original item ID. For a deletion, check the complete list for that ID.

## Repository

This is a monorepo. The clients are generated from `manifest/`, which is the only place a fact about the API is written down. `packages/` is output and is regenerated on every build.

```
manifest/     the API description, per generation
evidence/     probe output backing every claim in the manifest
codegen/      emitters: typescript, php, mcp, docs
packages/     generated clients
conformance/  one suite, run against every client
```

Packagist reads `composer.json` from the root of this repository, so the PHP package is published straight from here with no separate mirror. `.gitattributes` keeps the Node tooling, the manifest and the evidence out of the Composer archive.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Contributions are welcome, particularly from teams running Aryeo at scale.

## License

MIT, copyright Envesko. An independent project, not affiliated with Aryeo.

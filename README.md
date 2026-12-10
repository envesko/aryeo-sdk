# Aryeo SDK

Typed clients for the [Aryeo](https://www.aryeo.com) real estate media platform, for TypeScript, PHP, and AI agents over the Model Context Protocol.

The SDK is built on a detailed map of the API: which parameters do what, which relationships each endpoint will expand, how paging and rate limits behave, and where the response shapes differ from what you would expect. That map comes from sustained production use and is maintained against live accounts.

You get a working integration on day one instead of week three.

> Paging limits and filter behaviour were measured on enterprise Aryeo accounts carrying thousands of orders, listings and appointments.

## Packages

| Package | What it is |
|---|---|
| `@envesko/aryeo-client` | TypeScript client. Node, Bun, Cloudflare Workers, browser. Retries, paging helpers, full types. |
| `envesko/aryeo-php` | The same surface for PHP, method for method. PSR-18 transport, PSR-3 logging, no framework required. |
| `aryeo-mcp-worker` | Model Context Protocol server, so Claude and other agents can work an account directly. You host it yourself on Cloudflare Workers: see [the deployment guide](packages/mcp-worker/README.md). |
| `@envesko/aryeo-manifest` | The API description the other three are generated from. Useful on its own if you are writing a client in a language we do not ship yet. |

## Get started

```bash
npm i @envesko/aryeo-client
```

```ts
const aryeo = createClient({ apiKey });

// every shoot booked this week, with the photographer attached
const shoots = await aryeo.orders.list({
  appointmentStartAt: { gte: monday, lte: sunday },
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

Filters are recorded with the effect they actually have. Where a parameter is accepted but does not narrow the result, the client says so in the response rather than handing you a list that looks filtered.

Date windows are converted to the instants the API compares against, so a query for one local day returns that day and not a window shifted by your offset.

Rate limit backoff, the hard page size ceiling, and the handful of endpoints that behave unlike the rest are handled for you.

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

If the SDK reports an unknown outcome, Aryeo may already have applied the write. List the order's payroll again before retrying. For an update, compare the amount on the original item ID. For a deletion, check the complete list for that ID.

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

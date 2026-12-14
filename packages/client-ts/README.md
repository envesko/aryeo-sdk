# @envesko/aryeo-client

Typed TypeScript client for the [Aryeo](https://www.aryeo.com) real estate media platform. Node, Bun, Cloudflare Workers and the browser.

Generated from a description of the API that records how each endpoint actually responds, so the parameters you are offered are the ones that work.

```bash
npm i @envesko/aryeo-client
```

```ts
import { createClient } from "@envesko/aryeo-client";

const aryeo = createClient({ apiKey: process.env.ARYEO_API_TOKEN });

// every shoot booked this week, with the photographer attached
const shoots = await aryeo.orders.list({
  appointmentStartAtGte: "2026-08-10T00:00:00Z",
  appointmentStartAtLte: "2026-08-17T00:00:00Z",
  include: ["listing", "customer", "appointments.users"],
});
```

## What it handles

Each endpoint expands a different set of relationships, and the valid names are not always the obvious ones. They ship as unions, so a wrong one fails in your editor rather than as a 400.

Some parameters are accepted by the API and then ignored, returning the complete collection. Those are never sent. Where one can be applied locally the client does so and reports what it scanned:

```ts
const result = await aryeo.orders.list({ listingId });
result.meta.serverSideFiltered; // false
result.meta.recordsScanned;     // how far it looked
result.meta.truncated;          // true means the result is incomplete
```

Retries cover rate limits, server errors and network timeouts for safe reads. A 404 from a generated call raises a non-retryable `AryeoHttpError`; it does not establish whether a record was deleted or never existed.

Writes require confirmation. To add a tag, pass the order number and the tag ID.

```ts
await aryeo.orders.tags.add({ orderId, tag_id: tagId, confirm: String(order.number) });
```

For delivery and payroll creation, the client reads the order and checks `confirm` against its current number. Payroll creation also reads the team member and rejects conflicting company IDs. Verify ownership separately when the API omits those IDs. Concurrent writers using different clients need their own coordination.

If `AryeoWriteOutcomeError` follows delivery, check the order's delivery status. For an uncertain payroll creation, use `aryeo.payroll.items.list({ orderIds: [orderId], include: ["order", "company_team_member"] })`. Check every page for the team member, amount, submitted date and title. If you cannot rule out a matching payout, do not resubmit it.

Unsupported read filters throw `AryeoIgnoredFilterError`. A truncated scan can contain valid matches but cannot establish absence. Keep `AryeoHttpError.body` and `.fields` private because these diagnostics may contain customer data.

## Order line items

The target for creation is the parent order. A catalogue item takes a `product_variant_id`. A custom item takes `title`, `subtitle`, `description` and `unit_price_amount` in integer cents.

```ts
await aryeo.orderItems.create({ order_id: orderId, product_variant_id: variantId, confirm: orderId });
await aryeo.orderItems.update({ orderItemId: itemId, quantity: 3, confirm: itemId });
await aryeo.orderItems.delete({ orderItemId: itemId, confirm: itemId });
```

Read the order with `orders.get({ orderId, include: ["items"] })` to find the item ID for an edit or deletion. Before a create, record the order's existing item IDs. If a write raises `AryeoOrderItemWriteOutcomeError`, read the order again. Compare the new IDs and fields with your create request, or check the target ID for an edit or deletion. If concurrent changes make the outcome ambiguous, reconcile them manually before retrying.

## Contractor pay-run items

To change the amount on an outstanding item, list the order's payroll with `orderIds: [orderId]` and `include: ["order", "company_team_member"]`. Pass the selected item's ID, its existing fields and the revised amount in integer cents.

```ts
await aryeo.payroll.items.update({
  payRunItemId: item.id,
  confirm: item.id,
  title: item.title,
  submitted_date: item.submitted_date,
  order_id: item.order.id,
  company_team_member_id: item.company_team_member.id,
  amount: revisedCents,
});
```

To remove a payout, call `aryeo.payroll.items.delete({ payRunItemId: item.id, confirm: item.id })`. Aryeo returns an empty HTTP 204 response. Read back the order's payroll list to verify the change.

A successful update confirms the requested item ID and amount. A timeout, server error, or missing acknowledgement can leave the write outcome unknown. The client raises `AryeoPayrollWriteOutcomeError` with `retryable: false`. Check the item ID in the order's payroll list before retrying.

## Errors

`AryeoHttpError`, `AryeoDeletedUpstreamError`, `AryeoUnavailableOperationError`, `AryeoConfirmationError`, `AryeoIgnoredFilterError`. All extend `AryeoError`.

`AryeoDeletedUpstreamError` remains exported for compatibility, but generated calls do not emit it.

## Documentation

Full coverage, the API notes behind it and the PHP equivalent: [envesko/aryeo-sdk](https://github.com/envesko/aryeo-sdk).

MIT, copyright Envesko. An independent project, not affiliated with Aryeo.

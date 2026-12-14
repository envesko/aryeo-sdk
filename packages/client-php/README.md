# envesko/aryeo-php

Typed PHP client for the [Aryeo](https://www.aryeo.com) real estate media platform. PHP 8.1 and up, no framework required.

Generated from a description of the API that records how each endpoint actually responds, so the arguments you are offered are the ones that work. The surface matches the TypeScript client method for method.

```bash
composer require envesko/aryeo-php
```

```php
use Envesko\Aryeo\Client;

$aryeo = Client::create($_ENV['ARYEO_API_TOKEN']);

// every shoot booked this week, with the photographer attached
$shoots = $aryeo->orders()->list(
    appointmentStartAtGte: '2026-08-10T00:00:00Z',
    appointmentStartAtLte: '2026-08-17T00:00:00Z',
    include: ['listing', 'customer', 'appointments.users'],
);
```

## What it handles

Each endpoint expands a different set of relationships, and the valid names are not always the obvious ones.

Some parameters are accepted by the API and then ignored, returning the complete collection. Those are never sent, and are not generated as arguments at all. Where one can be applied locally the client does so and reports what it scanned:

```php
$result = $aryeo->orders()->list(listingId: $listingId);
$result->isServerSideFiltered();      // false
$result->meta['recordsScanned'];      // how far it looked
$result->isTruncated();               // true means the result is incomplete
```

Only reads retry transient HTTP errors. A missing record on a direct lookup raises `DeletedUpstreamException`. Unsupported filters throw `IgnoredFilterException`. A truncated scan can contain valid matches but cannot establish absence.

Writes require confirmation. For delivery and payroll creation, supply the order number as a string in `confirm`. The client reads the order to check its ID and number. Payroll creation also reads the team member and rejects conflicting company IDs. Verify ownership separately when the API omits those IDs.

If `HttpException::$outcomeUnknown` is true, reconcile the write in Aryeo before resubmitting. Protect the exception's raw `body` and `fields` because they may include customer data. The client blocks overlapping writes to the same item within one instance. Coordinate separate clients and processes in your application.

## Order line items

Use `orderItems()->create()` with an order ID and either a catalog product variant ID or the custom item's title, subtitle, description and unit price. Supply prices in integer cents.

```php
$created = $aryeo->orderItems()->create(
    order_id: $orderId,
    confirm: $orderId,
    title: 'Print',
    subtitle: '8 by 10',
    description: 'One mounted print',
    unit_price_amount: 1200,
    quantity: 1,
);
$itemId = $created->data['data']['id'];
$aryeo->orderItems()->update(orderItemId: $itemId, confirm: $itemId, quantity: 2);
$aryeo->orderItems()->delete(orderItemId: $itemId, confirm: $itemId);
```

For a catalog item, pass `product_variant_id: $variantId` with `order_id` and `confirm`. On an edit, supply only the fields to change. Passing `appointment_id: null` removes the appointment assignment. Omitting that argument preserves it.

Each write is attempted once. Before creating an item, read the order with `$aryeo->orders()->get(orderId: $orderId, include: ['items'])` and record its item IDs. If `HttpException::$outcomeUnknown` is true, read the order again. For a create, compare the new IDs and their fields with your request. For an edit or deletion, check the target ID. If concurrent changes make the outcome ambiguous, reconcile them manually before retrying.

## Contractor pay-run items

To change the amount on an outstanding item, list the order's payroll with `orderIds: [$orderId]` and `include: ['order', 'company_team_member']`. Pass the selected item's ID, its existing fields and the revised amount in integer cents.

```php
$aryeo->payroll()->itemsUpdate(
    payRunItemId: $item['id'],
    confirm: $item['id'],
    title: $item['title'],
    submitted_date: $item['submitted_date'],
    order_id: $item['order']['id'],
    company_team_member_id: $item['company_team_member']['id'],
    amount: $revisedCents,
);
```

To remove a payout, call `$aryeo->payroll()->itemsDelete(payRunItemId: $item['id'], confirm: $item['id'])`. Aryeo returns an empty HTTP 204 response. Read back the order's payroll list to verify the change.

If `HttpException::$outcomeUnknown` is true, Aryeo may already have applied the update or deletion. List the order's payroll and reconcile the item ID and amount before deciding whether another write is needed. These errors return `false` from `isRetryable()`. A status of `0` indicates that the client received no usable HTTP response.

## Documentation

Full coverage, the API notes behind it and the TypeScript equivalent: [envesko/aryeo-sdk](https://github.com/envesko/aryeo-sdk).

MIT, copyright Envesko. An independent project, not affiliated with Aryeo.

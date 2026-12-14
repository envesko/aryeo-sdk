<?php

declare(strict_types=1);

/**
 * Conformance cases for the PHP client.
 *
 * Deliberately the same claims as the TypeScript suite, because the promise is
 * that the two clients behave identically. Where a case here reads differently
 * from its TypeScript counterpart, that is a parity bug.
 *
 * No test framework: this runs anywhere PHP does, which matters for a package
 * whose users may not share our toolchain.
 *
 *   php conformance/cases/php-client.php
 */

use Envesko\Aryeo\AryeoException;
use Envesko\Aryeo\Client;
use Envesko\Aryeo\ConfirmationRequiredException;
use Envesko\Aryeo\Core;
use Envesko\Aryeo\Generated\OrdersResource;
use Envesko\Aryeo\Generated\TasksResource;
use Envesko\Aryeo\HttpException;
use Envesko\Aryeo\IgnoredFilterException;
use Envesko\Aryeo\UnavailableOperationException;

$root = \dirname(__DIR__, 2);
foreach (glob($root.'/packages/client-php/src/*.php') as $file) {
    require_once $file;
}
foreach (glob($root.'/packages/client-php/src/Generated/*.php') as $file) {
    require_once $file;
}

$passed = 0;
$failed = 0;

function check(string $name, bool $ok): void
{
    global $passed, $failed;
    if ($ok) {
        ++$passed;
        echo "  ok   {$name}\n";
    } else {
        ++$failed;
        echo "  FAIL {$name}\n";
    }
}

/** @param callable():mixed $fn */
function throws(callable $fn, string $class): bool
{
    try {
        $fn();

        return false;
    } catch (\Throwable $e) {
        return $e instanceof $class;
    }
}

function makeClient(array $rows = [], ?array &$seen = null, ?array $response = null): Client
{
    $seen = [];
    $sender = function (string $method, string $url, array $headers, ?string $payload) use (&$seen, $rows, $response): array {
        $seen[] = ['url' => $url, 'headers' => $headers, 'method' => $method, 'payload' => $payload];

        return $response ?? [
            'status' => 200,
            'body' => json_encode(['data' => $rows, 'meta' => ['last_page' => 1]]),
        ];
    };

    return new Client(new Core('test-key', ['sender' => $sender, 'baseDelayMs' => 1]));
}

echo "item groupings\n";
$aryeo = makeClient([], $seen);
$itemId = '00000000-0000-4000-8000-000000000000';
$aryeo->core()->call('scheduling.itemGroupings.list', ['item_ids' => $itemId]);
check('one item reaches the grouping endpoint with GET', 1 === \count($seen) && 'GET' === $seen[0]['method'] && str_contains($seen[0]['url'], '/scheduling/item-groupings?item_ids='.$itemId));
$aryeo = makeClient([], $seen);
foreach ([null, '', 'not-a-uuid', [$itemId]] as $value) {
    check('invalid item ID is refused', throws(static fn () => $aryeo->core()->call('scheduling.itemGroupings.list', ['item_ids' => $value]), \InvalidArgumentException::class));
}
check('invalid item IDs never reach the network', [] === $seen);

echo "filters reach the wire in the form the API honours\n";
$aryeo = makeClient([], $seen);
$aryeo->orders()->list(
    search: '6453',
    userIds: ['aaa', 'bbb'],
    appointmentStartAtGte: '2026-08-10T00:00:00Z',
    paymentStatus: 'PAID',
    perPage: 500,
);
$query = urldecode($seen[0]['url']);

check('sends filters bracketed', str_contains($query, 'filter[search]=6453'));
check('never sends a filter flat', !str_contains($query, '&search=6453'));
check('serialises lists indexed', str_contains($query, 'filter[user_ids][0]=aaa'));
check('lowercases enum values', str_contains($query, 'filter[payment_status]=paid'));
// Lowercasing this would send 2026-08-10t00:00:00z and corrupt the window.
check('never lowercases a timestamp', str_contains($query, '2026-08-10T00:00:00Z'));
check('caps per_page at the ceiling', str_contains($query, 'per_page=100'));

echo "\na filter the API ignores never reaches the wire\n";
$parameters = array_map(
    static fn (\ReflectionParameter $p): string => $p->getName(),
    (new \ReflectionMethod(TasksResource::class, 'list'))->getParameters(),
);
check('unsupported filter is not even an argument', !\in_array('orderId', $parameters, true));

$aryeo = makeClient([], $seen);
check(
    'runtime refuses it by name',
    throws(static fn () => $aryeo->core()->call('tasks.list', ['orderId' => 'abc']), IgnoredFilterException::class),
);
check('nothing was requested', [] === $seen);

$aryeo = makeClient([
    ['id' => '1', 'listing' => ['id' => 'wanted']],
    ['id' => '2', 'listing' => ['id' => 'other']],
], $seen);
$result = $aryeo->orders()->list(listingId: 'wanted');
check('client-side filter narrows the result', 1 === \count($result->data));
check('and says it was not server side', !$result->isServerSideFiltered());
check('and names what it applied', ['listingId'] === $result->meta['appliedInClient']);
check('and reports what it scanned', 2 === $result->meta['recordsScanned']);
check('and did not send the filter', !str_contains(urldecode($seen[0]['url']), 'filter[listing_id]'));

echo "\noperations the API will not serve\n";
$aryeo = makeClient([], $seen);
check(
    'absent route explains itself',
    throws(static fn () => $aryeo->core()->call('payroll.runs.list'), UnavailableOperationException::class),
);
check(
    'unauthorised route explains itself',
    throws(
        static fn () => $aryeo->core()->call('payroll.items.get', ['payRunItemId' => 'x']),
        UnavailableOperationException::class,
    ),
);
check('neither reached the network', [] === $seen);

echo "\nmutating calls need confirmation\n";
$aryeo = makeClient([], $seen);
check(
    'a write with no confirmation is refused',
    throws(
        static fn () => $aryeo->core()->call('orders.tags.add', ['orderId' => 'o', 'tagId' => 't']),
        AryeoException::class,
    ),
);
check('and nothing was requested', [] === $seen);

echo "\nupdate and delete an existing pay run item\n";
$itemId = '00000000-0000-4000-8000-000000000001';
$path = 'https://api.aryeo.com/v1/payroll/pay-run-items/'.$itemId;
$fields = [
    'title' => 'Test photos',
    'amount' => 3,
    'submitted_date' => '2026-12-10',
    'company_team_member_id' => '00000000-0000-4000-8000-000000000002',
    'order_id' => '00000000-0000-4000-8000-000000000003',
];
$write = ['payRunItemId' => $itemId, 'confirm' => $itemId];
$updated = ['status' => 'success', 'data' => ['id' => $itemId, 'amount' => 3]];
$aryeo = makeClient([], $seen, ['status' => 200, 'body' => json_encode($updated, JSON_THROW_ON_ERROR)]);
$result = $aryeo->payroll()->itemsUpdate(...($write + $fields));
check('PUT addresses the existing item', 'PUT' === $seen[0]['method'] && $path === $seen[0]['url']);
$putBody = json_decode($seen[0]['payload'], true, 512, JSON_THROW_ON_ERROR);
ksort($putBody);
ksort($fields);
check('PUT sends exactly the five writable fields with integer cents', $fields === $putBody);
check('the update returns the original item ID and its revised amount', $updated === $result->data);

$weakCall = require __DIR__.'/php-weak-caller.php';
$centResponse = ['status' => 'success', 'data' => ['id' => $itemId, 'amount' => 5922]];
$aryeo = makeClient([], $seen, ['status' => 200, 'body' => json_encode($centResponse, JSON_THROW_ON_ERROR)]);
$fractionalAmount = array_replace($write + $fields, ['amount' => 59.22]);
check('a weak PHP caller cannot truncate fractional cents into a payout', throws(
    static fn () => $weakCall($aryeo->payroll()->itemsUpdate(...), $fractionalAmount), InvalidArgumentException::class));
check('fractional cents from a weak caller never reach the API', [] === $seen);
$weakCall($aryeo->payroll()->itemsUpdate(...), array_replace($write + $fields, ['amount' => 5922]));
$lastRequest = $seen[array_key_last($seen)];
check('a weak PHP caller can submit integer cents', 5922 === json_decode($lastRequest['payload'], true, 512, JSON_THROW_ON_ERROR)['amount']);

$aryeo = makeClient([], $seen, ['status' => 204, 'body' => '']);
$result = $aryeo->payroll()->itemsDelete(...$write);
check('DELETE sends a bodyless request to the item and accepts an empty 204',
    'DELETE' === $seen[0]['method'] && $path === $seen[0]['url'] && null === $seen[0]['payload'] && [] === $result->data);

$aryeo = makeClient([], $seen);
foreach (['update', 'delete'] as $method) {
    foreach ([null, '', $fields['order_id']] as $echo) {
        $args = ['payRunItemId' => $itemId, 'confirm' => $echo] + $fields;
        check($method.' requires the same pay run item ID in confirm', throws(
            static fn () => $aryeo->core()->call('payroll.items.'.$method, $args), ConfirmationRequiredException::class));
    }
    $args = ['payRunItemId' => '.', 'confirm' => '.'] + $fields;
    check($method.' rejects an invalid target even when confirmation matches', throws(
        static fn () => $aryeo->core()->call('payroll.items.'.$method, $args), InvalidArgumentException::class));
}
foreach (array_keys($fields) as $key) {
    $args = $write + $fields;
    unset($args[$key]);
    check('PUT requires '.$key, throws(static fn () => $aryeo->core()->call('payroll.items.update', $args), InvalidArgumentException::class));
}
foreach (['title' => ' ', 'amount' => 1.5, 'submitted_date' => '12/10/2026', 'company_team_member_id' => [], 'order_id' => ''] as $key => $invalid) {
    $args = array_replace($write + $fields, [$key => $invalid]);
    check('PUT validates '.$key, throws(static fn () => $aryeo->core()->call('payroll.items.update', $args), InvalidArgumentException::class));
}
check('invalid payroll writes never reach the API', [] === $seen);
foreach (['update', 'delete'] as $method) {
    $aryeo = makeClient([], $seen, ['status' => 503, 'body' => 'Temporary failure']);
    try {
        $aryeo->core()->call('payroll.items.'.$method, $write + $fields);
        check($method.' reports a 503', false);
    } catch (HttpException $error) {
        check($method.' 503 requires reconciliation', 503 === $error->status && $error->outcomeUnknown &&
            !$error->isRetryable() && str_contains($error->getMessage(), 'reconcile'));
    }
    check($method.' is sent only once on a 503', 1 === count($seen));
}
foreach (['{"data":', '{}', '{"status":"error"}', '{"status":"success","data":{"id":"different","amount":3}}',
    json_encode(['status'=>'success', 'data'=>['id'=>$itemId, 'amount'=>4]], JSON_THROW_ON_ERROR)] as $responseBody) {
    $aryeo = makeClient([], $seen, ['status' => 200, 'body' => $responseBody]);
    try {
        $aryeo->payroll()->itemsUpdate(...($write + $fields));
        check('unconfirmed PUT response is reported', false);
    } catch (HttpException $error) {
        check('unconfirmed PUT response leaves the write outcome unknown', 200 === $error->status && $error->outcomeUnknown && !$error->isRetryable());
    }
}
$priorFailure = new HttpException(429, '', $path, [], true);
$aryeo = new Client(new Core('test-key', ['sender' => static fn () => throw $priorFailure]));
try {
    $aryeo->payroll()->itemsDelete(...$write);
    check('indeterminate transport exception is reported', false);
} catch (HttpException $error) {
    check('transport uncertainty survives a normally retryable HTTP status', $error === $priorFailure && !$error->isRetryable());
}
$aryeo = makeClient([], $seen, ['status' => 422, 'body' => '{"data":{"amount":["Invalid amount"]}}']);
try {
    $aryeo->payroll()->itemsUpdate(...($write + $fields));
    check('validation rejection is reported', false);
} catch (HttpException $error) {
    check('definite provider rejection preserves field errors', 422 === $error->status && !$error->outcomeUnknown &&
        ['amount' => ['Invalid amount']] === $error->fields);
}

$server = proc_open([PHP_BINARY, __DIR__.'/php-partial-responses.php'], [1 => ['pipe', 'w']], $pipes);
if (!\is_resource($server)) { throw new \RuntimeException('Cannot start loopback test server.'); }
try {
    $address = trim((string) fgets($pipes[1]));
    if ('' === $address) { throw new \RuntimeException('Loopback server failed to bind.'); }
    $local = new Client(new Core('test-key', [
        'baseUrl' => 'http://'.$address.'/v1', 'timeoutSeconds' => 3,
    ]));
    foreach ([0 => true, 422 => false, 200 => true] as $status => $unknown) {
        try {
            $local->payroll()->itemsDelete(...$write);
            check('incomplete cURL response is reported', false);
        } catch (HttpException $error) {
            check('incomplete cURL response preserves status '.$status.' and write certainty',
                $status === $error->status && $unknown === $error->outcomeUnknown && !$error->isRetryable());
        }
    }
} finally {
    fclose($pipes[1]);
    check('loopback server received all three payroll requests', 0 === proc_close($server));
}

echo "\norder line items\n";
$orderId = 'aaaaaaaa-1111-7222-8333-000000000001';
$itemId = 'aaaaaaaa-1111-7222-8333-000000000002';
$variantId = 'aaaaaaaa-1111-7222-8333-000000000003';
$create = ['order_id' => $orderId, 'confirm' => $orderId];
$edit = ['orderItemId' => $itemId, 'confirm' => $itemId];
$custom = ['title' => 'Print', 'subtitle' => 'Test', 'description' => 'Test print', 'unit_price_amount' => 0, 'quantity' => 2, 'duration' => null];
$record = ['status' => 'success', 'data' => ['id' => $itemId, 'unit_price_amount' => 0, 'quantity' => 2]];
$orderItemUrl = 'https://api.aryeo.com/v1/order-items';
$aryeo = makeClient([], $seen, ['status' => 201, 'body' => json_encode($record, JSON_THROW_ON_ERROR)]);
foreach ([$custom, ['product_variant_id' => $variantId]] as $body) {
    $result = $aryeo->orderItems()->create(...($create + $body));
    $req = $seen[array_key_last($seen)];
    $payload = json_decode($req['payload'], true, 512, JSON_THROW_ON_ERROR);
    $expected = ['order_id' => $orderId] + $body;
    ksort($expected);
    ksort($payload);
    check('creates a custom or catalog item with the exact body', 'POST' === $req['method'] && $orderItemUrl === $req['url'] &&
        $expected === $payload && $record === $result->data);
}
$aryeo = makeClient([], $seen, ['status' => 200, 'body' => json_encode($record, JSON_THROW_ON_ERROR)]);
$result = $aryeo->orderItems()->update(...($edit + ['appointment_id' => null]));
check('partial edit sends explicit null and omits all other fields', 'PUT' === $seen[0]['method'] &&
    $orderItemUrl.'/'.$itemId === $seen[0]['url'] && '{"appointment_id":null}' === $seen[0]['payload'] && $record === $result->data);
$aryeo = makeClient([], $seen, ['status' => 204, 'body' => '']);
$result = $aryeo->orderItems()->delete(...$edit);
check('deletes only the addressed item with no body', 'DELETE' === $seen[0]['method'] &&
    $orderItemUrl.'/'.$itemId === $seen[0]['url'] && null === $seen[0]['payload'] && [] === $result->data);

$aryeo = makeClient([], $seen);
foreach ([
    ['create', $create + ['title' => 'Custom']],
    ['create', ['order_id' => $orderId, 'confirm' => $itemId] + $custom],
    ['update', $edit],
    ['create', $create + array_merge($custom, ['title' => '   '])],
    ['update', $edit + ['title' => str_repeat('a', 256)]],
    ['update', $edit + ['duration' => 1441]],
    ['update', $edit + ['quantity' => null]],
    ['update', $edit + ['quantity' => 0]],
    ['update', $edit + ['duration' => -1]],
    ['update', $edit + ['product_variant_id' => 'bad']],
    ['update', ['orderItemId' => $itemId, 'confirm' => $orderId, 'quantity' => 1]],
    ['delete', ['orderItemId' => 'bad', 'confirm' => 'bad']],
    ['delete', ['orderItemId' => $itemId, 'confirm' => $orderId]],
] as [$method, $params]) {
    check('invalid or unconfirmed order item '.$method.' is rejected', throws(
        static fn () => $aryeo->core()->call('orderItems.'.$method, $params),
        ($params['confirm'] === ($params['orderItemId'] ?? $params['order_id'])) ? InvalidArgumentException::class : ConfirmationRequiredException::class));
}
foreach (['unit_price_amount' => 1.5, 'quantity' => '2', 'duration' => true] as $field => $value) {
    check('a weak PHP caller cannot coerce '.$field, throws(
        static fn () => $weakCall($aryeo->orderItems()->update(...), $edit + [$field => $value]), InvalidArgumentException::class));
}
check('invalid order item writes never reach the API', [] === $seen);

foreach ([
    ['create', $create + $custom, 503, ''],
    ['create', $create + $custom, 201, '{"status":"success","data":{"id":"bad"}}'],
    ['update', $edit + ['quantity' => 4], 200, json_encode($record, JSON_THROW_ON_ERROR)],
    ['update', $edit + ['duration' => 25], 200, json_encode(['status' => 'success', 'data' => ['id' => $itemId, 'duration' => 15]], JSON_THROW_ON_ERROR)],
    ['delete', $edit, 200, '{}'],
] as [$method, $params, $status, $body]) {
    $aryeo = makeClient([], $seen, ['status' => $status, 'body' => $body]);
    try {
        $aryeo->orderItems()->$method(...$params);
        check('unconfirmed order item response is reported', false);
    } catch (HttpException $error) {
        check('unconfirmed '.$method.' requires reconciliation and was attempted once', $error->outcomeUnknown && !$error->isRetryable() &&
            str_contains($error->getMessage(), 'order item') && 1 === count($seen));
    }
}

require __DIR__.'/php-safety.php';

echo "\ncredentials\n";
$aryeo = makeClient([], $seen);
$aryeo->orders()->list();
check('sends the key as a bearer', 'Bearer test-key' === $seen[0]['headers']['Authorization']);

echo "\nparity with the TypeScript surface\n";
$methods = 0;
foreach (glob($root.'/packages/client-php/src/Generated/*Resource.php') as $file) {
    $class = 'Envesko\\Aryeo\\Generated\\'.basename($file, '.php');
    $methods += \count(get_class_methods($class)) - 1;
}
$manifest = json_decode(file_get_contents($root.'/manifest/generations/v1.json'), true, 512, \JSON_THROW_ON_ERROR);
$available = \count(array_filter(
    $manifest['operations'],
    static fn (array $op): bool => 'available' === $op['availability']['state'],
));
check(
    sprintf('one method per available operation (%d of %d)', $methods, $available),
    $methods === $available,
);
check('orders resource exists with a list method', method_exists(OrdersResource::class, 'list'));

echo "\n{$passed} passed, {$failed} failed\n";
exit($failed > 0 ? 1 : 0);

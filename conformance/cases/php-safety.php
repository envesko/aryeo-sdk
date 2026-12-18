<?php

declare(strict_types=1);

use Envesko\Aryeo\AryeoException;
use Envesko\Aryeo\Client;
use Envesko\Aryeo\ConfirmationRequiredException;
use Envesko\Aryeo\Core;
use Envesko\Aryeo\HttpException;
use Envesko\Aryeo\IgnoredFilterException;

echo "\norder and payroll safety\n";
$order = '00000000-0000-4000-8000-000000000001';
$member = '00000000-0000-4000-8000-000000000002';
$item = '00000000-0000-4000-8000-000000000003';
$pay = ['title' => 'Print', 'submitted_date' => '2024-02-29', 'order_id' => $order, 'company_team_member_id' => $member, 'amount' => 500];
$createPay = $pay + ['confirm' => '1234'];
$delivery = ['orderId' => $order, 'confirm' => '1234'];
$client = makeClient([], $sent);
foreach (['company_team_member_id', 'order_id', 'title', 'amount', 'submitted_date'] as $key) {
    $invalid = array_diff_key($createPay, [$key => true]);
    check('missing '.$key.' blocks payroll create', throws(static fn () => $client->core()->call('payroll.items.create', $invalid), InvalidArgumentException::class));
}
$weak = require __DIR__.'/php-weak-caller.php';
check('weak caller cannot truncate payroll create cents', throws(static fn () =>
    $weak($client->payroll()->itemsCreate(...), ['amount' => 99.99] + $createPay), InvalidArgumentException::class));
check('impossible dates fail before a write', throws(static fn () =>
    $client->payroll()->itemsCreate(...(['submitted_date' => '2026-02-29'] + $createPay)), InvalidArgumentException::class));
check('blank confirmation fails before dispatch', throws(static fn () =>
    $client->orders()->deliver($order, ' '), ConfirmationRequiredException::class));
check('unsupported company filter is refused', throws(static fn () =>
    $client->core()->call('orders.list', ['companyId' => $member]), IgnoredFilterException::class));
check('local validation made no requests', [] === $sent);

$writes = 0;
$memberCompany = 'one';
$status = 503;
$deliveryOrder = $order;
$sender = static function ($method, $url) use ($order, $member, $item, &$writes, &$status, &$memberCompany, &$deliveryOrder) {
    if ('GET' === $method) {
        $data = str_contains($url, 'company-team-members')
            ? ['id' => $member, 'company' => ['id' => $memberCompany]]
            : ['id' => $order, 'number' => 1234, 'company_id' => 'one'];
        return ['status' => 200, 'body' => json_encode(['status' => 'success', 'data' => $data])];
    }
    ++$writes;
    return ['status' => $status, 'body' => json_encode(['status' => 'success', 'data' => ['id' => str_ends_with($url, '/deliver') ? $deliveryOrder : $item]])];
};
$core = new Core('fixture', ['sender' => $sender, 'baseDelayMs' => 1]);
check('wrong delivery number is refused', throws(static fn () =>
    $core->call('orders.deliver', ['confirm' => '1235'] + $delivery), ConfirmationRequiredException::class));
$memberCompany = 'other';
check('different payee company is refused', throws(static fn () =>
    $core->call('payroll.items.create', $createPay), ConfirmationRequiredException::class));
check('no writes before identity is confirmed', 0 === $writes);
$memberCompany = 'one';
foreach (['payroll.items.create' => $createPay, 'orders.deliver' => $delivery] as $op => $args) {
    $status = 503;
    $writes = 0;
    try {
        $core->call($op, $args);
        check($op.' should report a failure', false);
    } catch (HttpException $e) {
        check($op.' reports uncertainty without retrying', $e->outcomeUnknown && !$e->isRetryable() && 1 === $writes);
        if ('payroll.items.create' === $op) {
            check('reconciliation loads the order and payee', str_contains($e->getMessage(), 'orderIds')
                && str_contains($e->getMessage(), 'include') && str_contains($e->getMessage(), 'company_team_member'));
        }
    }
    $status = 201;
    $core->call($op, $args);
    check($op.' permits a fresh confirmed call after reconciliation', 2 === $writes);
}

$deliveryOrder = $member;
$writes = 0;
try {
    $core->call('orders.deliver', $delivery);
    check('wrong delivery acknowledgement must fail', false);
} catch (HttpException $e) {
    check('wrong delivery acknowledgement needs read-back', $e->outcomeUnknown && 1 === $writes);
}

$calls = 0;
$concurrent = new Core('fixture', ['sender' => static function ($method) use (&$calls, $item) {
    ++$calls;
    if ('PUT' === $method) {
        Fiber::suspend();
        return ['status' => 200, 'body' => json_encode(['status' => 'success', 'data' => ['id' => $item, 'amount' => 500]])];
    }
    return ['status' => 204, 'body' => ''];
}]);
$target = ['payRunItemId' => $item, 'confirm' => $item];
$edit = new Fiber(static fn () => $concurrent->call('payroll.items.update', $pay + $target));
$edit->start();
check('overlapping delete is blocked before transport', throws(static fn () =>
    $concurrent->call('payroll.items.delete', $target), AryeoException::class) && 1 === $calls);
$edit->resume();
$concurrent->call('payroll.items.delete', $target);
check('completed edit releases the target', $edit->isTerminated() && 2 === $calls);

$bodies = [];
$shared = new Client(new Core('fixture', ['sender' => static function ($method, $url, $headers, $payload) use (&$bodies) {
    $bodies[] = json_decode($payload, true, 512, JSON_THROW_ON_ERROR);
    if (1 === count($bodies)) {
        Fiber::suspend();
    }
    return ['status' => 201, 'body' => '{"status":"success"}'];
}]));
foreach ([
    'email' => [static fn ($email) => $shared->customers()->create('Test', 'Account', $email, $email),
        'first@example.invalid', 'second@example.invalid'],
    'order_id' => [static fn ($id) => $shared->appointments()->create($id, '2026-12-15T14:00:00Z', '2026-12-15T15:00:00Z', '1234'),
        $order, '00000000-0000-4000-8000-000000000004'],
] as $field => [$create, $first, $second]) {
    $bodies = [];
    $pending = new Fiber($create);
    $pending->start($first);
    $blocked = throws(static fn () => $create($second), AryeoException::class);
    $pending->resume();
    check('independent creates with different '.$field.' can overlap', !$blocked && [$first, $second] === array_column($bodies, $field));
}

$line = ['order_id' => $order, 'product_variant_id' => $member, 'confirm' => $order];
foreach ([
    ['orderItems.create', $line, 201, ['order_id' => $member]],
    ['orderItems.create', $line, 201, ['product_variant' => ['id' => $order]]],
    ['payroll.items.update', $pay + ['confirm' => $item, 'payRunItemId' => $item], 200, ['amount' => 500, 'company_team_member_id' => $order]],
] as [$op, $args, $http, $echo]) {
    $client = makeClient([], $sent, ['status' => $http, 'body' => json_encode(['status' => 'success', 'data' => ['id' => $item] + $echo])]);
    try {
        $client->core()->call($op, $args);
        check($op.' must reject contradictory links', false);
    } catch (HttpException $e) {
        check($op.' contradictory links are uncertain', $e->outcomeUnknown && 1 === count($sent));
    }
}

$pages = [];
$scan = new Client(new Core('fixture', ['sender' => static function ($method, $url) use (&$pages) {
    parse_str(parse_url($url, PHP_URL_QUERY), $query);
    $pages[] = $query['page'];
    $row = ['id' => $query['page']];
    if ('customer,listing' === ($query['include'] ?? '')) {
        $row['listing'] = ['id' => 'wanted'];
    }
    return ['status' => 200, 'body' => json_encode(['data' => [$row], 'meta' => ['last_page' => 2]])];
}]));
$result = $scan->orders()->list(listingId: 'wanted', page: 2, perPage: 1, include: ['customer']);
check('listing scan owns its page and adds the missing relationship', ['1', '2'] === $pages && ['1', '2'] === array_column($result->data, 'id'));
$partial = makeClient([], $sent, ['status' => 200, 'body' => '{"data":[{"listing_id":"wanted"}],"meta":{"total":2}}']);
check('unknown page coverage is incomplete', $partial->orders()->list(listingId: 'wanted')->isTruncated());
$repeat = makeClient([], $sent, ['status' => 200, 'body' => '{"data":[{"id":"1","listing_id":"wanted"}],"meta":{"last_page":2}}']);
$repeated = $repeat->orders()->list(listingId: 'wanted');
check('repeated page is incomplete and counted once', $repeated->isTruncated() && 1 === count($repeated->data));
check('missing listing identity leaves absence uncertain', makeClient([['id' => $order]])->orders()->list(listingId: 'wanted')->isTruncated());

$uuid = 'ABCDEF01-2345-4678-9ABC-DEF012345678';
$mixed = new Client(new Core('fixture', ['sender' => static function ($method, $url) use ($uuid, $item) {
    parse_str(parse_url($url, PHP_URL_QUERY), $query);
    $page = (int) $query['page'];
    $row = ['id' => 1 === $page ? $uuid : strtolower($uuid), 'listing_id' => $item];
    $meta = ['current_page' => $page, 'last_page' => 2, 'total' => 2];
    return ['status' => 200, 'body' => json_encode(['data' => [$row], 'meta' => $meta], JSON_THROW_ON_ERROR)];
}]));
$result = $mixed->orders()->list(listingId: $item);
check('a repeated UUID with changed case keeps the first spelling and marks coverage incomplete',
    [['id' => $uuid, 'listing_id' => $item]] === $result->data && $result->isTruncated()
    && 2 === $result->meta['recordsScanned'] && 1 === $result->meta['recordsMatched']);

$opaque = [['id' => 'AB12', 'status' => 'SCHEDULED'], ['id' => 'ab12', 'status' => 'SCHEDULED']];
$result = makeClient($opaque)->appointments()->list(status: 'scheduled');
check('status filtering preserves distinct opaque row IDs', $opaque === $result->data && !$result->isTruncated());

$moving = new Core('fixture', ['sender' => static function ($method, $url) {
    parse_str(parse_url($url, PHP_URL_QUERY), $query);
    $meta = ['last_page' => 2, 'total' => 1 + (int) $query['page']];
    $row = ['id' => $query['page'], 'listing_id' => 'wanted'];
    return ['status' => 200, 'body' => json_encode(['data' => [$row], 'meta' => $meta])];
}]);
check('changed total leaves pagination uncertain', $moving->call('orders.list', ['listingId' => 'wanted'])->isTruncated());
$echoed = makeClient([], $sent, ['status' => 422, 'body' => '{"data":{"note":["private-echo"]}}']);
try {
    $echoed->orders()->list();
    check('provider error must be raised', false);
} catch (HttpException $e) {
    check('provider echo stays out of messages and JSON', !str_contains($e->getMessage().json_encode($e), 'private-echo'));
}

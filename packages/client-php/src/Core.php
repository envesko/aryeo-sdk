<?php

declare(strict_types=1);

namespace Envesko\Aryeo;

use Envesko\Aryeo\Generated\Operations;

/**
 * The client core. Drives every call from the generated descriptor table, so
 * adding an operation to the manifest is all it takes to make it callable.
 *
 * The Authorization header contains the API key. Keep request headers out
 * of exceptions, return values and logs.
 */
final class Core
{
    private const RETRYABLE_CURL = [
        \CURLE_OPERATION_TIMEDOUT,
        \CURLE_COULDNT_CONNECT,
        \CURLE_GOT_NOTHING,
        \CURLE_SEND_ERROR,
        \CURLE_RECV_ERROR,
    ];

    private string $baseUrl;
    private int $maxAttempts;
    private int $baseDelayMs;
    private int $maxDelayMs;
    private int $timeoutSeconds;
    private int $scanMaxPages;
    /** @var array<string,true> Active calls on this client, including suspended fibers. */
    private array $pending = [];

    /** @var (callable(string, string, array<string,string>, ?string): array{status:int, body:string})|null */
    private $sender;

    /**
     * @param array{
     *   baseUrl?: string,
     *   maxAttempts?: int,
     *   baseDelayMs?: int,
     *   maxDelayMs?: int,
     *   timeoutSeconds?: int,
     *   scanMaxPages?: int,
     *   sender?: callable
     * } $options
     */
    public function __construct(private readonly string $apiKey, array $options = [])
    {
        if ('' === $apiKey) {
            throw new \InvalidArgumentException('An Aryeo API key is required.');
        }

        $this->baseUrl = rtrim($options['baseUrl'] ?? Operations::BASE_URL, '/');
        $this->maxAttempts = $options['maxAttempts'] ?? 4;
        $this->baseDelayMs = $options['baseDelayMs'] ?? 500;
        $this->maxDelayMs = $options['maxDelayMs'] ?? 8000;
        $this->timeoutSeconds = $options['timeoutSeconds'] ?? 30;
        $this->scanMaxPages = $options['scanMaxPages'] ?? 20;
        // Injectable so the conformance suite can drive this without HTTP.
        $this->sender = $options['sender'] ?? null;
    }

    /** @param array<string, mixed> $params */
    public function call(string $operationId, array $params = []): Result
    {
        $descriptor = Operations::get($operationId);
        if (null === $descriptor) {
            throw new \InvalidArgumentException(sprintf('Unknown operation %s.', $operationId));
        }

        self::validateOperationParams($operationId, $params);

        if ('available' !== $descriptor['availability']) {
            throw new UnavailableOperationException($operationId, $descriptor['availability']);
        }

        if ($descriptor['mutates'] ?? false) {
            self::confirmWrite($operationId, $descriptor, $params);
        }

        [$path, $used] = $this->buildPath($descriptor['path'], $params);
        $rest = array_diff_key($params, array_flip($used));

        [$query, $clientSide] = $this->buildQuery($operationId, $descriptor, $rest);

        if ([] !== $clientSide) {
            if ('orders.list' === $operationId && isset($clientSide['listingId'])) {
                $includes = $params['include'] ?? [];
                $includes[] = 'listing';
                $query['include'] = implode(',', array_unique($includes));
            }
            return $this->scan($operationId, $descriptor, $path, $query, $clientSide);
        }

        $data = 'GET' === $descriptor['method']
            ? $this->read($path, $query, [] !== $used)
            : $this->write($operationId, $path, $params, $descriptor);
        return new Result($data, ['serverSideFiltered' => true]);
    }

    private function write(string $operation, string $path, array $params, array $descriptor): array
    {
        $orderItem = str_starts_with($operation, 'orderItems.');
        $body = self::requestBody($descriptor, $params, $orderItem);
        $payload = null !== $body ? json_encode($body, \JSON_UNESCAPED_SLASHES | \JSON_THROW_ON_ERROR) : null;
        $key = $this->claimWriteTarget($operation, $path, $params);
        try {
            if ('orders.deliver' === $operation || 'payroll.items.create' === $operation) {
                $this->verifyOrder($operation, $params);
            }
            $method = $descriptor['method'];
            $response = $this->sendWrite($method, $this->baseUrl.$path, $payload, $path);
            if ($orderItem || 'payRunItemId' === $descriptor['confirmField']) {
                return self::confirmedItemResult($response, $method, $path, $params['confirm'], $body);
            }
            return self::writeResult($response, $path, $body, $operation, $params['orderId'] ?? null);
        } finally {
            if (null !== $key) {
                unset($this->pending[$key]);
            }
        }
    }

    private function claimWriteTarget(string $operation, string $path, array $params): ?string
    {
        // A collection URL alone cannot identify which record a create targets.
        $key = match ($operation) {
            'payroll.items.create', 'orderItems.create' => $operation.'/'.$params['order_id'],
            'orders.deliver', 'orderItems.update', 'orderItems.delete',
            'payroll.items.update', 'payroll.items.delete' => $path,
            default => null,
        };
        if (null === $key) {
            return null;
        }
        if (isset($this->pending[$key])) {
            throw new AryeoException('A write to this target is already in progress.');
        }
        $this->pending[$key] = true;
        return $key;
    }

    private function verifyOrder(string $operation, array $params): void
    {
        $orderId = 'orders.deliver' === $operation ? $params['orderId'] : $params['order_id'];
        if (!self::isUuid($orderId)) {
            throw new \InvalidArgumentException('The order ID must be a UUID.');
        }
        $order = $this->readTarget('orders.get', 'orderId', $orderId);
        $number = $order['number'] ?? null;
        $valid = \is_int($number) || \is_string($number);
        if (!$valid || (string) $number !== $params['confirm']) {
            throw new ConfirmationRequiredException($operation, 'number');
        }
        if ('payroll.items.create' !== $operation) {
            return;
        }
        $member = $this->readTarget('companyTeamMembers.get', 'memberId', $params['company_team_member_id']);
        PayrollValidation::verifyCompanies($order, $member);
    }

    private function readTarget(string $operation, string $field, string $id): array
    {
        $result = $this->call($operation, [$field => $id])->data;
        $failed = array_key_exists('status', $result) && 'success' !== $result['status'];
        if ($failed || ($result['data']['id'] ?? null) !== $id) {
            throw new ConfirmationRequiredException($operation, 'id');
        }
        return $result['data'];
    }

    /** @param array<string, mixed> $params */
    private static function validateOperationParams(string $operationId, array $params): void
    {
        if ('scheduling.itemGroupings.list' !== $operationId) {
            return;
        }
        $itemId = $params['item_ids'] ?? null;
        if (!self::isUuid($itemId)) {
            throw new \InvalidArgumentException('item_ids must be one UUID string');
        }
    }

    private static function confirmWrite(string $operation, array $descriptor, array $params): void
    {
        $confirmation = $params['confirm'] ?? null;
        if (!\is_string($confirmation) || '' === trim($confirmation)) {
            throw new ConfirmationRequiredException($operation, $descriptor['confirmField'] ?? 'identifier');
        }
        if (str_starts_with($operation, 'orderItems.')) {
            self::validateOrderItemWrite($operation, $descriptor, $params);
        }
        if (str_starts_with($operation, 'payroll.items.')) {
            self::validatePayrollItemWrite($operation, $params);
        }
    }

    private static function isUuid(mixed $value): bool
    {
        return \is_string($value)
            && 1 === preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iD', $value);
    }

    private static function confirmTargetUuid(string $operationId, string $target, array $params): void
    {
        if (!self::isUuid($params[$target] ?? null)) {
            throw new \InvalidArgumentException($target.' must be one UUID string.');
        }
        if ($params['confirm'] !== $params[$target]) {
            throw new ConfirmationRequiredException($operationId, $target);
        }
    }

    private static function validateOrderItemWrite(string $operationId, array $descriptor, array $params): void
    {
        $target = $descriptor['confirmField'];
        self::confirmTargetUuid($operationId, $target, $params);
        $rules = $descriptor['bodyRules'] ?? [];
        $unknown = array_diff_key($params, $rules, [$target => true, 'confirm' => true]);
        if ([] !== $unknown) {
            throw new \InvalidArgumentException('Unsupported order item field: '.array_key_first($unknown));
        }
        $body = array_intersect_key($params, $rules);
        if ([] === $body && ($descriptor['requireBody'] ?? false)) {
            throw new \InvalidArgumentException('Supply at least one order item field to update.');
        }
        foreach ($rules as $field => $rule) {
            self::validateOrderItemField($field, $rule, $body);
        }
        if (isset($descriptor['bodyAlternatives'])) {
            self::validateItemAlternatives($descriptor['bodyAlternatives'], $body);
        }
    }

    private static function validateOrderItemField(string $field, array $rule, array $body): void
    {
        if (!array_key_exists($field, $body)) {
            if ($rule['required'] ?? false) {
                throw new \InvalidArgumentException($field.' is required.');
            }
            return;
        }
        $value = $body[$field];
        if (null === $value && ($rule['nullable'] ?? false)) {
            return;
        }
        if (!self::validFieldValue($rule, $value)) {
            throw new \InvalidArgumentException('Invalid order item field: '.$field);
        }
    }

    private static function validFieldValue(array $rule, mixed $value): bool
    {
        return match ($rule['type']) {
            'uuid' => self::isUuid($value),
            'integer', 'money' => \is_int($value) && $value >= $rule['min'] && $value <= ($rule['max'] ?? PHP_INT_MAX),
            'string' => \is_string($value) && mb_strlen($value, 'UTF-8') <= ($rule['maxLength'] ?? PHP_INT_MAX),
            default => false,
        };
    }

    private static function validateItemAlternatives(array $alternatives, array $body): void
    {
        $supplied = array_keys(array_filter($body, static fn ($v) => null !== $v && (!\is_string($v) || '' !== trim($v))));
        foreach ($alternatives as $alternative) {
            if ([] === array_diff($alternative, $supplied)) {
                return;
            }
        }
        throw new \InvalidArgumentException('Supply a product variant or a custom title, subtitle, description and unit price.');
    }

    /** @param array<string, mixed> $params */
    private static function validatePayrollItemWrite(string $operationId, array $params): void
    {
        if ('payroll.items.create' !== $operationId) {
            self::confirmTargetUuid($operationId, 'payRunItemId', $params);
        }
        if ('payroll.items.delete' === $operationId) {
            return;
        }
        foreach (['order_id', 'company_team_member_id'] as $field) {
            if (!self::isUuid($params[$field] ?? null)) {
                throw new \InvalidArgumentException($field.' must be one UUID string.');
            }
        }
        PayrollValidation::check($params);
    }

    /**
     * Walk pages applying the filters the API will not, and say exactly what
     * was covered. Returning an unfiltered page as though it were filtered is
     * the failure this SDK exists to prevent.
     *
     * @param array<string, mixed>  $descriptor
     * @param array<string, string> $query
     * @param array<string, mixed>  $clientSide
     */
    private function scan(
        string $operationId,
        array $descriptor,
        string $path,
        array $query,
        array $clientSide,
    ): Result {
        $perPage = $descriptor['perPageMax'] ?? Operations::PER_PAGE_MAX;
        $scan = new FilteredScan($clientSide);
        $page = 0;
        while ($page < $this->scanMaxPages) {
            ++$page;
            $paging = ['page' => (string) $page, 'per_page' => (string) $perPage];
            if (!$scan->accept($this->read($path, $paging + $query, false), $page)) {
                break;
            }
        }
        return $scan->result($operationId, $page, $this->scanMaxPages * $perPage);
    }

    /**
     * @param array<string, mixed> $params
     *
     * @return array{0: string, 1: list<string>}
     */
    private function buildPath(string $template, array $params): array
    {
        $used = [];
        $path = preg_replace_callback('/\{(\w+)\}/', static function (array $m) use ($params, &$used): string {
            $key = $m[1];
            if (!isset($params[$key]) || '' === $params[$key]) {
                throw new \InvalidArgumentException(sprintf('Missing path parameter %s.', $key));
            }
            $used[] = $key;

            return rawurlencode((string) $params[$key]);
        }, $template);

        return [(string) $path, $used];
    }

    /**
     * @param array<string, mixed> $descriptor
     * @param array<string, mixed> $params
     *
     * @return array{0: array<string, string>, 1: array<string, mixed>}
     */
    private function buildQuery(string $operationId, array $descriptor, array $params): array
    {
        $query = [];
        $clientSide = [];
        $filters = $descriptor['filters'] ?? [];

        foreach ($params as $name => $value) {
            if (null === $value || \in_array($name, ['include', 'sort', 'page', 'perPage', 'confirm'], true)) {
                continue;
            }

            if (isset($filters[$name])) {
                $filter = $filters[$name];
                if ('ignored' === $filter['state'] && 'client-side' === ($filter['strategy'] ?? null)) {
                    $clientSide[$name] = $value;
                    continue;
                }
                if (\in_array($filter['state'], ['rejected', 'ignored'], true)) {
                    throw new IgnoredFilterException($operationId, $name, $filter['useInstead'] ?? null);
                }
                if (isset($filter['wire'])) {
                    $query += self::filterQuery($filter['wire'], $value);
                }
                continue;
            }

            if (\in_array($name, $descriptor['params'] ?? [], true)) {
                $query[$name] = (string) $value;
            } elseif ('GET' === $descriptor['method']) {
                throw new IgnoredFilterException($operationId, (string) $name);
            }
        }

        return [$query + self::queryOptions($params, $descriptor), $clientSide];
    }

    private static function filterQuery(string $wire, mixed $value): array
    {
        if (!\is_array($value)) {
            return [$wire => self::filterValue($value)];
        }
        $query = [];
        foreach (array_values($value) as $i => $item) {
            $query[sprintf('%s[%d]', $wire, $i)] = self::filterValue($item);
        }
        return $query;
    }

    private static function queryOptions(array $params, array $descriptor): array
    {
        $query = [];
        if (\is_array($params['include'] ?? null) && [] !== $params['include']) {
            $query['include'] = implode(',', $params['include']);
        }
        if (\is_string($params['sort'] ?? null)) {
            $query['sort'] = $params['sort'];
        }
        if (\is_int($params['page'] ?? null)) {
            $query['page'] = (string) $params['page'];
        }
        if (\is_int($params['perPage'] ?? null)) {
            // Asking for more is accepted and silently capped upstream, so
            // promising a larger page would be a lie the API tells quietly.
            $max = $descriptor['perPageMax'] ?? Operations::PER_PAGE_MAX;
            $query['per_page'] = (string) min($params['perPage'], $max);
        }

        return $query;
    }

    /**
     * Lowercase an enum value, but never a date or timestamp. Lowercasing
     * 2026-08-10T00:00:00Z produces a corrupted window rather than an error.
     */
    private static function filterValue(mixed $value): string
    {
        if (!\is_string($value)) {
            return \is_bool($value) ? ($value ? 'true' : 'false') : (string) $value;
        }

        return preg_match('/^\d{4}-\d{2}-\d{2}([T ]|$)/', $value) ? $value : mb_strtolower($value);
    }

    private static function requestBody(array $descriptor, array $params, bool $preserveNull): ?array
    {
        if ('GET' === $descriptor['method'] || !isset($descriptor['body'])) {
            return null;
        }
        $body = [];
        foreach ($descriptor['body'] as $field) {
            if (array_key_exists($field, $params)) {
                $body[$field] = $params[$field];
            }
        }
        return $preserveNull ? $body : array_filter($body, static fn ($value) => null !== $value);
    }

    /** @param array<string, string> $query */
    private function read(string $path, array $query, bool $expectExisting): array
    {
        $url = $this->baseUrl.$path.([] !== $query ? '?'.http_build_query($query) : '');
        for ($attempt = 1; $attempt <= $this->maxAttempts; ++$attempt) {
            $result = $this->send('GET', $url, null);
            $status = $result['status'];
            $responseBody = $result['body'];

            if ($status >= 200 && $status < 300) {
                if ('' === $responseBody) {
                    return [];
                }

                return json_decode($responseBody, true, 512, \JSON_THROW_ON_ERROR);
            }

            if (404 === $status && $expectExisting) {
                throw new DeletedUpstreamException($path);
            }

            $exception = new HttpException($status, $responseBody, $path, self::fieldErrors($responseBody));

            if (!$exception->isRetryable() || $attempt === $this->maxAttempts) {
                throw $exception;
            }

            usleep(min($this->baseDelayMs * 2 ** ($attempt - 1), $this->maxDelayMs) * 1000);
        }

        throw new AryeoException('Request failed with no response.');
    }

    private static function writeResult(array $response, string $path, ?array $sent, string $operation, ?string $orderId): array
    {
        ['status' => $status, 'body' => $body] = $response;
        if ($status < 200 || $status >= 300) {
            throw HttpException::forItemWriteFailure($status, $path, $body, self::fieldErrors($body));
        }
        $emptyAllowed = match ($operation) {
            'payroll.items.create' => false,
            'orders.deliver' => 204 === $status,
            default => true,
        };
        if ('' === $body && $emptyAllowed) {
            return [];
        }
        $decoded = json_decode($body, true);
        if (!\is_array($decoded)) {
            throw HttpException::forItemWriteFailure($status, $path);
        }
        $data = $decoded['data'] ?? null;
        $valid = match ($operation) {
            'payroll.items.create' => self::createdPayrollItemMatches($sent, $data),
            'orders.deliver' => WriteAcknowledgement::deliveryMatches($orderId, $data),
            default => null,
        };
        if (null === $valid) {
            return $decoded;
        }
        if (!$valid || 'success' !== ($decoded['status'] ?? null)) {
            throw HttpException::forItemWriteFailure($status, $path);
        }
        return $decoded;
    }

    private static function createdPayrollItemMatches(array $sent, mixed $data): bool
    {
        if (!self::isUuid($data['id'] ?? null)) {
            return false;
        }
        if (array_key_exists('amount', $data) && $sent['amount'] !== $data['amount']) {
            return false;
        }
        return WriteAcknowledgement::matchesLinks($sent, $data);
    }

    private function sendWrite(string $method, string $url, ?string $payload, string $path): array
    {
        try {
            return $this->send($method, $url, $payload);
        } catch (HttpException $error) {
            if ($error->outcomeUnknown) {
                throw $error;
            }
            throw HttpException::forItemWriteFailure($error->status, $path, $error->body, $error->fields);
        } catch (CurlTransportException $error) {
            throw HttpException::forItemWriteFailure($error->status, $path);
        } catch (\Exception) {
            throw HttpException::forItemWriteFailure(0, $path);
        }
    }

    /** @param array{status:int, body:string} $response */
    private static function confirmedItemResult(array $response, string $method, string $path, string $targetId, ?array $sent): array
    {
        ['status' => $status, 'body' => $body] = $response;
        $expectedStatus = ['DELETE' => 204, 'PUT' => 200, 'POST' => 201][$method] ?? null;
        if ($expectedStatus !== $status) {
            throw HttpException::forItemWriteFailure($status, $path, $body, self::fieldErrors($body));
        }
        if ('DELETE' === $method && '' === $body) {
            return [];
        }
        $decoded = json_decode($body, true);
        $id = $decoded['data']['id'] ?? null;
        $validId = match ($method) {
            'POST' => self::isUuid($id),
            'PUT' => $targetId === $id,
            default => false,
        };
        if (!$validId || 'success' !== ($decoded['status'] ?? null)) {
            throw HttpException::forItemWriteFailure($status, $path, $body, self::fieldErrors($body));
        }
        if (!WriteAcknowledgement::matchesItemWrite($path, $sent, $decoded['data'])) {
            throw HttpException::forItemWriteFailure($status, $path, $body);
        }
        return $decoded;
    }

    /** @return array{status: int, body: string} */
    private function send(string $method, string $url, ?string $payload): array
    {
        $headers = ['Authorization' => 'Bearer '.$this->apiKey, 'Accept' => 'application/json'];
        if (null !== $payload) {
            $headers['Content-Type'] = 'application/json';
        }
        if (null !== $this->sender) {
            return ($this->sender)($method, $url, $headers, $payload);
        }

        $handle = curl_init($url);
        if (false === $handle) {
            throw new AryeoException('Could not initialise an HTTP request.');
        }

        $flat = [];
        foreach ($headers as $key => $value) {
            $flat[] = $key.': '.$value;
        }

        $options = [
            \CURLOPT_RETURNTRANSFER => true,
            \CURLOPT_TIMEOUT => $this->timeoutSeconds,
            \CURLOPT_CUSTOMREQUEST => $method,
            \CURLOPT_HTTPHEADER => $flat,
        ];
        if (null !== $payload) {
            $options[\CURLOPT_POSTFIELDS] = $payload;
        }
        curl_setopt_array($handle, $options);

        $raw = curl_exec($handle);
        $status = (int) curl_getinfo($handle, \CURLINFO_RESPONSE_CODE);
        $errno = curl_errno($handle);
        curl_close($handle);

        if (false === $raw) {
            // Deliberately no request detail in the message: it would carry
            // the Authorization header.
            throw new CurlTransportException($status, \in_array($errno, self::RETRYABLE_CURL, true)
                ? 'Aryeo transport failure, retryable.'
                : 'Aryeo transport failure.');
        }

        return ['status' => $status, 'body' => (string) $raw];
    }

    /**
     * Aryeo puts validation detail under `data` as {field: [message]}, with no
     * top-level message. Without pulling it out, every 422 reads as an
     * unexplained "unprocessable entity".
     *
     * @return array<string, list<string>>
     */
    private static function fieldErrors(string $body): array
    {
        try {
            $parsed = json_decode($body, true, 512, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return [];
        }

        if (!\is_array($parsed) || !isset($parsed['data']) || !\is_array($parsed['data'])) {
            return [];
        }

        $out = [];
        foreach ($parsed['data'] as $field => $messages) {
            if (!\is_string($field)) {
                continue;
            }
            $list = array_values(array_filter(
                \is_array($messages) ? $messages : [$messages],
                static fn ($m) => \is_string($m),
            ));
            if ([] !== $list) {
                $out[$field] = $list;
            }
        }

        return $out;
    }
}

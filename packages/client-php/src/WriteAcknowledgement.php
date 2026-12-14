<?php

declare(strict_types=1);

namespace Envesko\Aryeo;

/** @internal Compare returned values with the request, including any expanded relationships. */
final class WriteAcknowledgement
{
    public static function deliveryMatches(string $orderId, mixed $data): bool
    {
        if (null === $data) {
            return true;
        }
        if (!\is_array($data)) {
            return false;
        }
        if ([] !== $data && array_is_list($data)) {
            return false;
        }
        if (array_key_exists('id', $data) && $orderId !== $data['id']) {
            return false;
        }
        return self::matchesLinks(['order_id' => $orderId], $data);
    }

    public static function matchesItemWrite(string $path, array $sent, array $received): bool
    {
        if (!self::matchesLinks($sent, $received)) {
            return false;
        }
        $expected = array_intersect_key($sent, array_flip(['amount', 'quantity', 'unit_price_amount']));
        if (str_starts_with($path, '/order-items')) {
            // Some item representations omit optional fields. Compare them when returned.
            $optional = array_flip(['title', 'subtitle', 'description', 'duration']);
            $expected += array_intersect_key($sent, $received, $optional);
        }
        foreach ($expected as $field => $value) {
            if ($value !== ($received[$field] ?? null)) {
                return false;
            }
        }
        return true;
    }

    public static function matchesLinks(array $sent, array $received): bool
    {
        foreach ($sent as $field => $value) {
            if (!str_ends_with($field, '_id')) {
                continue;
            }
            if (array_key_exists($field, $received) && $received[$field] !== $value) {
                return false;
            }
            $relation = substr($field, 0, -3);
            if (array_key_exists($relation, $received) && !self::matchesRelation($received[$relation], $value)) {
                return false;
            }
        }
        return true;
    }

    private static function matchesRelation(mixed $link, mixed $expected): bool
    {
        if (null === $link) {
            return null === $expected;
        }
        return \is_array($link) && array_key_exists('id', $link) && $link['id'] === $expected;
    }
}

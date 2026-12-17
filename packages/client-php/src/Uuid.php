<?php

declare(strict_types=1);

namespace Envesko\Aryeo;

/** @internal UUID syntax used by the client. */
final class Uuid
{
    public static function isValid(mixed $value): bool
    {
        return \is_string($value)
            && 1 === preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iD', $value);
    }
}

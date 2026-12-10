<?php

declare(strict_types=0);

use Envesko\Aryeo\Result;

// PHP chooses scalar coercion at the call site. Exercise a default-mode caller.
return static function (callable $write, array $args): Result {
    return $write(...$args);
};

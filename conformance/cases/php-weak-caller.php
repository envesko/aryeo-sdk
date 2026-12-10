<?php

declare(strict_types=0);

use Envesko\Aryeo\Client;
use Envesko\Aryeo\Result;

// PHP chooses scalar coercion at the call site. Exercise a default-mode caller.
return static function (Client $client, array $args): Result {
    return $client->payroll()->itemsUpdate(...$args);
};

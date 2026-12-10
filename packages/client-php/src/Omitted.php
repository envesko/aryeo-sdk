<?php

declare(strict_types=1);

namespace Envesko\Aryeo;

/** @internal Distinguishes an omitted named argument from an explicit JSON null. */
enum Omitted
{
    case Value;
}

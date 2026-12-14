<?php

declare(strict_types=1);

namespace Envesko\Aryeo;

/** @internal Coverage counts every row, including records excluded by the local filters. */
final class ScanCoverage
{
    public int $scanned = 0;
    public bool $complete = false;
    private ?int $total = null;
    private ?int $lastPage = null;

    public function accepts(array $meta, int $page): bool
    {
        if (array_key_exists('current_page', $meta) && $meta['current_page'] !== $page) {
            return false;
        }
        return null === $this->lastPage || $this->lastPage === ($meta['last_page'] ?? null);
    }

    /** Whether the provider identified another page worth reading. */
    public function advance(array $meta, int $page, int $count): bool
    {
        $this->scanned += $count;
        if (array_key_exists('total', $meta) && !$this->recordTotal($meta['total'])) {
            return false;
        }
        if (!array_key_exists('last_page', $meta)) {
            $this->complete = $this->total === $this->scanned;
            return false;
        }
        return $this->advanceToLastPage($meta['last_page'], $page, $count);
    }

    private function recordTotal(mixed $total): bool
    {
        if (!\is_int($total) || $total < 0) {
            return false;
        }
        $this->total ??= $total;
        return $this->total === $total;
    }

    private function advanceToLastPage(mixed $last, int $page, int $count): bool
    {
        if (!\is_int($last)) {
            return false;
        }
        $this->lastPage = $last;
        if ($last === $page) {
            $this->complete = null === $this->total || $this->total === $this->scanned;
        }
        return $count > 0 && $last > $page;
    }
}

<?php

declare(strict_types=1);

namespace Envesko\Aryeo;

/** @internal One bounded scan. Repeated rows or missing links make absence inconclusive. */
final class FilteredScan
{
    private array $matched = [];
    private array $seen = [];
    private bool $uncertain = false;
    private readonly ScanCoverage $coverage;

    public function __construct(private readonly array $filters)
    {
        $this->coverage = new ScanCoverage();
    }

    /** Return true only when the response identifies a further page. */
    public function accept(array $response, int $page): bool
    {
        $rows = $response['data'] ?? null;
        $meta = $response['meta'] ?? [];
        if (!\is_array($rows) || !array_is_list($rows)) {
            return false;
        }
        if (array_key_exists('status', $response) && 'success' !== $response['status']) {
            return false;
        }
        if (!\is_array($meta) || !$this->coverage->accepts($meta, $page)) {
            return false;
        }
        array_push($this->matched, ...array_filter($rows, $this->matches(...)));
        return $this->coverage->advance($meta, $page, \count($rows));
    }

    private function matches(mixed $row): bool
    {
        if (!\is_array($row)) {
            $this->uncertain = true;
            return false;
        }
        if ($this->repeated($row['id'] ?? null)) {
            return false;
        }
        foreach ($this->filters as $name => $expected) {
            $actual = $this->field($row, $name);
            if (\is_string($actual) && \is_string($expected)) {
                $actual = mb_strtolower($actual);
                $expected = mb_strtolower($expected);
            }
            if ($actual !== $expected) {
                return false;
            }
        }
        return true;
    }

    private function repeated(mixed $id): bool
    {
        if (!\is_string($id) || '' === $id) {
            $this->uncertain = true;
            return false;
        }
        // Compare UUIDs by value, retaining the provider's spelling on the row.
        $key = Uuid::isValid($id) ? strtolower($id) : $id;
        if (isset($this->seen[$key])) {
            $this->uncertain = true;
            return true;
        }
        $this->seen[$key] = true;
        return false;
    }

    private function field(array $row, string $name): mixed
    {
        $key = strtolower((string) preg_replace('/([A-Z])/', '_$1', $name));
        if (str_ends_with($key, '_id')) {
            $relation = substr($key, 0, -3);
            if (array_key_exists($relation, $row)) {
                $nested = $row[$relation]['id'] ?? null;
                if (null !== $row[$relation] && null === $nested) {
                    $this->uncertain = true;
                }
                if (array_key_exists($key, $row) && $row[$key] !== $nested) {
                    $this->uncertain = true;
                    return null;
                }
                return $nested;
            }
        }
        if (!array_key_exists($key, $row)) {
            $this->uncertain = true;
            return null;
        }
        return $row[$key];
    }

    public function result(string $operation, int $pages, int $limit): Result
    {
        $truncated = !$this->coverage->complete || $this->uncertain;
        $names = array_keys($this->filters);
        return new Result($this->matched, [
            'serverSideFiltered' => false,
            'appliedInClient' => $names,
            'recordsScanned' => $this->coverage->scanned,
            'recordsMatched' => \count($this->matched),
            'pagesScanned' => $pages,
            'scanLimit' => $limit,
            'truncated' => $truncated,
            'note' => sprintf('Aryeo does not filter %s by %s, so the client applied a bounded scan.', $operation, implode(', ', $names))
                .($truncated ? ' The scan could not verify full coverage, so this result is INCOMPLETE.' : ''),
        ]);
    }
}

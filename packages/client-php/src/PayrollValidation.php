<?php

declare(strict_types=1);

namespace Envesko\Aryeo;

/** @internal Shared checks for payroll creation and updates. */
final class PayrollValidation
{
    public static function verifyCompanies(array $order, array $member): void
    {
        $ids = array_merge(self::companies($order), self::companies($member));
        if (\count(array_unique($ids)) > 1) {
            throw new ConfirmationRequiredException('payroll.items.create', 'company_team_member_id');
        }
    }

    private static function companies(array $record): array
    {
        $ids = [];
        if (array_key_exists('company_id', $record)) {
            $ids[] = $record['company_id'];
        }
        if (array_key_exists('company', $record)) {
            $ids[] = $record['company']['id'] ?? null;
        }
        foreach ($ids as $id) {
            if (!\is_string($id) || '' === trim($id)) {
                throw new ConfirmationRequiredException('payroll.items.create', 'company_team_member_id');
            }
        }
        return $ids;
    }

    public static function check(array $params): void
    {
        // Preserve the exact integer cents sent by both JSON clients.
        $amount = $params['amount'] ?? null;
        if (!\is_int($amount) || abs($amount) > 9_007_199_254_740_991) {
            throw new \InvalidArgumentException('amount must be an integer in cents.');
        }
        if (!self::validDate($params['submitted_date'] ?? null)) {
            throw new \InvalidArgumentException('submitted_date must use YYYY-MM-DD.');
        }
        self::validateText($params);
    }

    private static function validateText(array $params): void
    {
        if (!\is_string($params['title'] ?? null) || '' === trim($params['title'])) {
            throw new \InvalidArgumentException('title must be a nonempty string.');
        }
        if (isset($params['note']) && !\is_string($params['note'])) {
            throw new \InvalidArgumentException('note must be a string.');
        }
    }

    private static function validDate(mixed $value): bool
    {
        if (!\is_string($value) || !preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $value, $date)) {
            return false;
        }
        return checkdate((int) $date[2], (int) $date[3], (int) $date[1]);
    }
}

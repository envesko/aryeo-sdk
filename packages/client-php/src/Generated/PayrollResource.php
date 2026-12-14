<?php

declare(strict_types=1);

// Generated from manifest/generations/*.json. Do not edit.
// Run: npm run generate

namespace Envesko\Aryeo\Generated;

use Envesko\Aryeo\Core;

final class PayrollResource
{
    public function __construct(private readonly Core $core)
    {
    }

    /**
     * Records a pay run item against an order and a team member.
     *
     * Aryeo renders neither newlines nor HTML in the title, so multi-line narrative has to use a visual separator.
     *
     * @param int $amount Amount in integer cents.
     */
    public function itemsCreate(string $title, mixed $amount, string $submitted_date, string $company_team_member_id, string $order_id, string $confirm, ?string $note = null): \Envesko\Aryeo\Result
    {
        return $this->core->call('payroll.items.create', array_filter([
            'title' => $title,
            'amount' => $amount,
            'submitted_date' => $submitted_date,
            'company_team_member_id' => $company_team_member_id,
            'order_id' => $order_id,
            'confirm' => $confirm,
            'note' => $note,
        ], static fn ($value) => $value !== null));
    }

    /**
     * Remove an outstanding contractor pay-run item. Aryeo returns HTTP 204 with an empty body.
     */
    public function itemsDelete(string $payRunItemId, string $confirm): \Envesko\Aryeo\Result
    {
        return $this->core->call('payroll.items.delete', array_filter([
            'payRunItemId' => $payRunItemId,
            'confirm' => $confirm,
        ], static fn ($value) => $value !== null));
    }

    /**
     * Pay run items. Amounts are in minor units.
     *
     * The default record carries no order or team member. Ask for the includes.
     *
     * pay_run is an accepted include but came back empty on every account checked.
     *
     * With Contractor Payroll enabled in a dev account, PUT /payroll/pay-run-items/{id} returned 200 with the same ID when the original title, submitted_date, order_id and company_team_member_id were sent with the new amount in cents. DELETE returned 204 with an empty body. An amount-only PATCH returned 401. Verified on one outstanding item via the order-filtered list (2026-12-10-payroll.json).
     *
     * orderId is accepted by the API and ignored, returning everything, so it is not offered here. Use orderIds.
     *
     * companyTeamMemberId is accepted by the API and ignored, returning everything, so it is not offered here. Use companyTeamMemberIds.
     *
     * userIds is accepted by the API and ignored, returning everything, so it is not offered here.
     *
     * createdAtGte is accepted by the API and ignored, returning everything, so it is not offered here. Use submittedDateGte.
     *
     * search is accepted by the API and ignored, returning everything, so it is not offered here.
     */
    public function itemsList(?array $orderIds = null, ?array $companyTeamMemberIds = null, ?string $submittedDateGte = null, ?string $submittedDateLte = null, ?array $include = null, ?string $sort = null, ?int $page = null, ?int $perPage = null): \Envesko\Aryeo\Result
    {
        return $this->core->call('payroll.items.list', array_filter([
            'orderIds' => $orderIds,
            'companyTeamMemberIds' => $companyTeamMemberIds,
            'submittedDateGte' => $submittedDateGte,
            'submittedDateLte' => $submittedDateLte,
            'include' => $include,
            'sort' => $sort,
            'page' => $page,
            'perPage' => $perPage,
        ], static fn ($value) => $value !== null));
    }

    /**
     * Update an outstanding contractor pay-run item in place. To change its amount, copy the title, submitted date, order ID and team member ID from the existing item.
     *
     * PUT sends an absolute amount without a version precondition. Coordinate writers for the same item and read its current fields before calculating an update.
     *
     * @param int $amount Amount in integer cents.
     */
    public function itemsUpdate(string $payRunItemId, string $title, mixed $amount, string $submitted_date, string $order_id, string $company_team_member_id, string $confirm): \Envesko\Aryeo\Result
    {
        return $this->core->call('payroll.items.update', array_filter([
            'payRunItemId' => $payRunItemId,
            'title' => $title,
            'amount' => $amount,
            'submitted_date' => $submitted_date,
            'order_id' => $order_id,
            'company_team_member_id' => $company_team_member_id,
            'confirm' => $confirm,
        ], static fn ($value) => $value !== null));
    }
}

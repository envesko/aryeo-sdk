<?php

declare(strict_types=1);

// Generated from manifest/generations/*.json. Do not edit.
// Run: npm run generate

namespace Envesko\Aryeo\Generated;

use Envesko\Aryeo\Core;
use Envesko\Aryeo\Omitted;

final class OrderItemsResource
{
    public function __construct(private readonly Core $core)
    {
    }

    /**
     * Add a catalogue variant or custom line item to an existing order.
     *
     * For a custom item, supply title, subtitle, description and unit_price_amount. For a catalogue item, supply product_variant_id.
     *
     * @param int $unit_price_amount
     *
     * @param int $quantity
     *
     * @param int|null $duration
     */
    public function create(string $order_id, string $confirm, string|Omitted $product_variant_id = Omitted::Value, string|Omitted $title = Omitted::Value, string|Omitted $subtitle = Omitted::Value, string|Omitted $description = Omitted::Value, mixed $unit_price_amount = Omitted::Value, mixed $quantity = Omitted::Value, mixed $duration = Omitted::Value, string|Omitted $appointment_id = Omitted::Value, string|Omitted $assigned_company_team_member_id = Omitted::Value): \Envesko\Aryeo\Result
    {
        return $this->core->call('orderItems.create', array_filter([
            'order_id' => $order_id,
            'confirm' => $confirm,
            'product_variant_id' => $product_variant_id,
            'title' => $title,
            'subtitle' => $subtitle,
            'description' => $description,
            'unit_price_amount' => $unit_price_amount,
            'quantity' => $quantity,
            'duration' => $duration,
            'appointment_id' => $appointment_id,
            'assigned_company_team_member_id' => $assigned_company_team_member_id,
        ], static fn ($value) => $value !== Omitted::Value));
    }

    /**
     * Remove the selected line item from its order.
     */
    public function delete(string $orderItemId, string $confirm): \Envesko\Aryeo\Result
    {
        return $this->core->call('orderItems.delete', array_filter([
            'orderItemId' => $orderItemId,
            'confirm' => $confirm,
        ], static fn ($value) => $value !== null));
    }

    /**
     * A single line item, and the only route that exposes the catalogue product behind it.
     *
     * product_variant.duration is the configured shoot length for that line, which is what appointment length should be derived from.
     *
     * This is also the only reliable way to reach the tasks attached to an order.
     */
    public function get(string $orderItemId, ?array $include = null): \Envesko\Aryeo\Result
    {
        return $this->core->call('orderItems.get', array_filter([
            'orderItemId' => $orderItemId,
            'include' => $include,
        ], static fn ($value) => $value !== null));
    }

    /**
     * Edit the selected order line item in place. Send only the fields to change.
     *
     * Quantity sets the absolute count. Concurrent quantity updates can overwrite each other.
     *
     * Setting subtitle and description both to empty strings returned HTTP 422 on a custom item in development.
     *
     * @param int $unit_price_amount
     *
     * @param int $quantity
     *
     * @param int|null $duration
     */
    public function update(string $orderItemId, string $confirm, string|Omitted $product_variant_id = Omitted::Value, string|Omitted $title = Omitted::Value, string|Omitted $subtitle = Omitted::Value, string|Omitted $description = Omitted::Value, mixed $unit_price_amount = Omitted::Value, mixed $quantity = Omitted::Value, mixed $duration = Omitted::Value, string|Omitted|null $appointment_id = Omitted::Value, string|Omitted|null $assigned_company_team_member_id = Omitted::Value): \Envesko\Aryeo\Result
    {
        return $this->core->call('orderItems.update', array_filter([
            'orderItemId' => $orderItemId,
            'confirm' => $confirm,
            'product_variant_id' => $product_variant_id,
            'title' => $title,
            'subtitle' => $subtitle,
            'description' => $description,
            'unit_price_amount' => $unit_price_amount,
            'quantity' => $quantity,
            'duration' => $duration,
            'appointment_id' => $appointment_id,
            'assigned_company_team_member_id' => $assigned_company_team_member_id,
        ], static fn ($value) => $value !== Omitted::Value));
    }
}

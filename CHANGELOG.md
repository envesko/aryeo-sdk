# Changelog

Release notes for the TypeScript and PHP clients and the self-hosted MCP Worker.
We follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [semantic versioning](https://semver.org/spec/v2.0.0.html).
Support for a new Aryeo API generation is a minor release when the existing client interface stays compatible.

## Unreleased

## [0.4.2] - 2026-12-24

### Fixed

- TypeScript and PHP scans now count a repeated UUID once even when the provider changes its letter case. Both clients keep the first row and mark the scan incomplete.
- If you self-host the MCP Worker, rebuild and redeploy it from the `v0.4.2` source to apply this fix to `orders_list` with `listingId` and `appointments_list` with `status`.

## [0.4.1] - 2026-12-16

### Fixed

- The TypeScript and PHP clients now report redirects after order item writes, payroll item writes and order delivery as uncertain outcomes. If `outcomeUnknown` is true, check the result in Aryeo before resubmitting. Neither client retries these writes automatically.

## [0.4.0] - 2026-12-14

### Changed

- Use Node.js 22.19.0 or newer for the source workspace and Worker deployment. The updated Wrangler CLI requires this minimum.
- Pass the current order number as a string in `confirm` for delivery and payroll creation. Both operations now require order read access. Payroll creation also requires team member read access and rejects conflicting company IDs.
- Submit payroll items for the same order one at a time, even for different contractors. A client rejects a second create while the first is in progress.
- Reject unsupported filters on reads. A client-side scan reports an incomplete result when rows repeat, required relationships are missing or pagination cannot establish coverage.

### Fixed

- Stop PHP from retrying writes. Both clients reject overlapping changes to the same order item or payroll item and flag contradictory write responses for reconciliation.
- Validate payroll links, calendar dates and integer cents before dispatch. Keep provider response text out of normal error messages and MCP tool errors.

## [0.3.0] - 2026-12-10

### Added

- Create, partially update and delete order line items in TypeScript, PHP and MCP. Confirm the parent order ID when adding an item and the item ID when editing or deleting it.
- Add a catalogue item by product variant ID or supply a custom title, subtitle, description and unit price in integer cents.

### Changed

- Building the SDK and Worker from source now requires Node.js 22.12.0 or later.

## [0.2.0] - 2026-12-10

### Added

- Update or delete an outstanding contractor pay-run item in TypeScript, PHP and MCP. Both operations require the item ID as confirmation.
- List scheduling groups for a single order item.
- Configure additional OAuth callback hosts for the MCP Worker. The default list includes ChatGPT.

### Changed

- The TypeScript client retries safe reads only. Both clients flag uncertain payroll updates and deletions so callers can check the order's payroll before retrying.

## [0.1.0] - 2026-08-29

### Added

- Published the first TypeScript and PHP clients and provided a self-hosted MCP Worker with OAuth.
- Generated the clients and 39 callable MCP tools from a shared Aryeo v1 manifest. The manifest documented 42 operations and 44 filters, including unavailable operations and ignored filters.
- Added confirmation checks for writes, a manifest validator, conformance tests and a credential scanner for the scrubbed API evidence.
- Added a security policy, code of conduct, issue and pull request templates, dependency updates and code ownership rules.

[0.4.2]: https://github.com/envesko/aryeo-sdk/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/envesko/aryeo-sdk/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/envesko/aryeo-sdk/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/envesko/aryeo-sdk/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/envesko/aryeo-sdk/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/envesko/aryeo-sdk/tree/v0.1.0

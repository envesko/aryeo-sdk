// Generated from manifest/generations/*.json. Do not edit.
// Run: npm run generate

export type Generation = "v1";

/**
 * Whether a given team member can take this appointment at a given length.
 *
 * Returns a single flag, has_conflicts.
 */
export interface AppointmentsAvailabilityGetParams {
  appointmentId: string;
  assignee_id: string;
  duration: number;
}

/**
 * Cancels an appointment somebody is expecting.
 *
 * Read can_cancel and the lock period flags from appointments.get first.
 */
export interface AppointmentsCancelParams {
  appointmentId: string;
  reason?: string;
  notify_customer?: boolean;
  /** Echo the target's number to confirm. Cancels the appointment in Aryeo. Anybody holding that slot is told it is gone. */
  confirm: string;
}

/**
 * Books an appointment against an existing order.
 *
 * Aryeo stores whatever span it is given and does not derive length from the order's products, so the caller owns the number.
 *
 * The order must already carry an address or the booking is refused.
 */
export interface AppointmentsCreateParams {
  order_id: string;
  start_at: string;
  end_at: string;
  notify_customer?: boolean;
  /** Echo the target's number to confirm. Creates a real appointment. The customer is notified unless notify_customer is false. */
  confirm: string;
}

/**
 * One appointment, including whether it can still be cancelled or moved.
 *
 * Carries can_cancel, can_reschedule and the lock period flags. Read them before attempting either mutation.
 */
export interface AppointmentsGetParams {
  appointmentId: string;
}

export type AppointmentsListInclude = "order" | "order.address" | "order.customer" | "order.customerGroup" | "order.customerTeamMembership" | "order.listing" | "order.items" | "order.items.appointment" | "order.tags" | "owner" | "users" | "items" | "company" | "companyTeamMembers" | "companyTeamMembers.user" | "appointment_attendances" | "appointment_attendances.company_team_member";

/**
 * Shoots on the calendar, by date window or search.
 *
 * The date filters are start_at_gte and start_at_lte. The orders spelling appointment_start_at_gte is accepted here and ignored.
 *
 * start_at is stored in UTC. A local calendar day must be converted to instants before filtering or the window lands hours out.
 *
 * The assigned photographer is users or companyTeamMembers. There is no customer, listing or address include; those are under order.
 *
 * @remarks orderId is accepted and ignored, returning everything, so it is not offered here. Use orders.get instead.
 *
 * @remarks tense is rejected with a 422, so it is not offered here.
 */
export interface AppointmentsListParams {
  startAtGte?: string;
  startAtLte?: string;
  search?: string;
  /** Applied by the client; the API does not filter on this. */
  status?: string;
  include?: AppointmentsListInclude[];
  page?: number;
  perPage?: number;
}

/**
 * Moves an appointment to a new start, keeping its length.
 *
 * Takes no duration. To change how long a shoot runs, cancel and rebook.
 *
 * Read can_reschedule and the lock period flags from appointments.get first.
 */
export interface AppointmentsRescheduleParams {
  appointmentId: string;
  start_at: string;
  notify_customer?: boolean;
  /** Echo the target's number to confirm. Moves a real appointment. Anybody holding the old slot is told it has changed. */
  confirm: string;
}

/**
 * The 3D tour link for an appointment, where one exists.
 */
export interface AppointmentsTourLinkGetParams {
  appointmentId: string;
}

/**
 * A team member's calendar events over a window.
 *
 * Calendar events, which is not the same set as shoots. For what somebody is booked on, use orders.list with userIds.
 */
export interface CompanyTeamMembersEventsListParams {
  memberId: string;
  start: string;
  end: string;
}

export type CompanyTeamMembersGetInclude = "company" | "company.feature_flags" | "restrictedCustomers";

/**
 * One member of your company team.
 */
export interface CompanyTeamMembersGetParams {
  memberId: string;
  include?: CompanyTeamMembersGetInclude[];
}

export type CompanyTeamMembersListInclude = "company" | "company.feature_flags" | "restrictedCustomers";

/**
 * Photographers, editors and staff. These ids are what orders.list filters on.
 *
 * There is no company_user include; it is rejected. That data is nested by default.
 */
export interface CompanyTeamMembersListParams {
  include?: CompanyTeamMembersListInclude[];
  page?: number;
  perPage?: number;
}

export type CouponsListInclude = "promotion_codes" | "discountables";

/**
 * Discount coupons defined for the company.
 */
export interface CouponsListParams {
  include?: CouponsListInclude[];
  page?: number;
  perPage?: number;
}

export type CustomerTeamsListInclude = "createdBy" | "memberships" | "membershipsCount" | "pricing_plan" | "adminMembershipsCount" | "tags";

/**
 * Agency and brokerage groupings above individual customers.
 */
export interface CustomerTeamsListParams {
  search?: string;
  include?: CustomerTeamsListInclude[];
  page?: number;
  perPage?: number;
}

export type CustomerUsersListInclude = "active_customer_team_memberships" | "active_customer_team_memberships.user" | "active_customer_team_memberships.customer_team" | "customer_team_memberships" | "customer_team_memberships.user";

/**
 * The individual agents behind customer records, with contact details and account standing.
 */
export interface CustomerUsersListParams {
  include?: CustomerUsersListInclude[];
  page?: number;
  perPage?: number;
}

/**
 * Adds a customer, which in Aryeo means an agent or agency rather than an end consumer.
 *
 * A name field sent here is overwritten; Aryeo sets it from the first and last name.
 *
 * internal_notes is accepted and dropped.
 */
export interface CustomersCreateParams {
  owner_first_name: string;
  owner_last_name: string;
  email: string;
  phone?: string;
  /** Echo the target's email to confirm. Aryeo emails the owner an invitation immediately and also creates a customer team. The record stays inactive until they accept. */
  confirm: string;
}

export type CustomersGetInclude = "users" | "team_members" | "customer_teams" | "customer_team_memberships" | "customer_team_memberships.customer_team" | "custom_field_entries" | "custom_field_entries.custom_field" | "social_profiles" | "billing_address" | "sso_users";

/**
 * One customer by id.
 *
 * Absent from the published API documentation but returns a full record.
 */
export interface CustomersGetParams {
  customerId: string;
  include?: CustomersGetInclude[];
}

export type CustomersListInclude = "users" | "team_members" | "customer_teams" | "customer_team_memberships" | "customer_team_memberships.customer_team" | "custom_field_entries" | "custom_field_entries.custom_field" | "social_profiles" | "billing_address" | "sso_users";

/**
 * Customers, which in Aryeo means agents and agencies rather than end consumers.
 *
 * There is no orders or listings include here.
 */
export interface CustomersListParams {
  search?: string;
  email?: string;
  include?: CustomersListInclude[];
  page?: number;
  perPage?: number;
}

/**
 * Floor plan scan state: results, suggested match, current sync.
 *
 * Read only. Attaching a scan is an Aryeo admin operation; a bearer-authenticated POST is refused.
 */
export interface ListingsCubicasaGetParams {
  listingId: string;
}

/**
 * Structured property details: bedrooms, bathrooms, square feet, year built, lot size.
 *
 * The path says search but it takes no query and returns the same five fields regardless.
 */
export interface ListingsDetailsGetParams {
  listingId: string;
}

export type ListingsGetInclude = "customers" | "customers.owner" | "list_agent" | "co_list_agent" | "images" | "videos" | "floor_plans" | "files" | "interactive_content" | "property_website" | "orders" | "orders.items" | "orders.appointments" | "marketing_materials" | "esoft_order_lines";

/**
 * One listing, with whatever relationships you ask to expand.
 *
 * Media expansions are large. A delivered listing routinely carries thirty or more images, each with several sizes. Ask for one media type at a time.
 */
export interface ListingsGetParams {
  listingId: string;
  include?: ListingsGetInclude[];
}

export type ListingsListInclude = "customers" | "customers.owner" | "list_agent" | "list_agent.social_profiles" | "list_agent.owner" | "co_list_agent" | "co_list_agent.social_profiles" | "co_list_agent.owner" | "images" | "videos" | "floor_plans" | "files" | "interactive_content" | "property_website" | "orders" | "orders.items" | "orders.appointments" | "marketing_materials" | "marketing_materials.exports" | "esoft_order_lines";

/**
 * The property and everything shot for it.
 *
 * An unrecognised status value is ignored rather than rejected and returns the full collection, which reads exactly like an unsupported filter. Probe with a real value.
 *
 * There is no address, agents, group or downloads include. The agent is list_agent.
 */
export interface ListingsListParams {
  search?: string;
  status?: "draft" | "coming_soon" | "for_lease" | "for_sale" | "pending_sale" | "pending_lease" | "for_rent" | "sold" | "leased" | "off_market";
  deliveryStatus?: "delivered" | "undelivered";
  include?: ListingsListInclude[];
  page?: number;
  perPage?: number;
}

/**
 * Property website engagement.
 *
 * Returns camelCase keys under main_listing_stats, unlike the rest of the API.
 */
export interface ListingsStatsGetParams {
  listingId: string;
}

/**
 * Public booking page templates, with their live URLs and settings.
 *
 * Accepts an unknown include with a 200 rather than returning an allowlist, so its expansions cannot be discovered from outside.
 */
export interface OrderFormsListParams {
  page?: number;
  perPage?: number;
}

/**
 * Add a catalogue variant or custom line item to an existing order.
 *
 * For a custom item, supply title, subtitle, description and unit_price_amount. For a catalogue item, supply product_variant_id.
 */
export type OrderItemsCreateParams = {
  order_id: string;
  product_variant_id?: string;
  title?: string;
  subtitle?: string;
  description?: string;
  unit_price_amount?: number;
  quantity?: number;
  duration?: number | null;
  appointment_id?: string;
  assigned_company_team_member_id?: string;
  /** Echo the target's order_id to confirm. Adds a charge to the selected order. */
  confirm: string;
} & (
  { product_variant_id: string } |
  { title: string; subtitle: string; description: string; unit_price_amount: number }
);

/**
 * Remove the selected line item from its order.
 */
export interface OrderItemsDeleteParams {
  orderItemId: string;
  /** Echo the target's orderItemId to confirm. Removes this line item and changes the order total. */
  confirm: string;
}

export type OrderItemsGetInclude = "product" | "product_variant" | "order" | "order.company" | "appointment" | "taxes" | "discount_amounts" | "discount_amounts.discount" | "discount_amounts.discount.coupon" | "tasks" | "tasks.company_team_member" | "tasks.company_team_member.user";

/**
 * A single line item, and the only route that exposes the catalogue product behind it.
 *
 * product_variant.duration is the configured shoot length for that line, which is what appointment length should be derived from.
 *
 * This is also the only reliable way to reach the tasks attached to an order.
 */
export interface OrderItemsGetParams {
  orderItemId: string;
  include?: OrderItemsGetInclude[];
}

/**
 * Edit the selected order line item in place. Send only the fields to change.
 *
 * Quantity sets the absolute count. Concurrent quantity updates can overwrite each other.
 *
 * Setting subtitle and description both to empty strings returned HTTP 422 on a custom item in development.
 */
export type OrderItemsUpdateParams = {
  orderItemId: string;
  product_variant_id?: string;
  title?: string;
  subtitle?: string;
  description?: string;
  unit_price_amount?: number;
  quantity?: number;
  duration?: number | null;
  appointment_id?: string | null;
  assigned_company_team_member_id?: string | null;
  /** Echo the target's orderItemId to confirm. Changes this line item and can change the order total. */
  confirm: string;
} & (
  { product_variant_id: string } |
  { title: string } |
  { subtitle: string } |
  { description: string } |
  { unit_price_amount: number } |
  { quantity: number } |
  { duration: number | null } |
  { appointment_id: string | null } |
  { assigned_company_team_member_id: string | null }
);

/**
 * Publishes the listing and emails the agent.
 */
export interface OrdersDeliverParams {
  orderId: string;
  /** Echo the target's number to confirm. Publishes the Aryeo listing and emails the agent. They see it within seconds and it cannot be recalled. */
  confirm: string;
}

export type OrdersGetInclude = "items" | "tags" | "customer" | "customerGroup" | "listing" | "appointments" | "appointments.users" | "unconfirmed_appointments" | "order_form" | "discounts" | "discounts.coupon" | "payments" | "taxes";

/**
 * One order, with whatever relationships you ask to expand.
 *
 * include=items.product is rejected. Product identity is only on the order item detail route.
 */
export interface OrdersGetParams {
  orderId: string;
  include?: OrdersGetInclude[];
}

export type OrdersListInclude = "items" | "itemsCount" | "itemsExists" | "tags" | "tagsCount" | "tagsExists" | "customer" | "customerGroup" | "listing" | "appointments" | "appointments.users" | "unconfirmed_appointments" | "order_form" | "discounts" | "discounts.coupon" | "payments" | "taxes";

export type OrdersListSort = "appointment_start" | "-appointment_start" | "created_at" | "-created_at";

/**
 * The job record: what was bought, when it is shot, who shoots it.
 *
 * There is no address, agents or group include here. The assigned photographer is appointments.users.
 *
 * Line items come back without any product identity. See orderItems.get.
 */
export interface OrdersListParams {
  search?: string;
  appointmentStartAtGte?: string;
  appointmentStartAtLte?: string;
  createdAtGte?: string;
  createdAtLte?: string;
  appointmentStatus?: "scheduled" | "unscheduled" | "canceled";
  userIds?: string[];
  status?: "open" | "draft" | "canceled" | "confirmed";
  paymentStatus?: "paid" | "unpaid" | "partially_paid";
  fulfillmentStatus?: "fulfilled" | "unfulfilled" | "partially_fulfilled";
  /** Applied by the client; the API does not filter on this. */
  listingId?: string;
  include?: OrdersListInclude[];
  sort?: OrdersListSort;
  page?: number;
  perPage?: number;
}

/**
 * Amount, upfront percentage, currency and tipping configuration.
 */
export interface OrdersPaymentInfoGetParams {
  orderId: string;
}

/**
 * Attaches a tag to an order.
 *
 * Tags drive automation in connected systems, so adding one can have effects beyond Aryeo.
 */
export interface OrdersTagsAddParams {
  orderId: string;
  tag_id: string;
  /** Echo the target's number to confirm. Tagging an order can trigger downstream automation in connected systems. */
  confirm: string;
}

/**
 * Detaches a tag from an order.
 *
 * Removing a tag can equally trigger or suppress downstream automation.
 */
export interface OrdersTagsRemoveParams {
  orderId: string;
  tagId: string;
  /** Echo the target's number to confirm. Removing a tag can equally trigger or suppress downstream automation. */
  confirm: string;
}

/**
 * Records a pay run item against an order and a team member.
 *
 * Aryeo renders neither newlines nor HTML in the title, so multi-line narrative has to use a visual separator.
 */
export interface PayrollItemsCreateParams {
  title: string;
  amount: number;
  submitted_date: string;
  company_team_member_id: string;
  order_id: string;
  note?: string;
  /** Echo the target's number to confirm. Records money owed against a real order and a real person. */
  confirm: string;
}

/**
 * Remove an outstanding contractor pay-run item. Aryeo returns HTTP 204 with an empty body.
 */
export interface PayrollItemsDeleteParams {
  payRunItemId: string;
  /** Echo the target's payRunItemId to confirm. Removes this payout from the contractor's payroll. */
  confirm: string;
}

export type PayrollItemsListInclude = "company_team_member" | "company_team_member.user" | "companyTeamMember" | "companyTeamMember.user" | "created_by_company_team_member" | "created_by_company_team_member.user" | "createdByCompanyTeamMember" | "createdByCompanyTeamMember.user" | "order" | "order.address" | "order.customer" | "owner" | "pay_run";

export type PayrollItemsListSort = "created_at" | "-created_at";

/**
 * Pay run items. Amounts are in minor units.
 *
 * The default record carries no order or team member. Ask for the includes.
 *
 * pay_run is an accepted include but came back empty on every account checked.
 *
 * With Contractor Payroll enabled in a dev account, PUT /payroll/pay-run-items/{id} returned 200 with the same ID when the original title, submitted_date, order_id and company_team_member_id were sent with the new amount in cents. DELETE returned 204 with an empty body. An amount-only PATCH returned 401. Verified on one outstanding item via the order-filtered list (2026-12-10-payroll.json).
 *
 * @remarks orderId is accepted and ignored, returning everything, so it is not offered here. Use orderIds instead.
 *
 * @remarks companyTeamMemberId is accepted and ignored, returning everything, so it is not offered here. Use companyTeamMemberIds instead.
 *
 * @remarks userIds is accepted and ignored, returning everything, so it is not offered here.
 *
 * @remarks createdAtGte is accepted and ignored, returning everything, so it is not offered here. Use submittedDateGte instead.
 *
 * @remarks search is accepted and ignored, returning everything, so it is not offered here.
 *
 * @remarks status is rejected with a 422, so it is not offered here.
 */
export interface PayrollItemsListParams {
  orderIds?: string[];
  companyTeamMemberIds?: string[];
  submittedDateGte?: string;
  submittedDateLte?: string;
  include?: PayrollItemsListInclude[];
  sort?: PayrollItemsListSort;
  page?: number;
  perPage?: number;
}

/**
 * Update an outstanding contractor pay-run item in place. To change its amount, copy the title, submitted date, order ID and team member ID from the existing item.
 *
 * PUT sends an absolute amount without a version precondition. Coordinate writers for the same item and read its current fields before calculating an update.
 */
export interface PayrollItemsUpdateParams {
  payRunItemId: string;
  title: string;
  amount: number;
  submitted_date: string;
  order_id: string;
  company_team_member_id: string;
  /** Echo the target's payRunItemId to confirm. Changes the payout recorded for this contractor and order. */
  confirm: string;
}

/**
 * Categories the product catalogue is organised into.
 */
export interface ProductCategoriesListParams {
  search?: string;
  page?: number;
  perPage?: number;
}

export type ProductsListInclude = "categories" | "order_form_categories" | "order_form_categories.order_form" | "providers";

/**
 * The service catalogue. Variants carry the configured shoot duration.
 *
 * There is no single product route. Use search to locate one.
 *
 * variants is not an include; it is already in the default response.
 */
export interface ProductsListParams {
  search?: string;
  type?: "main" | "addon";
  include?: ProductsListInclude[];
  page?: number;
  perPage?: number;
}

/**
 * Read scheduling groupings for one order item.
 *
 * Product and order-item serviceability fields may be missing; a missing flag is not a match.
 *
 * The response may contain user and team-member information.
 */
export interface SchedulingItemGroupingsListParams {
  item_ids: string;
}

/**
 * Which days have availability across a range. Answers a whole window in one request.
 *
 * Prefer this before available-timeslots: it covers a range in one call, while timeslots takes one day per call.
 *
 * @remarks timeframe is rejected with a 422, so it is not offered here.
 */
export interface SchedulingAvailableDatesListParams {
  startAt?: string;
  endAt?: string;
  timezone: string;
  interval: number;
  duration?: number;
}

/**
 * Bookable start times on one day.
 *
 * One day per request. Passing an order id is refused.
 *
 * Aryeo does not derive appointment length from the order. Whoever calls owns the duration, so derive it from the line items.
 */
export interface SchedulingAvailableTimeslotsListParams {
  timezone: string;
  date: string;
  interval: number;
  duration: number;
}

/**
 * Tag definitions. Resolve a name to an id here before tagging an order.
 *
 * Absent from the published API documentation, but stable and in daily production use.
 */
export interface TagsListParams {
  type?: "order" | "product" | "customer_team";
  page?: number;
  perPage?: number;
}

/**
 * One task: the work assigned against an order line, with its due and completion state.
 */
export interface TasksGetParams {
  taskId: string;
}

/**
 * Per-item work assignments: editing, delivery prep, package completion.
 *
 * Almost nothing filters here. Only search narrows; order id, status and completion are all accepted and ignored.
 *
 * There is no way to ask for one order's tasks. Use orderItems.get with the tasks include.
 *
 * @remarks orderId is accepted and ignored, returning everything, so it is not offered here. Use orderItems.get instead.
 *
 * @remarks status is accepted and ignored, returning everything, so it is not offered here.
 *
 * @remarks isComplete is accepted and ignored, returning everything, so it is not offered here.
 */
export interface TasksListParams {
  search?: string;
  page?: number;
  perPage?: number;
}

/**
 * Service territories the company operates in.
 */
export interface TerritoriesListParams {
  page?: number;
  perPage?: number;
}

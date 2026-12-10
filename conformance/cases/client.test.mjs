/**
 * Conformance cases for the TypeScript client.
 *
 * Every case states a behaviour the SDK promises, and each exists because the
 * API does something a caller would not expect. When a second client or a
 * second API generation arrives, this is the checklist it has to satisfy,
 * which is why the assertions are about observable behaviour and not
 * internals.
 *
 * Runs against the built package, so it also proves the build output works.
 *
 *   npm run conformance
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createClient } from "../../packages/client-ts/dist/index.js";
import {
  AryeoError,
  AryeoConfirmationError,
  AryeoDeletedUpstreamError,
  AryeoHttpError,
  AryeoIgnoredFilterError,
  AryeoUnavailableOperationError,
} from "../../packages/client-ts/dist/errors.js";

/** A fetch stub that records calls and replays scripted responses. */
function stub(responses) {
  const calls = [];
  let i = 0;
  const fetchImpl = async (input, init = {}) => {
    calls.push({
      url: new URL(String(input)),
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const spec = responses[Math.min(i++, responses.length - 1)] ?? {};
    return new Response(spec.status === 204 ? null : JSON.stringify(spec.body ?? { data: [] }), {
      status: spec.status ?? 200,
      headers: { "Content-Type": "application/json", ...(spec.headers ?? {}) },
    });
  };
  return { calls, fetchImpl };
}

function client(responses, extra = {}) {
  const { calls, fetchImpl } = stub(responses);
  return {
    calls,
    aryeo: createClient({ apiKey: "test-key", fetch: fetchImpl, baseDelayMs: 1, ...extra }),
  };
}

describe("item groupings", () => {
  it("sends one documented item ID with a read-only request", async () => {
    const { aryeo, calls } = client([{ body: { data: [] } }]);
    const id = "00000000-0000-4000-8000-000000000000";
    await aryeo.core.call("scheduling.itemGroupings.list", { item_ids: id });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "GET");
    assert.equal(calls[0].url.pathname, "/v1/scheduling/item-groupings");
    assert.equal(calls[0].url.searchParams.get("item_ids"), id);
    assert.equal(calls[0].body, undefined);
  });

  it("refuses missing, malformed and multi-item values before a request", async () => {
    const { aryeo, calls } = client([{}]);
    for (const value of [undefined, "", "not-a-uuid", ["00000000-0000-4000-8000-000000000000"]]) {
      await assert.rejects(
        () => aryeo.core.call("scheduling.itemGroupings.list", { item_ids: value }),
        (error) => error instanceof AryeoError && error.message === "item_ids must be one UUID string",
      );
    }
    assert.equal(calls.length, 0);
  });
});

describe("filters reach the wire in the form the API honours", () => {
  it("sends filters bracketed, never flat", async () => {
    const { aryeo, calls } = client([{}]);
    await aryeo.orders.list({ search: "6453" });

    const q = calls[0].url.searchParams;
    assert.equal(q.get("filter[search]"), "6453");
    assert.equal(q.has("search"), false, "a flat parameter is accepted and ignored by the API");
  });

  it("lowercases enum values but never timestamps", async () => {
    const { aryeo, calls } = client([{}]);
    await aryeo.orders.list({
      paymentStatus: "paid",
      appointmentStartAtGte: "2026-08-10T00:00:00Z",
    });

    const q = calls[0].url.searchParams;
    assert.equal(q.get("filter[payment_status]"), "paid");
    // Lowercasing this would send 2026-08-10t00:00:00z and corrupt the window.
    assert.equal(q.get("filter[appointment_start_at_gte]"), "2026-08-10T00:00:00Z");
  });

  it("serialises list filters in the indexed form", async () => {
    const { aryeo, calls } = client([{}]);
    await aryeo.orders.list({ userIds: ["aaa", "bbb"] });

    const q = calls[0].url.searchParams;
    assert.equal(q.get("filter[user_ids][0]"), "aaa");
    assert.equal(q.get("filter[user_ids][1]"), "bbb");
    assert.equal(q.has("filter[user_ids]"), false, "the singular form is one of the ignored ones");
  });

  it("caps per_page at the ceiling the API enforces anyway", async () => {
    const { aryeo, calls } = client([{}]);
    await aryeo.orders.list({ perPage: 500 });
    assert.equal(calls[0].url.searchParams.get("per_page"), "100");
  });

  it("joins includes into one comma separated parameter", async () => {
    const { aryeo, calls } = client([{}]);
    await aryeo.orders.list({ include: ["listing", "customer"] });
    assert.equal(calls[0].url.searchParams.get("include"), "listing,customer");
  });
});

describe("a filter the API ignores never reaches the wire", () => {
  it("refuses an unsupported filter by name rather than sending it", async () => {
    const { aryeo, calls } = client([{}]);
    await assert.rejects(
      // tasks.orderId is accepted upstream and returns the whole collection.
      () => aryeo.core.call("tasks.list", { orderId: "abc" }),
      (err) => {
        assert.ok(err instanceof AryeoIgnoredFilterError);
        assert.match(String(err), /complete unfiltered collection/);
        return true;
      },
    );
    assert.equal(calls.length, 0, "nothing should have been requested");
  });

  it("applies a client-side filter itself and reports the scan honestly", async () => {
    const { aryeo, calls } = client([
      {
        body: {
          data: [
            { id: "1", listing: { id: "wanted" } },
            { id: "2", listing: { id: "other" } },
          ],
          meta: { current_page: 1, last_page: 1 },
        },
      },
    ]);

    const result = await aryeo.orders.list({ listingId: "wanted" });

    assert.equal(result.data.length, 1);
    assert.equal(result.meta.serverSideFiltered, false);
    assert.deepEqual(result.meta.appliedInClient, ["listingId"]);
    assert.equal(result.meta.recordsScanned, 2);
    assert.equal(result.meta.truncated, false);
    assert.equal(
      calls[0].url.searchParams.has("filter[listing_id]"),
      false,
      "the API ignores this filter, so sending it would return everything",
    );
  });

  it("requests listing identity on every scan page and preserves requested includes", async () => {
    for (const include of [undefined, ["customer"], ["listing", "customer"]]) {
      const calls = [];
      const aryeo = createClient({
        apiKey: "test-key",
        fetch: async (input) => {
          const url = new URL(String(input));
          calls.push(url);
          const page = Number(url.searchParams.get("page"));
          const includes = (url.searchParams.get("include") ?? "").split(",");
          const listing = includes.includes("listing") ? { listing: { id: "wanted" } } : {};
          return new Response(JSON.stringify({
            data: [{ id: String(page), ...listing }],
            meta: { current_page: page, last_page: 2 },
          }));
        },
      });
      const result = await aryeo.orders.list({ listingId: "wanted", ...(include ? { include } : {}) });
      assert.deepEqual(result.data.map((order) => order.id), ["1", "2"]);
      assert.equal(calls.length, 2);
      for (const url of calls) {
        const includes = url.searchParams.get("include").split(",");
        assert.equal(includes.filter((name) => name === "listing").length, 1);
        for (const name of include ?? []) assert.ok(includes.includes(name));
        assert.equal(url.searchParams.has("filter[listing_id]"), false);
      }
    }
  });

  it("flags truncation when the scan bound is reached before the end", async () => {
    const page = {
      body: {
        data: Array.from({ length: 100 }, (_, i) => ({ id: String(i), listing: { id: "no" } })),
        meta: { current_page: 1, last_page: 99 },
      },
    };
    const { aryeo } = client([page], { scanMaxPages: 2 });

    const result = await aryeo.orders.list({ listingId: "wanted" });

    assert.equal(result.meta.truncated, true);
    assert.equal(result.meta.pagesScanned, 2);
    assert.match(String(result.meta.note), /INCOMPLETE/);
  });
});

describe("operations the API will not serve", () => {
  it("explains an absent route instead of failing as unknown", async () => {
    const { aryeo } = client([{}]);
    await assert.rejects(
      () => aryeo.core.call("payroll.runs.list"),
      (err) => {
        assert.ok(err instanceof AryeoUnavailableOperationError);
        assert.match(String(err), /does not exist on this API/);
        return true;
      },
    );
  });

  it("explains an unauthorised route", async () => {
    const { aryeo } = client([{}]);
    await assert.rejects(
      () => aryeo.core.call("payroll.items.get", { payRunItemId: "x" }),
      (err) => {
        assert.ok(err instanceof AryeoUnavailableOperationError);
        assert.match(String(err), /refused for a standard API key/);
        return true;
      },
    );
  });
});

describe("mutating calls need confirmation", () => {
  it("refuses a write with no confirmation, before any request", async () => {
    const { aryeo, calls } = client([{}]);
    await assert.rejects(
      () => aryeo.core.call("orders.tags.add", { orderId: "o", tagId: "t" }),
      (err) => {
        // Unverified operations are blocked first, which is also correct.
        assert.ok(
          err instanceof AryeoConfirmationError || err instanceof AryeoUnavailableOperationError,
        );
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });
});

describe("outstanding payroll items", () => {
  const payRunItemId = "00000000-0000-4000-8000-000000000001";
  const target = { payRunItemId, confirm: payRunItemId };
  const body = {
    title: "Fixture payout",
    submitted_date: "2026-12-10",
    order_id: "00000000-0000-4000-8000-000000000002",
    company_team_member_id: "00000000-0000-4000-8000-000000000003",
    amount: 3,
  };

  it("PUTs the five fields on the existing item and sends a bodyless DELETE", async () => {
    const updated = { status: "success", data: { id: payRunItemId, amount: 3 } };
    const { aryeo, calls } = client([{ body: updated }, { status: 204 }]);

    const update = await aryeo.payroll.items.update({ ...target, ...body });
    const removal = await aryeo.payroll.items.delete(target);

    assert.deepEqual(update.data, updated);
    assert.deepEqual(removal.data, {});
    assert.equal(calls.length, 2);
    for (const { url } of calls) {
      assert.equal(url.pathname, `/v1/payroll/pay-run-items/${payRunItemId}`);
      assert.equal(url.search, "");
    }
    assert.equal(calls[0].method, "PUT");
    assert.deepEqual(calls[0].body, body);
    assert.equal(calls[1].method, "DELETE");
    assert.equal(calls[1].body, undefined);
  });

  it("requires exact confirmation of the item being changed", async () => {
    const { aryeo, calls } = client([]);
    for (const operation of [aryeo.payroll.items.update, aryeo.payroll.items.delete]) {
      for (const confirm of [undefined, "", body.order_id]) {
        await assert.rejects(() => operation({ ...body, payRunItemId, confirm }), AryeoConfirmationError);
      }
      await assert.rejects(() => operation({ ...body, payRunItemId: "..", confirm: ".." }), /UUID/);
    }
    assert.equal(calls.length, 0);
  });

  it("rejects partial PUTs, invalid references and fractional cents before sending", async () => {
    const { aryeo, calls } = client([]);
    for (const invalid of [
      { title: " " }, { submitted_date: "12/10/2026" }, { order_id: undefined },
      { company_team_member_id: "unknown" }, { amount: 0.03 }, { amount: null },
    ]) {
      await assert.rejects(() => aryeo.payroll.items.update({ ...target, ...body, ...invalid }), AryeoError);
    }
    assert.equal(calls.length, 0);
  });

  it("reports uncertain payroll writes after one attempt and tells the caller how to reconcile", async () => {
    for (const [reply, status] of [
      [() => Response.json({}, { status: 503 }), 503],
      [() => Response.json({}, { status: 408 }), 408],
      [() => { throw new TypeError("fetch failed"); }, undefined],
      [() => new Response("{"), 200],
      [() => new Response(""), 200],
      [() => Response.json(false), 200],
      [() => new Response(new ReadableStream({ start() {} })), 200],
    ]) {
      const methods = [];
      const { aryeo } = client([], { timeoutMs: 40, fetch: async (_, init) => {
        methods.push(init.method);
        return reply();
      } });
      for (const invoke of [
        () => aryeo.payroll.items.update({ ...target, ...body }),
        () => aryeo.payroll.items.delete(target),
      ]) {
        await assert.rejects(invoke, error => {
          assert.ok(error instanceof AryeoError);
          assert.equal(error.name, "AryeoPayrollWriteOutcomeError");
          assert.equal(error.status, status);
          assert.equal(error.retryable, false);
          assert.match(error.message, /may have applied/);
          assert.ok(error.message.includes(payRunItemId));
          assert.match(error.message, /before retrying/);
          return true;
        });
      }
      assert.deepEqual(methods, ["PUT", "DELETE"]);
    }
  });

  it("preserves a definitive payroll validation rejection and its field errors", async () => {
    const fields = { amount: ["Invalid amount."] };
    const { aryeo } = client([{ status: 422, body: { data: fields } }]);
    await assert.rejects(() => aryeo.payroll.items.update({ ...target, ...body }), error => {
      assert.ok(error instanceof AryeoHttpError);
      assert.equal(error.status, 422);
      assert.deepEqual(error.fields, fields);
      return true;
    });
  });

  it("requires an acknowledgement of the specific payroll write", async () => {
    const uncertain = { name: "AryeoPayrollWriteOutcomeError", status: 200, retryable: false };
    for (const reply of [
      {}, { status: "error", data: { id: payRunItemId, amount: 3 } },
      { status: "success", data: { id: body.order_id, amount: 3 } },
      { status: "success", data: { id: payRunItemId, amount: 1 } },
      { status: "success", data: { id: payRunItemId, amount: "3" } },
    ]) {
      const { aryeo, calls } = client([{ body: reply }]);
      await assert.rejects(() => aryeo.payroll.items.update({ ...target, ...body }), uncertain);
      assert.equal(calls.length, 1);
    }
    const { aryeo, calls } = client([{ body: { status: "success", data: { id: payRunItemId, amount: 3 } } }]);
    await assert.rejects(() => aryeo.payroll.items.delete(target), uncertain);
    assert.equal(calls.length, 1);
  });
});

describe("retrying only what a retry can fix", () => {
  it("backs off and retries a 429", async () => {
    const { aryeo, calls } = client([
      { status: 429, body: { message: "slow down" } },
      { status: 200, body: { data: [] } },
    ]);

    await aryeo.orders.list({});
    assert.equal(calls.length, 2);
  });

  it("does not retry a 400", async () => {
    const { aryeo, calls } = client([{ status: 400, body: { message: "bad include" } }]);
    await assert.rejects(() => aryeo.orders.list({}), AryeoHttpError);
    assert.equal(calls.length, 1);
  });

  it("surfaces an ordinary 404 without claiming the record was deleted", async () => {
    const { aryeo, calls } = client([{ status: 404, body: { message: "not found" } }]);
    await assert.rejects(
      () => aryeo.orders.get({ orderId: "019fc54f-0000-7000-8000-000000000000" }),
      (err) => err instanceof AryeoHttpError && !(err instanceof AryeoDeletedUpstreamError),
    );
    assert.equal(calls.length, 1);
  });

  it("does not repeat a write after a retryable response or network timeout", async () => {
    for (const failure of ["response", "timeout"]) {
      let calls = 0;
      const aryeo = createClient({
        apiKey: "test-key",
        maxAttempts: 4,
        baseDelayMs: 0,
        fetch: async () => {
          calls++;
          if (failure === "timeout") throw new DOMException("timed out", "AbortError");
          return new Response("temporary failure", { status: 503 });
        },
      });
      await assert.rejects(() => aryeo.core.call("orders.tags.add", {
        orderId: "order", tag_id: "tag", confirm: "order number",
      }));
      assert.equal(calls, 1, `${failure} must not replay the write`);
    }
  });

  it("times out a stalled response body without replaying the write", { timeout: 2000 }, async () => {
    let calls = 0;
    let signal;
    const aryeo = createClient({
      apiKey: "test-key",
      maxAttempts: 4,
      timeoutMs: 30,
      fetch: async (_input, init) => {
        calls++;
        signal = init.signal;
        return new Response(new ReadableStream({
          start(controller) { controller.enqueue(new TextEncoder().encode("{")); },
        }));
      },
    });
    await assert.rejects(
      () => aryeo.core.call("orders.tags.add", {
        orderId: "order", tag_id: "tag", confirm: "order number",
      }),
      { name: "AbortError" },
    );
    assert.equal(signal.aborted, true);
    assert.equal(calls, 1);
  });

  it("pulls Aryeo field errors out of the data map", async () => {
    const { aryeo } = client([
      { status: 422, body: { status: "fail", data: { end_at: ["The end at field is required."] } } },
    ]);
    await assert.rejects(
      () => aryeo.orders.list({}),
      (err) => {
        assert.ok(err instanceof AryeoHttpError);
        assert.match(String(err), /The end at field is required/);
        return true;
      },
    );
  });
});

describe("credentials", () => {
  it("sends the key as a bearer and never puts it in an error", async () => {
    const { aryeo, calls } = client([{ status: 500, body: { message: "boom" } }], {
      maxAttempts: 1,
    });

    await assert.rejects(
      () => aryeo.orders.list({}),
      (err) => {
        assert.equal(String(err).includes("test-key"), false, "the token must not reach an error");
        return true;
      },
    );
    assert.equal(calls[0].headers["Authorization"], "Bearer test-key");
  });
});

describe("order line item writes", () => {
  const order = "00000000-0000-7000-8000-000000000001";
  const id = "00000000-0000-7000-8000-000000000002";
  const variant = "00000000-0000-7000-8000-000000000003";
  const target = { orderItemId: id, confirm: id };
  const parent = { order_id: order, confirm: order };
  const custom = { title: "Print", subtitle: "Large", description: "Custom print", unit_price_amount: 200 };
  const success = (fields) => ({ status: "success", data: { id, ...fields } });

  it("serializes custom and catalogue additions, a partial edit and a bodyless deletion", async () => {
    const edit = { quantity: 3, appointment_id: null };
    const { aryeo, calls } = client([
      { status: 201, body: success(custom) }, { status: 201, body: success({}) },
      { body: success(edit) }, { status: 204 },
    ]);
    await aryeo.orderItems.create({ ...parent, ...custom });
    await aryeo.orderItems.create({ ...parent, product_variant_id: variant });
    const changed = await aryeo.orderItems.update({ ...target, ...edit });
    assert.equal(changed.data.data.id, id);
    assert.deepEqual((await aryeo.orderItems.delete(target)).data, {});
    assert.deepEqual(calls.map(({ method, url, body }) => [method, url.pathname + url.search, body]), [
      ["POST", "/v1/order-items", { order_id: order, ...custom }],
      ["POST", "/v1/order-items", { order_id: order, product_variant_id: variant }],
      ["PUT", `/v1/order-items/${id}`, edit],
      ["DELETE", `/v1/order-items/${id}`, undefined],
    ]);
  });

  it("refuses a wrong target, an incomplete custom item and unusable edits before sending", async () => {
    const { aryeo, calls } = client([]);
    for (const [op, args] of [
      ["create", { ...parent, ...custom, confirm: id }], ["create", { ...parent, title: "Print" }],
      ["update", { ...target, quantity: 2, confirm: order }], ["update", target],
      ["update", { ...target, unit_price_amount: 10.5 }], ["update", { ...target, quantity: 0 }],
      ["update", { ...target, duration: 1441 }], ["update", { ...target, subtitle: "x".repeat(256) }],
      ["create", { ...parent, ...custom, subtitle: "" }],
      ["update", { ...target, quantity: 2, unit_price_ammount: 300 }], ["delete", { ...target, order_id: order }],
      ["delete", { orderItemId: "bad", confirm: "bad" }], ["delete", { ...target, confirm: order }],
    ]) {
      await assert.rejects(() => aryeo.orderItems[op](args), AryeoError);
    }
    assert.equal(calls.length, 0);
  });

  it("reconciles ambiguous writes without replaying them", async () => {
    for (const [op, args, reply] of [
      ["create", { ...parent, ...custom }, { status: 503 }],
      ["create", { ...parent, ...custom }, { status: 201, body: success({ unit_price_amount: 1 }) }],
      ["update", { ...target, quantity: 2 }, { body: success({ id: order, quantity: 2 }) }],
      ["update", { ...target, title: "Revised" }, { body: success({ title: "Old" }) }],
      ["delete", target, { status: 200 }],
    ]) {
      const { aryeo, calls } = client([reply]);
      await assert.rejects(() => aryeo.orderItems[op](args), (err) =>
        err.name === "AryeoOrderItemWriteOutcomeError" && err.retryable === false && err.targetId === args.confirm);
      assert.equal(calls.length, 1);
    }
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createClient, AryeoHttpError, AryeoIgnoredFilterError } from "../../packages/client-ts/dist/index.js";

const [order, member, item, variant, company, other] = Array.from({ length: 6 }, (_, i) =>
  "00000000-0000-4000-8000-00000000000" + (i + 1));
const fields = { title: "Print", submitted_date: "2024-02-29", amount: 500, order_id: order, company_team_member_id: member };
const create = { ...fields, confirm: "1234" };
const deliver = { orderId: order, confirm: "1234" };
const update = { ...fields, payRunItemId: item, confirm: item };
const line = { order_id: order, confirm: order, product_variant_id: variant };
const ok = (data, status = 200) => Response.json({ status: "success", data }, { status });

function fixture(write, memberCompany = company) {
  const calls = [];
  const client = createClient({
    apiKey: "fixture", baseDelayMs: 0,
    fetch: async (input, init) => {
      const url = new URL(input);
      calls.push({ method: init.method, url });
      if (url.pathname.endsWith("/orders/" + order)) return ok({ id: order, number: 1234, company_id: company });
      if (url.pathname.endsWith("/company-team-members/" + member)) return ok({ id: member, company: { id: memberCompany } });
      return write(url, init);
    },
  });
  return { client, calls };
}

describe("order and payee identity", () => {
  it("rejects incomplete payroll creates and impossible dates before transport", async () => {
    const { client, calls } = fixture(() => ok({ id: item }, 201));
    for (const change of [{ order_id: undefined }, { company_team_member_id: undefined },
      { submitted_date: "2026-02-29" }, { title: " " }, { amount: 0.5 }]) {
      await assert.rejects(client.payroll.items.create({ ...create, ...change }));
    }
    await assert.rejects(client.payroll.items.update({ ...update, submitted_date: "2026-04-31" }));
    await assert.rejects(client.orders.deliver({ ...deliver, confirm: "  " }));
    assert.equal(calls.length, 0);
  });

  it("checks the current order number and team member before sending a write", async () => {
    const { client, calls } = fixture(() => ok({ id: item }, 201), other);
    await assert.rejects(client.orders.deliver({ ...deliver, confirm: "1235" }));
    await assert.rejects(client.payroll.items.create({ ...create, confirm: "1235" }));
    await assert.rejects(client.payroll.items.create(create));
    assert.ok(calls.some(c => c.url.pathname.endsWith("/company-team-members/" + member)));
    assert.ok(calls.every(c => c.method === "GET"));
  });

  it("sends confirmed creates and deliveries exactly once, including after a server failure", async () => {
    for (const [op, args] of [["orders.deliver", deliver], ["payroll.items.create", create]]) {
      const success = fixture(() => ok({ id: op === "orders.deliver" ? order : item }, 201));
      await success.client.core.call(op, args);
      assert.equal(success.calls.filter(c => c.method === "POST").length, 1);
      for (const failure of [() => new Response("", { status: 503 }), () => { throw new Error("connection lost"); }]) {
        const { client, calls } = fixture(failure);
        const guidance = op === "payroll.items.create"
          ? /list.*payroll items.*orderIds.*include.*"order".*"company_team_member"/i
          : /check the order/i;
        await assert.rejects(client.core.call(op, args), {
          operation: op, retryable: false, outcomeUnknown: true, message: guidance,
        });
        assert.equal(calls.filter(c => c.method === "POST").length, 1);
      }
    }
  });

  it("stops if a lookup returns another order or team member even with the same number", async () => {
    for (const wrong of ["orders", "company-team-members"]) {
      const calls = [];
      const client = createClient({ apiKey: "fixture", fetch: async (input, init) => {
        calls.push(init.method);
        const url = new URL(input);
        const id = url.pathname.includes("/" + wrong + "/") ? other : url.pathname.split("/").at(-1);
        return ok({ id, number: 1234 });
      } });
      await assert.rejects(client.payroll.items.create(create), { name: "AryeoConfirmationError" });
      assert.deepEqual(calls, wrong === "orders" ? ["GET"] : ["GET", "GET"]);
    }
  });

  it("reports redirected writes as uncertain without following or retrying them", async () => {
    for (const [op, args, status, name] of [
      ["orderItems.create", line, 307, "AryeoOrderItemWriteOutcomeError"],
      ["payroll.items.update", update, 308, "AryeoPayrollWriteOutcomeError"],
      ["orders.deliver", deliver, 302, "AryeoWriteOutcomeError"],
    ]) {
      const redirects = [];
      const { client } = fixture((url, init) => {
        redirects.push(init.redirect);
        return Response.redirect(new URL("/moved", url), status);
      });
      await assert.rejects(client.core.call(op, args), { name, status, outcomeUnknown: true, retryable: false });
      assert.deepEqual(redirects, ["manual"]);
    }
  });

  it("distinguishes an omitted appointment from an explicit unlink on the wire", async () => {
    const bodies = [];
    const { client } = fixture((url, init) => {
      bodies.push(JSON.parse(init.body));
      return ok({ id: item, title: "Print", appointment: { id: other } });
    });
    const edit = { orderItemId: item, confirm: item, title: "Print" };
    await client.orderItems.update({ ...edit, appointment_id: undefined });
    await assert.rejects(client.orderItems.update({ ...edit, appointment_id: null }), {
      name: "AryeoOrderItemWriteOutcomeError", outcomeUnknown: true, retryable: false,
    });
    assert.deepEqual(bodies, [{ title: "Print" }, { title: "Print", appointment_id: null }]);
  });

  it("requires reconciliation when returned associations contradict the write", async () => {
    for (const [op, args, response, status] of [
      ["orders.deliver", deliver, { id: order, order: { id: other } }, 200],
      ["orders.deliver", deliver, { id: other }, 200],
      ["orderItems.create", line, { order_id: other }, 201],
      ["orderItems.create", line, { product_variant: { id: other } }, 201],
      ["orderItems.update", { orderItemId: item, confirm: item, appointment_id: null }, { appointment_id: other }, 200],
      ["payroll.items.create", create, { company_team_member_id: other }, 201],
      ["payroll.items.update", update, { amount: 500, company_team_member_id: other }, 200],
      ["payroll.items.update", update, { amount: 500, order_id: order, order: { id: other } }, 200],
    ]) {
      const { client } = fixture(() => ok({ id: item, ...response }, status));
      await assert.rejects(client.core.call(op, args), err => err.retryable === false && err.status === status);
    }
  });

  it("rejects overlapping edits to one item and releases the guard after errors", async () => {
    const first = Promise.withResolvers();
    let writes = 0;
    const { client } = fixture(() => ++writes === 1 ? first.promise : new Response(null, { status: 204 }));
    const pending = client.payroll.items.update(update);
    const target = { payRunItemId: item, confirm: item };
    await assert.rejects(client.payroll.items.delete(target), /in progress/i);
    await client.payroll.items.delete({ payRunItemId: other, confirm: other });
    first.resolve(new Response(null, { status: 503 }));
    await assert.rejects(pending, { retryable: false });
    await client.payroll.items.delete(target);
    assert.equal(writes, 3);
  });
});

describe("dynamic filters and errors", () => {
  it("does not silently drop unsupported company filters", async () => {
    const { client, calls } = fixture(() => ok([]));
    await assert.rejects(client.core.call("orders.list", { companyId: other }), AryeoIgnoredFilterError);
    assert.equal(calls.length, 0);
  });

  it("distinguishes unknown coverage from a complete list", async () => {
    for (const meta of [{ total: 2 }, {}, { last_page: 1, total: 2 }]) {
      const { client } = fixture(() => Response.json({ data: [{ id: order, listing_id: item }], meta }));
      const result = await client.orders.list({ listingId: item });
      assert.equal(result.meta.truncated, true);
      assert.match(result.meta.note, /INCOMPLETE/);
    }
  });

  it("counts one UUID across pages even when the spelling changes", async () => {
    const id = "ABCDEF01-2345-4678-9ABC-DEF012345678";
    const { client } = fixture(url => {
      const page = Number(url.searchParams.get("page"));
      const row = { id: page === 1 ? id : id.toLowerCase(), listing_id: item };
      return Response.json({ data: [row], meta: { current_page: page, last_page: 2, total: 2 } });
    });
    const result = await client.orders.list({ listingId: item });
    assert.deepEqual(result.data, [{ id, listing_id: item }]);
    assert.equal(result.meta.recordsScanned, 2);
    assert.equal(result.meta.recordsMatched, 1);
    assert.equal(result.meta.truncated, true);
  });

  it("keeps distinct opaque row IDs when filtering status", async () => {
    const rows = ["AB12", "ab12"].map(id => ({ id, status: "SCHEDULED" }));
    const { client } = fixture(() => Response.json({ data: rows, meta: { last_page: 1 } }));
    const result = await client.appointments.list({ status: "scheduled" });
    assert.deepEqual(result.data, rows);
    assert.equal(result.meta.truncated, false);
  });

  it("does not double count a repeated page or infer absence from incomplete links", async () => {
    const row = { id: order, listing_id: item };
    const { client } = fixture(() => Response.json({ data: [row], meta: { last_page: 2 } }));
    const repeated = await client.orders.list({ listingId: item });
    assert.deepEqual(repeated.data, [row]);
    assert.equal(repeated.meta.truncated, true);
    for (const [record, meta, expected] of [
      [row, { total: 1 }, false],
      [row, { current_page: 2, last_page: 2 }, true],
      [{ id: order }, { last_page: 1 }, true],
      [{ id: order, listing: { id: null } }, { last_page: 1 }, true],
      [{ id: order, listing: null }, { last_page: 1 }, false],
      [{ listing_id: item }, { last_page: 1 }, true],
    ]) {
      const sample = fixture(() => Response.json({ data: [record], meta }));
      const result = await sample.client.orders.list({ listingId: item });
      assert.equal(result.meta.truncated, expected);
    }
  });

  it("keeps provider echoes out of messages and serialized exceptions", async () => {
    for (const payload of [{ data: { note: ["private-echo"] } }, { message: "private-echo" }]) {
      const { client } = fixture(() => Response.json(payload, { status: 422 }));
      await assert.rejects(client.orders.list({}), err => {
        assert.ok(err instanceof AryeoHttpError);
        assert.doesNotMatch(String(err) + JSON.stringify(err), /private-echo/);
        return true;
      });
    }
  });

  it("keeps partial matches when the provider changes pagination mid-scan", async () => {
    for (const second of [{ last_page: 2, total: 3 }, { last_page: 3, total: 2 }, { total: 2 }]) {
      const { client } = fixture(url => {
        const page = Number(url.searchParams.get("page"));
        const meta = page === 1 ? { last_page: 2, total: 2 } : second;
        return Response.json({ data: [{ id: String(page), listing_id: item }], meta });
      });
      const result = await client.orders.list({ listingId: item });
      assert.equal(result.meta.truncated, true);
      assert.equal(result.data[0].id, "1");
      assert.equal(result.meta.pagesScanned, 2);
    }
  });
});

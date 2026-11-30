import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabasePurchaseStore } from "./supabasePurchaseStore";

/** Giả lập Supabase: mỗi lần chỉ trả tối đa 1000 dòng theo .range(from, to), ghi lại các lần gọi. */
function fakeClient(tables: Record<string, Record<string, unknown>[]>) {
  const calls: { table: string; filters: string[]; from: number; to: number }[] = [];
  const query = (table: string) => {
    const filters: string[] = [];
    let rows = tables[table] ?? [];
    const chain = {
      select: () => chain,
      order: () => chain,
      eq: (column: string, value: unknown) => { filters.push(`${column}=${String(value)}`); rows = rows.filter((row) => row[column] === value); return chain; },
      is: (column: string) => { filters.push(`${column} is null`); rows = rows.filter((row) => row[column] === null); return chain; },
      in: (column: string, values: unknown[]) => { filters.push(`${column} in ${values.length}`); rows = rows.filter((row) => values.includes(row[column])); return chain; },
      range: (from: number, to: number) => {
        calls.push({ table, filters: [...filters], from, to });
        return Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null });
      },
    };
    return chain;
  };
  return { client: { from: query, rpc: () => Promise.resolve({ data: null, error: null }) } as unknown as SupabaseClient, calls };
}

const order = (index: number, projectId: string | null) => ({
  id: `o${index}`, code: `PO-${index}`, kind: projectId ? "project" : "office", project_id: projectId, status: "draft", title: `Đơn ${index}`,
  requester_id: "u1", created_at: `2026-11-${String(1 + (index % 28)).padStart(2, "0")}T00:00:00Z`, purchase_items: [], material_requests: null,
});

describe("danh sách mua hàng dài không bị cắt ở 1000 dòng", () => {
  it("đọc đơn theo lô 1000 cho tới hết", async () => {
    const { client, calls } = fakeClient({ purchase_orders: Array.from({ length: 2500 }, (_, index) => order(index, "p1")) });
    const orders = await createSupabasePurchaseStore(client).listOrders();
    expect(orders).toHaveLength(2500);
    expect(calls.map((call) => call.from)).toEqual([0, 1000, 2000]);
  });

  it("lọc đơn theo dự án ngay trên máy chủ", async () => {
    const rows = [...Array.from({ length: 30 }, (_, index) => order(index, "p1")), ...Array.from({ length: 20 }, (_, index) => order(100 + index, "p2"))];
    const { client, calls } = fakeClient({ purchase_orders: rows });
    const orders = await createSupabasePurchaseStore(client).listOrders({ projectId: "p2" });
    expect(orders).toHaveLength(20);
    expect(calls[0]!.filters).toContain("project_id=p2");
  });

  it("đề nghị thanh toán của nhiều đơn lấy một lượt (chia nhóm id), không gọi riêng từng đơn", async () => {
    const payments = Array.from({ length: 400 }, (_, index) => ({ id: `pay${index}`, order_id: `o${index}`, kind: "advance", amount: 1, status: "requested", requested_at: "2026-11-01T00:00:00Z" }));
    const { client, calls } = fakeClient({ purchase_payments: payments });
    const list = await createSupabasePurchaseStore(client).listPaymentsFor(Array.from({ length: 400 }, (_, index) => `o${index}`));
    expect(list).toHaveLength(400);
    expect(calls).toHaveLength(3); // 150 + 150 + 100 id
  });
});

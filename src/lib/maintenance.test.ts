import { describe, expect, it, vi } from "vitest";
import { checkMaintenance } from "./maintenance";

const answer = (status: number) => vi.fn(async () => new Response("{}", { status })) as unknown as typeof fetch;

describe("checkMaintenance", () => {
  it("chỉ báo bảo trì khi máy chủ trả 402", async () => {
    expect(await checkMaintenance("https://x", "k", answer(402))).toBe(true);
    expect(await checkMaintenance("https://x", "k", answer(200))).toBe(false);
    expect(await checkMaintenance("https://x", "k", answer(500))).toBe(false);
  });
  it("mất mạng hoặc chưa cấu hình thì không kết luận", async () => {
    expect(await checkMaintenance("https://x", "k", (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch)).toBeNull();
    expect(await checkMaintenance(undefined, "k", answer(402))).toBeNull();
  });
});

import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CALC_TOOLS, LOCK_MS, calcBusyName, calcDocName, calcToolSrc, calcToolTitle, canOpenCalcDoc, leaveCalcDoc, saveCalcDoc, shareCalcDoc, sharePath, syncCalcDoc,
  type CalcDocRecord,
} from "./calcDocs";

const base: CalcDocRecord = { id: "d1", tool: "sut-ap", name: "Tuyến A", data: { a: 1 }, version: 1, shareToken: "tok", lock: null, updatedByName: "", updatedAt: "" };
const OWNER = { id: "d1" }, PARTNER = { token: "tok" };
const take = { take: true, knownVersion: 0 }, watch = { take: false, knownVersion: 0 };

describe("bản tính kỹ thuật", () => {
  it("CALC_01 tên bắt buộc, gộp khoảng trắng, tối đa 120 ký tự; mỗi công cụ có tệp riêng", () => {
    expect(calcDocName("  Nhà  máy\nA ")).toBe("Nhà máy A");
    expect(() => calcDocName("  ")).toThrow("Nhập tên");
    expect(() => calcDocName("x".repeat(121))).toThrow("120");
    for (const tool of CALC_TOOLS) expect(existsSync(`public${calcToolSrc(tool.key)}`)).toBe(true);
    expect(calcToolTitle("tai-lanh")).toBe("Tính tải lạnh HVAC");
  });

  it("CALC_02 mỗi lúc một người sửa, thoát hoặc hết hạn thì người khác mới vào được", () => {
    const opened = syncCalcDoc(base, OWNER, "s1", take, 0);
    expect(opened.state).toMatchObject({ editing: true, busyName: null, data: { a: 1 } });
    const waiting = syncCalcDoc(opened.doc, PARTNER, "s2", take, 1);
    expect(waiting.state).toMatchObject({ editing: false, busyName: "Thiên Nhật Minh", busyPartner: false, shareToken: null });
    expect(saveCalcDoc(waiting.doc, "s2", { a: 2 }, 1)).toBeNull();
    const saved = saveCalcDoc(waiting.doc, "s1", { a: 2 }, 1)!;
    expect(saved).toMatchObject({ version: 2, data: { a: 2 } });
    expect(syncCalcDoc(saved, OWNER, "s1", { take: false, knownVersion: 2 }, 2).state).toMatchObject({ editing: true, data: null });
    expect(leaveCalcDoc(saved, "s2").lock).not.toBeNull();
    const left = leaveCalcDoc(saved, "s1");
    expect(syncCalcDoc(left, PARTNER, "s2", watch, 3).state).toMatchObject({ editing: false, busyName: null });
    const partner = syncCalcDoc(left, PARTNER, "s2", take, 3).doc;
    expect(syncCalcDoc(partner, OWNER, "s1", take, 4).state).toMatchObject({ editing: false, busyName: "Đối tác", busyPartner: true });
    expect(calcBusyName(partner, 3 + LOCK_MS)).toBeNull();
    const taken = syncCalcDoc(partner, OWNER, "s1", take, 3 + LOCK_MS).doc;
    expect(saveCalcDoc(taken, "s2", { a: 9 }, 4 + LOCK_MS)).toBeNull();
    expect(readFileSync("supabase/migrations/20270101600000_calc_docs.sql", "utf8")).toContain(`interval '${LOCK_MS / 1000} seconds'`);
  });

  it("CALC_03 tắt chia sẻ thì đường dẫn cũ hết hiệu lực và đối tác đang sửa bị đưa ra", () => {
    expect(sharePath("tok")).toBe("/chia-se/tok");
    expect(canOpenCalcDoc(base, PARTNER)).toBe(true);
    expect(canOpenCalcDoc(base, OWNER)).toBe(true);
    const partner = syncCalcDoc(base, PARTNER, "s2", take, 0).doc;
    const off = shareCalcDoc(partner, null);
    expect(off.lock).toBeNull();
    expect(canOpenCalcDoc(off, PARTNER)).toBe(false);
    expect(shareCalcDoc(syncCalcDoc(base, OWNER, "s1", take, 0).doc, "new").lock?.session).toBe("s1");
  });
});

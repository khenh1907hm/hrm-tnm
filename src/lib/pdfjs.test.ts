import { afterEach, describe, expect, it } from "vitest";
import { installLegacyPolyfills, supportsModernPdfjs } from "./pdfjs";

type Loose = Record<string, unknown>;
const fn = () => undefined;
const targets: [Loose, string][] = [
  [Promise as unknown as Loose, "withResolvers"], [Promise as unknown as Loose, "try"], [Math as unknown as Loose, "sumPrecise"],
  [Map.prototype as unknown as Loose, "getOrInsertComputed"], [Uint8Array as unknown as Loose, "fromBase64"], [Uint8Array.prototype as unknown as Loose, "toHex"],
];
const saved = targets.map(([obj, key]) => [obj, key, Object.getOwnPropertyDescriptor(obj, key)] as const);
afterEach(() => { for (const [obj, key, desc] of saved) { if (desc) Object.defineProperty(obj, key, desc); else delete obj[key]; } });
const stubAll = () => { for (const [obj, key] of targets) if (typeof obj[key] !== "function") Object.defineProperty(obj, key, { value: fn, configurable: true, writable: true }); };

describe("supportsModernPdfjs", () => {
  it("trình duyệt mới (đủ hàm) → dùng bản PDF.js mới nhất", () => {
    stubAll();
    expect(supportsModernPdfjs()).toBe(true);
  });
  it.each(targets.map(([, key]) => key))("thiếu %s (vd. Chrome 109 trên Windows 7) → dùng bản legacy", (missing) => {
    stubAll();
    const [obj] = targets.find(([, key]) => key === missing)!;
    Object.defineProperty(obj, missing, { value: undefined, configurable: true, writable: true });
    expect(supportsModernPdfjs()).toBe(false);
  });
});

describe("installLegacyPolyfills", () => {
  it("bù Promise.withResolvers khi trình duyệt chưa có", async () => {
    Object.defineProperty(Promise, "withResolvers", { value: undefined, configurable: true, writable: true });
    installLegacyPolyfills();
    const { promise, resolve } = (Promise as unknown as { withResolvers: <T>() => { promise: Promise<T>; resolve: (value: T) => void } }).withResolvers<number>();
    resolve(7);
    await expect(promise).resolves.toBe(7);
  });
});

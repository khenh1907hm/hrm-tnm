"use client";
import { useEffect, useState } from "react";
import { acceptText, pickDropped } from "../../lib/fileDrop";
import "./fileDrop.css";

type Zone = { input: HTMLInputElement; element: HTMLElement };
type Hint = { text: string; tone: "info" | "over" | "warn" };

const FILE_INPUT = 'input[type="file"]';
/** Không mở vùng thả rộng hơn các khối này, tránh thả nhầm ở chỗ xa nút chọn file. */
const BOUNDARY = "section, form, main, .panel, .modal-card, [role=dialog]";
/** Ngoài hộp thoại, vùng thả không cao quá mức này: thả nhầm giữa một phiếu dài không được nạp đè dữ liệu. */
const MAX_HEIGHT = 420;
const MARK = "data-file-drop";

/** Tên nút chọn file của ô (để người dùng biết file sẽ vào đâu); không rõ thì trống. */
function nameOf(input: HTMLInputElement): string {
  // Khung kéo thả lớn đã tự ghi lời mời thả file
  if (input.closest(".drop-box")) return "";
  const label = input.closest("label") ?? input.parentElement?.querySelector("button");
  const name = (label?.textContent ?? "").replace(/\s+/g, " ").replace(/^Chọn hoặc kéo .* vào$/, "").trim();
  return name.length <= 60 ? name : "";
}

/**
 * Mỗi ô chọn file đang dùng được → vùng thả: khối lớn nhất quanh nó mà chỉ chứa đúng một ô chọn file.
 * Có hộp thoại đang mở thì chỉ tính các ô trong hộp thoại trên cùng. Ô chọn cả thư mục không nhận kéo thả.
 */
function findZones(): Zone[] {
  const root = [...document.querySelectorAll<HTMLElement>('.modal-backdrop, [role="dialog"][aria-modal="true"]')].filter((item) => item.getClientRects().length).pop() ?? document.body;
  return [...root.querySelectorAll<HTMLInputElement>(FILE_INPUT)].flatMap((input) => {
    if (input.matches(":disabled") || input.hasAttribute("webkitdirectory")) return [];
    let element: HTMLElement = input.closest("label") ?? input.parentElement ?? input;
    // Nhiều ô chọn file chung một khối thì không biết thả cho ô nào
    if (element.querySelectorAll(FILE_INPUT).length > 1) return [];
    while (!element.matches(BOUNDARY)) {
      const parent = element.parentElement;
      if (!parent || parent === document.body || parent.querySelectorAll(FILE_INPUT).length > 1) break;
      if (root === document.body && parent.getBoundingClientRect().height > MAX_HEIGHT) break;
      element = parent;
    }
    return element.getClientRects().length ? [{ input, element }] : [];
  });
}

/**
 * Kéo thả file cho MỌI ô chọn file trong app, gắn một lần ở layout: ô `<input type="file">` nào có trên màn hình đều tự nhận file thả vào,
 * chạy đúng phần xử lý sẵn có của nút chọn file. Chỗ tự xử lý kéo thả riêng (đã preventDefault) thì để nguyên.
 * Thả ra ngoài vùng nhận thì chặn lại, không để trình duyệt mở file đè lên trang đang nhập.
 */
export function FileDropLayer() {
  const [hint, setHint] = useState<Hint | null>(null);

  useEffect(() => {
    let zones: Zone[] | null = null;
    let insidePage = false;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let warning: ReturnType<typeof setTimeout> | undefined;

    const show = (next: Hint | null) => setHint((now) => (now?.text === next?.text && now?.tone === next?.tone ? now : next));
    const clear = () => {
      clearTimeout(idle);
      zones?.forEach(({ element }) => element.removeAttribute(MARK));
      zones = null;
      show(null);
    };
    const hasFiles = (event: DragEvent) => !insidePage && Boolean(event.dataTransfer?.types.includes("Files"));
    const zoneAt = (event: DragEvent) => zones?.find(({ element }) => element.contains(event.target as Node));

    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      clearTimeout(warning);
      zones ??= findZones();
      // Trình duyệt bắn dragover liên tục khi còn kéo: im một lúc nghĩa là đã kéo ra ngoài hoặc bấm Esc
      clearTimeout(idle);
      idle = setTimeout(clear, 1000);
      const own = event.defaultPrevented;
      const zone = own ? undefined : zoneAt(event);
      for (const { element } of zones) {
        const state = element === zone?.element ? "over" : "ready";
        if (element.getAttribute(MARK) !== state) element.setAttribute(MARK, state);
      }
      if (own) { show({ text: "Thả file vào đây", tone: "over" }); return; }
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = zone ? "copy" : "none";
      const allowed = zone ? acceptText(zone.input.accept) : "";
      const name = zone ? nameOf(zone.input) : "";
      if (zone) show({ text: `Thả ${zone.input.multiple ? "file" : "1 file"} vào ${name ? `“${name}”` : "đây"}${allowed ? ` (${allowed})` : ""}`, tone: "over" });
      else show({ text: zones.length ? "Kéo file vào ô viền xanh" : "Màn hình này không có chỗ nhận file", tone: "info" });
    };

    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      const own = event.defaultPrevented;
      event.preventDefault();
      zones ??= findZones();
      const zone = own ? undefined : zoneAt(event);
      const items = [...(event.dataTransfer?.items ?? [])];
      const dropped = [...(event.dataTransfer?.files ?? [])];
      clear();
      if (!zone || !zone.input.isConnected || zone.input.matches(":disabled")) return;
      const warn = (text: string) => { show({ text, tone: "warn" }); warning = setTimeout(() => show(null), 6000); };
      if (items.some((item) => item.webkitGetAsEntry?.()?.isDirectory)) { warn("Không nhận cả thư mục. Hãy mở thư mục rồi kéo các file bên trong."); return; }
      const picked = pickDropped(dropped, zone.input.accept, zone.input.multiple);
      if (picked.warning) warn(picked.warning);
      if (!picked.files.length) return;
      const transfer = new DataTransfer();
      for (const file of picked.files) transfer.items.add(file);
      zone.input.files = transfer.files;
      zone.input.dispatchEvent(new Event("change", { bubbles: true }));
    };

    // Kéo ảnh có sẵn trên trang cũng báo là "Files": không phải file từ máy nên bỏ qua
    const start = () => { insidePage = true; };
    const end = () => { insidePage = false; };

    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    window.addEventListener("dragstart", start, true);
    window.addEventListener("dragend", end, true);
    window.addEventListener("pointerdown", end, true);
    return () => {
      clear();
      clearTimeout(warning);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
      window.removeEventListener("dragstart", start, true);
      window.removeEventListener("dragend", end, true);
      window.removeEventListener("pointerdown", end, true);
    };
  }, []);

  return hint && <div className={`file-drop-hint is-${hint.tone}`} role={hint.tone === "warn" ? "alert" : "status"}>{hint.text}</div>;
}

/**
 * Cầu nối giữa công cụ tính (chạy trong iframe sandbox, không đọc được phiên đăng nhập) và trang web.
 * Trang web gửi: load {data, name, owner, readonly}, fonts {fonts}, flush. Công cụ gửi: ready, change {data}, flushed, invalid.
 */
"use strict";
window.Embed = (() => {
  let api = null, readonly = true, live = false, last = "";
  const post = (message) => parent.postMessage({ calc: true, ...message }, "*");
  // Chỉ xem: khóa mọi ô nhập và nút, trừ các nút xem / xuất do từng công cụ khai báo (api.allow)
  function applyMode() {
    for (const el of document.querySelectorAll("input,select,button")) {
      const lock = readonly && !el.matches(api.allow) && !el.closest(".emb-dialog");
      if (lock && !el.disabled) { el.disabled = true; el.dataset.ro = "1"; }
      else if (!lock && el.dataset.ro) { el.disabled = false; delete el.dataset.ro; }
    }
    document.documentElement.classList.toggle("readonly", readonly);
  }
  function changed() {
    if (!live || readonly) return;
    const text = JSON.stringify(api.get());
    if (text === last) return;
    last = text;
    post({ type: "change", data: JSON.parse(text) });
  }
  function load(message) {
    const isNew = !message.data || !Object.keys(message.data).length;
    live = false; readonly = !!message.readonly;
    let ok = false;
    try { ok = api.load(isNew ? null : message.data, String(message.name || ""), !!message.owner) !== false; } catch (error) { console.error(error); }
    if (!ok) { readonly = true; applyMode(); post({ type: "invalid" }); return; }
    last = isNew ? "" : JSON.stringify(api.get());
    live = true; applyMode(); changed();
  }
  function dialog(message, cancel) {
    return new Promise((resolve) => {
      const box = document.createElement("dialog"), text = document.createElement("p"), row = document.createElement("div");
      box.className = "emb-dialog"; text.textContent = message; row.className = "emb-actions";
      const add = (label, value, primary) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label; if (primary) b.className = "pri"; b.onclick = (e) => { e.stopPropagation(); box.close(value); }; row.append(b); return b; };
      if (cancel) add("Hủy", "");
      const yes = add(cancel ? "Đồng ý" : "Đóng", "ok", true);
      box.append(text, row); box.onclose = () => { box.remove(); resolve(box.returnValue === "ok"); };
      document.body.append(box); box.showModal(); yes.focus();
    });
  }
  return {
    changed,
    confirm: (message) => dialog(message, true),
    alert: (message) => dialog(message, false),
    /** api: { load(data|null, name, owner), get(), allow } */
    start(tool) {
      api = tool;
      addEventListener("message", (event) => {
        if (event.source !== parent || parent === window || !event.data || !event.data.calc) return;
        if (event.data.type === "load") load(event.data);
        else if (event.data.type === "fonts") for (const font of event.data.fonts) document.fonts.add(new FontFace("Be Vietnam Pro", font.data, { weight: font.weight }));
        // Ô đang gõ có thể chờ tới 450 ms mới tính lại: đợi xong rồi mới báo để trang web lưu và thoát
        else if (event.data.type === "flush") setTimeout(() => { changed(); post({ type: "flushed" }); }, 500);
      });
      // Trong srcdoc, liên kết "#id" trỏ về địa chỉ trang mẹ: tự cuộn thay vì chuyển trang
      document.addEventListener("click", (event) => {
        const link = event.target.closest && event.target.closest('a[href^="#"]');
        if (link) { event.preventDefault(); document.querySelector(link.getAttribute("href")).scrollIntoView({ behavior: "smooth" }); }
      });
      new MutationObserver(applyMode).observe(document.body, { childList: true, subtree: true });
      applyMode();
      if (parent !== window) post({ type: "ready" });
    },
  };
})();

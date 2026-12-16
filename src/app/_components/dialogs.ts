import "./dialogs.css";

/**
 * Hộp thoại của web, thay window.confirm / prompt / alert của trình duyệt.
 * Dựng thẳng bằng DOM nên gọi được từ bất kỳ đâu; <dialog> nằm trên mọi lớp phủ khác.
 */
function open(message: string, options: { input?: string | undefined; cancel: boolean; danger: boolean; ok: string }): Promise<{ ok: boolean; value: string }> {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "app-dialog";
    const form = document.createElement("form");
    form.method = "dialog";
    const text = document.createElement("p");
    text.textContent = message;
    form.append(text);
    let input: HTMLTextAreaElement | null = null;
    if (options.input !== undefined) {
      input = document.createElement("textarea");
      input.rows = 3; input.value = options.input; input.setAttribute("aria-label", message);
      form.append(input);
    }
    const row = document.createElement("div");
    row.className = "app-dialog-actions";
    const button = (label: string, value: string, className: string) => {
      const element = document.createElement("button");
      element.type = "submit"; element.value = value; element.className = className; element.textContent = label;
      return element;
    };
    const yes = button(options.ok, "ok", `button ${options.danger ? "danger" : "primary"}`);
    if (options.cancel) row.append(button("Hủy", "cancel", "button"));
    row.append(yes);
    form.append(row);
    dialog.append(form);
    // Phím Esc chỉ đóng hộp này, không lan xuống đóng luôn cửa sổ bên dưới
    dialog.addEventListener("keydown", (event) => event.stopPropagation());
    dialog.addEventListener("close", () => {
      const result = { ok: dialog.returnValue === "ok", value: input?.value ?? "" };
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
    (input ?? yes).focus();
  });
}

const DANGER = /^(Xóa|Bỏ|Khóa|Hủy|Gỡ|Thu hồi)|chắc chắn muốn xóa/;
export async function confirmDialog(message: string): Promise<boolean> {
  return (await open(message, { cancel: true, danger: DANGER.test(message), ok: "Đồng ý" })).ok;
}
export async function promptDialog(message: string, initial = ""): Promise<string | null> {
  const result = await open(message, { input: initial, cancel: true, danger: false, ok: "Đồng ý" });
  return result.ok ? result.value : null;
}
export async function alertDialog(message: string): Promise<void> {
  await open(message, { cancel: false, danger: false, ok: "Đóng" });
}

/** Quy tắc nhận file kéo thả vào ô chọn file: cùng điều kiện accept / multiple như khi bấm nút chọn. */
const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "avif", "svg", "tif", "tiff"];
const LABELS: Readonly<Record<string, string>> = {
  "image/*": "ảnh", "application/pdf": ".pdf", "application/json": ".json", "application/zip": ".zip", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
};
type NamedFile = { readonly name: string; readonly type: string };

const tokensOf = (accept: string) => accept.split(",").map((token) => token.trim().toLowerCase()).filter(Boolean);

/** File có hợp với thuộc tính accept không (đuôi file, loại MIME, hoặc nhóm như image/*). */
export function acceptsFile(accept: string, file: NamedFile): boolean {
  const tokens = tokensOf(accept);
  if (!tokens.length) return true;
  const name = file.name.toLowerCase(), type = file.type.toLowerCase();
  return tokens.some((token) => {
    if (token.startsWith(".")) return name.endsWith(token);
    if (!token.endsWith("/*")) return type === token;
    // Windows không biết loại của một số ảnh (HEIC…) nên type trống: xem đuôi file
    return type.startsWith(token.slice(0, -1)) || (token === "image/*" && !type && IMAGE_EXTENSIONS.includes(name.split(".").pop()!));
  });
}

/** accept viết cho người đọc: ".pdf, ảnh". Trống = nhận mọi loại. */
export function acceptText(accept: string): string {
  const labels = tokensOf(accept).flatMap((token) => (token.startsWith(".") ? [token] : LABELS[token] ? [LABELS[token]] : []));
  return [...new Set(labels)].join(", ");
}

/** Chọn file được nhận từ các file vừa thả; warning nói rõ file nào bị bỏ và vì sao. */
export function pickDropped<T extends NamedFile>(files: readonly T[], accept: string, multiple: boolean): { files: T[]; warning: string } {
  const fits = files.filter((file) => acceptsFile(accept, file));
  const wrong = files.filter((file) => !fits.includes(file));
  const taken = multiple ? fits : fits.slice(0, 1);
  const allowed = acceptText(accept);
  const warnings = [
    ...(wrong.length ? [`Không nhận ${wrong.map((file) => file.name).join(", ")}${allowed ? `. Chỗ này chỉ nhận: ${allowed}` : ""}`] : []),
    ...(taken.length < fits.length ? [`Chỗ này chỉ nhận 1 file, đã lấy ${taken[0]!.name}`] : []),
  ];
  return { files: taken, warning: warnings.length ? `${warnings.join(". ")}.` : "" };
}

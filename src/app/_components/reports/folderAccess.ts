"use client";
import type { FolderFile } from "../../../modules/projects/monthlyFolder";

/**
 * Liên kết folder trên máy người dùng (Chrome / Edge: File System Access API). Chỉ đọc danh sách file và tạo folder con MỚI:
 * không xóa, đổi tên hay ghi đè file có sẵn (chỉ chuyển vào folder con "File cu" khi người dùng để chọn ô Dọn folder); riêng bộ file dùng chung do app tạo (FolderSync.tsx) thì được ghi đè. Trình duyệt khác: chọn folder qua ô chọn tệp, kết quả tải về dạng .zip.
 */
type FileHandle = { kind: "file"; name: string; getFile(): Promise<File>; createWritable(): Promise<WritableStream & { write(data: BlobPart): Promise<void>; close(): Promise<void> }> };
type Permission = { mode: "read" | "readwrite" };
export type FolderHandle = {
  kind: "directory"; name: string;
  values(): AsyncIterableIterator<FileHandle | FolderHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FolderHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
  removeEntry(name: string): Promise<void>;
  queryPermission(options: Permission): Promise<PermissionState>;
  requestPermission(options: Permission): Promise<PermissionState>;
};
type PickerWindow = Window & { showDirectoryPicker?: (options?: { id?: string; mode?: "read" | "readwrite" }) => Promise<FolderHandle> };

export const TEMPLATE_FOLDER = "Bo mau bao cao thang";
/** Folder con cất các file người dùng tự đặt tên, để ngoài folder mỗi phần chỉ còn một file. */
export const ARCHIVE_FOLDER = "File cu";
const MAX_DEPTH = 3;
const MAX_FILES = 2000;

export const canLinkFolder = () => typeof window !== "undefined" && typeof (window as PickerWindow).showDirectoryPicker === "function";
/** Mở hộp chọn folder; người dùng bấm Hủy thì trả null. */
export async function pickFolder(mode: Permission["mode"]): Promise<FolderHandle | null> {
  try { return await (window as PickerWindow).showDirectoryPicker!({ id: "tnm-bao-cao-thang", mode }); } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}
export async function allow(handle: FolderHandle, mode: Permission["mode"]): Promise<boolean> {
  return (await handle.queryPermission({ mode })) === "granted" || (await handle.requestPermission({ mode })) === "granted";
}

export type LinkedFile = FolderFile & { open: () => Promise<File> };
const entry = (path: string, file: File, open: () => Promise<File>): LinkedFile => ({ path, name: file.name, size: file.size, modified: file.lastModified, open });

/** Danh sách file trong folder (kể cả folder con, bỏ các bộ mẫu app đã tạo). */
export async function listFolder(root: FolderHandle): Promise<LinkedFile[]> {
  const out: LinkedFile[] = [];
  const walk = async (dir: FolderHandle, prefix: string, depth: number): Promise<void> => {
    for await (const item of dir.values()) {
      if (out.length >= MAX_FILES) return;
      if (item.kind === "file") out.push(entry(`${prefix}${item.name}`, await item.getFile(), () => item.getFile()));
      else if (depth < MAX_DEPTH && !item.name.startsWith(TEMPLATE_FOLDER) && item.name !== ARCHIVE_FOLDER) await walk(item, `${prefix}${item.name}/`, depth + 1);
    }
  };
  await walk(root, "", 1);
  return out;
}
export const listPicked = (files: readonly File[]): LinkedFile[] => files.slice(0, MAX_FILES).map((file) => entry(file.webkitRelativePath.split("/").slice(1).join("/") || file.name, file, async () => file));

/** Folder con theo tên; chưa có thì null, hoặc tạo mới khi create. */
export async function subfolder(root: FolderHandle, name: string, create: boolean): Promise<FolderHandle | null> {
  try { return await root.getDirectoryHandle(name, { create }); } catch (error) {
    if (!create && error instanceof DOMException && error.name === "NotFoundError") return null;
    throw new Error(`Không mở được folder "${name}".`);
  }
}

/** Tạo folder con chưa có tên đó (đã có thì thêm (2), (3)…) nên không bao giờ đè lên file cũ. */
async function newSubfolder(root: FolderHandle, name: string): Promise<FolderHandle> {
  for (let index = 1; index < 100; index += 1) {
    const candidate = index === 1 ? name : `${name} (${index})`;
    try { await root.getDirectoryHandle(candidate); } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return root.getDirectoryHandle(candidate, { create: true });
      if (!(error instanceof DOMException && error.name === "TypeMismatchError")) throw error;
    }
  }
  throw new Error("Folder đã có quá nhiều bản cùng tên.");
}

export type WriteItem = { name: string; data: () => Promise<Blob> };
/** Ghi các file vào một folder con mới; trả tên folder đã tạo. File lớn được chép theo luồng, không nạp hết vào bộ nhớ. */
export async function writeNewFolder(root: FolderHandle, name: string, items: readonly WriteItem[], onProgress: (text: string) => void): Promise<string> {
  if (!(await allow(root, "readwrite"))) throw new Error("Chưa cho phép ghi vào folder nên chưa tạo được. Bấm lại và chọn Cho phép.");
  const target = await newSubfolder(root, name);
  for (const [index, item] of items.entries()) {
    onProgress(`Đang ghi ${index + 1}/${items.length}…`);
    const file = await target.getFileHandle(item.name, { create: true });
    await (await item.data()).stream().pipeTo(await file.createWritable());
  }
  return target.name;
}

/** Đọc file ngay trong folder, hoặc trong "File cu/"; chưa có thì null. */
export async function readOwnFile(root: FolderHandle, name: string): Promise<ArrayBuffer | null> {
  const inside = name.startsWith(`${ARCHIVE_FOLDER}/`);
  try { return await (await (await (inside ? await root.getDirectoryHandle(ARCHIVE_FOLDER) : root).getFileHandle(inside ? name.slice(ARCHIVE_FOLDER.length + 1) : name)).getFile()).arrayBuffer(); } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return null;
    throw error;
  }
}
/** Tên các file nằm ngay trong folder (không tính folder con). */
export async function rootFiles(root: FolderHandle): Promise<string[]> {
  const out: string[] = [];
  for await (const item of root.values()) if (item.kind === "file") out.push(item.name);
  return out;
}
/** Tên các folder con nằm ngay trong folder. */
export async function subfolderNames(root: FolderHandle): Promise<string[]> {
  const out: string[] = [];
  for await (const item of root.values()) if (item.kind === "directory") out.push(item.name);
  return out;
}
/** Các file đã cất: "File cu/tên". */
export async function archivedFiles(root: FolderHandle): Promise<string[]> {
  try { return (await rootFiles(await root.getDirectoryHandle(ARCHIVE_FOLDER))).map((name) => `${ARCHIVE_FOLDER}/${name}`); } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return [];
    throw error;
  }
}
/** Cất một file vào "File cu": chép, đọc lại thấy đúng y hệt rồi mới bỏ bản ở ngoài. Trùng tên thì thêm (2), (3)…; lỗi thì file ngoài còn nguyên. */
export async function archiveFile(root: FolderHandle, name: string): Promise<void> {
  const bytes = await readOwnFile(root, name);
  if (!bytes) return;
  const target = await root.getDirectoryHandle(ARCHIVE_FOLDER, { create: true });
  const taken = new Set((await rootFiles(target)).map((item) => item.toLowerCase()));
  const dot = name.lastIndexOf("."), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
  let free = name;
  for (let index = 2; taken.has(free.toLowerCase()); index += 1) free = `${stem} (${index})${ext}`;
  await writeOwnFile(target, free, new Uint8Array(bytes));
  const copy = await readOwnFile(target, free), one = new Uint8Array(bytes), two = new Uint8Array(copy ?? new ArrayBuffer(0));
  if (one.length !== two.length || one.some((value, index) => value !== two[index])) { await target.removeEntry(free).catch(() => undefined); throw new Error(`Chưa cất được file "${name}".`); }
  // Đang mở trong Excel thì Windows không cho bỏ: bỏ bản chép, giữ bản ngoài
  try { await root.removeEntry(name); } catch { await target.removeEntry(free).catch(() => undefined); throw new Error(`File "${name}" đang mở nên chưa cất được.`); }
}
/** Chép file nằm ngay trong folder cha sang folder của tháng. File gốc giữ nguyên; bên kia đã có file trùng tên thì không đè. */
export async function copyFiles(root: FolderHandle, target: FolderHandle, names: readonly string[]): Promise<void> {
  const taken = new Set((await rootFiles(target)).map((name) => name.toLowerCase()));
  for (const name of names) {
    const bytes = await readOwnFile(root, name);
    if (!bytes) throw new Error(`Không còn thấy file "${name}".`);
    if (taken.has(name.toLowerCase())) {
      // Lần chép trước dừng giữa chừng: file đã sang rồi thì bỏ qua
      const there = new Uint8Array(await readOwnFile(target, name) ?? new ArrayBuffer(0)), one = new Uint8Array(bytes);
      if (one.length === there.length && one.every((value, index) => value === there[index])) continue;
      throw new Error(`Folder "${target.name}" đã có file "${name}" khác nội dung nên chưa chép.`);
    }
    await writeOwnFile(target, name, new Uint8Array(bytes));
  }
}
export const removeOwnFile = (root: FolderHandle, name: string) => root.removeEntry(name);
/** Ghi một file của bộ dùng chung (thay bản cũ). File đang mở trong Excel thì Windows không cho ghi. */
export async function writeOwnFile(root: FolderHandle, name: string, bytes: Uint8Array): Promise<void> {
  try {
    const output = await (await root.getFileHandle(name, { create: true })).createWritable();
    await output.write(bytes as BlobPart);
    await output.close();
  } catch { throw new Error(`Chưa ghi được file "${name}". Nếu file đang mở trong Excel thì đóng lại rồi bấm lần nữa.`); }
}

/** Nhớ folder đã liên kết theo dự án, chỉ trên trình duyệt này. */
const DB = "tnm-folder-links";
function store<T>(mode: IDBTransactionMode, run: (value: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DB, 1);
    opening.onupgradeneeded = () => { opening.result.createObjectStore("links"); };
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const request = run(opening.result.transaction("links", mode).objectStore("links"));
      request.onsuccess = () => { resolve(request.result); opening.result.close(); };
      request.onerror = () => { reject(request.error); opening.result.close(); };
    };
  });
}
export const rememberFolder = (projectId: string, handle: FolderHandle) => store("readwrite", (links) => links.put(handle, projectId)).then(() => undefined, () => undefined);
export const forgetFolder = (projectId: string) => store("readwrite", (links) => links.delete(projectId)).then(() => undefined, () => undefined);
export const savedFolder = (projectId: string): Promise<FolderHandle | null> => store<FolderHandle | undefined>("readonly", (links) => links.get(projectId)).then((value) => value ?? null, () => null);

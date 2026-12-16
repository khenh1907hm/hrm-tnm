import * as ImagePicker from "expo-image-picker";
import { router, useFocusEffect, useLocalSearchParams, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { NumberField, TextField } from "@/components/Fields";
import { FormPopup, type PopupState } from "@/components/FormPopup";
import { GradientButton, SecondaryButton } from "@/components/GradientButton";
import { LogoLoader } from "@/components/LogoLoader";
import { NotificationBell } from "@/components/NotificationBell";
import { Card, Screen } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { ROLE_LABEL } from "@/lib/approvals";
import { dmy } from "@/lib/dates";
import { errorText } from "@/lib/errors";
import {
  canPickFiles, collectDocs, FILE_KINDS, loadFiles, loadTasks, pay, PAY_LABEL, pickFiles, receive, STATUS_LABEL, stockIn, uploadFile, uploadPhoto,
  loadHome, submitOrder, type MyOrder, type OrderFile, type OrderTask, type PurchaseHome, type TaskOrder, type TaskPayment, loadProofs, checkProof, type PaymentProofs } from "@/lib/orders";
import { positionsText, useFeatures, type FeatureKey } from "@/lib/roleFeatures";
import { colors, fonts, radius, space, text } from "@/lib/theme";

/** Nhóm việc trên màn hình: chức năng nào bật thì thấy việc đó (quyền thật vẫn do máy chủ kiểm tra). */
const GROUPS: { key: FeatureKey; label: string; tasks: OrderTask[] }[] = [
  { key: "docs", label: "Chứng từ, QA/QC", tasks: ["upload", "docs"] },
  { key: "receive", label: "Nhận hàng", tasks: ["receive"] },
  { key: "stock", label: "Nhập kho", tasks: ["stock"] },
  { key: "pay", label: "Thực hiện chi", tasks: ["pay"] },
];
const vnd = (value: number) => `${value.toLocaleString("vi-VN")} đ`;

type Job = { title: string; lines: { label: string; value: string }[]; confirm: string; done: string; work: () => Promise<void> };
type Run = (job: Job) => void;

function Check({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.check} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
      <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.tick}>✓</Text> : null}</View>
      <Text style={styles.checkText}>{label}</Text>
    </Pressable>
  );
}

/** Chụp ảnh / chọn ảnh, PDF rồi tải lên một loại tệp của đơn (dùng chung cho chứng từ, nhận hàng, nhập kho). */
function useUploader(orderId: string, kind: string, onDone: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const send = async (work: () => Promise<number>) => {
    try {
      const count = await work();
      if (count) { toast(`Đã tải lên ${count} tệp.`, "ok"); onDone(); }
    } catch (error) { toast(errorText(error), "err"); } finally { setBusy(null); }
  };
  const photos = (source: "camera" | "library") => send(async () => {
    const permission = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { toast("Hãy cho phép app dùng camera / thư viện ảnh.", "warn"); return 0; }
    const result = source === "camera"
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.9 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: 8, quality: 0.9 });
    if (result.canceled) return 0;
    for (const [index, asset] of result.assets.entries()) {
      setBusy(`Đang tải ${index + 1}/${result.assets.length}…`);
      await uploadPhoto(orderId, kind, asset, index);
    }
    return result.assets.length;
  });
  const documents = () => send(async () => {
    const picked = await pickFiles();
    for (const [index, file] of picked.entries()) {
      setBusy(`Đang tải ${index + 1}/${picked.length}…`);
      await uploadFile(orderId, kind, file);
    }
    return picked.length;
  });
  return { busy, photos, documents };
}

function UploadButtons({ busy, photos, documents }: ReturnType<typeof useUploader>) {
  return busy ? <Text style={styles.note}>{busy}</Text> : (
    <View style={styles.row}>
      <View style={{ flex: 1 }}><SecondaryButton label="Chụp ảnh" onPress={() => void photos("camera")} /></View>
      <View style={{ flex: 1 }}><SecondaryButton label={canPickFiles ? "Ảnh / PDF" : "Chọn ảnh"} onPress={() => void (canPickFiles ? documents() : photos("library"))} /></View>
    </View>
  );
}

function FileLinks({ files }: { files: readonly OrderFile[] }) {
  return <>{files.map((f) => (
    <Pressable key={f.id} onPress={() => { if (f.url) void Linking.openURL(f.url); }} accessibilityRole="link"><Text style={styles.file} numberOfLines={1}>📄 {f.name}</Text></Pressable>
  ))}</>;
}

/** Tệp bằng chứng bắt buộc của một bước (nhận hàng: delivery, nhập kho: stock): chụp hoặc tải lên, báo số tệp đã có. */
function ProofFiles({ orderId, kind, label, onCount }: { orderId: string; kind: string; label: string; onCount: (count: number) => void }) {
  const [files, setFiles] = useState<OrderFile[] | null>(null);
  const reload = useCallback(() => { void loadFiles(orderId, [kind]).then(setFiles, () => setFiles([])); }, [orderId, kind]);
  useEffect(reload, [reload]);
  useEffect(() => { onCount(files?.length ?? 0); }, [files, onCount]);
  const uploader = useUploader(orderId, kind, reload);
  return (
    <View style={styles.proof}>
      <Text style={styles.itemName}>{label} <Text style={styles.required}>(bắt buộc)</Text></Text>
      {files === null ? <Text style={styles.note}>Đang tải tệp…</Text>
        : files.length ? <FileLinks files={files} />
          : <Text style={[styles.note, { color: colors.warn }]}>Chưa có tệp: chụp ảnh hoặc tải lên ít nhất một tệp.</Text>}
      <UploadButtons {...uploader} />
    </View>
  );
}

function DocsForm({ order, canCollect, run }: { order: TaskOrder; canCollect: boolean; run: Run }) {
  const toast = useToast();
  const [kind, setKind] = useState<string>("docs");
  const [files, setFiles] = useState<OrderFile[] | null>(null);
  const [note, setNote] = useState("");
  const reload = useCallback(() => { void loadFiles(order.id).then(setFiles, () => setFiles([])); }, [order.id]);
  useEffect(reload, [reload]);
  const countOf = (key: string) => files?.filter((f) => f.kind === key).length ?? 0;
  const uploader = useUploader(order.id, kind, reload);
  return (
    <View style={styles.form}>
      <View style={styles.chips}>{FILE_KINDS.map((item) => (
        <Pressable key={item.kind} onPress={() => setKind(item.kind)} style={[styles.chip, kind === item.kind && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: kind === item.kind }}>
          <Text style={[styles.chipText, kind === item.kind && styles.chipTextOn]}>{item.label} ({countOf(item.kind)})</Text>
        </Pressable>
      ))}</View>
      <FileLinks files={files?.filter((f) => f.kind === kind) ?? []} />
      <UploadButtons {...uploader} />
      {canCollect ? <>
        <TextField label="Ghi chú chứng từ" value={note} onChange={setNote} placeholder="vd: HĐ GTGT số…, CO/CQ, BBGN" />
        {!countOf("docs") && <Text style={[styles.note, { color: colors.warn }]}>Bắt buộc: chụp hoặc tải lên ít nhất một tệp ở mục “Hóa đơn, chứng từ”.</Text>}
        <GradientButton label="Đã thu đủ chứng từ" onPress={() => {
          if (!countOf("docs")) { toast("Chụp hoặc tải lên ít nhất một hóa đơn / chứng từ trước.", "err"); return; }
          run({
            title: "Đã thu đủ chứng từ?", confirm: "Xác nhận đủ", done: "Đã ghi nhận đủ chứng từ.", work: () => collectDocs(order.id, note),
            lines: [{ label: "Đơn", value: order.code }, { label: "CO/CQ, QA/QC", value: `${countOf("quality")} tệp` }, { label: "Hóa đơn, chứng từ", value: `${countOf("docs")} tệp` }],
          });
        }} />
      </> : <Text style={styles.note}>{order.docsDone ? "Đơn đã thu đủ chứng từ." : "Tải tệp NCC gửi; người lập đơn sẽ bấm “Đã thu đủ chứng từ”."}</Text>}
    </View>
  );
}

function ReceiveForm({ order, run }: { order: TaskOrder; run: Run }) {
  const toast = useToast();
  const [qty, setQty] = useState<Record<string, { got: number | null; ok: number | null }>>(() => Object.fromEntries(order.items.map((i) => [i.id, { got: i.quantity, ok: i.quantity }])));
  const [recordNo, setRecordNo] = useState("");
  const [signed, setSigned] = useState(false);
  const [note, setNote] = useState("");
  const [proofs, setProofs] = useState(0);
  const submit = () => {
    if (!proofs) { toast("Chụp hoặc tải lên ít nhất một ảnh biên bản giao nhận / hàng nhận trước.", "err"); return; }
    if (order.usesChain && (!recordNo.trim() || !signed)) { toast("Nhập số biên bản giao nhận và tick hai bên đã ký.", "err"); return; }
    const lines = order.items.map((i) => ({ id: i.id, qty: qty[i.id]?.got ?? 0, accepted: Math.min(qty[i.id]?.ok ?? 0, qty[i.id]?.got ?? 0) }));
    const off = order.items.filter((i, index) => lines[index]!.accepted !== i.quantity).length;
    run({
      title: "Ghi nhận nhận hàng?", confirm: "Nhận hàng", done: "Đã ghi nhận hàng và kết quả kiểm đếm.", work: () => receive(order.id, lines, note, recordNo, signed),
      lines: [{ label: "Đơn", value: order.code }, { label: "Dòng hàng", value: `${lines.length}${off ? `, ${off} dòng khác số đặt` : ", đủ số đặt"}` }, ...(recordNo.trim() ? [{ label: "Biên bản", value: recordNo.trim() }] : [])],
    });
  };
  return (
    <View style={styles.form}>
      <Text style={styles.note}>{order.qualityFiles ? `Đã có ${order.qualityFiles} tệp CO/CQ, QA/QC.` : "Chưa có CO/CQ, QA/QC của lô hàng."}</Text>
      {order.items.map((i) => (
        <View key={i.id} style={styles.item}>
          <Text style={styles.itemName}>{i.name}{i.spec ? ` · ${i.spec}` : ""}</Text>
          <Text style={styles.note}>Đặt {i.quantity.toLocaleString("vi-VN")} {i.unit}</Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}><NumberField label="Nhận" value={qty[i.id]?.got ?? null} onChange={(v) => setQty((c) => ({ ...c, [i.id]: { got: v, ok: c[i.id]?.ok === c[i.id]?.got ? v : c[i.id]?.ok ?? v } }))} /></View>
            <View style={{ flex: 1 }}><NumberField label="Đạt" accent value={qty[i.id]?.ok ?? null} onChange={(v) => setQty((c) => ({ ...c, [i.id]: { got: c[i.id]?.got ?? null, ok: v } }))} /></View>
          </View>
        </View>
      ))}
      <TextField label={`Số biên bản giao nhận${order.usesChain ? " (bắt buộc)" : ""}`} value={recordNo} onChange={setRecordNo} placeholder="vd: BBGN-01" />
      <Check on={signed} label="Biên bản đã có chữ ký hai bên" onPress={() => setSigned(!signed)} />
      <TextField label="Ghi chú" value={note} onChange={setNote} placeholder="vd: thiếu 2 cái, móp 1 cái" />
      <ProofFiles orderId={order.id} kind="delivery" label="Ảnh biên bản giao nhận, hàng nhận" onCount={setProofs} />
      <GradientButton label="Nhận hàng, kiểm đếm" onPress={submit} />
    </View>
  );
}

function StockForm({ order, run }: { order: TaskOrder; run: Run }) {
  const toast = useToast();
  const [proofs, setProofs] = useState(0);
  const [receiptNo, setReceiptNo] = useState("");
  const [place, setPlace] = useState("");
  const [note, setNote] = useState("");
  return (
    <View style={styles.form}>
      <Text style={[styles.note, !order.qualityFiles && { color: colors.warn }]}>
        {order.qualityFiles ? `Đã có ${order.qualityFiles} tệp CO/CQ, QA/QC.` : "Chưa có CO/CQ, QA/QC: nên xin người lập đơn tải lên trước khi nhập kho (vẫn nhập kho được)."}
      </Text>
      <TextField label="Số phiếu nhập kho" value={receiptNo} onChange={setReceiptNo} placeholder="Để trống: tự đánh số" />
      <TextField label="Kho / vị trí" value={place} onChange={setPlace} placeholder="vd: Kho công trường, kệ A2" />
      <TextField label="Ghi chú" value={note} onChange={setNote} />
      <ProofFiles orderId={order.id} kind="stock" label="Ảnh phiếu nhập kho, hàng trong kho" onCount={setProofs} />
      <GradientButton label="Nhập kho" onPress={() => {
        if (!proofs) { toast("Chụp hoặc tải lên ít nhất một ảnh phiếu nhập kho / hàng trong kho trước.", "err"); return; }
        run({
          title: "Nhập kho đơn này?", confirm: "Nhập kho", done: "Đã nhập kho.", work: () => stockIn(order.id, receiptNo, place, note),
          lines: [{ label: "Đơn", value: order.code }, { label: "Bằng chứng", value: `${proofs} tệp` }, { label: "CO/CQ, QA/QC", value: `${order.qualityFiles} tệp` }, ...(place.trim() ? [{ label: "Vị trí", value: place.trim() }] : [])],
        });
      }} />
    </View>
  );
}

/** Phải có chứng từ chi và số tiền máy đọc được khớp số phải trả mới ghi nhận đã chi. */
function PaymentCheck({ orderId, payment, onPay }: { orderId: string; payment: TaskPayment; onPay: () => void }) {
  const toast = useToast();
  const [proofs, setProofs] = useState<PaymentProofs | null>(null);
  const [reading, setReading] = useState(false);
  const reload = useCallback(() => loadProofs(orderId, payment.id).then((next) => { setProofs(next); return next; }), [orderId, payment.id]);
  useEffect(() => { void reload().catch((error) => toast(errorText(error), "err")); }, [reload, toast]);
  const read = async (ids: string[]) => {
    setReading(true);
    try {
      for (const id of ids) if (await checkProof(payment.id, id)) toast("Giao dịch này đã ghi ở tệp khác, không tính hai lần.", "warn");
      await reload();
    } catch (error) { toast(errorText(error), "err"); await reload().catch(() => undefined); } finally { setReading(false); }
  };
  // Tải xong thì đọc luôn những tệp chưa đọc cho khoản này
  const uploader = useUploader(orderId, "payment_proof", () => { void reload().then((next) => (next.check ? read(next.waiting.map((file) => file.id)) : undefined)); });
  const mine = proofs?.mine ?? [];
  const sum = mine.reduce((total, proof) => total + (proof.amount ?? 0), 0);
  const check = proofs?.check ?? true;
  const attached = [...mine, ...(proofs?.waiting ?? [])];
  const matched = check ? mine.some((proof) => proof.amount === payment.amount) || (mine.length > 0 && sum === payment.amount) : attached.length > 0;
  return (
    <View style={styles.proof}>
      <Text style={styles.itemName}>Chứng từ chi <Text style={styles.required}>(bắt buộc)</Text></Text>
      {check ? null : attached.map((file) => <Text key={file.id} style={styles.note}>Đã gửi: {file.name}</Text>)}
      {check && mine.map((proof) => <Text key={proof.id} style={styles.note}>{proof.name}: {proof.amount === null ? "không đọc được số tiền" : `đọc được ${vnd(proof.amount)}`}</Text>)}
      {check && proofs?.waiting.map((file) => (
        <Pressable key={file.id} onPress={() => { if (!reading) void read([file.id]); }} accessibilityRole="button">
          <Text style={[styles.note, { color: colors.warn }]}>{file.name}: chưa đọc. Bấm để đọc số tiền.</Text>
        </Pressable>
      ))}
      {reading ? <Text style={styles.note}>Đang đọc số tiền trên chứng từ…</Text>
        : !check ? null
        : matched ? <Text style={[styles.note, { color: "#15803d" }]}>Khớp số tiền phải trả.</Text>
          : mine.length ? <Text style={[styles.note, { color: colors.warn }]}>Chưa khớp: phải trả {vnd(payment.amount)}, chứng từ đọc được {vnd(sum)}.</Text> : null}
      <UploadButtons {...uploader} />
      <GradientButton label="Ghi nhận đã chi" onPress={() => {
        if (!matched) { toast(mine.length ? "Số tiền trên chứng từ chưa khớp số phải trả." : "Tải chứng từ chi (ảnh hoặc PDF) trước.", "err"); return; }
        onPay();
      }} />
    </View>
  );
}

function PayForm({ order, run }: { order: TaskOrder; run: Run }) {
  const [method, setMethod] = useState("Chuyển khoản");
  const ask = (p: TaskPayment) => run({
    title: "Xác nhận đã chi?", confirm: "Đã chi", done: "Đã ghi nhận chi.", work: () => pay(p.id, method),
    lines: [{ label: "Đề nghị", value: `${p.rfp} · ${PAY_LABEL[p.kind] ?? p.kind}` }, { label: "Số tiền", value: vnd(p.amount) }, { label: "Trả cho", value: p.payee || order.supplier || "—" }, { label: "Hình thức", value: method }],
  });
  return (
    <View style={styles.form}>
      <TextField label="Hình thức chi" value={method} onChange={setMethod} placeholder="vd: Chuyển khoản, tiền mặt" />
      {order.payments.map((p) => (
        <View key={p.id} style={styles.item}>
          <Text style={styles.itemName}>{p.rfp} · {PAY_LABEL[p.kind] ?? p.kind}</Text>
          <Text style={styles.money}>{vnd(p.amount)}</Text>
          <Text style={styles.note}>Trả cho {p.payee || order.supplier || "—"}</Text>
          <PaymentCheck orderId={order.id} payment={p} onPay={() => ask(p)} />
        </View>
      ))}
    </View>
  );
}

/** Đơn của tôi đang ở đâu, chờ ai (câu ngắn cho người lập). */
function whereNow(o: MyOrder): string {
  if (o.status === "draft") return "Chưa gửi duyệt.";
  if (o.status === "submitted") return o.usesChain ? `Chờ ${o.waitingRole ? ROLE_LABEL[o.waitingRole] ?? o.waitingRole : "ký"} duyệt.` : "Chờ sếp duyệt.";
  if (o.status === "rejected") return `Bị trả về: ${o.decisionNote || "xem lý do ở web"}`;
  if (o.status === "approved") return o.usesChain && !o.issued ? "Đã duyệt, chờ phát hành PO (làm trên web)." : "Đã duyệt, chờ đặt hàng.";
  if (o.status === "ordered") return o.expected ? `Đang giao, hẹn ${dmy(o.expected)}.` : "Đang giao.";
  if (o.status === "received") return !o.stocked ? "Đã nhận hàng, chờ nhập kho." : !o.docsDone ? "Đã nhập kho, chờ thu chứng từ." : "Chờ thanh toán, hoàn tất.";
  return o.status === "completed" ? "Đã hoàn tất." : o.decisionNote || "Đã hủy.";
}

function MyOrderCard({ order, run }: { order: MyOrder; run: Run }) {
  const editable = order.status === "draft" || order.status === "rejected";
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <Text style={styles.code} numberOfLines={1}>{order.code}</Text>
        <Text style={[styles.badge, order.status === "rejected" && styles.badgeBad, order.status === "completed" && styles.badgeOk]}>{STATUS_LABEL[order.status] ?? order.status}</Text>
      </View>
      <Text style={styles.title} numberOfLines={2}>{order.title}</Text>
      <Text style={styles.note}>{[order.projectCode === "VP" ? "Văn phòng" : order.projectCode, order.supplier, order.total ? vnd(order.total) : ""].filter(Boolean).join(" · ")}</Text>
      <Text style={[styles.where, order.status === "rejected" && { color: colors.bad }]}>{whereNow(order)}</Text>
      {editable ? (
        <View style={styles.row}>
          <View style={{ flex: 1 }}><SecondaryButton label="Sửa đơn" onPress={() => router.push(`/order-new?id=${order.id}` as Href)} /></View>
          <View style={{ flex: 1 }}><GradientButton label="Gửi duyệt" onPress={() => run({
            title: "Gửi duyệt đơn này?", confirm: "Gửi duyệt", done: "Đã gửi duyệt.", work: () => submitOrder(order.id),
            lines: [{ label: "Đơn", value: order.code }, { label: "Nội dung", value: order.title }],
          })} /></View>
        </View>
      ) : null}
    </Card>
  );
}

/** MUA HÀNG (tab của mọi vai trò): việc cần làm theo chức danh (chứng từ, nhận hàng, nhập kho, chi), đơn của tôi, lập đơn mới. */
export default function OrdersScreen() {
  const mine = useFeatures();
  const params = useLocalSearchParams<{ tab?: string; at?: string }>();
  const [orders, setOrders] = useState<TaskOrder[] | null>(null);
  const [home, setHome] = useState<PurchaseHome | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [pickedView, setView] = useState<"tasks" | "mine" | null>(null);
  const [picked, setPicked] = useState<FeatureKey | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [popup, setPopup] = useState<PopupState>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [tasks, next] = await Promise.all([loadTasks(), loadHome()]);
      setOrders(tasks); setHome(next); setProblem(null);
    } catch (error) { setProblem(errorText(error)); setOrders((current) => current ?? []); } finally { setRefreshing(false); }
  }, []);
  // Mở tab (hoặc quay lại sau khi lập đơn) là tải lại
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  // Lập đơn xong quay về đây: mở "Đơn của tôi" (at đổi mỗi lần)
  useEffect(() => { if (params.tab === "mine") setView("mine"); }, [params.tab, params.at]);

  const groups = GROUPS.filter((g) => mine?.features.includes(g.key));
  const ordersOf = (group: (typeof GROUPS)[number]) => (orders ?? []).filter((o) => o.tasks.some((t) => group.tasks.includes(t)));
  // Mở sẵn nhóm đang có việc phải làm (nhóm chứng từ chỉ khi các nhóm khác trống)
  const active = groups.find((g) => g.key === picked) ?? groups.find((g) => g.key !== "docs" && ordersOf(g).length > 0) ?? groups[0] ?? null;
  const list = active ? ordersOf(active) : [];
  const todo = (orders ?? []).filter((o) => o.tasks.some((t) => t !== "upload" && groups.some((g) => g.tasks.includes(t)))).length;
  const myOrders = home?.orders ?? [];
  const view = pickedView ?? (todo > 0 ? "tasks" : "mine");

  const run: Run = (next) => { setJob(next); setPopup({ kind: "confirm", title: next.title, lines: next.lines, confirmLabel: next.confirm }); };
  const confirm = async () => {
    if (!job) return;
    setPopup({ kind: "busy", title: "Đang lưu…" });
    try {
      await job.work();
      setPopup({ kind: "success", title: "Xong", message: job.done, actionLabel: "Đóng" });
      setOpen(null);
      void load();
    } catch (error) { setPopup({ kind: "error", title: "Chưa lưu được", message: errorText(error) }); }
  };

  return (
    <Screen title="Mua hàng" subtitle={mine?.positions.length ? positionsText(mine.positions) : "Đơn của bạn và việc cần làm"} right={<NotificationBell />} refreshing={refreshing} onRefresh={() => void load()}>
      {home === null || home.canRequest ? <GradientButton label="＋ Tạo đơn mua" onPress={() => router.push("/order-new" as Href)} /> : null}
      <View style={styles.segment} accessibilityRole="tablist">
        {([["tasks", "Việc cần làm", todo], ["mine", "Đơn của tôi", myOrders.length]] as const).map(([key, label, count]) => (
          <Pressable key={key} onPress={() => setView(key)} style={[styles.segItem, view === key && styles.segOn]} accessibilityRole="tab" accessibilityState={{ selected: view === key }}>
            <Text style={[styles.segText, view === key && styles.segTextOn]}>{label}{count ? ` (${count})` : ""}</Text>
          </Pressable>
        ))}
      </View>
      {orders === null || mine === null ? <View style={styles.center}><LogoLoader size={64} stroke={4} variant="light" /></View> : view === "mine" ? <>
        {!myOrders.length ? <Card><Text style={styles.note}>{problem ?? "Bạn chưa lập đơn nào. Bấm “Tạo đơn mua” để bắt đầu."}</Text></Card> : null}
        {myOrders.map((order) => <MyOrderCard key={order.id} order={order} run={run} />)}
      </> : <>
        <View style={styles.chips}>
          {groups.map((g) => (
            <Pressable key={g.key} onPress={() => { setPicked(g.key); setOpen(null); }} style={[styles.chip, active?.key === g.key && styles.chipOn]} accessibilityRole="tab" accessibilityState={{ selected: active?.key === g.key }}>
              <Text style={[styles.chipText, active?.key === g.key && styles.chipTextOn]}>{g.label} ({ordersOf(g).length})</Text>
            </Pressable>
          ))}
        </View>
        {!list.length ? <Card><Text style={styles.note}>{problem ?? (groups.length ? "Không có đơn nào chờ ở mục này." : "Chức danh của bạn không có bước mua hàng nào phải xử lý. Đơn bạn lập nằm ở “Đơn của tôi”.")}</Text></Card> : null}
        {list.map((order) => {
          const expanded = open === order.id;
          return (
            <Card key={order.id} style={styles.card}>
              <Pressable onPress={() => setOpen(expanded ? null : order.id)} accessibilityRole="button" accessibilityState={{ expanded }}>
                <View style={styles.row}>
                  <Text style={styles.code} numberOfLines={1}>{order.code}</Text>
                  <Text style={styles.badge}>{STATUS_LABEL[order.status] ?? order.status}</Text>
                </View>
                <Text style={styles.title} numberOfLines={2}>{order.title}</Text>
                <Text style={styles.note}>{[order.projectCode, order.supplier, order.expected ? `giao ${dmy(order.expected)}` : ""].filter(Boolean).join(" · ")}</Text>
                <Text style={styles.note}>CO/CQ: {order.qualityFiles} tệp · Chứng từ: {order.docsFiles} tệp{order.docsDone ? " · Đã đủ chứng từ" : ""}</Text>
              </Pressable>
              {expanded && active?.key === "docs" ? <DocsForm order={order} canCollect={order.tasks.includes("docs")} run={run} /> : null}
              {expanded && active?.key === "receive" ? <ReceiveForm order={order} run={run} /> : null}
              {expanded && active?.key === "stock" ? <StockForm order={order} run={run} /> : null}
              {expanded && active?.key === "pay" ? <PayForm order={order} run={run} /> : null}
            </Card>
          );
        })}
      </>}
      <FormPopup state={popup} onConfirm={() => void confirm()} onCancel={() => setPopup(null)} onDone={() => setPopup(null)} onRetry={() => void confirm()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", paddingVertical: space.xl },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  chip: { paddingHorizontal: space.sm, height: 40, justifyContent: "center", borderRadius: radius.pill, backgroundColor: "#fff", borderWidth: 1, borderColor: colors.line },
  chipOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipText: { fontFamily: fonts.bold, fontSize: text.caption, color: colors.navy },
  chipTextOn: { color: "#fff" },
  segment: { flexDirection: "row", backgroundColor: "#fff", borderRadius: radius.control, padding: space.xxs, borderWidth: 1, borderColor: colors.line },
  segItem: { flex: 1, height: 40, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.navy },
  segText: { fontFamily: fonts.bold, fontSize: text.small, color: colors.muted },
  segTextOn: { color: "#fff" },
  where: { fontFamily: fonts.bold, fontSize: text.small, lineHeight: 20, color: colors.skyDeep },
  badgeBad: { color: colors.bad, backgroundColor: colors.badBg },
  badgeOk: { color: "#0B7A53", backgroundColor: "#E6F7F0" },
  card: { gap: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.xs },
  code: { flex: 1, fontFamily: fonts.black, fontSize: text.small, color: colors.skyDeep },
  badge: { fontFamily: fonts.bold, fontSize: 11, color: colors.skyDeep, backgroundColor: colors.skyTint, borderRadius: radius.pill, paddingHorizontal: space.xs, paddingVertical: 2, overflow: "hidden" },
  title: { fontFamily: fonts.bold, fontSize: text.body, lineHeight: 22, color: colors.navy },
  note: { fontFamily: fonts.medium, fontSize: text.caption, lineHeight: 18, color: colors.muted },
  form: { gap: space.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.sm },
  item: { gap: space.xs, padding: space.sm, borderRadius: radius.control, backgroundColor: colors.bg },
  proof: { gap: space.xs, padding: space.sm, borderRadius: radius.control, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.warnBg },
  required: { fontFamily: fonts.semibold, fontSize: text.caption, color: colors.warn },
  itemName: { fontFamily: fonts.bold, fontSize: text.small, lineHeight: 20, color: colors.navy },
  money: { fontFamily: fonts.black, fontSize: text.title, color: colors.navy },
  file: { fontFamily: fonts.semibold, fontSize: text.small, lineHeight: 24, color: colors.skyDeep },
  check: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 40 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.faint, alignItems: "center", justifyContent: "center", backgroundColor: "#fff" },
  boxOn: { backgroundColor: colors.skyDeep, borderColor: colors.skyDeep },
  tick: { color: "#fff", fontFamily: fonts.black, fontSize: 14, lineHeight: 18 },
  checkText: { flex: 1, fontFamily: fonts.medium, fontSize: text.small, color: colors.navy },
});

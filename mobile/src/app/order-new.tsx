import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Glyph } from "@/components/AppIcon";
import { DateField } from "@/components/DatePicker";
import { NumberField, TextField } from "@/components/Fields";
import { FormPopup, type PopupState } from "@/components/FormPopup";
import { GradientButton, SecondaryButton } from "@/components/GradientButton";
import { LogoLoader } from "@/components/LogoLoader";
import { PickerSheet } from "@/components/PickerSheet";
import { Card, Screen, SectionTitle } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { errorText } from "@/lib/errors";
import {
  canPickFiles, draftIssue, draftTotal, loadDraft, loadFiles, loadHome, pickFiles, saveDraft, submitOrder, uploadFile, uploadPhoto,
  type DraftItem, type OrderDraft, type PurchaseHome,
} from "@/lib/orders";
import { colors, fonts, radius, space, text } from "@/lib/theme";

const QUOTE = "signed_quote";
const vnd = (value: number) => `${value.toLocaleString("vi-VN")} đ`;
const emptyItem = (): DraftItem => ({ name: "", spec: "", unit: "cái", quantity: 1, price: null });
const emptyDraft = (): OrderDraft => ({ id: null, kind: "office", projectId: null, budgetCode: null, title: "", supplier: "", neededBy: null, address: "", note: "", items: [emptyItem()] });

type Photo = { key: string; name: string; send: (orderId: string) => Promise<void> };

/** Lập đơn mua trên điện thoại: văn phòng (ai cũng lập được) hoặc dự án (người được đặt mua); lưu nháp hoặc gửi duyệt luôn. */
export default function OrderNewScreen() {
  const toast = useToast();
  const { id: editId } = useLocalSearchParams<{ id?: string }>();
  const [home, setHome] = useState<PurchaseHome | null>(null);
  const [draft, setDraft] = useState<OrderDraft>(emptyDraft);
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [uploaded, setUploaded] = useState<string[]>([]);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [picking, setPicking] = useState<"project" | "budget" | null>(null);
  const [submitting, setSubmitting] = useState(true);
  const [popup, setPopup] = useState<PopupState>(null);
  const counter = useRef(0);

  const load = useCallback(async () => {
    try {
      const [next, found, files] = await Promise.all([loadHome(), editId ? loadDraft(editId) : null, editId ? loadFiles(editId, [QUOTE]) : []]);
      setHome(next);
      if (found) setDraft({ ...found, items: found.items.length ? found.items : [emptyItem()] });
      setUploaded(files.map((file) => file.name));
      setReady(true);
    } catch (error) { setProblem(errorText(error)); }
  }, [editId]);
  useEffect(() => { void load(); }, [load]);

  const set = (patch: Partial<OrderDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const setItem = (index: number, patch: Partial<DraftItem>) => setDraft((current) => ({ ...current, items: current.items.map((item, at) => (at === index ? { ...item, ...patch } : item)) }));
  const project = home?.projects.find((p) => p.id === draft.projectId) ?? null;
  const budget = project?.budgets.find((b) => b.code === draft.budgetCode) ?? null;
  const total = draftTotal(draft.items);
  const fileCount = uploaded.length + photos.length;
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/orders" as Href));

  const addPhotos = async (source: "camera" | "library") => {
    const permission = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { toast("Hãy cho phép app dùng camera / thư viện ảnh.", "warn"); return; }
    const result = source === "camera"
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.9 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: 8, quality: 0.9 });
    if (result.canceled) return;
    const added = result.assets.map((asset) => { const n = ++counter.current; return { key: `p${n}`, name: `Ảnh báo giá ${n}`, send: (orderId: string) => uploadPhoto(orderId, QUOTE, asset, n) }; });
    setPhotos((current) => [...current, ...added]);
  };
  const addFiles = async () => {
    const picked = await pickFiles();
    setPhotos((current) => [...current, ...picked.map((file) => ({ key: `f${++counter.current}`, name: file.name, send: (orderId: string) => uploadFile(orderId, QUOTE, file) }))]);
  };

  const ask = (submit: boolean) => {
    const issue = submit ? draftIssue(draft, fileCount) : draft.title.trim() ? (draft.kind === "project" && !draft.projectId ? "Chọn dự án." : null) : "Nhập nội dung mua.";
    if (issue) { toast(issue, "err"); return; }
    setSubmitting(submit);
    setPopup({
      kind: "confirm", title: submit ? "Gửi duyệt đơn này?" : "Lưu nháp?", confirmLabel: submit ? "Gửi duyệt" : "Lưu nháp",
      lines: [{ label: "Mua cho", value: project && draft.kind === "project" ? project.code : "Văn phòng" }, { label: "Nội dung", value: draft.title.trim() },
        { label: "Số món", value: String(draft.items.filter((item) => item.name.trim()).length) }, { label: "Tổng (chưa VAT)", value: vnd(total) }],
    });
  };
  const confirm = async () => {
    setPopup({ kind: "busy", title: submitting ? "Đang gửi đơn…" : "Đang lưu…" });
    try {
      const orderId = await saveDraft(draft, (id) => set({ id }));
      for (const [index, photo] of photos.entries()) {
        setPopup({ kind: "busy", title: "Đang tải báo giá…", detail: `${index + 1}/${photos.length}` });
        await photo.send(orderId);
        // Tải xong tệp nào bỏ khỏi hàng chờ tệp đó: gửi lại không tải trùng
        setPhotos((current) => current.filter((item) => item.key !== photo.key));
        setUploaded((current) => [...current, photo.name]);
      }
      if (submitting) await submitOrder(orderId);
      setPopup({ kind: "success", title: submitting ? "Đã gửi duyệt" : "Đã lưu nháp", message: submitting ? "Theo dõi ở Mua hàng → Đơn của tôi." : "Mở Mua hàng → Đơn của tôi để sửa hoặc gửi duyệt.", actionLabel: "Xem đơn của tôi" });
    } catch (error) { setPopup({ kind: "error", title: submitting ? "Chưa gửi được" : "Chưa lưu được", message: errorText(error) }); }
  };

  return (
    <Screen title={editId ? "Sửa đơn mua" : "Tạo đơn mua"} subtitle="Chọn nơi mua, nhập hàng, gửi duyệt" onBack={leave} footerSpace={32}>
      {!ready || !home ? (problem ? <Card><Text style={styles.note}>{problem}</Text><SecondaryButton label="Thử lại" onPress={() => { setProblem(null); void load(); }} /></Card> : <View style={styles.center}><LogoLoader size={64} stroke={4} variant="light" /></View>) : <>
        <View style={styles.segment} accessibilityRole="tablist">
          {([["office", "Văn phòng"], ["project", "Dự án"]] as const).map(([kind, label]) => (
            <Pressable key={kind} onPress={() => set({ kind })} style={[styles.segItem, draft.kind === kind && styles.segOn]} accessibilityRole="tab" accessibilityState={{ selected: draft.kind === kind }}>
              <Text style={[styles.segText, draft.kind === kind && styles.segTextOn]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        {draft.kind === "project" && !home.projects.length ? <Card><Text style={styles.note}>Bạn chưa được cấp quyền Đặt mua ở dự án nào. Nhờ trưởng dự án (PM) hoặc Admin cấp quyền ở web: mở dự án → Cài đặt → Quyền mua hàng; hoặc lập đơn Văn phòng.</Text></Card> : <>
          <Card style={styles.card}>
            {draft.kind === "project" ? <>
              <Picker label="Dự án *" value={project ? `${project.code} · ${project.name}` : ""} placeholder="Chọn dự án" onPress={() => setPicking("project")} />
              <Picker label="Mã ngân sách *" value={budget ? `${budget.code} · ${budget.name}` : ""} placeholder={project && !project.budgets.length ? "Dự án chưa có ngân sách được duyệt" : "Chọn mã ngân sách"}
                onPress={() => { if (project?.budgets.length) setPicking("budget"); else toast(project ? "Dự án chưa có ngân sách được duyệt." : "Chọn dự án trước.", "warn"); }} />
            </> : null}
            <TextField label="Nội dung mua *" value={draft.title} onChange={(title) => set({ title })} placeholder="vd: Mua dây điện cho tủ DB-01" />
            <TextField label={`Nhà cung cấp${draft.kind === "project" ? " *" : ""}`} value={draft.supplier} onChange={(supplier) => set({ supplier })} placeholder="Tên nhà cung cấp" />
            <DateField label="Cần trước ngày" value={draft.neededBy} onChange={(neededBy) => set({ neededBy })} />
          </Card>

          <SectionTitle>Hàng cần mua</SectionTitle>
          {draft.items.map((item, index) => (
            <Card key={index} style={styles.card}>
              <View style={styles.row}>
                <Text style={styles.itemNo}>Món {index + 1}</Text>
                {draft.items.length > 1 ? <Pressable onPress={() => set({ items: draft.items.filter((_, at) => at !== index) })} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Xóa món ${index + 1}`}><Glyph name="trash" size={20} color={colors.bad} fillOpacity={0.12} /></Pressable> : null}
              </View>
              <TextField label="Tên hàng *" value={item.name} onChange={(name) => setItem(index, { name })} placeholder="vd: Dây CV 2.5mm²" />
              <View style={styles.row}>
                <View style={{ flex: 1 }}><NumberField label="Số lượng" accent value={item.quantity} onChange={(quantity) => setItem(index, { quantity })} /></View>
                <View style={{ flex: 1 }}><TextField label="Đơn vị" value={item.unit} onChange={(unit) => setItem(index, { unit })} placeholder="cái, m, kg…" /></View>
              </View>
              <NumberField label="Đơn giá (đ, chưa VAT)" step={1000} value={item.price} onChange={(price) => setItem(index, { price })} />
              {item.price ? <Text style={styles.note}>{vnd(item.price)} × {(item.quantity ?? 0).toLocaleString("vi-VN")} = {vnd(Math.round(item.price * (item.quantity ?? 0)))}</Text> : null}
            </Card>
          ))}
          <SecondaryButton label="＋ Thêm món" onPress={() => set({ items: [...draft.items, emptyItem()] })} />

          <SectionTitle>{draft.kind === "project" ? "Báo giá (bắt buộc)" : "Báo giá"}</SectionTitle>
          <Card style={styles.card}>
            {uploaded.map((name, index) => <Text key={`${name}${index}`} style={styles.file} numberOfLines={1}>✓ {name}</Text>)}
            {photos.map((photo) => (
              <View key={photo.key} style={styles.row}>
                <Text style={[styles.file, { flex: 1 }]} numberOfLines={1}>{photo.name}</Text>
                <Pressable onPress={() => setPhotos((current) => current.filter((other) => other.key !== photo.key))} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Bỏ ${photo.name}`}><Glyph name="close" size={18} color={colors.bad} fillOpacity={0} /></Pressable>
              </View>
            ))}
            <View style={styles.row}>
              <View style={{ flex: 1 }}><SecondaryButton label="Chụp ảnh" onPress={() => void addPhotos("camera")} /></View>
              <View style={{ flex: 1 }}><SecondaryButton label={canPickFiles ? "Ảnh / PDF" : "Chọn ảnh"} onPress={() => void (canPickFiles ? addFiles() : addPhotos("library"))} /></View>
            </View>
          </Card>

          <Card style={styles.card}>
            <TextField label="Giao đến" value={draft.address} onChange={(address) => set({ address })} placeholder="Địa chỉ nhận hàng" />
            <TextField label="Ghi chú" value={draft.note} onChange={(note) => set({ note })} multiline />
            <Text style={styles.note}>Tạm ứng, chia đợt thanh toán, VAT khác 8%: lưu nháp rồi chỉnh trên web trước khi gửi duyệt.</Text>
          </Card>
          <View style={styles.total}><Text style={styles.totalLabel}>Tổng (chưa VAT)</Text><Text style={styles.totalValue}>{vnd(total)}</Text></View>
          <GradientButton label="Gửi duyệt" onPress={() => ask(true)} />
          <SecondaryButton label="Lưu nháp" onPress={() => ask(false)} />
        </>}
      </>}
      <PickerSheet visible={picking === "project"} title="Chọn dự án" placeholder="Tìm mã, tên dự án" selectedId={draft.projectId} emptyText="Không có dự án"
        items={(home?.projects ?? []).map((p) => ({ id: p.id, title: p.name, subtitle: p.site, badge: p.code, icon: "box", tone: "orange" }))}
        onSelect={(item) => { const next = home?.projects.find((p) => p.id === item.id); setPicking(null); if (item.id !== draft.projectId) set({ projectId: item.id, budgetCode: null, address: draft.address || next?.site || "" }); }} onClose={() => setPicking(null)} />
      <PickerSheet visible={picking === "budget"} title="Chọn mã ngân sách" placeholder="Tìm mã, tên" selectedId={draft.budgetCode} emptyText="Không có mã"
        items={(project?.budgets ?? []).map((b) => ({ id: b.code, title: b.name, badge: b.code, icon: "money", tone: "sky" }))}
        onSelect={(item) => { setPicking(null); set({ budgetCode: item.id }); }} onClose={() => setPicking(null)} />
      <FormPopup state={popup} onConfirm={() => void confirm()} onCancel={() => setPopup(null)} onRetry={() => void confirm()}
        onDone={() => { setPopup(null); router.dismissTo(`/orders?tab=mine&at=${Date.now()}` as Href); }} />
    </Screen>
  );
}

function Picker({ label, value, placeholder, onPress }: { label: string; value: string; placeholder: string; onPress: () => void }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <Pressable onPress={onPress} style={styles.input} accessibilityRole="button" accessibilityLabel={`${label}: ${value || "chưa chọn"}`}>
        <Text style={[styles.inputText, !value && { color: colors.faint }]} numberOfLines={1}>{value || placeholder}</Text>
        <Glyph name="chevron" size={16} color={colors.faint} fillOpacity={0} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", paddingVertical: space.xl },
  card: { gap: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.xs },
  segment: { flexDirection: "row", backgroundColor: "#fff", borderRadius: radius.control, padding: space.xxs, borderWidth: 1, borderColor: colors.line },
  segItem: { flex: 1, height: 40, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.navy },
  segText: { fontFamily: fonts.bold, fontSize: text.small, color: colors.muted },
  segTextOn: { color: "#fff" },
  itemNo: { flex: 1, fontFamily: fonts.black, fontSize: text.small, color: colors.skyDeep },
  note: { fontFamily: fonts.medium, fontSize: text.caption, lineHeight: 18, color: colors.muted },
  file: { fontFamily: fonts.semibold, fontSize: text.small, lineHeight: 24, color: colors.skyDeep },
  label: { fontFamily: fonts.semibold, fontSize: 13, color: colors.muted },
  input: { flexDirection: "row", alignItems: "center", gap: 10, height: 48, paddingHorizontal: 14, borderRadius: radius.control, borderWidth: 1, borderColor: colors.fieldLine, backgroundColor: colors.field },
  inputText: { flex: 1, fontFamily: fonts.semibold, fontSize: text.body, color: colors.navy },
  total: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  totalLabel: { fontFamily: fonts.semibold, fontSize: text.small, color: colors.muted },
  totalValue: { fontFamily: fonts.black, fontSize: text.title, color: colors.navy },
});

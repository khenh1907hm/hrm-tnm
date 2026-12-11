import * as ImagePicker from "expo-image-picker";
import { useEffect, useState } from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Glyph } from "@/components/AppIcon";
import { SecondaryButton } from "@/components/GradientButton";
import { Card } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { errorText } from "@/lib/errors";
import { attachmentUrl, currentUserId, listAttachments, removeAttachment, uploadPdfBlob, uploadScanImage, type MaintenanceAttachment } from "@/lib/maintenance/api";
import { colors, fonts, radius, text } from "@/lib/theme";
import { MAINTENANCE_TOOL_PATH, openWebTool } from "@/lib/webTool";

const sizeText = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const stampName = () => {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `Scan ${two(d.getDate())}-${two(d.getMonth() + 1)} ${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.jpg`;
};

/** Chọn PDF trên bản web của app (app cài máy chỉ chụp / chọn ảnh). */
function pickPdfWeb(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = "application/pdf,.pdf"; input.multiple = true;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}

/**
 * Tài liệu đính kèm báo cáo: chụp bản scan đã ký / biên bản đo ngay ở công trình, tải lên kho chung.
 * Gom báo cáo + các tệp thành một PDF làm trên trang web (Tải bộ PDF cạnh Xuất Word).
 */
export function MaintenanceAttachments(props: { reportId: string; manager: boolean }) {
  const toast = useToast();
  const { reportId } = props;
  const [items, setItems] = useState<MaintenanceAttachment[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [askDelete, setAskDelete] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setItems(null);
    listAttachments(reportId).then((list) => { if (alive) setItems(list); }, (error: unknown) => { if (alive) { setItems([]); toast(errorText(error), "err"); } });
    void currentUserId().then((id) => { if (alive) setMe(id); });
    return () => { alive = false; };
  }, [reportId, toast]);

  const addImages = async (camera: boolean) => {
    const permission = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { toast(camera ? "Cần cho phép dùng camera." : "Cần cho phép xem ảnh.", "warn"); return; }
    const result = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.9 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9, allowsMultipleSelection: true });
    if (result.canceled || !result.assets.length) return;
    let list = items ?? [];
    for (const [i, asset] of result.assets.entries()) {
      setBusy(`Đang tải lên ${i + 1}/${result.assets.length}…`);
      try {
        const name = asset.fileName ? asset.fileName.replace(/\.[^.]+$/, "") + ".jpg" : stampName();
        const item = await uploadScanImage(reportId, { uri: asset.uri, w: asset.width, h: asset.height }, name);
        list = [...list, item];
        setItems(list);
      } catch (error) { toast(errorText(error), "err"); }
    }
    setBusy(null);
    toast("Đã đính kèm.", "ok");
  };
  const addPdf = async () => {
    const files = await pickPdfWeb();
    let list = items ?? [];
    for (const [i, file] of files.entries()) {
      setBusy(`Đang tải lên ${i + 1}/${files.length}…`);
      try { const item = await uploadPdfBlob(reportId, file, file.name); list = [...list, item]; setItems(list); } catch (error) { toast(errorText(error), "err"); }
    }
    setBusy(null);
  };
  const open = async (item: MaintenanceAttachment) => {
    const url = await attachmentUrl(item.path);
    if (url) void Linking.openURL(url); else toast("Không mở được tệp.", "err");
  };
  const remove = async (item: MaintenanceAttachment) => {
    if (askDelete !== item.id) { setAskDelete(item.id); return; }
    setAskDelete(null);
    try { await removeAttachment(item); setItems((list) => (list ?? []).filter((a) => a.id !== item.id)); } catch (error) { toast(errorText(error), "err"); }
  };

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Glyph name="report" size={20} color={colors.skyDeep} fillOpacity={0.15} />
        <Text style={styles.title}>Tài liệu đính kèm ({items?.length ?? 0})</Text>
      </View>
      <Text style={styles.hint}>Chụp bản scan báo cáo đã ký, biên bản đo… Trang web gom báo cáo và các tệp này thành một bộ PDF.</Text>
      {items?.map((item) => {
        const pdf = item.mime === "application/pdf";
        const canDelete = props.manager || item.createdBy === me;
        return (
          <View key={item.id} style={styles.row}>
            <Text style={[styles.kind, pdf ? styles.kindPdf : null]}>{pdf ? "PDF" : "ẢNH"}</Text>
            <Pressable style={styles.nameBox} onPress={() => void open(item)} accessibilityRole="button" accessibilityLabel={`Mở ${item.name}`}>
              <Text style={styles.name} numberOfLines={1}>{item.name || "Tệp"}</Text>
              <Text style={styles.meta} numberOfLines={1}>{sizeText(item.sizeBytes)}{item.createdByName ? ` · ${item.createdByName}` : ""}</Text>
            </Pressable>
            {canDelete ? (
              <Pressable onPress={() => void remove(item)} style={[styles.del, askDelete === item.id && styles.delAsk]} accessibilityRole="button" accessibilityLabel={`Xóa ${item.name}`}>
                <Text style={[styles.delText, askDelete === item.id && styles.delTextAsk]}>{askDelete === item.id ? "Xóa?" : "×"}</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {busy ? <Text style={styles.busy}>{busy}</Text> : null}
      <View style={styles.actions}>
        <View style={styles.flex}><SecondaryButton label="Chụp bản scan" icon={<Glyph name="camera" size={18} color={colors.skyDeep} fillOpacity={0.15} />} onPress={() => { if (!busy) void addImages(true); }} /></View>
        <View style={styles.flex}><SecondaryButton label="Chọn ảnh" icon={<Glyph name="add" size={18} color={colors.skyDeep} fillOpacity={0} />} onPress={() => { if (!busy) void addImages(false); }} /></View>
      </View>
      {Platform.OS === "web" ? <SecondaryButton label="Chọn tệp PDF" icon={<Glyph name="add" size={18} color={colors.skyDeep} fillOpacity={0} />} onPress={() => { if (!busy) void addPdf(); }} /> : null}
      <SecondaryButton label="Tải bộ PDF (báo cáo + tệp): mở trang web" icon={<Glyph name="report" size={18} color={colors.skyDeep} fillOpacity={0.15} />} onPress={() => openWebTool(MAINTENANCE_TOOL_PATH)} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, fontSize: text.body, fontFamily: fonts.bold, color: colors.ink },
  hint: { fontSize: text.small, lineHeight: 19, fontFamily: fonts.regular, color: colors.muted },
  row: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderColor: colors.fieldLine, borderRadius: radius.control, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: colors.field },
  kind: { fontSize: 11, fontFamily: fonts.bold, color: "#fff", backgroundColor: "#64748b", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, overflow: "hidden" },
  kindPdf: { backgroundColor: "#dc2626" },
  nameBox: { flex: 1, minWidth: 0 },
  name: { fontSize: text.small, fontFamily: fonts.semibold, color: colors.ink },
  meta: { fontSize: 12, fontFamily: fonts.regular, color: colors.faint },
  del: { minWidth: 36, height: 32, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  delAsk: { backgroundColor: colors.bad },
  delText: { fontSize: 20, lineHeight: 22, fontFamily: fonts.bold, color: colors.faint },
  delTextAsk: { fontSize: 13, color: "#fff" },
  busy: { fontSize: text.small, fontFamily: fonts.semibold, color: colors.skyDeep },
  actions: { flexDirection: "row", gap: 8 },
  flex: { flex: 1 },
});

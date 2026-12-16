import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { TextField } from "@/components/Fields";
import { GradientButton, SecondaryButton } from "@/components/GradientButton";
import { LogoLoader } from "@/components/LogoLoader";
import { Card, FadeSlide, Screen, SectionTitle } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import * as api from "@/lib/approvals";
import type { ApprovalCard, DocDetail } from "@/lib/approvals";
import { errorText } from "@/lib/errors";
import { colors, fonts, space, text } from "@/lib/theme";

const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Chi tiết một phiếu chờ duyệt, xem và ký ngay trong app (không mở trang web máy tính). */
export default function ApprovalScreen() {
  const { type = "", id = "" } = useLocalSearchParams<{ type: string; id: string }>();
  const toast = useToast();
  const [detail, setDetail] = useState<DocDetail | null | undefined>(undefined);
  const [card, setCard] = useState<ApprovalCard | null>(null);
  const [director, setDirector] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [doc, list, boss] = await Promise.all([api.loadDetail(type, id), api.loadBoard(), api.isDirector()]);
      setDetail(doc); setCard(list.find((item) => item.docType === type && item.docId === id) ?? null); setDirector(boss);
    } catch (error) { toast(errorText(error), "err"); setDetail((current) => current ?? null); }
  }, [type, id, toast]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try { await action(); toast(done, "ok"); setNote(""); await load(); } catch (error) { toast(errorText(error), "err"); } finally { setBusy(false); }
  };
  const mine = card?.column === "todo" && card.canSign && Boolean(card.stepId);
  const directorCan = director && !mine && (card?.column === "todo" || card?.column === "waiting");

  return (
    <Screen
      title={api.DOC_LABEL[type] ?? "Chi tiết phiếu"}
      subtitle={card ? [card.projectCode || "Văn phòng", `${card.signed}/${card.total} bước`].join(" · ") : undefined}
      onBack={() => (router.canGoBack() ? router.back() : router.replace("/approve"))}
      footerSpace={32}
    >
      {detail === undefined ? <LogoLoader /> : !detail ? <Card><Text style={styles.muted}>Không tìm thấy phiếu, hoặc bạn không có quyền xem.</Text></Card> : (
        <FadeSlide delay={40} style={styles.stack}>
          {card ? <Card><Text style={styles.title}>{card.title}</Text>{card.amount ? <Text style={styles.amount}>{api.money(card.amount)}</Text> : null}{card.creatorName ? <Text style={styles.muted}>Người lập: {card.creatorName}</Text> : null}</Card> : null}

          {detail.facts.length ? <Card>
            {detail.facts.map(([label, value], index) => <View key={`${label}-${index}`} style={styles.fact}><Text style={styles.factLabel}>{label}</Text><Text style={styles.factValue} selectable>{value}</Text></View>)}
          </Card> : null}

          {detail.items.length ? <>
            <SectionTitle>Nội dung ({detail.items.length} dòng)</SectionTitle>
            <Card>
              {detail.items.map((item, index) => <View key={index} style={[styles.item, index > 0 && styles.divider]}>
                <Text style={styles.itemTitle}>{index + 1}. {item.title}</Text>
                {item.sub ? <Text style={styles.muted}>{item.sub}</Text> : null}
                <View style={styles.row}><Text style={styles.muted}>{item.left}</Text><Text style={styles.strong}>{item.right}</Text></View>
              </View>)}
            </Card>
          </> : null}

          {detail.table ? <>
            <SectionTitle>Ngân sách điều chỉnh</SectionTitle>
            <Card><ScrollView horizontal><View style={styles.table}>
              {[detail.table.columns, ...detail.table.rows, detail.table.foot].map((row, r, all) => <View key={r} style={[styles.tr, r === 0 && styles.th, r === all.length - 1 && styles.tf]}>
                {row.map((cell, c) => <Text key={c} style={[styles.td, c === 0 ? styles.tdCode : null, r === 0 || r === all.length - 1 || c === 0 ? styles.tdBold : null]}>{cell}</Text>)}
              </View>)}
            </View></ScrollView></Card>
          </> : null}

          {detail.totals.length ? <Card>
            {detail.totals.map(([label, value], index) => <View key={index} style={styles.row}><Text style={styles.factLabelWide}>{label}</Text><Text style={styles.strong}>{value}</Text></View>)}
          </Card> : null}

          <SectionTitle>Giai đoạn ký</SectionTitle>
          <Card>
            {detail.steps.map((step, index) => <View key={step.id} style={[styles.item, index > 0 && styles.divider]}>
              <Text style={styles.itemTitle}>{step.result === "signed" ? "✓ " : step.result === "returned" ? "✕ " : ""}{api.ROLE_LABEL[step.role] ?? step.role}{step.assignee ? ` · ${step.assignee}` : ""}</Text>
              <Text style={[styles.muted, card?.stepId === step.id && styles.now]}>
                {step.result === "signed" ? `${step.signer} · ${step.actedAt}` : step.result === "returned" ? `Trả về: ${step.note}` : step.result === "skipped" ? "Bỏ qua" : card?.stepId === step.id ? `Đang chờ ký${step.target ? ` · hạn ${step.target}` : ""}` : step.target ? `Hạn ${step.target}` : "Chưa tới lượt"}
              </Text>
              {step.result === "signed" && step.note ? <Text style={styles.muted}>“{step.note}”</Text> : null}
            </View>)}
          </Card>

          <SectionTitle>File đính kèm</SectionTitle>
          <Card>
            {!detail.files.length ? <Text style={styles.muted}>Không có file đính kèm.</Text> : detail.files.map((file, index) => (
              <Pressable key={index} accessibilityRole="link" style={[styles.item, index > 0 && styles.divider]} onPress={() => { if (file.url) void Linking.openURL(file.url); else toast("Không mở được tệp.", "err"); }}>
                <Text style={styles.file} numberOfLines={2}>📄 {file.name}</Text>
                <Text style={styles.muted}>{[size(file.size), file.by].filter(Boolean).join(" · ")}</Text>
              </Pressable>
            ))}
          </Card>

          {mine || directorCan ? <Card>
            <TextField label="Ghi chú (bắt buộc khi trả về)" value={note} onChange={setNote} placeholder="vd Đồng ý / Sửa lại đơn giá dòng 3" multiline />
            <View style={styles.actions}>
              {mine && card?.stepId ? <>
                <GradientButton label="Ký duyệt" busy={busy} onPress={() => void run(() => api.sign(card.stepId!, true, note.trim()), "Đã ký duyệt.")} />
                <SecondaryButton danger label="Trả về" onPress={() => { if (!note.trim()) { toast("Ghi lý do trả về trước.", "warn"); return; } void run(() => api.sign(card.stepId!, false, note.trim()), "Đã trả về người lập."); }} />
              </> : <GradientButton label="Giám đốc duyệt thẳng" busy={busy} onPress={() => void run(() => api.directorApprove(type, id, note.trim()), "Đã duyệt.")} />}
            </View>
          </Card> : null}
        </FadeSlide>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.sm },
  table: { borderTopWidth: 1, borderLeftWidth: 1, borderColor: colors.line },
  tr: { flexDirection: "row" },
  th: { backgroundColor: "#e8eef7" },
  tf: { backgroundColor: "#f1f5f9" },
  td: { width: 108, paddingHorizontal: 6, paddingVertical: 8, borderRightWidth: 1, borderBottomWidth: 1, borderColor: colors.line, fontSize: 12, lineHeight: 18, textAlign: "right", fontFamily: fonts.regular, color: colors.ink },
  tdCode: { width: 56, textAlign: "left" },
  tdBold: { fontFamily: fonts.bold },
  title: { fontSize: text.body, lineHeight: 24, fontFamily: fonts.bold, color: colors.ink },
  amount: { fontSize: 20, lineHeight: 28, fontFamily: fonts.black, color: colors.skyDeep },
  muted: { fontSize: text.small, lineHeight: 20, fontFamily: fonts.regular, color: colors.muted },
  now: { color: colors.orange, fontFamily: fonts.semibold },
  strong: { fontSize: text.small, lineHeight: 20, fontFamily: fonts.bold, color: colors.ink, textAlign: "right" },
  fact: { flexDirection: "row", gap: space.xs, paddingVertical: 3 },
  factLabel: { width: 112, fontSize: text.small, lineHeight: 20, fontFamily: fonts.regular, color: colors.muted },
  factLabelWide: { flex: 1, fontSize: text.small, lineHeight: 20, fontFamily: fonts.regular, color: colors.muted },
  factValue: { flex: 1, fontSize: text.small, lineHeight: 20, fontFamily: fonts.medium, color: colors.ink },
  item: { paddingVertical: space.xs, gap: 2 },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  itemTitle: { fontSize: text.small, lineHeight: 20, fontFamily: fonts.semibold, color: colors.ink },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.sm },
  file: { fontSize: text.small, lineHeight: 20, fontFamily: fonts.semibold, color: colors.skyDeep },
  actions: { gap: space.xs, marginTop: space.sm },
});

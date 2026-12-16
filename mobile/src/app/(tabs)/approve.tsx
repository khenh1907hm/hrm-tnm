import { router, useFocusEffect, type Href } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { TextField } from "@/components/Fields";
import { GradientButton, SecondaryButton } from "@/components/GradientButton";
import { LogoLoader } from "@/components/LogoLoader";
import { NotificationBell } from "@/components/NotificationBell";
import { Card, FadeSlide, Screen, SectionTitle } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import * as api from "@/lib/approvals";
import type { ApprovalCard } from "@/lib/approvals";
import { dmy } from "@/lib/dates";
import { errorText } from "@/lib/errors";
import { colors, fonts, radius, space, text } from "@/lib/theme";

type Tab = "todo" | "done";

/** Một phiếu: tên, dự án, số tiền, tiến độ ký; bấm để ký / trả về (trả về cần ghi lý do). */
function ApprovalItem({ card, director, onDone }: { card: ApprovalCard; director: boolean; onDone: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const mine = card.column === "todo" && card.canSign && Boolean(card.stepId);
  const directorCan = director && !mine && (card.column === "todo" || card.column === "waiting");
  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try { await action(); toast(done, "ok"); setOpen(false); setNote(""); onDone(); } catch (error) { toast(errorText(error), "err"); } finally { setBusy(false); }
  };
  return (
    <Card>
      <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityLabel={`${api.DOC_LABEL[card.docType] ?? card.docType} ${card.title}`}>
        <View style={styles.head}>
          <Text style={styles.type}>{api.DOC_LABEL[card.docType] ?? card.docType}{card.projectCode ? ` · ${card.projectCode}` : ""}</Text>
          <Text style={styles.progress}>{card.signed}/{card.total}</Text>
        </View>
        <Text style={styles.title} numberOfLines={3}>{card.title}</Text>
        {card.amount ? <Text style={styles.amount}>{api.money(card.amount)}</Text> : null}
        <Text style={styles.muted}>
          {[card.creatorName && `Lập: ${card.creatorName}`, card.role && `Bước: ${api.ROLE_LABEL[card.role] ?? card.role}`, card.column === "waiting" && card.assignee && `chờ ${card.assignee}`, card.targetDate && `hạn ${dmy(card.targetDate)}`].filter(Boolean).join(" · ")}
        </Text>
      </Pressable>
      {open ? (
        <View style={styles.actions}>
          <SecondaryButton label="Xem chi tiết phiếu" onPress={() => router.push(`/phieu?type=${card.docType}&id=${card.docId}` as Href)} />
          {mine || directorCan ? <TextField label="Ghi chú (bắt buộc khi trả về)" value={note} onChange={setNote} placeholder="vd Đồng ý / Sửa lại đơn giá dòng 3" multiline /> : null}
          {mine ? <>
            <GradientButton label="Ký duyệt" busy={busy} onPress={() => void run(() => api.sign(card.stepId!, true, note.trim()), "Đã ký duyệt.")} />
            <SecondaryButton danger label="Trả về" onPress={() => { if (!note.trim()) { toast("Ghi lý do trả về trước.", "warn"); return; } void run(() => api.sign(card.stepId!, false, note.trim()), "Đã trả về người lập."); }} />
          </> : null}
          {directorCan ? <GradientButton label="Giám đốc duyệt thẳng" busy={busy} onPress={() => void run(() => api.directorApprove(card.docType, card.docId, note.trim()), "Đã duyệt.")} /> : null}
        </View>
      ) : null}
    </Card>
  );
}

/** Tab Duyệt: "Cần xử lý" (chờ mình ký, đang chờ người khác) và "Đã xử lý" (mình đã ký, đã duyệt, bị trả về). */
export default function ApproveScreen() {
  const toast = useToast();
  const [cards, setCards] = useState<ApprovalCard[] | null>(null);
  const [director, setDirector] = useState(false);
  const [tab, setTab] = useState<Tab>("todo");
  const [signed, setSigned] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try {
      const [list, boss, mine] = await Promise.all([api.loadBoard(), api.isDirector(), api.mySignedDocs()]);
      setCards(list); setDirector(boss); setSigned(mine);
    } catch (error) { toast(errorText(error), "err"); setCards((c) => c ?? []); }
  }, [toast]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const groups = useMemo(() => {
    const all = cards ?? [];
    const open = all.filter((card) => card.column === "waiting" || (card.column === "todo" && !card.canSign));
    const mine = (card: ApprovalCard) => signed.has(`${card.docType}:${card.docId}`);
    return {
      todo: all.filter((card) => card.column === "todo" && card.canSign),
      waiting: open.filter((card) => !mine(card)),
      signed: open.filter(mine),
      closed: all.filter((card) => card.column === "approved" || card.column === "returned").slice(0, 50),
    };
  }, [cards, signed]);
  const { todo, waiting } = groups;
  const doneCount = groups.signed.length + groups.closed.length;
  return (
    <Screen title="Duyệt" subtitle="Phiếu chờ ký và phiếu đã xử lý" right={<NotificationBell />} refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }}>
      <View style={styles.chips}>
        {([["todo", `Cần xử lý (${todo.length})`], ["done", "Đã xử lý"]] as const).map(([key, label]) => (
          <Pressable key={key} onPress={() => setTab(key)} style={[styles.chip, tab === key && styles.chipOn]} accessibilityRole="tab" accessibilityState={{ selected: tab === key }}>
            <Text style={[styles.chipText, tab === key && styles.chipTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {!cards ? <LogoLoader /> : tab === "todo" ? <>
        <FadeSlide delay={40}><SectionTitle>Chờ tôi ký ({todo.length})</SectionTitle></FadeSlide>
        {!todo.length ? <Card><Text style={styles.muted}>Không có phiếu nào chờ bạn ký.</Text></Card> : todo.map((card) => <ApprovalItem key={`${card.docType}-${card.docId}`} card={card} director={director} onDone={() => void load()} />)}
        {waiting.length ? <>
          <SectionTitle>Đang chờ người khác ({waiting.length})</SectionTitle>
          {waiting.map((card) => <ApprovalItem key={`${card.docType}-${card.docId}`} card={card} director={director} onDone={() => void load()} />)}
        </> : null}
      </> : <>
        {!doneCount ? <Card><Text style={styles.muted}>Chưa có phiếu nào đã xử lý.</Text></Card> : null}
        {groups.signed.length ? <>
          <SectionTitle>Tôi đã ký, chờ người sau ({groups.signed.length})</SectionTitle>
          {groups.signed.map((card) => <ApprovalItem key={`${card.docType}-${card.docId}`} card={card} director={director} onDone={() => void load()} />)}
        </> : null}
        {groups.closed.length ? <>
          <SectionTitle>Đã duyệt / trả về ({groups.closed.length})</SectionTitle>
          {groups.closed.map((card) => <ApprovalItem key={`${card.docType}-${card.docId}`} card={card} director={false} onDone={() => void load()} />)}
        </> : null}
      </>}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.xs },
  type: { flex: 1, fontSize: text.caption, fontFamily: fonts.bold, color: colors.orange },
  progress: { fontSize: text.caption, fontFamily: fonts.semibold, color: colors.faint },
  title: { fontSize: text.body, fontFamily: fonts.bold, color: colors.ink, marginTop: 4 },
  amount: { fontSize: text.body, fontFamily: fonts.semibold, color: colors.skyDeep, marginTop: 2 },
  muted: { fontSize: text.small, fontFamily: fonts.regular, color: colors.muted, marginTop: 4 },
  actions: { gap: space.xs, marginTop: space.sm },
  chips: { flexDirection: "row", gap: space.xs, marginBottom: space.sm },
  chip: { flex: 1, alignItems: "center", paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.orange, borderColor: colors.orange },
  chipText: { fontSize: text.small, fontFamily: fonts.semibold, color: colors.muted },
  chipTextOn: { color: colors.white },
});

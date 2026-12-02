import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { LogoLoader } from "@/components/LogoLoader";
import { Card, Screen, SectionTitle } from "@/components/Screen";
import { errorText } from "@/lib/errors";
import { loadRoleReport, positionsText, useFeatures, type ReportBlock } from "@/lib/roleFeatures";
import { colors, fonts, radius, space, text } from "@/lib/theme";

const shortMoney = (value: number) => value >= 1e9 ? `${(value / 1e9).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tỷ`
  : value >= 1e6 ? `${(value / 1e6).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tr` : `${value.toLocaleString("vi-VN")} đ`;

/** Báo cáo nhanh theo vai trò: máy chủ chỉ trả các khối người này được xem. */
export default function RoleReportScreen() {
  const mine = useFeatures();
  const [blocks, setBlocks] = useState<ReportBlock[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    try { setBlocks(await loadRoleReport()); setProblem(null); } catch (error) { setProblem(errorText(error)); setBlocks((current) => current ?? []); } finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return (
    <Screen title="Báo cáo của tôi" subtitle={mine?.positions.length ? positionsText(mine.positions) : "Theo vai trò của bạn"} refreshing={busy} onRefresh={() => void load()} onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
      {blocks === null ? <View style={styles.center}><LogoLoader size={64} stroke={4} variant="light" /></View> : null}
      {blocks?.length === 0 ? <Card><Text style={styles.note}>{problem ?? "Chưa có báo cáo nào được bật cho chức danh của bạn. Nhờ Admin bật ở web: Quy trình duyệt → Màn hình điện thoại theo chức danh."}</Text></Card> : null}
      {blocks?.map((block) => (
        <View key={block.key} style={{ gap: space.xs }}>
          <SectionTitle>{block.title}</SectionTitle>
          <View style={styles.grid}>
            {block.tiles.map((tile) => {
              const alert = tile.value > 0 ? tile.tone : undefined;
              return (
                <View key={tile.label} style={[styles.tile, alert === "bad" && styles.tileBad, alert === "warn" && styles.tileWarn]}>
                  <Text style={[styles.value, alert === "bad" && { color: colors.bad }, alert === "warn" && { color: colors.warn }]} numberOfLines={1}>{tile.money ? shortMoney(tile.value) : tile.value.toLocaleString("vi-VN")}</Text>
                  <Text style={styles.label}>{tile.label}</Text>
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", paddingVertical: space.xl },
  note: { fontFamily: fonts.medium, fontSize: text.small, lineHeight: 20, color: colors.muted },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  tile: { flexGrow: 1, flexBasis: "45%", backgroundColor: "#fff", borderRadius: radius.card, borderWidth: 1, borderColor: colors.line, padding: space.sm, gap: space.xxs },
  tileBad: { backgroundColor: colors.badBg, borderColor: colors.badLine },
  tileWarn: { backgroundColor: colors.warnBg },
  value: { fontFamily: fonts.black, fontSize: text.headline, lineHeight: 32, color: colors.navy },
  label: { fontFamily: fonts.medium, fontSize: text.caption, lineHeight: 16, color: colors.muted },
});

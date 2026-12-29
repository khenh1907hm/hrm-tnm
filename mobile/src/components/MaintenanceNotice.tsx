import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { checkMaintenance, MAINTENANCE, MAINTENANCE_POLL_MS } from "@/lib/systemStatus";
import { colors, fonts } from "@/lib/theme";

/** Máy chủ dữ liệu có đang tạm ngưng không; hỏi lại mỗi phút để tự gỡ thông báo khi chạy lại. */
export function useMaintenance(active: boolean): boolean {
  const [down, setDown] = useState(false);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const check = () => void checkMaintenance(process.env.EXPO_PUBLIC_SUPABASE_URL, process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
      .then((next) => { if (alive && next !== null) setDown(next); });
    check();
    const timer = setInterval(check, MAINTENANCE_POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [active]);
  return active && down;
}

export function MaintenanceNotice() {
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Text style={styles.title}>{MAINTENANCE.title}</Text>
      <Text style={styles.text}>{MAINTENANCE.body}</Text>
      <Text style={styles.text}>{MAINTENANCE.thanks}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: "100%", maxWidth: 440, gap: 6, backgroundColor: colors.warnBg, borderWidth: 1, borderColor: "#FFD9B0", borderRadius: 12, padding: 14 },
  title: { fontSize: 15, lineHeight: 22, fontFamily: fonts.bold, color: colors.warn },
  text: { fontSize: 14, lineHeight: 20, fontFamily: fonts.regular, color: colors.warn },
});

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fonts } from "@/lib/theme";
import { Glyph, type IconName } from "./AppIcon";

type Kind = "ok" | "warn" | "err";
type Toast = { id: number; kind: Kind; text: string };
const ToastContext = createContext<(text: string, kind?: Kind) => void>(() => undefined);

/** Màu nổi bật theo loại: xanh lá thành công, cam lưu ý, đỏ lỗi (nền đậm, chữ trắng, có tiêu đề). */
const LOOK: Record<Kind, { icon: IconName; title: string; colors: readonly [string, string]; ring: string }> = {
  ok: { icon: "check", title: "Thành công", colors: ["#12B76A", "#027A48"], ring: "#A6F4C5" },
  warn: { icon: "bell", title: "Lưu ý", colors: ["#FF9A3C", "#E04F00"], ring: "#FFD6AE" },
  err: { icon: "shield", title: "Có lỗi", colors: ["#F04438", "#B42318"], ring: "#FECDCA" },
};

/** Thanh báo nhanh trượt xuống từ trên, tự ẩn sau vài giây. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<Toast | null>(null);
  const anim = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    Animated.timing(anim, { toValue: 0, duration: 220, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => setToast(null));
  }, [anim]);

  const show = useCallback((text: string, kind: Kind = "ok") => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: Date.now(), kind, text });
    anim.setValue(0);
    Animated.spring(anim, { toValue: 1, useNativeDriver: true, friction: 8, tension: 70 }).start();
    timer.current = setTimeout(hide, kind === "ok" ? 4200 : 6500);
  }, [anim, hide]);

  const look = toast ? LOOK[toast.kind] : null;
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && look && (
        <Animated.View
          pointerEvents="box-none"
          style={[styles.wrap, { top: insets.top + 8, opacity: anim, transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-40, 0] }) }] }]}
        >
          <Pressable onPress={hide} accessibilityRole="alert" style={[styles.toast, { borderColor: look.ring }]}>
            <LinearGradient colors={look.colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            <View style={styles.badge}><Glyph name={look.icon} size={20} color="#FFFFFF" fillOpacity={0.25} strokeWidth={2.6} /></View>
            <View style={styles.body}>
              <Text style={styles.title}>{look.title}</Text>
              <Text style={styles.text}>{toast.text}</Text>
            </View>
            <Text style={styles.close} accessibilityLabel="Đóng">✕</Text>
          </Pressable>
        </Animated.View>
      )}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 12, right: 12, alignItems: "center", zIndex: 100 },
  toast: {
    maxWidth: 480, width: "100%", flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingLeft: 12, paddingRight: 14, overflow: "hidden",
    borderRadius: 18, borderWidth: 2, shadowColor: "#0B1F66", shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 10 }, elevation: 10,
  },
  badge: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.22)", borderWidth: 1.5, borderColor: "rgba(255,255,255,0.6)" },
  body: { flex: 1, gap: 2 },
  title: { fontSize: 15, lineHeight: 20, fontFamily: fonts.bold, color: "#FFFFFF" },
  text: { fontSize: 14, lineHeight: 20, fontFamily: fonts.medium, color: "#FFFFFF" },
  close: { fontSize: 14, color: "rgba(255,255,255,0.85)", fontFamily: fonts.bold, paddingLeft: 4 },
});


import { router, type Href } from "expo-router";
import { useEffect, useRef } from "react";
import { Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, fonts, radius, space, text, type Tone } from "@/lib/theme";
import { AppIcon, type IconName } from "./AppIcon";
import { useToast } from "./Toast";
import { useFeatures, type FeatureKey } from "@/lib/roleFeatures";
import { MODAL_ORIENTATIONS } from "@/lib/layout";

/**
 * Mục "Tạo mới" của nút + giữa thanh menu. Thêm loại đơn / phiếu mới: thêm một dòng, có `href` là mở được,
 * chưa có `href` thì hiện "Sắp có". `features`: chỉ hiện khi chức danh được bật một trong các mục này (không ghi thì ai cũng thấy).
 */
const ACTIONS: { icon: IconName; tone: Tone; title: string; sub: string; href?: Href; features?: FeatureKey[] }[] = [
  { icon: "box", tone: "orange", title: "Mua hàng", sub: "Chứng từ QA/QC, nhận hàng, nhập kho, chi", href: "/orders" as Href, features: ["docs", "receive", "stock", "pay"] },
  { icon: "task", tone: "navy", title: "Báo cáo của tôi", sub: "Số liệu theo vai trò: mua hàng, thanh toán, kho, dự án, nhân sự", href: "/role-report" as Href, features: ["rep_purchase", "rep_payment", "rep_stock", "rep_project", "rep_people"] },
  { icon: "report", tone: "rose", title: "Báo cáo ngày", sub: "Công việc, nhân lực, ảnh thi công", href: "/report", features: ["daily"] },
  { icon: "task", tone: "orange", title: "Báo cáo hằng tháng", sub: "Báo cáo công trình, báo cáo thiết bị", href: "/monthly" as Href, features: ["monthly"] },
  { icon: "camera", tone: "rose", title: "Báo cáo công trình", sub: "Chụp lỗi, khoanh, giao trưởng dự án sửa", href: "/inspection" as Href, features: ["inspection"] },
  { icon: "shield", tone: "sky", title: "Báo cáo thiết bị", sub: "Kiểm tra dụng cụ điện, ảnh từng máy, OK / NG", href: "/tool-check" as Href, features: ["tool_check"] },
  { icon: "calendar", tone: "sky", title: "Đơn xin nghỉ phép", sub: "Nghỉ phép, nghỉ việc riêng" },
  { icon: "clock", tone: "orange", title: "Đăng ký tăng ca", sub: "Làm thêm giờ, ngày nghỉ" },
  { icon: "box", tone: "navy", title: "Đề xuất vật tư", sub: "Yêu cầu vật tư cho công trường" },
  { icon: "money", tone: "orange", title: "Đề nghị tạm ứng", sub: "Tạm ứng, thanh toán chi phí" },
];

export function CreateSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const mine = useFeatures(visible);
  const actions = ACTIONS.filter((action) => !action.features || action.features.some((key) => mine?.features.includes(key)));
  const slide = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return;
    slide.setValue(0);
    Animated.timing(slide, { toValue: 1, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [visible, slide]);

  const pick = (action: (typeof ACTIONS)[number]) => {
    if (!action.href) { toast(`${action.title}: đang phát triển, sẽ có trong bản sau.`, "ok"); return; }
    onClose();
    router.navigate(action.href);
  };

  return (
    <Modal supportedOrientations={MODAL_ORIENTATIONS} visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Đóng" />
      <View style={styles.holder} pointerEvents="box-none">
        <Animated.View style={[styles.sheet, { paddingBottom: insets.bottom + space.md, transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [320, 0] }) }] }]}>
          <View style={styles.handle} />
          <Text style={styles.title}>Tạo mới</Text>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.grid}>
            {actions.map((action) => (
              <Pressable key={action.title} onPress={() => pick(action)} style={({ pressed }) => [styles.item, pressed && styles.pressed]} accessibilityRole="button">
                <AppIcon name={action.icon} tone={action.tone} size={40} />
                <View style={styles.itemText}>
                  <Text style={styles.itemTitle} numberOfLines={1}>{action.title}</Text>
                  <Text style={styles.itemSub} numberOfLines={1}>{action.sub}</Text>
                </View>
                {!action.href ? <Text style={styles.soon}>Sắp có</Text> : null}
              </Pressable>
            ))}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(11,31,102,0.45)" },
  holder: { flex: 1, justifyContent: "flex-end", alignItems: "center" },
  sheet: { maxHeight: "88%", width: "100%", maxWidth: 560, backgroundColor: "#fff", borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, paddingHorizontal: space.md, paddingTop: space.xs, gap: space.sm },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: space.xxs },
  title: { fontSize: text.title, lineHeight: 28, fontFamily: fonts.black, color: colors.navy },
  scroll: { flexGrow: 0, flexShrink: 1 },
  grid: { gap: space.xs },
  item: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.sm, borderRadius: radius.card, backgroundColor: colors.bg, borderWidth: 1, borderColor: "#E6EEF8" },
  pressed: { opacity: 0.9, transform: [{ scale: 0.99 }] },
  itemText: { flex: 1, minWidth: 0 },
  itemTitle: { fontSize: text.small, lineHeight: 20, fontFamily: fonts.bold, color: colors.navy },
  itemSub: { fontSize: text.caption, lineHeight: 16, fontFamily: fonts.regular, color: colors.muted },
  soon: { fontSize: 11, fontFamily: fonts.bold, color: colors.skyDeep, backgroundColor: colors.skyTint, borderRadius: radius.pill, paddingHorizontal: space.xs, paddingVertical: 2, overflow: "hidden" },
});

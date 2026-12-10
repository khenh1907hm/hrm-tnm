import { router, type Href } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { AppIcon, type IconName } from "@/components/AppIcon";
import { Card, Screen } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { useFeatures, type FeatureKey } from "@/lib/roleFeatures";
import { colors, fonts, type Tone } from "@/lib/theme";
import { MAINTENANCE_TOOL_PATH, openWebTool } from "@/lib/webTool";

const ITEMS: { icon: IconName; tone: Tone; title: string; sub: string; href?: Href; web?: string; feature?: FeatureKey }[] = [
  { icon: "shield", tone: "rose", title: "Báo cáo công trình", sub: "Sếp kiểm tra công trường: chụp lỗi, khoanh, giao trưởng dự án sửa", href: "/inspection" as Href, feature: "inspection" },
  { icon: "box", tone: "sky", title: "Báo cáo thiết bị", sub: "Kiểm tra dụng cụ, máy điện hằng tháng (chọn thiết bị có sẵn)", href: "/tool-check" as Href, feature: "tool_check" },
  { icon: "check", tone: "navy", title: "Báo cáo bảo trì M&E", sub: "Kiểm tra theo danh mục, chụp ảnh từng mục, xem trước, xuất Word đúng mẫu", web: MAINTENANCE_TOOL_PATH },
  { icon: "report", tone: "orange", title: "Báo cáo tháng (PowerPoint)", sub: "Gộp các mục thành file PowerPoint, đang chuẩn bị" },
];

/** BÁO CÁO HẰNG THÁNG: Báo cáo công trình, Báo cáo thiết bị; sau này gộp lại thành file PowerPoint. */
export default function MonthlyScreen() {
  const toast = useToast();
  const mine = useFeatures();
  return (
    <Screen title="Báo cáo hằng tháng" subtitle="Công trình · Thiết bị · Báo cáo tháng" onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
      {ITEMS.filter((item) => !item.feature || mine?.features.includes(item.feature)).map((item) => (
        <Pressable key={item.title} onPress={() => (item.web ? openWebTool(item.web) : item.href ? router.push(item.href) : toast(`${item.title}: đang chuẩn bị, sẽ có trong bản sau.`, "ok"))} accessibilityRole="button">
          <Card style={styles.card}>
            <AppIcon name={item.icon} tone={item.tone} />
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>{item.title}</Text>
              <Text style={styles.sub}>{item.sub}</Text>
            </View>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { fontFamily: fonts.bold, fontSize: 16, color: colors.navy },
  sub: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, color: colors.faint },
});

import { Fragment } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { itemSpans, reportHeading, type Checklist, type ChecklistRow, type MaintenanceProject } from "@/lib/maintenance/types";

/**
 * Trang "SUMMARY OF RESULT OF M&E INSPECTION AND MAINTENANCE WORK" vẽ y như trang 1 file Word mẫu:
 * đầu trang (khách hàng · dự án, tiêu đề, lần trong năm, Inspection No., Date), bảng 6 cột viền đen
 * (viền ngoài đậm, dưới hàng tiêu đề kẻ đôi), hàng phần (I., II.) và hàng hệ thống in đậm cả dòng,
 * ô Item gộp dọc với các dòng nối tiếp, dấu ✓ giữa ô Check.
 * Kích thước tính theo trang thật (bảng rộng 727 px ở 100%), zoom để co vừa màn hình hoặc phóng to.
 * Bấm vào một dòng: onOpen(dòng đó) để mở hộp sửa.
 */
export const SUMMARY_WIDTH = 727;
const COLS = [130, 167, 60, 179, 100, 91] as const; // tỉ lệ cột như bảng trong mẫu (17.9 / 22.9 / 8.3 / 24.6 / 13.8 / 12.5 %)
const HEAD = ["Item", "Specific Works to\nbe Executed", "Check", "Result of Maintenance\nInspection", "Proposal", "Remark"] as const;
const FONT = Platform.select({ web: "Arial, Helvetica, sans-serif", default: undefined });

export function MaintenanceSummary({ checklist, inspectionNo, reportDate, project, zoom, selected, missingGroups, onOpen }: {
  checklist: Checklist; inspectionNo: number; reportDate: string; project: Pick<MaintenanceProject, "name" | "customerName"> | null;
  zoom: number; selected: string | null; missingGroups: ReadonlySet<string>;
  onOpen: (groupId: string, rowId: string) => void;
}) {
  const z = (n: number) => Math.round(n * zoom * 100) / 100;
  const h = reportHeading({ inspectionNo, reportDate }, project);
  const text = (size = 13, bold = false) => ({ fontSize: Math.max(5, z(size)), lineHeight: Math.max(6, z(size * 1.22)), fontFamily: FONT, fontWeight: bold ? ("700" as const) : ("400" as const), color: "#000" });
  const pad = { paddingHorizontal: z(4), paddingVertical: z(2) };
  const line = Math.max(0.5, z(1));
  const thick = Math.max(1, z(2));
  const col = (i: number) => ({ width: z(COLS[i]!) });
  const cell = [styles.cell, { borderRightWidth: line, borderBottomWidth: line, minHeight: z(24) }, pad];
  const lastCol = { borderRightWidth: 0 };

  const rowView = (groupId: string, row: ChecklistRow) => (
    <Pressable key={row.id} onPress={() => onOpen(groupId, row.id)} style={({ pressed }) => [styles.row, (pressed || selected === row.id) && styles.selected]} accessibilityRole="button" accessibilityLabel={`Sửa dòng ${row.item || row.work || ""}`}>
      <View style={[...cell, col(1)]}><Text style={text()}>{row.work}</Text></View>
      <View style={[...cell, col(2), styles.center]}><Text style={text(17)}>{row.checked ? "✓" : ""}</Text></View>
      <View style={[...cell, col(3)]}><Text style={text()}>{row.result}</Text></View>
      <View style={[...cell, col(4)]}><Text style={text()}>{row.proposal}</Text></View>
      <View style={[...cell, col(5), lastCol]}><Text style={text()}>{row.remark}</Text></View>
    </Pressable>
  );

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={zoom > 0.6} contentContainerStyle={styles.paperWrap}>
      <View style={[styles.paper, { width: z(SUMMARY_WIDTH + 40), paddingHorizontal: z(20), paddingVertical: z(24) }]}>
        {/* Đầu trang như mẫu */}
        <View style={styles.headLine}>
          <Text style={text(13, true)}>{h.left || "(Khách hàng)"}</Text>
          <Text style={text(13, true)}>{h.right || "(Dự án)"}</Text>
        </View>
        <Text style={[text(13, true), styles.centerText, { marginTop: z(22) }]}>SUMMARY OF RESULT OF M&E INSPECTION AND MAINTENANCE WORK</Text>
        <Text style={[text(13, true), styles.centerText]}>{h.timeLine}</Text>
        <Text style={[text(13), styles.rightText, { marginTop: z(8) }]}>{h.numberLine}</Text>
        <Text style={[text(13), styles.rightText]}>{h.dateLine}</Text>

        {/* Bảng: viền ngoài đậm */}
        <View style={[styles.table, { width: z(SUMMARY_WIDTH), borderWidth: thick, marginTop: z(2) }]}>
          <View style={styles.row}>
            {HEAD.map((label, i) => (
              <View key={label} style={[...cell, col(i), styles.center, { minHeight: z(46), borderBottomWidth: line }, i === 5 && lastCol]}>
                <Text style={[text(13, true), styles.centerText]}>{label}</Text>
              </View>
            ))}
          </View>
          {/* Kẻ đôi dưới hàng tiêu đề */}
          <View style={{ height: z(3), borderBottomWidth: line, borderColor: "#000" }} />
          {checklist.parts.map((part) => (
            <Fragment key={part.id}>
              <View style={[styles.full, { borderBottomWidth: line, minHeight: z(24) }, pad]}><Text style={text(13, true)}>{part.title}</Text></View>
              {part.groups.map((group) => {
                const spans = itemSpans(group.rows);
                // Gộp dòng nối tiếp (Item trống) với dòng trên thành một khối, ô Item cao cả khối
                const blocks: ChecklistRow[][] = [];
                group.rows.forEach((row, index) => { if (spans[index] === 0 && blocks.length) blocks.at(-1)!.push(row); else blocks.push([row]); });
                return (
                  <Fragment key={group.id}>
                    <View style={[styles.full, { borderBottomWidth: line, minHeight: z(24) }, pad, missingGroups.has(group.id) && styles.missing]}>
                      <Text style={text(13, true)}>{group.title}</Text>
                    </View>
                    {blocks.map((block) => (
                      <View key={block[0]!.id} style={styles.row}>
                        <Pressable onPress={() => onOpen(group.id, block[0]!.id)} style={[...cell, col(0), styles.middle, block.some((r) => r.id === selected) && styles.selected]} accessibilityRole="button" accessibilityLabel={`Sửa ${block[0]!.item || "dòng"}`}>
                          <Text style={text()}>{block[0]!.item}</Text>
                        </Pressable>
                        <View>{block.map((row) => rowView(group.id, row))}</View>
                      </View>
                    ))}
                  </Fragment>
                );
              })}
            </Fragment>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  paperWrap: { paddingBottom: 4 },
  paper: { backgroundColor: "#fff", borderRadius: 4, shadowColor: "#0B1F66", shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  headLine: { flexDirection: "row", justifyContent: "space-between" },
  centerText: { textAlign: "center" },
  rightText: { textAlign: "right" },
  table: { borderColor: "#000", backgroundColor: "#fff" },
  row: { flexDirection: "row", alignItems: "stretch" },
  cell: { borderColor: "#000", justifyContent: "center" },
  center: { alignItems: "center", justifyContent: "center" },
  middle: { justifyContent: "center" },
  full: { borderColor: "#000", justifyContent: "center" },
  selected: { backgroundColor: "#FFF3C4" },
  missing: { backgroundColor: "#FFE3E3" },
});

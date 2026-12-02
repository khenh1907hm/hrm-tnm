"use client";
import { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import { COMPANY_ROLES } from "../../modules/purchases/companyRoles";
import { mobileFeaturesConfig, saveMobileFeatures } from "./accountApi";
import { errorMessage } from "./projects/projectShared";
import type { Notify } from "./Toast";

/** Khóa khớp private.mobile_feature_keys() ở Supabase và app điện thoại. */
const FEATURES: readonly { key: string; label: string; group: string }[] = [
  { key: "daily", label: "Báo cáo ngày", group: "Chức năng" },
  { key: "monthly", label: "Báo cáo tháng", group: "Chức năng" },
  { key: "inspection", label: "Kiểm tra công trường", group: "Chức năng" },
  { key: "tool_check", label: "Checklist dụng cụ", group: "Chức năng" },
  { key: "docs", label: "Chứng từ, QA/QC mua hàng", group: "Chức năng" },
  { key: "receive", label: "Nhận hàng", group: "Chức năng" },
  { key: "stock", label: "Nhập kho", group: "Chức năng" },
  { key: "pay", label: "Thực hiện chi", group: "Chức năng" },
  { key: "rep_purchase", label: "Mua hàng", group: "Báo cáo" },
  { key: "rep_payment", label: "Thanh toán", group: "Báo cáo" },
  { key: "rep_stock", label: "Kho", group: "Báo cáo" },
  { key: "rep_project", label: "Dự án", group: "Báo cáo" },
  { key: "rep_people", label: "Nhân sự", group: "Báo cáo" },
];
const POSITIONS = [...COMPANY_ROLES.map((role) => ({ key: role.key as string, label: role.label })), { key: "employee", label: "Nhân viên (không chức danh)" }];

/** Chọn màn hình điện thoại hiện gì cho từng chức danh. Người giữ nhiều chức danh thấy gộp tất cả. */
export function MobileFeaturesEditor(props: { setNotice: Notify }) {
  const [config, setConfig] = useState<Record<string, string[]> | null>(null);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void mobileFeaturesConfig().then((value) => { if (active) { setConfig(value); setSaved(JSON.stringify(value)); } }, () => { if (active) setConfig(null); });
    return () => { active = false; };
  }, []);
  if (!config || !Object.keys(config).length) return null;
  const dirty = JSON.stringify(config) !== saved;
  const toggle = (position: string, key: string, on: boolean) => setConfig({ ...config, [position]: FEATURES.map((item) => item.key).filter((item) => item === key ? on : (config[position] ?? []).includes(item)) });
  const save = async () => {
    setBusy(true);
    try { await saveMobileFeatures(config); setSaved(JSON.stringify(config)); props.setNotice("Đã lưu màn hình điện thoại theo chức danh. Mọi người mở lại app là thấy.", "success"); }
    catch (error) { props.setNotice(errorMessage(error), "error"); } finally { setBusy(false); }
  };
  return (
    <section className="panel pj-section" aria-labelledby="mobile-title">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <h2 id="mobile-title"><Smartphone className="ico" size={18} aria-hidden="true" /> Màn hình điện thoại theo chức danh</h2>
        <div className="button-row">
          {dirty && <button type="button" className="button" disabled={busy} onClick={() => setConfig(JSON.parse(saved) as Record<string, string[]>)}>Hoàn tác</button>}
          <button type="button" className="button primary" disabled={busy || !dirty} onClick={() => void save()}>{busy ? "Đang lưu…" : "Lưu màn hình"}</button>
        </div>
      </div>
      <p className="muted">Tick để hiện chức năng, báo cáo trên app điện thoại. Người giữ nhiều chức danh thấy gộp tất cả; PM, chỉ huy trưởng, kỹ sư, tổ trưởng luôn có báo cáo công trường; Admin thấy đủ. Bước nào không có quyền thì máy chủ vẫn chặn.</p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr><th>Chức danh</th>{FEATURES.map((item) => <th key={item.key} style={{ textAlign: "center", whiteSpace: "normal", minWidth: 78 }}><small className="muted">{item.group}</small><br />{item.label}</th>)}</tr>
          </thead>
          <tbody>
            {POSITIONS.map((position) => (
              <tr key={position.key}>
                <td><b>{position.label}</b></td>
                {FEATURES.map((item) => (
                  <td key={item.key} style={{ textAlign: "center" }}>
                    <input type="checkbox" aria-label={`${position.label}: ${item.group} ${item.label}`} checked={(config[position.key] ?? []).includes(item.key)} onChange={(event) => toggle(position.key, item.key, event.target.checked)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

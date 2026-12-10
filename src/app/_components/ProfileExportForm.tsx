import { Download, FileArchive, FileText, GripVertical } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { systemClock, todayVN } from "../../lib/clock";
import { can, type Actor } from "../../modules/auth/permissions";
import type { Certificate } from "../../modules/certificates/types";
import type { Commander } from "../../modules/commanders/types";
import { ContactPicker, EMPTY_CONTACT, type ContactChoice } from "./ContactPicker";
import { SignerPicker, signerForExport, type ChosenSigner, type SignatureFileLoader } from "./SignerPicker";
import { usesSigner } from "../../modules/excel-template/engine/profileConfig";
import type { Employee } from "../../modules/employees/types";
import type { CertificateExportConfig, ExcelReportTemplate, ProfileTemplateConfig } from "../../modules/excel-template/types";
import { certificateRootFolderName } from "../../modules/excel-template/certificateExportNames";
import { certificateGroups, certificateUnits, expandUnitOrder } from "../../modules/excel-template/certificateGroups";
import { CertificateExportNaming } from "./CertificateExportNaming";
import { downloadBlob, downloadXlsx, exportCertificateFiles, exportCertificatesPdf, mergesCertificates, exportProfileBundle, exportProfilePdf, exportProfileWorkbook, isConverterMissing, profileFileName, zipFiles } from "./profileExport";
import type { App, SetNotice } from "./shared";
import { moveId, useDragReorder } from "./useDragReorder";
import { applyFileNamePattern, FILE_NAME_TOKENS } from "../../modules/excel-template/fileNamePattern";
import { expirySortKey, formatExpiry, isValidOn } from "../../modules/certificates/status";

type ProfileTemplate = ExcelReportTemplate & { profile: ProfileTemplateConfig };

/** Màu nhạt cho từng chứng chỉ ở danh sách đính kèm (nền + viền trái đậm hơn một chút). */
const CERT_TONES = [
  { background: "#eff6ff", border: "#93c5fd" }, { background: "#f0fdf4", border: "#86efac" }, { background: "#fff7ed", border: "#fdba74" },
  { background: "#f5f3ff", border: "#c4b5fd" }, { background: "#fdf2f8", border: "#f9a8d4" }, { background: "#ecfeff", border: "#67e8f9" },
  { background: "#fefce8", border: "#fde047" }, { background: "#f1f5f9", border: "#cbd5e1" },
] as const;

/** Xuất "Mẫu hồ sơ" cho một nhân sự: nhập trường tùy chỉnh, chọn chứng chỉ, xem cảnh báo. */
export function ProfileExportForm(props: { app: App; actor: Actor; template: ProfileTemplate; employee: Employee; certificates: readonly Certificate[]; sessionFiles: Readonly<Record<string, File>>; setNotice: SetNotice; loadSignatureFile?: SignatureFileLoader | undefined; pdfOnly?: boolean; onSaveNaming?: ((patch: Pick<ProfileTemplateConfig, "fileNamePattern" | "certificateExport">) => void) | undefined }) {
  const { app, actor, template, employee, certificates } = props;
  const { profile } = template;
  const exportDate = todayVN(systemClock);
  const exportFields = profile.customFields.filter((field) => field.kind !== "image" && field.scope !== "employee");
  const [overrides, setOverrides] = useState<Record<string, string>>(() => Object.fromEntries(exportFields.map((field) => [field.key, field.defaultValue])));
  const [typeNames, setTypeNames] = useState<Record<string, string>>({});
  const [commander, setCommander] = useState<Commander | null>(null);
  const [signer, setSigner] = useState<ChosenSigner>(null);
  const needsSigner = usesSigner(profile);
  const [contactChoice, setContactChoice] = useState<ContactChoice>(EMPTY_CONTACT);
  const selfIds = useMemo(() => [employee.id], [employee.id]);
  const current = useMemo(() => certificates.filter((certificate) => certificate.state === "current"), [certificates]);
  // Mọi chứng chỉ còn hạn đều tick sẵn (kể cả loại ngoài danh sách của mẫu như HĐLĐ, ghép sau các loại của mẫu)
  const [selected, setSelected] = useState<string[]>(() => current.filter((certificate) => isValidOn(certificate.expiryDate, exportDate)).map((certificate) => certificate.id));
  const [busy, setBusy] = useState<"xlsx" | "pdf" | "certs" | null>(null);
  const [warnings, setWarnings] = useState<string[] | null>(null);
  /** Quy tắc đặt tên tệp, nhớ theo mẫu (lưu vào mẫu khi xuất). */
  const [namePattern, setNamePattern] = useState(profile.fileNamePattern ?? "");
  /** Tên thư mục tổng, tên tệp chứng chỉ, tên gọi từng loại khi tải riêng chứng chỉ (lưu vào mẫu như quy tắc tên). */
  const [certConfig, setCertConfig] = useState<CertificateExportConfig | undefined>(profile.certificateExport);
  const namePreview = namePattern.trim() ? applyFileNamePattern(namePattern, employee, exportDate) : null;
  const fileName = (extension: "xlsx" | "pdf" | "zip") => profileFileName(employee, exportDate, extension, namePattern);
  const insertToken = (token: string) => setNamePattern((current) => current.trim() ? `${current.trimEnd()} - ${token}` : token);

  useEffect(() => {
    let active = true;
    void app.certificateTypes.list(actor, true).then((types) => {
      if (!active) return;
      if (types.ok) setTypeNames(Object.fromEntries(types.value.map((type) => [type.key, type.name])));
    });
    return () => { active = false; };
  }, [app, actor]);

  const defaultOrder = useMemo(() => [...current].sort((a, b) => {
    const rank = (type: string) => { const index = profile.attachments.indexOf(type); return index < 0 ? 99 : index; };
    return rank(a.type) - rank(b.type) || expirySortKey(a.expiryDate).localeCompare(expirySortKey(b.expiryDate));
  }).map((certificate) => certificate.id), [current, profile.attachments]);
  /** Thứ tự ghép sau phiếu: mặc định theo loại trong mẫu, người xuất kéo thả hoặc chọn số để đổi. */
  const [chosenOrder, setChosenOrder] = useState<string[] | null>(null);
  const certificateOrder = chosenOrder ? [...chosenOrder.filter((id) => defaultOrder.includes(id)), ...defaultOrder.filter((id) => !chosenOrder.includes(id))] : defaultOrder;
  const byId = new Map(current.map((certificate) => [certificate.id, certificate]));
  // Chứng chỉ cùng nhóm (mặc định "An toàn": làm việc trên cao, điện, lao động) hiện thành một dòng mở ra chọn từng cái,
  // kéo/chọn số theo cả nhóm và khi tải từng tệp thì ra chung một PDF
  const groups = certificateGroups(certConfig);
  const units = certificateUnits(certificateOrder.flatMap((id) => byId.get(id) ?? []), (item) => item.type, (item) => item.id, groups);
  const { order: unitOrder, draggingId, handleProps } = useDragReorder(units.map((unit) => unit.id), (ids) => setChosenOrder(expandUnitOrder(ids, units, (item) => item.id)));
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const orderedUnits = unitOrder.flatMap((id) => unitById.get(id) ?? []);
  const ordered = orderedUnits.flatMap((unit) => unit.items);
  const toggle = (ids: readonly string[], checked: boolean) => setSelected((current) => checked ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id)));
  /** Tab theo loại chứng chỉ: "all" = cả danh sách (kéo thả thứ tự), một loại = chỉ chứng chỉ loại đó, hiện chi tiết. */
  const [activeType, setActiveType] = useState<string>("all");
  const typeTabs = [...new Set(ordered.map((certificate) => certificate.type))].map((type) => {
    const ids = ordered.filter((certificate) => certificate.type === type).map((certificate) => certificate.id);
    return { type, ids, chosen: ids.filter((id) => selected.includes(id)).length };
  });
  const tabType = typeTabs.some((tab) => tab.type === activeType) ? activeType : "all";

  const certificateLineOf = (certificate: Certificate) => {
    const hasBinary = Boolean(certificate.document && props.sessionFiles[certificate.document.id]);
    const expired = !isValidOn(certificate.expiryDate, exportDate);
    const name = `${typeNames[certificate.type] ?? certificate.type}${certificate.title ? ` (${certificate.title})` : ""}`;
    return (
      <label className="check-field profile-export-cert" key={certificate.id}>
        <input type="checkbox" checked={selected.includes(certificate.id)} onChange={(event) => toggle([certificate.id], event.target.checked)} />
        <span><b>{name}</b> · {certificate.number ? `Số ${certificate.number}` : "Không ghi số"}{certificate.issueDate ? ` · Cấp ${formatExpiry(certificate.issueDate)}` : ""} · {certificate.expiryDate ? `Hết hạn ${formatExpiry(certificate.expiryDate)}` : "Không thời hạn"}{certificate.supplementaryFiles.length ? ` · ${1 + certificate.supplementaryFiles.length} tệp` : ""}</span>
        {expired && <span className="pill bad">Đã hết hạn</span>}
        {!profile.attachments.includes(certificate.type) && <span className="pill">Ngoài danh sách của mẫu</span>}
        {!hasBinary && <span className="pill warn">{certificate.document ? "Chưa có tệp trong phiên" : "Chưa có tệp"}</span>}
      </label>
    );
  };

  // Admin đổi quy tắc đặt tên thì lưu vào mẫu, lần xuất sau (cả xuất hàng loạt) dùng lại; HR chỉ áp dụng cho lần xuất này
  const saveNaming = () => {
    if (!can(actor, "export")) return;
    const patternChanged = namePattern.trim() !== (profile.fileNamePattern ?? "").trim();
    const certChanged = JSON.stringify(certConfig ?? {}) !== JSON.stringify(profile.certificateExport ?? {});
    if (patternChanged || certChanged) props.onSaveNaming?.({ fileNamePattern: namePattern.trim(), ...(certConfig ? { certificateExport: certConfig } : {}) });
  };

  /** Chỉ chứng chỉ đã chọn, không kèm phiếu: <thư mục tổng>/<thư mục nhân sự>/1. …, 2. … theo thứ tự đang sắp. */
  const runCertificates = async () => {
    setBusy("certs");
    saveNaming();
    try {
      const chosen = ordered.filter((certificate) => selected.includes(certificate.id));
      if (mergesCertificates(certConfig)) {
        // Mặc định: mọi chứng chỉ đã chọn gộp thành MỘT tệp PDF theo thứ tự đang sắp
        const pdf = await exportCertificatesPdf({ employee, certificates: chosen, certificateTypeNames: typeNames, sessionFiles: props.sessionFiles, config: certConfig, fileNamePattern: namePattern, exportDate });
        if (!pdf.pageCount) throw new Error(pdf.warnings[0] ?? "Không có tệp chứng chỉ nào để tải.");
        downloadBlob(new Blob([pdf.bytes.slice().buffer], { type: "application/pdf" }), pdf.name);
        setWarnings(pdf.warnings);
        props.setNotice(pdf.warnings.length ? `Đã gộp ${chosen.length} chứng chỉ thành 1 PDF (${pdf.pageCount} trang), còn ${pdf.warnings.length} mục cần kiểm tra.` : `Đã gộp ${chosen.length} chứng chỉ thành 1 PDF (${pdf.pageCount} trang).`, pdf.warnings.length ? "warning" : "success");
        return;
      }
      const result = await exportCertificateFiles({ employee, certificates: chosen, certificateTypeNames: typeNames, sessionFiles: props.sessionFiles, config: certConfig, fileNamePattern: namePattern, exportDate });
      if (!result.files.length) throw new Error(result.warnings[0] ?? "Không có tệp chứng chỉ nào để tải.");
      const root = certificateRootFolderName(certConfig, { templateName: template.name, count: 1, exportDate });
      downloadBlob(await zipFiles(result.files.map((file) => ({ ...file, folder: `${root}/${result.folder}` }))), `${root}.zip`);
      setWarnings(result.warnings);
      props.setNotice(result.warnings.length ? `Đã tải ${result.files.length} chứng chỉ, còn ${result.warnings.length} mục cần kiểm tra.` : `Đã tải ${result.files.length} chứng chỉ.`, result.warnings.length ? "warning" : "success");
    } catch (error) {
      props.setNotice(error instanceof Error ? error.message : "Không tạo được tệp chứng chỉ.", "error");
    } finally { setBusy(null); }
  };

  const run = async (format: "xlsx" | "pdf") => {
    setBusy(format);
    saveNaming();
    try {
      // CCCD trong hồ sơ đang bị che; chỉ mở khi mẫu thật sự cần (có ghi nhật ký)
      let fullEmployee = employee;
      if (profile.placeholders.includes("cccd")) {
        const revealed = await app.employees.revealCccd(actor, employee.id);
        if (revealed.ok) fullEmployee = { ...employee, cccd: revealed.value };
      }
      const input = { template, employee: fullEmployee, commander, ...signerForExport(signer, needsSigner), certificates, certificateTypeNames: typeNames, sessionFiles: props.sessionFiles, selectedCertificateIds: selected, certificateOrder, overrides, exportDate };
      let label = format === "pdf" ? "PDF" : "Excel";
      let warningList: string[];
      if (format === "pdf") {
        // Một file PDF: phiếu (Excel → PDF trên máy chủ) rồi các chứng chỉ đã chọn ở dưới
        try {
          const result = await exportProfilePdf(input);
          downloadBlob(new Blob([result.bytes.slice().buffer], { type: "application/pdf" }), fileName("pdf"));
          warningList = result.warnings;
        } catch (error) {
          if (!isConverterMissing(error)) throw error;
          // Máy chủ chưa cài ComPDF / Gotenberg: vẫn tải được phiếu Excel + PDF gộp chứng chỉ
          const result = await exportProfileBundle(input);
          downloadBlob(await zipFiles(result.files), fileName("zip"));
          warningList = ["Máy chủ chưa cài máy chuyển PDF nên phiếu vẫn là file Excel (đã nén ZIP kèm PDF chứng chỉ)", ...result.warnings];
          label = "ZIP (Excel + PDF chứng chỉ)";
        }
      } else {
        const result = await exportProfileWorkbook(input);
        downloadXlsx(result.bytes, fileName("xlsx"));
        warningList = result.warnings;
      }
      setWarnings(warningList);
      props.setNotice(warningList.length ? `Đã tải hồ sơ ${label}, còn ${warningList.length} mục cần kiểm tra.` : `Đã tải hồ sơ ${label}.`, warningList.length ? "warning" : "success");
    } catch (error) {
      props.setNotice(error instanceof Error ? error.message : "Không tạo được hồ sơ.", "error");
    } finally { setBusy(null); }
  };

  return (
    <div className="profile-export">
      <ContactPicker app={app} actor={actor} value={contactChoice} preferredIds={selfIds} onChange={(value, next) => { setContactChoice(value); setCommander(next); }} />
      {needsSigner && <SignerPicker app={app} actor={actor} loadFile={props.loadSignatureFile} onChange={setSigner} preferredId={profile.signatureId} />}
      {exportFields.length > 0 && (
        <section>
          <h3>Thông tin theo dự án</h3>
          <div className="form-grid profile-export-fields">
            {exportFields.map((field) => field.kind === "checkbox"
              ? <label className="check-field" key={field.key}><input type="checkbox" checked={overrides[field.key] === "true"} onChange={(event) => setOverrides({ ...overrides, [field.key]: event.target.checked ? "true" : "" })} /> {field.label}</label>
              : <label className="field" key={field.key}><span>{field.label}</span><input type={field.kind === "date" ? "date" : "text"} value={overrides[field.key] ?? ""} onChange={(event) => setOverrides({ ...overrides, [field.key]: event.target.value })} /></label>)}
          </div>
        </section>
      )}
      <section>
        <h3>Chứng chỉ đính kèm (ghép lần lượt sau phiếu)</h3>
        <p className="muted">Hồ sơ PDF (.zip): phiếu Excel đã điền + một tệp PDF gộp các chứng chỉ (PDF giữ nguyên trang, ảnh scan mỗi ảnh một trang A4). Excel: chỉ chèn được chứng chỉ dạng ảnh.</p>
        {typeTabs.length > 0 && (
          <div className="cert-type-tabs" role="tablist" aria-label="Lọc chứng chỉ theo loại">
            <button type="button" role="tab" aria-selected={tabType === "all"} className={tabType === "all" ? "cert-type-tab active" : "cert-type-tab"} onClick={() => setActiveType("all")}>Tất cả <span className="cert-type-count">{selected.filter((id) => byId.has(id)).length}/{ordered.length}</span></button>
            {typeTabs.map((tab) => (
              <button type="button" role="tab" key={tab.type} aria-selected={tabType === tab.type} className={["cert-type-tab", tabType === tab.type ? "active" : "", tab.chosen ? "" : "off"].filter(Boolean).join(" ")} onClick={() => setActiveType(tabType === tab.type ? "all" : tab.type)} title={tabType === tab.type ? "Bấm lại để về Tất cả" : "Chỉ xem loại này"}>
                {typeNames[tab.type] ?? tab.type} <span className="cert-type-count">{tab.chosen}/{tab.ids.length}</span>
              </button>
            ))}
          </div>
        )}
        {tabType !== "all" && (() => {
          const tab = typeTabs.find((item) => item.type === tabType)!;
          return (
            <div className="cert-type-panel" role="tabpanel">
              <div className="cert-type-panel-head">
                <b>{typeNames[tabType] ?? tabType}</b>
                <span className="muted">{tab.chosen}/{tab.ids.length} đang đính kèm</span>
                <button type="button" className="button" onClick={() => toggle(tab.ids, tab.chosen < tab.ids.length)}>{tab.chosen < tab.ids.length ? "Chọn hết loại này" : "Bỏ chọn loại này"}</button>
              </div>
              {ordered.filter((certificate) => certificate.type === tabType).map((certificate) => certificateLineOf(certificate))}
            </div>
          );
        })()}
        {tabType === "all" && orderedUnits.length > 1 && <p className="muted">Kéo biểu tượng ⋮⋮ hoặc chọn số thứ tự để đổi thứ tự ghép sau phiếu.</p>}
        {tabType !== "all" ? null : orderedUnits.length ? orderedUnits.map((unit, index) => {
          const certificateLine = certificateLineOf;
          const first = unit.items[0]!;
          const name = unit.group ? unit.group.name : `${typeNames[first.type] ?? first.type}${first.title ? ` (${first.title})` : ""}`;
          // Màu đi theo chứng chỉ (không theo vị trí) để khi kéo dễ nhìn ra dòng nào đang di chuyển
          const tone = CERT_TONES[Math.max(0, defaultOrder.indexOf(first.id)) % CERT_TONES.length]!;
          const ids = unit.items.map((item) => item.id);
          const chosen = ids.filter((id) => selected.includes(id)).length;
          return (
            <div className={unit.id === draggingId ? "profile-export-cert-row dragging" : "profile-export-cert-row"} key={unit.id} data-reorder-id={unit.id} style={{ background: tone.background, borderLeftColor: tone.border }}>
              {orderedUnits.length > 1 && (
                <button type="button" className="drag-handle" aria-label={`Kéo để đổi thứ tự ${name} (hoặc bấm ↑/↓)`} title="Kéo để đổi thứ tự" {...handleProps(unit.id)}>
                  <GripVertical className="ico" size={16} aria-hidden="true" />
                </button>
              )}
              {unit.group ? (
                <details className="profile-export-group">
                  <summary>
                    <input type="checkbox" aria-label={`Chọn cả nhóm ${name}`} checked={chosen === ids.length} ref={(element) => { if (element) element.indeterminate = chosen > 0 && chosen < ids.length; }} onClick={(event) => event.stopPropagation()} onChange={(event) => toggle(ids, event.target.checked)} />
                    <b>{name}</b> <span className="muted">· đã chọn {chosen}/{ids.length} · gộp chung 1 tệp PDF khi tải chứng chỉ</span>
                  </summary>
                  <div className="profile-export-group-items">{unit.items.map(certificateLine)}</div>
                </details>
              ) : certificateLine(first)}
              {orderedUnits.length > 1 && (
                <select className="cert-position" aria-label={`Thứ tự của ${name}`} title="Thứ tự ghép sau phiếu" value={index + 1} onChange={(event) => setChosenOrder(expandUnitOrder(moveId(unitOrder, unit.id, Number(event.target.value) - 1), units, (item) => item.id))}>
                  {orderedUnits.map((_, position) => <option key={position} value={position + 1}>{position + 1}</option>)}
                </select>
              )}
            </div>
          );
        }) : <p className="muted">Nhân sự chưa có chứng chỉ hiện hành.</p>}
      </section>
      {warnings && warnings.length > 0 && (
        <div className="readiness-warnings">
          <b>Đã xuất, nhưng còn {warnings.length} mục để trống hoặc chưa đính kèm được:</b>
          <ul>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </div>
      )}
      <section className="file-name-rule">
        <h3>Quy tắc đặt tên tệp</h3>
        <input type="text" value={namePattern} maxLength={150} placeholder="Vd: Vinci - {mã nhân viên} - {tên nhân viên}" aria-label="Quy tắc đặt tên tệp" onChange={(event) => setNamePattern(event.target.value)} />
        <div className="file-name-tokens">
          <span className="muted">Chèn:</span>
          {FILE_NAME_TOKENS.map((item) => <button type="button" className="pill" key={item.token} onClick={() => insertToken(item.token)}>{item.token}</button>)}
        </div>
        <p className="muted file-name-example">Ví dụ: <b>{fileName(props.pdfOnly ? "pdf" : "xlsx")}</b>{namePattern.trim() ? "" : " (để trống là tên mặc định)"}</p>
        {namePreview && namePreview.unknownTokens.length > 0 && <p className="form-error">Không nhận ra: {namePreview.unknownTokens.join(", ")}. Dùng các biến ở trên.</p>}
      </section>
      <details className="file-name-rule certificate-naming-box">
        <summary>Cách tải riêng chứng chỉ (1 PDF hoặc từng tệp) và đặt tên</summary>
        <CertificateExportNaming value={certConfig} onChange={setCertConfig} typeKeys={[...new Set(ordered.filter((certificate) => selected.includes(certificate.id)).map((certificate) => certificate.type))]} typeNames={typeNames} fileNamePattern={namePattern} templateName={template.name} exportDate={exportDate} person={employee} />
      </details>
      <div className="button-row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="button" disabled={busy !== null || !selected.length} title={mergesCertificates(certConfig) ? "Các chứng chỉ đã chọn gộp thành một tệp PDF theo thứ tự đang sắp, không kèm phiếu" : "Chỉ các chứng chỉ đã chọn, mỗi chứng chỉ một tệp đánh số theo thứ tự, không kèm phiếu"} onClick={() => void runCertificates()}>
          {busy === "certs" ? "Đang tạo…" : <><FileArchive className="ico" size={16} aria-hidden="true" /> {mergesCertificates(certConfig) ? "Tải chứng chỉ (1 PDF)" : "Tải chứng chỉ (.zip)"}</>}
        </button>
        {!props.pdfOnly && <button type="button" className="button" disabled={busy !== null} onClick={() => void run("xlsx")}>
          {busy === "xlsx" ? "Đang tạo Excel…" : <><Download className="ico" size={16} aria-hidden="true" /> Tải Excel (.xlsx)</>}
        </button>}
        <button type="button" className="button primary" disabled={busy !== null} onClick={() => void run("pdf")}>
          {busy === "pdf" ? "Đang tạo PDF…" : <><FileText className="ico" size={16} aria-hidden="true" /> Tải hồ sơ PDF</>}
        </button>
      </div>
    </div>
  );
}

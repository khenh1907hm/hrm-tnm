import { describe, expect, it } from "vitest";
import {
  applyEmployeeFacts, matchByName, buildFromProject, keyRoleHolders, linkKeyRoles, ghostSlots, isGhost, blankPerson, defaultOrgChart, mergeMembers, layoutOrgChart, orgChartIssue, ORG_CANVAS, signDateText, suggestEmail, toCompanyTemplate, type OrgPerson,
} from "./orgChart";
import type { ProjectMember } from "./types";

const ids = () => { let n = 0; return () => `id${++n}`; };
const project = { customerName: "QBB Asia Co.,Ltd. Factory", name: "HVAC Control System" };
const member = (id: string, role: ProjectMember["role"], parentId: string | null, name = id): ProjectMember => ({
  id, projectId: "p", employeeId: `E${id}`, displayName: name, employeeCode: id, role, parentId, team: "", subcontractId: null, joinedOn: "2026-01-01", leftOn: null,
});

describe("subcontractor org chart", () => {
  it("ORG_01 new charts default to director Nguyễn Gia Luân and THIENNHATMINH CO.LTD, or the saved company template", () => {
    const chart = defaultOrgChart(ids(), project, "2026-11-11");
    expect(chart.header.contractor).toBe("THIENNHATMINH CO.LTD");
    expect(chart.header.client).toBe("QBB ASIA CO.,LTD. FACTORY");
    expect(chart.people[0]).toMatchObject({ section: "office", branch: "main", titleEn: "Director", name: "NGUYỄN GIA LUÂN", phone: "0983449446", color: "blue" });
    expect(chart.people.map((person) => person.branch)).toEqual(["main", "main", "left", "group"]);
    const template = toCompanyTemplate({ ...chart, header: { ...chart.header, contractor: "TNM" }, people: [...chart.people, blankPerson("x", "office", "right", "Technical Support")] });
    expect(template.header.client).toBe("");
    expect(template.people.every((person) => person.section === "office")).toBe(true);
    const next = defaultOrgChart(ids(), { customerName: "ABC", name: "X" }, "2026-12-01", template);
    expect(next.header).toMatchObject({ contractor: "TNM", client: "ABC", signDate: "2026-12-01" });
    expect(next.people.filter((person) => person.section === "office").map((person) => person.titleEn)).toEqual(["Director", "Technical Support"]);
  });

  it("ORG_02 suggests company emails from names and formats the sign date", () => {
    expect(suggestEmail("Nguyễn Gia Luân", "thiennhatminh.com")).toBe("ng.luan@thiennhatminh.com");
    expect(suggestEmail("LÊ VĂN THẠCH", "thiennhatminh.com")).toBe("lv.thach@thiennhatminh.com");
    expect(suggestEmail("Đoàn Hồng Thắm", "tnm.vn")).toBe("dh.tham@tnm.vn");
    expect(suggestEmail("", "x.com")).toBe("");
    expect(signDateText("2026-07-10")).toBe("Ngày 10 tháng 07 năm 2026");
  });

  it("ORG_03 lays out office above the Head Office line, branches beside the trunk, group leaders on one row inside the page", () => {
    const people: OrgPerson[] = [
      blankPerson("d", "office", "main", "Director"), blankPerson("m", "office", "main", "Auto Control Manager"), blankPerson("t", "office", "right", "Technical Support"),
      blankPerson("s", "site", "main", "Site Manager"), blankPerson("a", "site", "left", "Safety Staff"),
      ...[1, 2, 3, 4].map((n) => blankPerson(`g${n}`, "site", "group")),
    ];
    const layout = layoutOrgChart(people);
    const box = (id: string) => layout.boxes.find((item) => item.person.id === id)!;
    expect(box("m").y).toBeGreaterThan(box("d").y);
    expect(box("t").x).toBeGreaterThan(box("d").x + box("d").w);
    expect(box("m").y + box("m").h).toBeLessThan(layout.headOfficeY);
    expect(box("s").y).toBeGreaterThan(layout.headOfficeY);
    expect(box("a").x + box("a").w).toBeLessThan(box("s").x);
    const groups = ["g1", "g2", "g3", "g4"].map(box);
    expect(new Set(groups.map((item) => item.y)).size).toBe(1);
    expect(groups.every((item) => item.x >= 0 && item.x + item.w <= ORG_CANVAS.width)).toBe(true);
    expect(layout.scale).toBeGreaterThan(0);
    expect(layout.scale).toBeLessThanOrEqual(1);
  });

  it("ORG_04 fills group leaders with worker counts from the project tree and validates before saving", () => {
    const chart = defaultOrgChart(ids(), project, "2026-11-11");
    const members = [member("c", "commander", null, "Trần Chỉ Huy"), member("l1", "leader", "c", "Phạm Thân Nhi"), member("w1", "worker", "l1"), member("w2", "worker", "l1"), member("l2", "leader", "c", "Lê Tổ"), member("w3", "worker", "l2")];
    const filled = mergeMembers(chart, members, ids(), "2026-11-11");
    const groups = filled.people.filter((person) => person.branch === "group");
    expect(groups.map((person) => [person.titleEn, person.name, person.workerCount])).toEqual([["Group Leader #1", "PHẠM THÂN NHI", 2], ["Group Leader #2", "LÊ TỔ", 1]]);
    expect(filled.people.find((person) => person.section === "site" && person.branch === "main")?.name).toBe("TRẦN CHỈ HUY");
    expect(orgChartIssue(filled)).toBeNull();
    expect(orgChartIssue({ ...filled, people: filled.people.map((person, index) => index === 0 ? { ...person, email: "sai" } : person) })).toMatch(/Email/);
  });

  it("ORG_05 builds from project data, leaves unknown info blank, all boxes blue, and lays out + slots only while editing", () => {
    const members = [member("p", "pm", null, "Trần Ngọc Đức"), member("c", "commander", "p", "Lê Chỉ Huy"), member("l", "leader", "c", "Tổ Một"), member("w", "worker", "l")];
    const chart = buildFromProject(ids(), project, "2026-11-11", null, members);
    const pm = chart.people.find((person) => person.employeeId === "Ep")!;
    expect(pm).toMatchObject({ section: "office", branch: "main", titleEn: "Project Manager", name: "TRẦN NGỌC ĐỨC", phone: "", email: "", photo: null, color: "blue" });
    expect(chart.people.every((person) => person.color === "blue")).toBe(true);
    expect(chart.people.filter((person) => person.branch === "group").map((person) => [person.name, person.workerCount])).toEqual([["TỔ MỘT", 1]]);
    expect(applyEmployeeFacts(pm, { phone: "0909", photo: null }, false)).toMatchObject({ phone: "0909", photo: null });
    expect(applyEmployeeFacts({ ...pm, phone: "0123" }, { phone: "0909" }, false).phone).toBe("0123");
    const people = [{ id: "1", name: "Nguyễn Văn A" }, { id: "2", name: "Trần B" }, { id: "3", name: "TRẦN  B" }];
    expect(matchByName("NGUYỄN VĂN A", people)?.id).toBe("1");
    expect(matchByName("Trần B", people)).toBeNull();
    expect(matchByName("  ", people)).toBeNull();
    // Email lấy từ hồ sơ khi ô còn trống; ô đã nhập tay thì giữ, trừ khi lấy lại toàn bộ
    expect(applyEmployeeFacts(pm, { email: "TN.Duc@ThienNhatMinh.com" }, false).email).toBe("tn.duc@thiennhatminh.com");
    expect(applyEmployeeFacts({ ...pm, email: "x@y.vn" }, { email: "tn.duc@thiennhatminh.com" }, false).email).toBe("x@y.vn");
    expect(applyEmployeeFacts({ ...pm, email: "x@y.vn" }, { email: "tn.duc@thiennhatminh.com" }, true).email).toBe("tn.duc@thiennhatminh.com");
    const plain = layoutOrgChart(chart.people);
    const editing = layoutOrgChart([...chart.people, ...ghostSlots(chart.people)]);
    expect(plain.boxes.some((box) => box.ghost)).toBe(false);
    expect(editing.boxes.filter((box) => box.ghost).map((box) => box.person.id).every((id) => isGhost({ id }))).toBe(true);
    expect(editing.boxes.filter((box) => box.ghost)).toHaveLength(6);
  });
});

describe("PM / Chỉ huy trưởng trên sơ đồ theo Cài đặt dự án", () => {
  const today = "2026-11-30";
  const built = (members: ProjectMember[]) => buildFromProject(ids(), project, today, null, members);

  it("ORG_KEY_01 ô PM / CHT gắn với người đang giữ vai trò, PM chính theo dự án", () => {
    const members = [member("p1", "pm", null, "PM Phụ"), member("p2", "pm", null, "PM Chính"), member("c", "commander", "p2", "Lê Chỉ Huy")];
    const holders = keyRoleHolders(members, "Ep2", today);
    expect(holders.pm?.employeeId).toBe("Ep2");
    const chart = linkKeyRoles(built(members), holders, ids());
    const pm = chart.people.find((person) => person.keyRole === "pm");
    const cht = chart.people.find((person) => person.keyRole === "commander");
    expect(pm).toMatchObject({ employeeId: "Ep2", name: "PM CHÍNH", section: "office" });
    expect(cht).toMatchObject({ employeeId: "Ec", name: "LÊ CHỈ HUY", section: "site", branch: "main" });
    expect(chart.people.filter((person) => person.employeeId === "Ec")).toHaveLength(1);
  });

  it("ORG_KEY_02 Cài đặt đổi Chỉ huy trưởng: sơ đồ đã lưu đổi người trong cùng ô, bỏ SĐT / ảnh / email của người cũ", () => {
    const old = [member("c", "commander", null, "Cũ")];
    const saved = linkKeyRoles(built(old), keyRoleHolders(old, null, today), ids());
    const withFacts = { ...saved, people: saved.people.map((person) => person.keyRole === "commander" ? { ...person, phone: "0901", photo: "data:x", email: "a@b.cd" } : person) };
    const box = withFacts.people.find((person) => person.keyRole === "commander")!;
    const now = [{ ...member("c", "member", null, "Cũ") }, member("n", "commander", null, "Mới")];
    const next = linkKeyRoles(withFacts, keyRoleHolders(now, null, today), ids());
    const cht = next.people.find((person) => person.keyRole === "commander")!;
    expect(cht).toMatchObject({ id: box.id, employeeId: "En", name: "MỚI", phone: "", photo: null, email: "" });
    expect(next.people.some((person) => person.employeeId === "Ec")).toBe(false);
  });

  it("ORG_KEY_03 sơ đồ cũ (chưa đánh dấu) nhận ô theo chức vụ; bỏ vai trò ở Cài đặt thì ô gắn nhân sự để trống, ô nhập tay giữ", () => {
    const legacy = { ...defaultOrgChart(ids(), project, today), people: [blankPerson("pm", "office", "main", "Project Manager", "Quản lý dự án"), { ...blankPerson("s", "site", "main", "Site Manager"), name: "GHI TAY" }] };
    const none = linkKeyRoles(legacy, { pm: null, commander: null }, ids());
    expect(none.people.find((person) => person.id === "s")).toMatchObject({ keyRole: "commander", name: "GHI TAY" });
    const set = linkKeyRoles(none, { pm: { employeeId: "E1", displayName: "An" }, commander: { employeeId: "E2", displayName: "Bình" } }, ids());
    expect(set.people.find((person) => person.id === "pm")).toMatchObject({ keyRole: "pm", employeeId: "E1", name: "AN" });
    const cleared = linkKeyRoles(set, { pm: null, commander: { employeeId: "E2", displayName: "Bình" } }, ids());
    expect(cleared.people.find((person) => person.id === "pm")).toMatchObject({ employeeId: null, name: "" });
    expect(linkKeyRoles(cleared, { pm: null, commander: { employeeId: "E2", displayName: "Bình" } }, ids())).toEqual(cleared);
  });
});

"""
Điền báo cáo ngày vào mẫu "BC ngày" (template.xlsx) và chèn ảnh thi công (0–12, không bắt buộc) vào khung bên dưới, 2 ảnh mỗi hàng.

  python fill_report.py --data report.json --out bao-cao.xlsx [--photo a.jpg ...] [--template template.xlsx]

report.json: {"projectName", "projectCode", "date": "YYYY-MM-DD", "total", "present", "absent", "absentNames": [..],
              "otCount", "otHours", "cumulativeWorkdays", "cumulativeOtHours", "cumulativeHours", "openingHours", "cumulativeDays", "openingDays", "otDays", "cumulativeOtDays", "openingAsOf", "tasks": [{"no", "task", "leader", "members": [..]}],
              "warehouse" (không bắt buộc, bản cuối ngày): {"issues", "consumables": [{"name", "unit", "issued", "returned", "used", "open", "groups"}],
                             "tools": [{"name", "unit", "group", "qty", "returned", "resultLabel", "note", "flag"}], "signers": [{"no", "group", "receiver"}]}}
Có "warehouse" thì thêm sheet "Kho công trình": vật tư đã dùng hôm nay, dụng cụ cấp & thu hồi (chưa trả / thiếu / hỏng tô đỏ), danh sách phiếu đã ký.
Ảnh được thu nhỏ (cạnh dài 1280 px, JPEG) chỉ trong bộ nhớ để file gửi Telegram nhẹ; không ghi ảnh ra đĩa.
"""
from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
from copy import copy

from openpyxl import load_workbook
from openpyxl.drawing.image import Image as XlImage
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor, TwoCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.utils import column_index_from_string
from openpyxl.utils.units import pixels_to_EMU
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.pagebreak import Break

HERE = os.path.dirname(os.path.abspath(__file__))
SHEET = "BC ngày"
TASK_FIRST_ROW, TASK_LAST_ROW = 6, 17
# Phần ảnh của mẫu: tiêu đề "Hình Ảnh Dự Án" ở dòng 19, sáu hàng khung (mỗi hàng 13 dòng, trái A:E / phải F:H).
# Trang 1 chứa 2 hàng khung (dòng 21–46), dòng 47 là ngắt trang, trang 2 chứa 4 hàng (48–99).
PHOTO_SECTION_FIRST_ROW = 18
PHOTO_ROW_STARTS = [21, 34, 48, 61, 74, 87]
PHOTO_ROW_HEIGHT = 13
MAX_PHOTOS = 2 * len(PHOTO_ROW_STARTS)
THIN = Side(style="thin")


def column_px(sheet, letter: str) -> float:
    width = sheet.column_dimensions[letter].width or 8.43
    return width * 7 + 5


def row_px(sheet, row: int) -> float:
    height = sheet.row_dimensions[row].height or sheet.sheet_format.defaultRowHeight or 15
    return height * 96 / 72


PHOTO_GAP = 12        # px giữa hai khung, và khoảng cách dọc giữa các hàng khung
PHOTO_PAD = 5         # px lề trong khung (ảnh ngang gần chạm viền, ảnh dọc căn giữa)
PHOTO_SCALE = 2       # vẽ khung ở độ phân giải gấp đôi cho nét khi in
FRAME_LINE = (191, 199, 213)


def framed_photo(path: str, frame_w: float, frame_h: float) -> XlImage:
    """Một khung ảnh cố định (nền trắng, viền mảnh): ảnh giữ tỷ lệ, vừa khung với lề nhỏ, luôn nằm giữa khung."""
    from PIL import Image, ImageDraw, ImageOps
    picture = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    k = PHOTO_SCALE
    width, height = int(frame_w * k), int(frame_h * k)
    canvas = Image.new("RGB", (width, height), "white")
    pad = PHOTO_PAD * k
    scale = min((width - 2 * pad) / picture.width, (height - 2 * pad) / picture.height)
    size = (max(1, round(picture.width * scale)), max(1, round(picture.height * scale)))
    canvas.paste(picture.resize(size, Image.LANCZOS), ((width - size[0]) // 2, (height - size[1]) // 2))
    ImageDraw.Draw(canvas).rectangle([0, 0, width - 1, height - 1], outline=FRAME_LINE, width=k)
    buffer = io.BytesIO()
    canvas.save(buffer, "JPEG", quality=82)
    buffer.seek(0)
    image = XlImage(buffer)
    image.width, image.height = frame_w, frame_h
    return image


def anchor_at(sheet, x: float, row: int, y: float) -> AnchorMarker:
    """Điểm neo tại (x, y) px tính từ mép trái cột A và mép trên dòng row (đổi ra ô + độ lệch trong ô).
    x ≥ tổng bề ngang A:H thì neo đúng mép phải cột H để khung thẳng hàng với bảng ở mọi trình xem."""
    col = 1
    while col <= 8 and x >= column_px(sheet, chr(64 + col)) - 0.5:
        x -= column_px(sheet, chr(64 + col))
        col += 1
    while y >= row_px(sheet, row) - 0.5:
        y -= row_px(sheet, row)
        row += 1
    return AnchorMarker(col=col - 1, colOff=pixels_to_EMU(int(max(0, x))) if col <= 8 else 0, row=row - 1, rowOff=pixels_to_EMU(int(max(0, y))))


def dmy(iso: str) -> str:
    parts = (iso or "").split("-")
    return f"{parts[2]}/{parts[1]}/{parts[0]}" if len(parts) == 3 else iso or ""


def number(value):
    if value is None or value == "":
        return None
    try:
        as_float = float(value)
    except (TypeError, ValueError):
        return value
    return int(as_float) if as_float.is_integer() else as_float


def use_arial(book) -> None:
    """Cả file dùng Arial. Mẫu gắn font "theo theme" (scheme=minor, theme là Aptos Narrow) nên Excel bỏ qua tên Arial;
    máy không có Aptos thì chữ tiếng Việt bị vỡ."""
    for sheet in book.worksheets:
        for row in sheet.iter_rows():
            for cell in row:
                font = copy(cell.font)
                font.name, font.scheme, font.family = "Arial", None, 2
                cell.font = font
    # Chữ gõ thêm vào ô trống và font mặc định của file cũng theo theme
    if book.loaded_theme:
        book.loaded_theme = re.sub(rb'(<a:(?:major|minor)Font>\s*<a:latin typeface=")[^"]*("[^>]*/>)', rb"\1Arial\2", book.loaded_theme)


def fill(template: str, data: dict, photos: list[str], out: str) -> None:
    book = load_workbook(template)
    for name in list(book.sheetnames):
        if name != SHEET:
            del book[name]
    sheet = book[SHEET]

    sheet["A1"] = f"BÁO CÁO NGÀY DỰ ÁN: {data.get('projectName', '')}".strip()
    sheet["H1"] = data.get("projectCode", "")
    sheet["B2"] = dmy(data.get("date", ""))
    for cell, key in (("D2", "total"), ("F2", "present"), ("H2", "absent"), ("B3", "otCount"), ("D3", "otHours"), ("F3", "cumulativeWorkdays"), ("H3", "cumulativeOtHours")):
        sheet[cell] = number(data.get(key))
    # Tăng ca ghi bằng công; bản web cũ không gửi otDays thì vẫn ghi giờ như nhãn của mẫu
    if data.get("otDays") is not None:
        for label, text, cell, key in (("C3", "Công TC:", "D3", "otDays"), ("G3", "Lũy kế công TC:", "H3", "cumulativeOtDays")):
            sheet[label] = text
            align = copy(sheet[label].alignment)
            align.wrap_text, align.shrink_to_fit = False, True  # nhãn dài hơn mẫu một chút: tự thu chữ cho vừa cột
            sheet[label].alignment = align
            sheet[cell] = number(data.get(key))

    # Dòng 4 (trống trong mẫu): ngày công lũy kế cả dự án (bản cũ gửi giờ) = công nhập trước (sổ ghi chép) + hiện diện các ngày sau
    if data.get("cumulativeDays") is not None:
        sheet["A4"] = "Lũy kế ngày công:"
        sheet["A4"].font = Font(bold=True)
        days = number(data.get("cumulativeDays"))
        sheet["C4"] = days
        sheet["C4"].number_format = "#,##0.##" if isinstance(days, float) else "#,##0"
        opening = number(data.get("openingDays"))
        if opening:
            until = f" (đến {dmy(data['openingAsOf'])})" if data.get("openingAsOf") else ""
            shown = f"{opening:,.2f}".rstrip("0").rstrip(".").replace(",", "_").replace(".", ",").replace("_", ".")
            sheet["E4"] = f"Gồm {shown} công nhập trước{until}"
            sheet["E4"].font = Font(italic=True, size=9)
    elif data.get("cumulativeHours") is not None:
        sheet["A4"] = "Lũy kế giờ công:"
        sheet["A4"].font = Font(bold=True)
        sheet["C4"] = number(data.get("cumulativeHours"))
        opening = number(data.get("openingHours"))
        if opening:
            sheet["E4"] = f"Gồm {opening:,} giờ nhập trước{(' (đến ' + dmy(data.get('openingAsOf') or '') + ')') if data.get('openingAsOf') else ''}".replace(",", ".")
            sheet["E4"].font = Font(italic=True, size=9)

    # Chỉ ghi số vắng (ô H2), không ghi tên người vắng: dòng 4 của mẫu để trống
    wrap = Alignment(wrap_text=True, vertical="center")
    tasks = list(data.get("tasks") or [])
    capacity = TASK_LAST_ROW - TASK_FIRST_ROW + 1
    if len(tasks) > capacity:
        # Mẫu có 12 dòng: gộp phần dư vào dòng cuối để không mất thông tin
        extra = tasks[capacity - 1:]
        tasks = tasks[: capacity - 1] + [{"no": extra[0].get("no"), "task": "; ".join(str(t.get("task", "")) for t in extra), "leader": "", "members": [m for t in extra for m in t.get("members") or []]}]
    for offset, task in enumerate(tasks):
        row = TASK_FIRST_ROW + offset
        members = [name for name in task.get("members") or [] if name]
        sheet[f"A{row}"] = task.get("no") or offset + 1
        sheet[f"A{row}"].alignment = Alignment(horizontal="center", vertical="center")
        sheet[f"B{row}"] = task.get("task", "")
        sheet[f"B{row}"].alignment = wrap
        sheet[f"F{row}"] = task.get("leader") or ""
        sheet[f"F{row}"].alignment = wrap
        sheet[f"G{row}"] = " + ".join(members)
        sheet[f"G{row}"].alignment = wrap
        # Dòng nhiều tên thì cao lên cho đủ chữ (khoảng 22 ký tự / dòng ở cột Thành viên)
        lines = max(1, -(-len(sheet[f"G{row}"].value or "") // 22), -(-len(str(task.get("task", ""))) // 28))
        sheet.row_dimensions[row].height = max(18.85, 15 * lines)

    # Khung ảnh: chỉ giữ đủ hàng khung cho số ảnh đã chọn (2 ảnh mỗi hàng); không có ảnh thì bỏ cả phần "Hình Ảnh Dự Án"
    photos = photos[:MAX_PHOTOS]
    frame_rows = -(-len(photos) // 2)
    last_row = PHOTO_ROW_STARTS[frame_rows - 1] + PHOTO_ROW_HEIGHT - 1 if frame_rows else TASK_LAST_ROW
    for merged in list(sheet.merged_cells.ranges):
        if merged.min_row > last_row:
            sheet.unmerge_cells(str(merged))
    if sheet.max_row > last_row:
        sheet.delete_rows(last_row + 1, sheet.max_row - last_row)
    if not frame_rows and sheet.max_row >= PHOTO_SECTION_FIRST_ROW:
        sheet.delete_rows(PHOTO_SECTION_FIRST_ROW, sheet.max_row - PHOTO_SECTION_FIRST_ROW + 1)

    # Khung ảnh: hai khung RỘNG BẰNG NHAU chia đôi bề ngang A:H (không theo ô gộp A:E / F:H của mẫu vốn lệch nhau).
    # Khung tỷ lệ 4:3 nên ảnh ngang gần kín khung, ảnh dọc nằm giữa khung. Ảnh lẻ cuối cùng: một khung ở giữa hàng.
    photo_first = PHOTO_ROW_STARTS[0]
    for merged in list(sheet.merged_cells.ranges):
        if merged.min_row >= photo_first:
            sheet.unmerge_cells(str(merged))
    for row in range(photo_first, last_row + 1):
        for col in "ABCDEFGH":
            sheet[f"{col}{row}"].border = Border()
    total_w = sum(column_px(sheet, col) for col in "ABCDEFGH")
    frame_w = (total_w - PHOTO_GAP) / 2
    frame_h = (frame_w - 2 * PHOTO_PAD) * 3 / 4 + 2 * PHOTO_PAD
    row_pt = (frame_h + PHOTO_GAP) / PHOTO_ROW_HEIGHT * 72 / 96
    for index in range(frame_rows):
        for row in range(PHOTO_ROW_STARTS[index], PHOTO_ROW_STARTS[index] + PHOTO_ROW_HEIGHT):
            sheet.row_dimensions[row].height = row_pt
    if frame_rows > 2:
        # Hai hàng khung đầu ở trang 1, phần còn lại sang trang 2 (giữ nguyên khung, không cắt đôi ảnh)
        sheet.row_breaks.append(Break(id=PHOTO_ROW_STARTS[2] - 1))

    for index, path in enumerate(photos):
        start = PHOTO_ROW_STARTS[index // 2]
        alone = index == len(photos) - 1 and index % 2 == 0
        x = (total_w - frame_w) / 2 if alone else (0 if index % 2 == 0 else frame_w + PHOTO_GAP)
        image = framed_photo(path, frame_w, frame_h)
        top = PHOTO_GAP / 2
        image.anchor = TwoCellAnchor(editAs="oneCell", _from=anchor_at(sheet, x, start, top), to=anchor_at(sheet, x + frame_w, start, top + frame_h))
        sheet.add_image(image)

    sheet.print_area = f"A1:H{last_row}"
    sheet.page_setup.orientation = "portrait"
    sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    if isinstance(data.get("warehouse"), dict):
        warehouse_sheet(book, data)
    use_arial(book)
    book.save(out)


NAVY, ORANGE, LINE, ZEBRA, HEAD_BG = "1F3B73", "F08A24", "BFC7D5", "F5F7FB", "DCE4F2"
RED_BG, RED_TX = "FBE3E1", "B3261E"
NUM = "#,##0.###"


def _logo(path: str, max_h: int):
    """Ảnh logo / chữ ký (PNG) thu về cao max_h px, nền trong suốt giữ nguyên."""
    from PIL import Image
    image = Image.open(path)
    ratio = max_h / image.height
    image = image.resize((max(1, int(image.width * ratio)), max_h))
    buf = io.BytesIO()
    image.save(buf, "PNG")
    buf.seek(0)
    return XlImage(buf)


def _signature(data_url: str, max_w: int, max_h: int):
    import base64
    from PIL import Image
    try:
        raw = base64.b64decode(data_url.split(",", 1)[1])
        image = Image.open(io.BytesIO(raw)).convert("RGBA")
        image.putalpha(image.convert("L").point(lambda value: 0 if value > 235 else 255))
    except Exception:  # chữ ký hỏng: bỏ qua ảnh, vẫn có tên người ký
        return None
    ratio = min(max_w / image.width, max_h / image.height)
    image = image.resize((max(1, int(image.width * ratio)), max(1, int(image.height * ratio))))
    buf = io.BytesIO()
    image.save(buf, "PNG")
    buf.seek(0)
    return XlImage(buf)


def warehouse_sheet(book, data: dict) -> None:
    """Sheet "Kho công trình" của bản báo cáo cuối ngày: phiếu cấp ở trên, vật tư / dụng cụ ở dưới, cùng khổ cột với "BC ngày"."""
    wh = data["warehouse"]
    ws = book.create_sheet("Kho công trình")
    ws.sheet_view.showGridLines = False
    line = Side(style="thin", color=LINE)
    grid = Border(left=line, right=line, top=line, bottom=line)
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    left = Alignment(horizontal="left", vertical="center", wrap_text=True)
    right = Alignment(horizontal="right", vertical="center")
    for col, width in zip("ABCDEFGH", (7, 15, 12, 11, 15, 14, 15, 20)):
        ws.column_dimensions[col].width = width

    def cell(ref: str, value=None, *, bold=False, size=10, color="1F2937", fill=None, align=left, italic=False, fmt=None):
        target = ws[ref]
        if value is not None:
            target.value = value
        target.font = Font(bold=bold, size=size, color=color, italic=italic)
        target.alignment = align
        if fill:
            target.fill = PatternFill("solid", fgColor=fill)
        if fmt:
            target.number_format = fmt
        return target

    def merge(first: str, last: str, value=None, **style):
        ws.merge_cells(f"{first}:{last}")
        return cell(first, value, **style)

    # --- Đầu trang: logo, tên báo cáo, số dự án
    ws.row_dimensions[1].height = 40
    ws.row_dimensions[2].height = 18
    logo = os.path.join(HERE, "logo-tnm.png")
    if os.path.exists(logo):
        image = _logo(logo, 50)
        ws.add_image(image, "A1")
    merge("C1", "F1", "BÁO CÁO KHO CÔNG TRÌNH", bold=True, size=16, color=NAVY, align=Alignment(horizontal="center", vertical="center"))
    merge("C2", "F2", "Thiên Nhật Minh · phần kho của báo cáo ngày", italic=True, size=9, color="6B7280", align=Alignment(horizontal="center", vertical="center"))
    merge("G1", "H1", f"Số Dự Án: {data.get('projectCode', '')}", bold=True, size=10, color=NAVY, align=right)
    merge("G2", "H2", str(data.get("projectName", "")), size=9, color="6B7280", align=right)
    for col in "ABCDEFGH":
        ws[f"{col}3"].border = Border(bottom=Side(style="medium", color=ORANGE))
    ws.row_dimensions[3].height = 6

    # --- Dòng thông tin như "BC ngày"
    slips = wh.get("signers") or []
    tools = wh.get("tools") or []
    consumables = wh.get("consumables") or []
    flagged = sum(1 for t in tools if t.get("flag"))
    ws.row_dimensions[4].height = 8
    info = [("A5", "Ngày:", "B5", dmy(data.get("date", ""))), ("C5", "Phiếu cấp:", "D5", len(slips)),
            ("E5", "Nhóm nhận:", "F5", len({s.get("group") for s in slips})), ("G5", "Chưa thu / thiếu:", "H5", flagged)]
    for label_ref, label, value_ref, value in info:
        cell(label_ref, label, size=10, color="6B7280", align=right)
        cell(value_ref, value, bold=True, size=11, color=RED_TX if value_ref == "H5" and flagged else NAVY, align=left)
    ws.row_dimensions[5].height = 20
    row = 7

    def section(title: str) -> None:
        nonlocal row
        merge(f"A{row}", f"H{row}", title, bold=True, size=11, color="FFFFFF", fill=NAVY, align=Alignment(horizontal="left", vertical="center", indent=1))
        ws.row_dimensions[row].height = 22
        row += 1

    def header(spans: list[tuple[str, str, str]]) -> None:
        nonlocal row
        for first, last, text in spans:
            if first != last:
                ws.merge_cells(f"{first}{row}:{last}{row}")
            cell(f"{first}{row}", text, bold=True, size=10, color=NAVY, fill=HEAD_BG, align=center)
        for col in "ABCDEFGH":
            ws[f"{col}{row}"].border = grid
        ws.row_dimensions[row].height = 22
        row += 1

    def body(spans: list[tuple[str, str]], values: list, flag: bool, zebra: bool, height: float, aligns: list | None = None, fmts: list | None = None) -> None:
        nonlocal row
        fill = RED_BG if flag else (ZEBRA if zebra else None)
        for k, ((first, last), value) in enumerate(zip(spans, values)):
            if first != last:
                ws.merge_cells(f"{first}{row}:{last}{row}")
            align = (aligns or [None] * len(spans))[k] or left
            fmt = (fmts or [None] * len(spans))[k]
            if fmt == NUM and isinstance(value, (int, float)) and float(value).is_integer():
                fmt = "#,##0"
            cell(f"{first}{row}", value, size=10, color=RED_TX if flag else "1F2937", bold=flag and k == len(spans) - 2, fill=fill, align=align, fmt=fmt)
        for col in "ABCDEFGH":
            ws[f"{col}{row}"].border = grid
            if fill:
                ws[f"{col}{row}"].fill = PatternFill("solid", fgColor=fill)
        widths = {col: ws.column_dimensions[col].width for col in "ABCDEFGH"}
        lines = 1
        for (first, last), value in zip(spans, values):
            span = sum(widths[chr(c)] for c in range(ord(first), ord(last) + 1))
            per_line = max(4, int(span * 1.05))
            lines = max(lines, sum(-(-max(1, len(part)) // per_line) for part in str(value if value is not None else "").split("\n")))
        ws.row_dimensions[row].height = max(height, 14 * lines + 6)
        row += 1

    def empty() -> None:
        nonlocal row
        merge(f"A{row}", f"H{row}", "(không có)", italic=True, size=10, color="9CA3AF", align=center)
        for col in "ABCDEFGH":
            ws[f"{col}{row}"].border = grid
        row += 1

    # --- I. Phiếu cấp (ở trên)
    section("I. THÔNG TIN PHIẾU CẤP")
    header([("A", "A", "STT"), ("B", "C", "Số phiếu · giờ cấp"), ("D", "E", "Nhóm · công việc"), ("F", "F", "Người nhận"), ("G", "G", "Chữ ký"), ("H", "H", "Tình trạng")])
    if not slips:
        empty()
    for k, slip in enumerate(slips):
        group = f"#{slip['groupNo']} " if slip.get("groupNo") else ""
        group += slip.get("task") or "Nhóm khác"
        if slip.get("leader"):
            group += f"\nNhóm trưởng: {slip['leader']}"
        body([("A", "A"), ("B", "C"), ("D", "E"), ("F", "F"), ("G", "G"), ("H", "H")],
             [k + 1, f"{slip.get('no', '')}\n{slip.get('time', '')} · {slip.get('items', 0)} món", group, slip.get("receiver", ""), "", slip.get("status", "")],
             bool(slip.get("flag")), k % 2 == 1, 40, [center, None, None, center, None, center])
        signature = _signature(slip.get("signature") or "", 100, 46) if slip.get("signature") else None
        if signature is not None:
            marker = AnchorMarker(col=column_index_from_string("G") - 1, colOff=pixels_to_EMU(6), row=row - 2, rowOff=pixels_to_EMU(3))
            signature.anchor = OneCellAnchor(_from=marker, ext=XDRPositiveSize2D(pixels_to_EMU(int(signature.width)), pixels_to_EMU(int(signature.height))))
            ws.add_image(signature)
    row += 1

    # --- II. Vật tư tiêu hao
    section("II. VẬT TƯ TIÊU HAO ĐÃ DÙNG")
    header([("A", "A", "STT"), ("B", "C", "Vật tư"), ("D", "D", "ĐVT"), ("E", "E", "Cấp"), ("F", "F", "Dư trả lại"), ("G", "G", "Đã dùng"), ("H", "H", "Nhóm")])
    if not consumables:
        empty()
    for k, c in enumerate(consumables):
        used = number(c.get("used"))
        body([("A", "A"), ("B", "C"), ("D", "D"), ("E", "E"), ("F", "F"), ("G", "G"), ("H", "H")],
             [k + 1, c.get("name", ""), c.get("unit", ""), number(c.get("issued")), number(c.get("returned")),
              f"{used} (chưa chốt)" if c.get("open") else used, ", ".join(c.get("groups") or [])],
             bool(c.get("open")), k % 2 == 1, 30, [center, None, center, right, right, right, None], [None, None, None, NUM, NUM, NUM, None])
    row += 1

    # --- III. Dụng cụ
    section("III. DỤNG CỤ CẤP & THU HỒI")
    header([("A", "A", "STT"), ("B", "C", "Dụng cụ"), ("D", "D", "ĐVT"), ("E", "E", "Cấp"), ("F", "F", "Trả về"), ("G", "G", "Tình trạng"), ("H", "H", "Nhóm · ghi chú")])
    if not tools:
        empty()
    for k, t in enumerate(tools):
        note = t.get("group", "") + (f" · {t.get('note')}" if t.get("note") else "")
        body([("A", "A"), ("B", "C"), ("D", "D"), ("E", "E"), ("F", "F"), ("G", "G"), ("H", "H")],
             [k + 1, t.get("name", ""), t.get("unit", ""), number(t.get("qty")), number(t.get("returned")), t.get("resultLabel", ""), note],
             bool(t.get("flag")), k % 2 == 1, 32, [center, None, center, right, right, center, None], [None, None, None, NUM, NUM, None, None])
    merge(f"A{row}", f"H{row}", "Dòng tô đỏ: dụng cụ chưa trả, thiếu hoặc hỏng; vật tư chưa chốt số dư. Chỉ huy trưởng kiểm tra và xử lý.",
          italic=True, size=9, color="6B7280", align=left)
    row += 2

    # --- Ký xác nhận
    merge(f"A{row}", f"D{row}", "THỦ KHO CÔNG TRÌNH", bold=True, size=10, color=NAVY, align=center)
    merge(f"E{row}", f"H{row}", "CHỈ HUY TRƯỞNG", bold=True, size=10, color=NAVY, align=center)
    row += 1
    merge(f"A{row}", f"D{row}", "(Ký, ghi rõ họ tên)", italic=True, size=9, color="6B7280", align=center)
    merge(f"E{row}", f"H{row}", "(Ký, ghi rõ họ tên)", italic=True, size=9, color="6B7280", align=center)
    row += 5

    ws.print_area = f"A1:H{row}"
    ws.print_options.horizontalCentered = True
    ws.page_margins.left = ws.page_margins.right = 0.4
    ws.page_setup.orientation = "portrait"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.oddFooter.center.text = "Trang &P / &N"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--photo", action="append", default=[])
    parser.add_argument("--template", default=os.path.join(HERE, "template.xlsx"))
    args = parser.parse_args()
    with open(args.data, encoding="utf-8") as handle:
        data = json.load(handle)
    fill(args.template, data, args.photo, args.out)
    print(json.dumps({"ok": True, "out": args.out}))
    return 0


if __name__ == "__main__":
    sys.exit(main())

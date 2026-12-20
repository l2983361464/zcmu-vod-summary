# -*- coding: utf-8 -*-
import json
import re
import sys
from pathlib import Path

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.table import WD_ALIGN_VERTICAL, WD_ROW_HEIGHT_RULE, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

if len(sys.argv) < 3:
    raise SystemExit("usage: docx_export.py <note-ast.json> <out.docx>")

AST = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
GROUP = AST.get("notes") if isinstance(AST.get("notes"), list) else []
RECORD = AST.get("record") or AST.get("group") or {}
OUT = Path(sys.argv[2])
OUT.parent.mkdir(parents=True, exist_ok=True)

INK = "#1F2933"
MUTED = "#55636F"
FAINT = "#7A8490"
LINE = "#D8D2C7"
PAPER = "#FFFDF8"
NAVY = "#153C63"
TEAL = "#0F766E"

FONT_SANS = "Microsoft YaHei"
FONT_SANS_EA = "微软雅黑"
FONT_SERIF = "SimSun"
FONT_SERIF_EA = "宋体"
FONT_MONO = "Consolas"

ACCENTS = {
    "red": "#B91C1C",
    "blue": "#2563EB",
    "sky": "#0369A1",
    "indigo": "#5457C9",
    "teal": "#0F766E",
    "amber": "#B45309",
    "rose": "#C2415D",
    "violet": "#7C3AED",
    "green": "#287A53",
    "slate": "#64748B",
}

CONTENT_WIDTH_CM = 17.0


def rgb(color: str) -> RGBColor:
    return RGBColor.from_string(color.lstrip("#").upper())


def mix(color_a: str, color_b: str, amount_a: float) -> str:
    a = [int(color_a.lstrip("#")[i : i + 2], 16) for i in (0, 2, 4)]
    b = [int(color_b.lstrip("#")[i : i + 2], 16) for i in (0, 2, 4)]
    out = [round(x * amount_a + y * (1 - amount_a)) for x, y in zip(a, b)]
    return "#%02X%02X%02X" % tuple(out)


def set_rfonts(rpr, font: str, east: str):
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.insert(0, rfonts)
    rfonts.set(qn("w:ascii"), font)
    rfonts.set(qn("w:hAnsi"), font)
    rfonts.set(qn("w:eastAsia"), east)
    rfonts.set(qn("w:cs"), font)


def style_run(run, name=FONT_SANS, east=FONT_SANS_EA, size=10.5, bold=False, italic=False, color=INK, underline=False):
    run.font.name = name
    run.font.size = Pt(size)
    run.bold = bold
    run.italic = italic
    run.underline = underline
    run.font.color.rgb = rgb(color)
    set_rfonts(run._element.get_or_add_rPr(), name, east)
    return run


def para_style(doc, name, size=10.5, bold=False, color=INK, before=0, after=3, line=1.35, keep_next=False):
    try:
        style = doc.styles[name]
    except KeyError:
        style = doc.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
        style.base_style = doc.styles["Normal"]
    style.font.name = FONT_SANS
    style.font.size = Pt(size)
    style.font.bold = bold
    style.font.color.rgb = rgb(color)
    set_rfonts(style.element.get_or_add_rPr(), FONT_SANS, FONT_SANS_EA)
    pf = style.paragraph_format
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    pf.line_spacing = line
    pf.keep_with_next = keep_next
    return style


def set_cell_shading(cell, fill: str):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tc_pr.append(shd)
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill.lstrip("#").upper())


def set_cell_margins(cell, top=0.0, start=0.0, bottom=0.0, end=0.0):
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_mar = tc_pr.find(qn("w:tcMar"))
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for tag, value in (("top", top), ("left", start), ("bottom", bottom), ("right", end)):
        node = tc_mar.find(qn("w:" + tag))
        if node is None:
            node = OxmlElement("w:" + tag)
            tc_mar.append(node)
        node.set(qn("w:w"), str(int(round(value * 567))))
        node.set(qn("w:type"), "dxa")


def clear_cell_content(cell):
    for paragraph in list(cell.paragraphs):
        paragraph._element.getparent().remove(paragraph._element)
    for table in list(cell.tables):
        table._tbl.getparent().remove(table._tbl)


def set_table_width_pct(table, pct=100):
    tbl_pr = table._tbl.tblPr
    tbl_w = tbl_pr.find(qn("w:tblW"))
    if tbl_w is None:
        tbl_w = OxmlElement("w:tblW")
        look = tbl_pr.find(qn("w:tblLook"))
        if look is not None:
            look.addprevious(tbl_w)
        else:
            tbl_pr.append(tbl_w)
    tbl_w.set(qn("w:type"), "pct")
    tbl_w.set(qn("w:w"), str(int(round(pct * 50))))


def set_table_borders(table, top=None, left=None, bottom=None, right=None, inside_h=None, inside_v=None):
    tbl_pr = table._tbl.tblPr
    borders = tbl_pr.find(qn("w:tblBorders"))
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        look = tbl_pr.find(qn("w:tblLook"))
        if look is not None:
            look.addprevious(borders)
        else:
            tbl_pr.append(borders)
    for edge, spec in (
        ("top", top),
        ("left", left),
        ("bottom", bottom),
        ("right", right),
        ("insideH", inside_h),
        ("insideV", inside_v),
    ):
        old = borders.find(qn("w:" + edge))
        if old is not None:
            borders.remove(old)
        element = OxmlElement("w:" + edge)
        if spec is None:
            element.set(qn("w:val"), "nil")
        else:
            color, size = spec
            element.set(qn("w:val"), "single")
            element.set(qn("w:sz"), str(size))
            element.set(qn("w:space"), "0")
            element.set(qn("w:color"), color.lstrip("#").upper())
        borders.append(element)


def set_row_cant_split(row):
    tr_pr = row._tr.get_or_add_trPr()
    if tr_pr.find(qn("w:cantSplit")) is None:
        tr_pr.append(OxmlElement("w:cantSplit"))


def set_row_header(row):
    tr_pr = row._tr.get_or_add_trPr()
    if tr_pr.find(qn("w:tblHeader")) is None:
        tr_pr.append(OxmlElement("w:tblHeader"))


def set_table_column_widths(table, widths_cm):
    table.autofit = False
    for column, width in zip(table.columns, widths_cm):
        column.width = Cm(width)
    for row in table.rows:
        for cell, width in zip(row.cells, widths_cm):
            cell.width = Cm(width)


def add_spacer(doc, size_pt=3):
    paragraph = doc.add_paragraph(style="Normal")
    paragraph.paragraph_format.space_before = Pt(0)
    paragraph.paragraph_format.space_after = Pt(0)
    paragraph.paragraph_format.line_spacing = 1.0
    run = paragraph.add_run(" ")
    run.font.size = Pt(size_pt)
    set_rfonts(run._element.get_or_add_rPr(), FONT_SANS, FONT_SANS_EA)
    return paragraph


INLINE_RE = re.compile(r"(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))")


def add_inline(paragraph, text, size=10.5, color=INK, bold_color=None, italic=False, font=FONT_SANS, east=FONT_SANS_EA, accent=None):
    text = str(text or "")
    bold_color = bold_color or color
    pos = 0
    for match in INLINE_RE.finditer(text):
        if match.start() > pos:
            style_run(paragraph.add_run(text[pos : match.start()]), font, east, size, False, italic, color)
        token = match.group(0)
        if token.startswith("**"):
            style_run(paragraph.add_run(token[2:-2]), font, east, size, True, italic, bold_color)
        elif token.startswith("`"):
            style_run(paragraph.add_run(token[1:-1]), FONT_MONO, east, max(8.5, size - 1), False, False, color)
        else:
            link = re.match(r"^\[([^\]]+)\]\(([^)]+)\)$", token)
            label = link.group(1) if link else token
            style_run(paragraph.add_run(label), font, east, size, False, italic, accent or "#1D4ED8", underline=True)
        pos = match.end()
    if pos < len(text):
        style_run(paragraph.add_run(text[pos:]), font, east, size, False, italic, color)


def render_list(container, block, level, accent):
    ordered = bool(block.get("ordered"))
    items = block.get("items") or []
    for index, item in enumerate(items, start=1):
        paragraph = container.add_paragraph(style="NoteBody")
        left_cm = 0.62 + level * 0.55
        paragraph.paragraph_format.left_indent = Cm(left_cm)
        paragraph.paragraph_format.first_line_indent = Cm(-0.42)
        paragraph.paragraph_format.tab_stops.add_tab_stop(Cm(left_cm))
        paragraph.paragraph_format.space_before = Pt(0)
        paragraph.paragraph_format.space_after = Pt(2.2)
        paragraph.paragraph_format.line_spacing = 1.3
        if ordered:
            marker = f"{index}."
        else:
            marker = "•" if level == 0 else ("–" if level == 1 else "·")
        style_run(paragraph.add_run(marker + "\t"), FONT_SANS, FONT_SANS_EA, 10.5, ordered, False, accent)
        add_inline(paragraph, item.get("text", ""), size=10.5, color=INK, accent=accent)

        for extra in item.get("extra") or []:
            extra_p = container.add_paragraph(style="NoteBody")
            extra_p.paragraph_format.left_indent = Cm(left_cm + 0.22)
            extra_p.paragraph_format.first_line_indent = Cm(0)
            extra_p.paragraph_format.space_before = Pt(0)
            extra_p.paragraph_format.space_after = Pt(3)
            extra_p.paragraph_format.line_spacing = 1.33
            if extra.startswith("答："):
                style_run(extra_p.add_run("答："), FONT_SANS, FONT_SANS_EA, 10.2, True, False, accent)
                add_inline(extra_p, extra[2:], size=10.2, color=MUTED, accent=accent)
            else:
                add_inline(extra_p, extra, size=10.2, color=MUTED, accent=accent)

        for child in item.get("children") or []:
            render_list(container, child, level + 1, accent)


def render_nested_table(container, block, accent):
    header = block.get("header") or []
    rows = block.get("rows") or []
    cols = max(1, len(header))
    table = container.add_table(rows=1 + len(rows), cols=cols)
    if container.paragraphs and not container.paragraphs[-1].text.strip():
        trailing_auto = container.paragraphs[-1]
        trailing_auto._element.getparent().remove(trailing_auto._element)
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    set_table_width_pct(table, 100)
    total_width = CONTENT_WIDTH_CM - 0.9
    if cols == 2:
        widths = [3.25, total_width - 3.25]
    else:
        widths = [total_width / cols] * cols
    set_table_column_widths(table, widths)
    border_color = mix(accent, "#FFFFFF", 0.32)
    set_table_borders(
        table,
        top=(border_color, 5),
        left=(border_color, 5),
        bottom=(border_color, 5),
        right=(border_color, 5),
        inside_h=(border_color, 5),
        inside_v=(border_color, 5),
    )

    def fill_row(row_idx, values, is_header=False):
        row = table.rows[row_idx]
        if is_header:
            set_row_cant_split(row)
            set_row_header(row)
        for col_idx, value in enumerate(values):
            cell = row.cells[col_idx]
            set_cell_margins(cell, 0.05, 0.13, 0.05, 0.13)
            if is_header:
                set_cell_shading(cell, mix(accent, "#FFFFFF", 0.16))
            elif row_idx % 2 == 0:
                set_cell_shading(cell, mix(accent, "#FFFFFF", 0.035))
            else:
                set_cell_shading(cell, PAPER)
            paragraph = cell.paragraphs[0]
            paragraph.style = "NoteBody"
            paragraph.paragraph_format.space_before = Pt(0)
            paragraph.paragraph_format.space_after = Pt(0)
            paragraph.paragraph_format.line_spacing = 1.15
            paragraph.paragraph_format.keep_with_next = is_header
            if is_header:
                add_inline(paragraph, value, size=9.8, color=INK, bold_color=INK, accent=accent)
                for run in paragraph.runs:
                    run.bold = True
            else:
                add_inline(paragraph, value, size=9.6, color=INK, accent=accent)

    fill_row(0, header, is_header=True)
    for index, row_values in enumerate(rows, start=1):
        fill_row(index, row_values, is_header=False)

    trailing = container.add_paragraph(style="NoteBody")
    trailing.paragraph_format.space_before = Pt(0)
    trailing.paragraph_format.space_after = Pt(0)
    trailing.paragraph_format.line_spacing = 1.0
    run = trailing.add_run(" ")
    run.font.size = Pt(2)
    set_rfonts(run._element.get_or_add_rPr(), FONT_SANS, FONT_SANS_EA)


def render_blocks(container, blocks, accent):
    for index, block in enumerate(blocks):
        kind = block.get("type")
        if kind == "paragraph":
            paragraph = container.add_paragraph(style="NoteBody")
            paragraph.paragraph_format.space_before = Pt(0)
            paragraph.paragraph_format.space_after = Pt(4)
            paragraph.paragraph_format.line_spacing = 1.35
            text = block.get("text", "")
            if text.startswith("（") and text.endswith("）") and len(text) < 160:
                add_inline(paragraph, text, size=10.0, color=MUTED, italic=False, accent=accent)
            else:
                add_inline(paragraph, text, size=10.5, color=INK, accent=accent)
        elif kind == "heading":
            paragraph = container.add_paragraph(style="NoteSubhead")
            paragraph.paragraph_format.space_before = Pt(8 if block.get("level", 3) <= 3 else 6)
            paragraph.paragraph_format.space_after = Pt(3)
            if index > 0:
                paragraph.paragraph_format.keep_with_next = True
            style_run(paragraph.add_run("▍"), FONT_SANS, FONT_SANS_EA, 11.5, True, False, accent)
            add_inline(paragraph, block.get("text", ""), size=11.0, color=accent, bold_color=accent, accent=accent)
        elif kind == "list":
            render_list(container, block, 0, accent)
        elif kind == "table":
            render_nested_table(container, block, accent)
        elif kind == "quote":
            paragraph = container.add_paragraph(style="NoteBody")
            paragraph.paragraph_format.left_indent = Cm(0.2)
            paragraph.paragraph_format.space_before = Pt(2)
            paragraph.paragraph_format.space_after = Pt(5)
            paragraph.paragraph_format.line_spacing = 1.33
            p_pr = paragraph._p.get_or_add_pPr()
            shd = OxmlElement("w:shd")
            shd.set(qn("w:val"), "clear")
            shd.set(qn("w:color"), "auto")
            shd.set(qn("w:fill"), mix(accent, "#FFFFFF", 0.09).lstrip("#"))
            p_pr.append(shd)
            borders = OxmlElement("w:pBdr")
            left = OxmlElement("w:left")
            left.set(qn("w:val"), "single")
            left.set(qn("w:sz"), "18")
            left.set(qn("w:space"), "8")
            left.set(qn("w:color"), accent.lstrip("#"))
            borders.append(left)
            p_pr.append(borders)
            for idx, line in enumerate(block.get("lines") or []):
                if idx:
                    paragraph.add_run().add_break()
                add_inline(paragraph, line, size=10.2, color=MUTED, accent=accent)
        elif kind == "code":
            paragraph = container.add_paragraph(style="NoteBody")
            paragraph.paragraph_format.left_indent = Cm(0.2)
            paragraph.paragraph_format.space_before = Pt(3)
            paragraph.paragraph_format.space_after = Pt(5)
            paragraph.paragraph_format.line_spacing = 1.15
            style_run(paragraph.add_run(block.get("text", "")), FONT_MONO, FONT_SANS_EA, 9.2, False, False, INK)
        elif kind == "hr":
            paragraph = container.add_paragraph(style="NoteBody")
            paragraph.paragraph_format.space_before = Pt(2)
            paragraph.paragraph_format.space_after = Pt(4)
            style_run(paragraph.add_run("─" * 40), FONT_SANS, FONT_SANS_EA, 7, False, False, LINE)


def add_cover(doc, cover, record, kicker_text="课堂总结 · 复习笔记"):
    table = doc.add_table(rows=1, cols=1)
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    set_table_width_pct(table, 100)
    set_table_column_widths(table, [CONTENT_WIDTH_CM])
    set_table_borders(table, top=None, left=(TEAL, 24), bottom=None, right=None, inside_h=None, inside_v=None)
    cell = table.cell(0, 0)
    clear_cell_content(cell)
    set_cell_shading(cell, NAVY)
    set_cell_margins(cell, 0.26, 0.5, 0.22, 0.5)

    kicker = cell.add_paragraph(style="Normal")
    kicker.paragraph_format.space_before = Pt(0)
    kicker.paragraph_format.space_after = Pt(2)
    kicker.paragraph_format.line_spacing = 1.0
    style_run(kicker.add_run(kicker_text), FONT_SANS, FONT_SANS_EA, 8.5, True, False, "#BFD7EA")

    title = cell.add_paragraph(style="Normal")
    title.paragraph_format.space_before = Pt(0)
    title.paragraph_format.space_after = Pt(3)
    title.paragraph_format.line_spacing = 1.2
    title_text = (cover or {}).get("title") or record.get("title") or "复习笔记"
    style_run(title.add_run(title_text), FONT_SERIF, FONT_SERIF_EA, 20.5, True, False, "#FFFFFF")

    for block in (cover or {}).get("blocks") or []:
        if block.get("type") == "paragraph":
            paragraph = cell.add_paragraph(style="Normal")
            paragraph.paragraph_format.space_before = Pt(0)
            paragraph.paragraph_format.space_after = Pt(2)
            paragraph.paragraph_format.line_spacing = 1.5
            add_inline(paragraph, block.get("text", ""), size=9.6, color="#D6E3F0", bold_color="#FFFFFF")
        elif block.get("type") == "quote":
            for line in block.get("lines") or []:
                paragraph = cell.add_paragraph(style="Normal")
                paragraph.paragraph_format.space_before = Pt(0)
                paragraph.paragraph_format.space_after = Pt(2)
                paragraph.paragraph_format.line_spacing = 1.5
                add_inline(paragraph, line, size=9.6, color="#D6E3F0", bold_color="#FFFFFF")


def add_section_card(doc, section):
    accent = ACCENTS.get(section.get("tone"), ACCENTS["blue"])
    table = doc.add_table(rows=2, cols=1)
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    set_table_width_pct(table, 100)
    set_table_column_widths(table, [CONTENT_WIDTH_CM])
    set_table_borders(
        table,
        top=(LINE, 6),
        left=(accent, 24),
        bottom=(LINE, 6),
        right=(LINE, 6),
        inside_h=(LINE, 4),
        inside_v=None,
    )

    header_cell = table.cell(0, 0)
    clear_cell_content(header_cell)
    set_cell_shading(header_cell, accent)
    set_cell_margins(header_cell, 0.13, 0.36, 0.13, 0.36)
    header_cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
    header_paragraph = header_cell.add_paragraph(style="Normal")
    header_paragraph.paragraph_format.space_before = Pt(0)
    header_paragraph.paragraph_format.space_after = Pt(0)
    header_paragraph.paragraph_format.line_spacing = 1.15
    style_run(header_paragraph.add_run(section.get("number", "") + "  "), FONT_SANS, FONT_SANS_EA, 10.0, True, False, mix(accent, "#FFFFFF", 0.28))
    style_run(header_paragraph.add_run(section.get("title", "")), FONT_SANS, FONT_SANS_EA, 13.0, True, False, "#FFFFFF")

    body_cell = table.cell(1, 0)
    clear_cell_content(body_cell)
    set_cell_shading(body_cell, mix(accent, "#FFFFFF", 0.075))
    set_cell_margins(body_cell, 0.17, 0.36, 0.15, 0.36)
    render_blocks(body_cell, section.get("blocks") or [], accent)
    if not body_cell.paragraphs:
        body_cell.add_paragraph(style="NoteBody")

    header_row = table.rows[0]
    set_row_cant_split(header_row)
    header_row.height = Cm(0.88)
    header_row.height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
    set_row_header(header_row)
    return table


def add_page_field(paragraph):
    run = paragraph.add_run()
    style_run(run, FONT_SANS, FONT_SANS_EA, 8.5, False, False, FAINT)
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    run._r.append(fld_begin)

    run = paragraph.add_run()
    style_run(run, FONT_SANS, FONT_SANS_EA, 8.5, False, False, FAINT)
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = " PAGE "
    run._r.append(instr)

    run = paragraph.add_run()
    style_run(run, FONT_SANS, FONT_SANS_EA, 8.5, False, False, FAINT)
    fld_sep = OxmlElement("w:fldChar")
    fld_sep.set(qn("w:fldCharType"), "separate")
    run._r.append(fld_sep)

    style_run(paragraph.add_run("1"), FONT_SANS, FONT_SANS_EA, 8.5, False, False, FAINT)

    run = paragraph.add_run()
    style_run(run, FONT_SANS, FONT_SANS_EA, 8.5, False, False, FAINT)
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    run._r.append(fld_end)


def add_footer(section, label="课堂总结"):
    section.different_first_page_header_footer = True
    footer = section.footer
    paragraph = footer.paragraphs[0]
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    paragraph.paragraph_format.space_before = Pt(0)
    paragraph.paragraph_format.space_after = Pt(0)
    style_run(paragraph.add_run(f"{label}　|　第 "), FONT_SANS, FONT_SANS_EA, 8.5, False, False, FAINT)
    add_page_field(paragraph)
    style_run(paragraph.add_run(" 页"), FONT_SANS, FONT_SANS_EA, 8.5, False, False, FAINT)


def main():
    doc = Document()
    section = doc.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(1.9)
    section.bottom_margin = Cm(1.9)
    section.left_margin = Cm(2.0)
    section.right_margin = Cm(2.0)
    section.header_distance = Cm(0.8)
    section.footer_distance = Cm(0.8)

    normal = doc.styles["Normal"]
    normal.font.name = FONT_SANS
    normal.font.size = Pt(10.5)
    normal.font.color.rgb = rgb(INK)
    set_rfonts(normal.element.get_or_add_rPr(), FONT_SANS, FONT_SANS_EA)
    normal.paragraph_format.space_before = Pt(0)
    normal.paragraph_format.space_after = Pt(3)
    normal.paragraph_format.line_spacing = 1.35

    para_style(doc, "NoteBody", size=10.5, before=0, after=3, line=1.35)
    para_style(doc, "NoteSubhead", size=11.0, bold=True, color=INK, before=8, after=3, line=1.25, keep_next=False)

    props = doc.core_properties
    props.author = "课堂总结"
    props.comments = "由「课堂总结」插件生成"

    if GROUP:
        group = AST.get("group") or {}
        course_name = group.get("courseName") or "课程合集"
        variant_label = group.get("variantLabel") or ("精简版" if group.get("variant") == "brief" else "详细版")
        props.title = f"{course_name} · 课程合集（{variant_label}）"
        props.subject = course_name
        group_cover = {
            "title": course_name,
            "blocks": [{"type": "paragraph", "text": f"共 {len(GROUP)} 节 · {variant_label}"}],
        }
        add_cover(
            doc,
            group_cover,
            {"title": course_name, "courseName": course_name},
            f"课堂总结 · 课程合集 · {variant_label}",
        )
        doc.add_page_break()
        for note_index, note in enumerate(GROUP):
            if note_index > 0:
                doc.add_page_break()
            record = note.get("record") or {}
            cover = note.get("cover") or {}
            bits = []
            if record.get("beginText"):
                bits.append(str(record.get("beginText")))
            if record.get("letiNumber"):
                bits.append(f"第{record.get('letiNumber')}节")
            kicker = f"第 {note_index + 1} 讲" + (" · " + " ".join(bits) if bits else "")
            add_cover(doc, cover, record, kicker)
            add_spacer(doc, 2)
            sections = note.get("sections") or []
            for index, sec in enumerate(sections):
                add_section_card(doc, sec)
                if index < len(sections) - 1:
                    add_spacer(doc, 2)
        add_footer(section, f"{course_name} · {variant_label} · 共 {len(GROUP)} 节")
    else:
        props.title = RECORD.get("title") or "单堂课复习笔记"
        props.subject = RECORD.get("courseName") or "浙江中医药大学云课堂"
        add_cover(doc, AST["cover"], RECORD)
        add_spacer(doc, 2)
        for index, sec in enumerate(AST["sections"]):
            add_section_card(doc, sec)
            if index < len(AST["sections"]) - 1:
                add_spacer(doc, 2)
        label = " · ".join(x for x in [RECORD.get("courseName"), RECORD.get("title")] if x) or "课堂总结"
        add_footer(section, label)
    doc.save(OUT)


if __name__ == "__main__":
    main()

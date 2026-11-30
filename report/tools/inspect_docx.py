# -*- coding: utf-8 -*-
import json, sys
from docx import Document
from docx.shared import Twips

path = r"E:\web_program\report\课程设计报告模板-24数科.docx"
doc = Document(path)

def rpr(r):
    f = r.font
    rPr = r._element.rPr
    ea = None
    if rPr is not None and rPr.rFonts is not None:
        ea = rPr.rFonts.get('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}eastAsia')
    return {
        "name": f.name, "eastAsia": ea, "size": f.size.pt if f.size else None,
        "bold": f.bold, "italic": f.italic,
        "color": str(f.color.rgb) if (f.color and f.color.rgb) else None,
        "highlight": None,
    }

def ppr(p):
    pf = p.paragraph_format
    return {
        "style": p.style.name,
        "align": str(p.alignment),
        "firstLine": pf.first_line_indent.twips if pf.first_line_indent is not None else None,
        "leftIndent": pf.left_indent.twips if pf.left_indent is not None else None,
        "spaceBefore": pf.space_before.pt if pf.space_before is not None else None,
        "spaceAfter": pf.space_after.pt if pf.space_after is not None else None,
        "lineSpacing": pf.line_spacing,
        "lineRule": str(pf.line_spacing_rule),
        "keepNext": pf.keep_with_next,
    }

out = []
for i, p in enumerate(doc.paragraphs):
    out.append({"i": i, "text": p.text[:60], "p": ppr(p), "runs": [rpr(r) for r in p.runs[:3]], "nruns": len(p.runs)})

sec = doc.sections[0]
info = {
    "page": [sec.page_width.cm, sec.page_height.cm],
    "margins": [sec.left_margin.cm, sec.right_margin.cm, sec.top_margin.cm, sec.bottom_margin.cm],
    "styles": {},
}
for s in doc.styles:
    try:
        if s.type == 1:
            f = s.font
            ea = None
            rPr = s.element.rPr
            if rPr is not None and rPr.rFonts is not None:
                ea = rPr.rFonts.get('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}eastAsia')
            info["styles"][s.name] = {"size": f.size.pt if f.size else None, "bold": f.bold, "eastAsia": ea, "name": f.name}
    except Exception:
        pass

tables = []
for ti, t in enumerate(doc.tables):
    rows = []
    for r in t.rows[:4]:
        rows.append([c.text[:12] for c in r.cells])
    tables.append({"i": ti, "rows": len(t.rows), "cols": len(t.columns), "style": t.style.name if t.style else None, "sample": rows})

print(json.dumps({"info": info, "paras": out, "tables": tables}, ensure_ascii=False, indent=1))
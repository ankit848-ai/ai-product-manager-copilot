"""Writes a fictional interview transcript as Word, PDF and Excel files, to try document import. Everything in it is invented.

uv run --project ai-service python data/make_notes.py
"""

from pathlib import Path

import pandas as pd
from docx import Document
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

HERE = Path(__file__).parent
NOTES = [
    ("Priya", "The checklist loses my changes when the phone reconnects."),
    ("Interviewer", "How often does that happen?"),
    ("Priya", "Almost every day, so I write tasks on paper as a backup."),
    ("Karan", "The board takes a minute to open when a project has many cards."),
    ("Karan", "Please add a calendar view so I can see due dates together."),
    ("Meena", "I get the same reminder three times and now I ignore all of them."),
    ("Meena", "Exporting to Excel would save me an hour every Friday."),
]

doc = Document()
doc.add_paragraph("Tasklane customer interviews, fictional sample.")
for who, said in NOTES:
    doc.add_paragraph(f"{who}: {said}")
doc.save(HERE / "interview_notes.docx")

page = canvas.Canvas(str(HERE / "interview_notes.pdf"), pagesize=A4)
for n, (_who, said) in enumerate(NOTES):
    page.drawString(60, 780 - 24 * n, f"- {said}")
page.save()

pd.DataFrame([{"Comment": s, "Source": "Interview", "Date": "2026-12-10"} for _w, s in NOTES]).to_excel(HERE / "interview_notes.xlsx", index=False)

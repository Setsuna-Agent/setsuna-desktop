---
name: "pdf"
description: "Read, create, inspect, render, and verify PDF files where visual layout matters. Use Poppler rendering plus Python tools such as reportlab, pdfplumber, and pypdf for generation and extraction."
auto-activate:
  - pdf
  - Portable Document Format
---

# Working with PDFs

For a text question, extract the relevant pages with `pdfplumber` or `pypdf`. Keep page numbers with your notes. Render the pages when the answer depends on a chart, the position of a label or the way a table breaks across pages.

## Create or edit a PDF

1. Use `reportlab` to create the PDF. Write the final file to the user's requested path, or to `output/pdf/` in a repository. Choose a descriptive filename.
2. Create a fresh directory for this task under `tmp/pdfs/`. Keep the source PDF and other tasks' files intact when clearing intermediate files.
3. Use Poppler to check the page count and render the current file. Replace the paths below with the PDF and the prefix inside your task directory.

```text
pdfinfo "output/pdf/report.pdf"
pdftoppm -png "output/pdf/report.pdf" "tmp/pdfs/report-review/page"
```

4. Inspect every rendered page for legibility, clipping, overlapping elements and missing glyphs. Check the table edges, chart labels, references, page numbers, headers and footers. Fix visible defects and render again after any change to the output.

Use consistent type, spacing, margins and section headings. Prefer ASCII hyphens for hyphenated text. Use readable citations and replace any drafting placeholders before the final render.

## Dependencies and handoff

Use the workspace's existing tools first. When Python packages are missing, run your script with the runtime-managed uv environment. For example, a generation script that only uses ReportLab can run with:

```text
uv run --with reportlab python "create_report.py"
```

Use `--with pdfplumber` or `--with pypdf` for a script that imports that package. If Poppler is unavailable, complete the structural checks you can and identify any pages that still need visual review. A page count or successful text extraction alone cannot establish that the layout is correct.

On macOS with Homebrew, `brew install poppler` provides `pdfinfo` and `pdftoppm`.

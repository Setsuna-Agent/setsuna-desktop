---
name: "PDF 文档处理"
description: "读取、创建、检查、渲染并验证重视视觉版式的 PDF 文件。使用 Poppler 渲染，并通过 reportlab、pdfplumber、pypdf 等 Python 工具生成与提取内容。"
auto-activate:
  - pdf
  - Portable Document Format
---

# 处理 PDF

回答文字问题时，用 `pdfplumber` 或 `pypdf` 提取相关页面，记录文字所在页码。答案取决于图表、标签位置或表格跨页效果时，再渲染相关页面。

## 创建或编辑 PDF

1. 新建 PDF 可用 `reportlab`。最终文件使用能说明内容的名称，放在用户指定的位置。在仓库中且未指定位置时，放到 `output/pdf/`。
2. 在 `tmp/pdfs/` 下为本次任务新建目录。清理时仅删除本次产生的中间文件，保留源 PDF 和其他任务文件。
3. 用 Poppler 检查页数并渲染当前文件。将示例中的路径替换为待检查的 PDF 和本次目录里的文件名前缀。

```text
pdfinfo "output/pdf/report.pdf"
pdftoppm -png "output/pdf/report.pdf" "tmp/pdfs/report-review/page"
```

4. 逐页查看文字是否清晰、有无裁切、重叠或缺字。检查表格边界、图表标签、引用、页码和页眉页脚。修正问题后重新渲染最终版本。

保持字体、间距、边距和标题层级一致。连字符使用 ASCII `-`。最终渲染前，将引用写成读者可辨认的形式，并替换草稿占位符。

## 依赖与交付

优先使用工作区现有工具。缺少 Python 包时，可用 runtime 管理的 uv 环境运行脚本。例如，只依赖 ReportLab 的生成脚本可这样运行：

```text
uv run --with reportlab python "create_report.py"
```

提取脚本按其实际导入的包使用 `--with pdfplumber` 或 `--with pypdf`。缺少 Poppler 时，完成可做的结构检查，并说明哪些页面的版式仍待检查。页数正确或文字能提取，都不足以确认版式正确。

在使用 Homebrew 的 macOS 上，`brew install poppler` 可安装 `pdfinfo` 和 `pdftoppm`。

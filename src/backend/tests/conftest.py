"""Shared pytest fixtures and programmatic sample document builders."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any

import pymupdf
import pytest
from docx import Document as DocxDocument
from httpx import ASGITransport, AsyncClient
from PIL import Image
from pptx import Presentation
from pptx.util import Inches

from app.config import AppConfig
from app.core.secrets import MemorySecretStore
from app.main import create_app


@pytest.fixture
def tmp_workspace(tmp_path: Path) -> Path:
    ws = tmp_path / "workspace"
    ws.mkdir(parents=True, exist_ok=True)
    return ws


@pytest.fixture
def test_app(tmp_workspace: Path):
    cfg = AppConfig(
        dev_mode=True,
        test_mode=True,
        api_token="test-bearer-token",
        workspace_root=tmp_workspace,
    )
    store = MemorySecretStore()
    return create_app(config=cfg, secret_store=store)


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": "Bearer test-bearer-token"}


@pytest.fixture
async def api_client(test_app) -> AsyncClient:
    transport = ASGITransport(app=test_app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client


def make_sample_pdf(path: Path, *, include_scanned_page: bool = False) -> Path:
    """Create a real multi-page PDF with TOC, selectable text, and optional image-only scanned page."""
    doc = pymupdf.open()

    # Page 1: Architecture overview
    p1 = doc.new_page(width=595, height=842)
    p1.insert_text(
        (72, 100),
        "1. System Architecture Overview\nCore gateway cluster requires annual SLA >= 99.95% and RTO <= 30 seconds.",
        fontsize=12,
    )
    p1.insert_text(
        (72, 220),
        "Active-active deployment across two availability zones guarantees zero single point of failure.",
        fontsize=11,
    )

    # Page 2: Cost & Risk
    p2 = doc.new_page(width=595, height=842)
    p2.insert_text(
        (72, 100),
        "2. Cost Analysis\nEstimated monthly infrastructure budget is 12000 USD under peak load.",
        fontsize=12,
    )

    toc = [
        [1, "1. System Architecture Overview", 1],
        [1, "2. Cost Analysis", 2],
    ]

    if include_scanned_page:
        # Page 3: Scanned image-only page covering > 60% of page area with zero text
        p3 = doc.new_page(width=595, height=842)
        img = Image.new("RGB", (400, 600), color=(230, 235, 240))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        p3.insert_image(pymupdf.Rect(50, 50, 545, 790), stream=buf.getvalue())
        toc.append([1, "3. Scanned Appendix", 3])

    doc.set_toc(toc)
    doc.save(str(path))
    doc.close()
    return path


def make_sample_docx(path: Path) -> Path:
    """Create a real .docx with headings, paragraphs, and a structured table."""
    doc = DocxDocument()
    doc.add_heading("高可用设计规格", level=1)
    doc.add_paragraph("本方案面向本地优先知识工程桌面端，核心数据采用 SQLite WAL 持久化。")
    doc.add_heading("关键指标表", level=2)
    table = doc.add_table(rows=3, cols=2)
    table.cell(0, 0).text = "指标项"
    table.cell(0, 1).text = "目标值"
    table.cell(1, 0).text = "全年 SLA"
    table.cell(1, 1).text = "99.95%"
    table.cell(2, 0).text = "RTO"
    table.cell(2, 1).text = "<= 30 秒"
    doc.save(str(path))
    return path


def make_sample_pptx(path: Path, *, include_image_slide: bool = False) -> Path:
    """Create a real .pptx with slide body, table, speaker notes, and optional diagram-only slide."""
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)

    # Slide 1: Title + body + speaker notes
    slide1 = prs.slides.add_slide(prs.slide_layouts[1])
    slide1.shapes.title.text = "季度架构评审汇报"
    slide1.placeholders[1].text = "本地优先架构\n严格引用溯源\n多厂商路由"
    notes_frame = slide1.notes_slide.notes_text_frame
    notes_frame.text = "演讲备注：重点强调所有 API Key 均托管于 Windows 凭据管理器，绝不明文落盘。"

    # Slide 2: Table slide
    slide2 = prs.slides.add_slide(prs.slide_layouts[5])
    slide2.shapes.title.text = "厂商模型对比"
    tbl_shape = slide2.shapes.add_table(2, 2, Inches(1), Inches(2), Inches(8), Inches(2))
    tbl = tbl_shape.table
    tbl.cell(0, 0).text = "厂商"
    tbl.cell(0, 1).text = "默认模型"
    tbl.cell(1, 0).text = "DeepSeek"
    tbl.cell(1, 1).text = "deepseek-chat"

    if include_image_slide:
        slide3 = prs.slides.add_slide(prs.slide_layouts[6])
        img = Image.new("RGB", (800, 500), color=(40, 90, 160))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        slide3.shapes.add_picture(buf, Inches(1), Inches(1), width=Inches(10), height=Inches(5.5))

    prs.save(str(path))
    return path


def make_sample_markdown(path: Path) -> Path:
    """Create a real Markdown note with YAML frontmatter, headings, and [[wikilinks]]."""
    content = """---
title: 架构调研笔记
tags: [architecture, grounding]
---

# 项目背景

本项目参考 [[高可用设计规格]] 与 [[attention]] 的设计理念。

## 核心结论

```python
# 代码块中的 [[不应提取]] 链接会被忽略
x = 1
```

建议优先采用 Zero-Loss 全量直注方案，详见 [[季度架构评审汇报|评审PPT]]。
"""
    path.write_text(content, encoding="utf-8")
    return path


def parse_sse_events(raw_body: str) -> list[tuple[str, dict[str, Any]]]:
    """Parse standard text/event-stream response text into [(event_name, json_dict), ...]."""
    import json

    events: list[tuple[str, dict[str, Any]]] = []
    cur_event: str | None = None
    cur_data_lines: list[str] = []

    for line in raw_body.splitlines():
        if line.startswith(":"):
            continue
        if not line.strip():
            if cur_event and cur_data_lines:
                payload = json.loads("\n".join(cur_data_lines))
                events.append((cur_event, payload))
            cur_event = None
            cur_data_lines = []
            continue
        if line.startswith("event:"):
            cur_event = line[6:].strip()
        elif line.startswith("data:"):
            cur_data_lines.append(line[5:].strip())

    if cur_event and cur_data_lines:
        events.append((cur_event, json.loads("\n".join(cur_data_lines))))

    return events

"""Tests for electronic PDF, DOCX, PPTX, and Markdown parsers + scanned page & encryption handling."""

from __future__ import annotations

from pathlib import Path

import pymupdf
import pytest

from app.core.envelope import AppError, ErrorCode
from app.parsers.base import OLE2_MAGIC
from app.parsers.docx_parser import parse_docx
from app.parsers.md_parser import parse_markdown
from app.parsers.pdf_parser import parse_pdf
from app.parsers.pptx_parser import parse_pptx
from tests.conftest import (
    make_sample_docx,
    make_sample_markdown,
    make_sample_pdf,
    make_sample_pptx,
)


class TestPDFParser:
    def test_extracts_text_normalized_bboxes_toc_and_scanned_pages(self, tmp_path: Path):
        pdf_path = make_sample_pdf(tmp_path / "arch.pdf", include_scanned_page=True)
        parsed = parse_pdf(pdf_path, document_id="doc_pdf1")

        assert parsed.page_count == 3
        assert parsed.token_count > 10
        assert parsed.scanned_pages == [3]
        assert len(parsed.tree_nodes) == 3

        # Every PDF text unit must have normalized bbox with 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1
        assert len(parsed.units) >= 2
        for u in parsed.units:
            assert u.unit_type == "paragraph"
            assert u.bbox is not None and len(u.bbox) == 4
            x0, y0, x1, y1 = u.bbox
            assert 0.0 <= x0 < x1 <= 1.0
            assert 0.0 <= y0 < y1 <= 1.0

        p1_texts = " ".join(u.content for u in parsed.units if u.page_no == 1)
        assert "99.95%" in p1_texts
        assert any("System Architecture" in u.heading_path for u in parsed.units if u.page_no == 1)

    def test_encrypted_pdf_raises_422_encrypted_document(self, tmp_path: Path):
        enc_path = tmp_path / "secret.pdf"
        doc = pymupdf.open()
        p = doc.new_page()
        p.insert_text((72, 72), "Confidential")
        doc.save(
            str(enc_path),
            encryption=pymupdf.PDF_ENCRYPT_AES_256,
            user_pw="user123",
            owner_pw="owner123",
        )
        doc.close()

        with pytest.raises(AppError) as exc_info:
            parse_pdf(enc_path, document_id="doc_enc")
        assert exc_info.value.code == ErrorCode.ENCRYPTED_DOCUMENT
        assert exc_info.value.status_code == 422


class TestDocxParser:
    def test_extracts_headings_paragraphs_and_markdown_table(self, tmp_path: Path):
        docx_path = make_sample_docx(tmp_path / "spec.docx")
        parsed = parse_docx(docx_path, document_id="doc_docx1")

        assert parsed.page_count >= 1
        assert parsed.token_count > 10
        assert len(parsed.tree_nodes) == 2

        para_units = [u for u in parsed.units if u.unit_type == "paragraph"]
        table_units = [u for u in parsed.units if u.unit_type == "table"]
        assert len(para_units) == 1
        assert len(table_units) == 1
        assert "SQLite WAL" in para_units[0].content
        assert "高可用设计规格" in para_units[0].heading_path
        assert "| 指标项 | 目标值 |" in table_units[0].content
        assert "99.95%" in table_units[0].content
        assert "关键指标表" in table_units[0].heading_path

    def test_encrypted_ole2_docx_rejected(self, tmp_path: Path):
        fake_enc = tmp_path / "locked.docx"
        fake_enc.write_bytes(OLE2_MAGIC + b"\x00" * 64)
        with pytest.raises(AppError) as exc_info:
            parse_docx(fake_enc, document_id="doc_locked")
        assert exc_info.value.code == ErrorCode.ENCRYPTED_DOCUMENT
        assert exc_info.value.status_code == 422


class TestPptxParser:
    def test_extracts_slides_tables_speaker_notes_and_image_slide(self, tmp_path: Path):
        pptx_path = make_sample_pptx(tmp_path / "review.pptx", include_image_slide=True)
        parsed = parse_pptx(pptx_path, document_id="doc_pptx1")

        assert parsed.page_count == 3
        assert parsed.scanned_pages == [3]

        slide_units = [u for u in parsed.units if u.unit_type == "slide"]
        notes_units = [u for u in parsed.units if u.unit_type == "slide_notes"]
        table_units = [u for u in parsed.units if u.unit_type == "table"]

        assert len(slide_units) >= 2
        assert len(notes_units) == 1
        assert notes_units[0].anchor_code == "SL1-N"
        assert "Windows 凭据管理器" in notes_units[0].content
        assert len(table_units) == 1
        assert "| 厂商 | 默认模型 |" in table_units[0].content
        assert "DeepSeek" in table_units[0].content


class TestMarkdownParser:
    def test_extracts_frontmatter_sections_line_anchors_and_wikilinks(self, tmp_path: Path):
        md_path = make_sample_markdown(tmp_path / "survey.md")
        parsed = parse_markdown(md_path, document_id="doc_md1")

        assert parsed.frontmatter.get("title") == "架构调研笔记"
        assert len(parsed.units) == 2
        assert parsed.units[0].unit_type == "md_section"
        assert parsed.units[0].anchor_code.startswith("L")
        assert "项目背景" in parsed.units[0].heading_path
        assert "核心结论" in parsed.units[1].heading_path

        # Code block [[不应提取]] must be skipped; valid links kept
        targets = [w.target_raw for w in parsed.wikilinks]
        assert "高可用设计规格" in targets
        assert "attention" in targets
        assert "季度架构评审汇报|评审PPT" in targets
        assert "不应提取" not in targets

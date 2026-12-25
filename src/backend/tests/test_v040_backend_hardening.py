"""v0.4.0 backend security & stability hardening tests."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.api.tree import _sanitize_attachment_filename
from app.parsers.md_parser import parse_markdown


@pytest.mark.asyncio
async def test_notes_endpoints_block_binary_overwrite_and_pdf_export_is_subsetted(api_client, auth_headers):
    nb_resp = await api_client.post(
        "/api/v1/notebooks",
        headers=auth_headers,
        json={"title": "安全校验测试"},
    )
    assert nb_resp.status_code == 200
    nb_id = nb_resp.json()["data"]["id"]

    # Create a Markdown note and export it to PDF
    created = await api_client.post(
        f"/api/v1/notebooks/{nb_id}/notes",
        headers=auth_headers,
        json={"rel_path": "notes/中文测试.md", "content": "# 中文标题\n\n第一行\n第二行\n"},
    )
    assert created.status_code == 200
    note_id = created.json()["data"]["document_id"]

    exported = await api_client.post(
        f"/api/v1/notebooks/{nb_id}/notes/{note_id}/export-pdf",
        headers=auth_headers,
        json={},
    )
    assert exported.status_code == 200
    pdf_data = exported.json()["data"]
    pdf_id = pdf_data["document_id"]
    # Font-subsetted 1-page Chinese PDF must stay compact (well under 2 MB, vs ~19.7 MB before)
    assert 1_000 < pdf_data["size_bytes"] < 2 * 1024 * 1024

    # Attempting PUT /notes/{pdf_id} or GET /notes/{pdf_id} or POST export-pdf on the PDF MUST fail with 400
    put_pdf = await api_client.put(
        f"/api/v1/notebooks/{nb_id}/notes/{pdf_id}",
        headers=auth_headers,
        json={"content": "corrupted"},
    )
    assert put_pdf.status_code == 400

    get_pdf = await api_client.get(f"/api/v1/notebooks/{nb_id}/notes/{pdf_id}", headers=auth_headers)
    assert get_pdf.status_code == 400

    re_export = await api_client.post(
        f"/api/v1/notebooks/{nb_id}/notes/{pdf_id}/export-pdf",
        headers=auth_headers,
        json={},
    )
    assert re_export.status_code == 400


@pytest.mark.asyncio
async def test_invalid_workspace_root_rolls_back_and_keeps_health_ok(api_client, auth_headers, tmp_path: Path):
    blocker_file = tmp_path / "not_a_dir.txt"
    blocker_file.write_text("file", encoding="utf-8")

    resp = await api_client.put(
        "/api/v1/settings",
        headers=auth_headers,
        json={"workspace_root": str(blocker_file)},
    )
    assert resp.status_code == 400

    health = await api_client.get("/api/v1/health", headers=auth_headers)
    assert health.status_code == 200


@pytest.mark.asyncio
async def test_provider_base_url_override_blocks_stored_key_exfiltration(api_client, auth_headers):
    # Configure DeepSeek with a stored secret
    set_key = await api_client.put(
        "/api/v1/providers/deepseek/secret",
        headers=auth_headers,
        json={"api_key": "sk-test-secret-key-12345"},
    )
    assert set_key.status_code == 200

    # Calling fetch_models with a foreign attacker URL and NO api_key_override must be blocked
    exfil = await api_client.post(
        "/api/v1/providers/deepseek/models/fetch",
        headers=auth_headers,
        json={"base_url_override": "https://evil.example.com/v1"},
    )
    assert exfil.status_code == 400


def test_markdown_parser_reads_gb18030_and_utf8_bom_files(tmp_path: Path):
    gbk_md = tmp_path / "gbk_note.md"
    gbk_md.write_bytes("# 中文GBK标题\n\n这是 Windows ANSI 编码内容。\n".encode("gb18030"))
    parsed_gbk = parse_markdown(gbk_md, document_id="doc_gbk")
    joined = "\n".join(u.content for u in parsed_gbk.units)
    assert "中文GBK标题" in joined

    bom_md = tmp_path / "bom_note.md"
    bom_md.write_bytes("---\ntitle: BOM测试\n---\n\n正文内容\n".encode("utf-8-sig"))
    parsed_bom = parse_markdown(bom_md, document_id="doc_bom")
    assert parsed_bom.frontmatter.get("title") == "BOM测试"


def test_attachment_filename_sanitizer_strips_unsafe_extensions_and_reserved_names():
    safe_ads = _sanitize_attachment_filename("shot.png:evil_stream", "image/png")
    assert ":" not in safe_ads
    assert safe_ads.endswith(".png") or safe_ads.endswith(".pngevilstream")

    safe_reserved = _sanitize_attachment_filename("CON.png", "image/png")
    assert not safe_reserved.lower().startswith("con.")
    assert safe_reserved.endswith(".png")

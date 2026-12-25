"""Tests for note attachment upload (auto-creating 附件/), asset serving, high-fidelity PDF export, and path reveal."""

from __future__ import annotations

import io
from pathlib import Path

import pymupdf
from PIL import Image


def _make_png_bytes(
    width: int = 80, height: int = 40, color: tuple[int, int, int] = (71, 114, 138)
) -> bytes:
    img = Image.new("RGB", (width, height), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


async def test_note_attachment_upload_creates_folder_serves_asset_and_exports_pdf_into_notes(
    api_client, auth_headers
):
    client = api_client
    # 1. Create notebook & note
    nb_res = await client.post(
        "/api/v1/notebooks",
        json={"title": "笔记导出与附件测试"},
        headers=auth_headers,
    )
    assert nb_res.status_code == 200
    nb_id = nb_res.json()["data"]["id"]

    note_res = await client.post(
        f"/api/v1/notebooks/{nb_id}/notes",
        json={"rel_path": "notes/对比笔记.md", "content": "# 对比笔记\n第一行\n第二行\n"},
        headers=auth_headers,
    )
    assert note_res.status_code == 200
    doc_id = note_res.json()["data"]["document_id"]

    # 2. Upload pasted image -> auto-creates notes/附件/
    png_bytes = _make_png_bytes()
    att_res = await client.post(
        f"/api/v1/notebooks/{nb_id}/notes/{doc_id}/attachments",
        files={"file": ("diagram.png", png_bytes, "image/png")},
        headers=auth_headers,
    )
    assert att_res.status_code == 200
    att_data = att_res.json()["data"]
    assert att_data["is_image"] is True
    assert att_data["rel_path"].startswith("notes/附件/")
    assert att_data["markdown_rel_path"].startswith("附件/")
    assert att_data["filename"] == "diagram.png"

    # Uploading identical file again deduplicates cleanly without creating diagram (2).png
    att_dup = await client.post(
        f"/api/v1/notebooks/{nb_id}/notes/{doc_id}/attachments",
        files={"file": ("diagram.png", png_bytes, "image/png")},
        headers=auth_headers,
    )
    assert att_dup.status_code == 200
    assert att_dup.json()["data"]["rel_path"] == att_data["rel_path"]

    # 3. Asset endpoint streams the exact bytes back
    asset_get = await client.get(att_data["asset_url"], headers=auth_headers)
    assert asset_get.status_code == 200
    assert asset_get.content == png_bytes

    # Path traversal / outside notes/ is rejected
    bad_asset = await client.get(
        f"/api/v1/notebooks/{nb_id}/notes/assets/sources/secret.txt",
        headers=auth_headers,
    )
    assert bad_asset.status_code == 400

    # 4. Update note with single-Enter line breaks, headings, table, and pasted image
    md_body = (
        "# 对比笔记\n"
        "单回车第一行\n"
        "单回车第二行\n\n"
        "## 图示展示\n"
        f"![架构图]({att_data['markdown_rel_path']})\n\n"
        "| 项目 | 说明 |\n"
        "| --- | --- |\n"
        "| 换行 | 单回车生效 |\n"
    )
    put_res = await client.put(
        f"/api/v1/notebooks/{nb_id}/notes/{doc_id}",
        json={"content": md_body},
        headers=auth_headers,
    )
    assert put_res.status_code == 200

    # 5. Export note to PDF -> saved directly in notes/对比笔记.pdf and registered in tree
    exp_res = await client.post(
        f"/api/v1/notebooks/{nb_id}/notes/{doc_id}/export-pdf",
        json={},
        headers=auth_headers,
    )
    assert exp_res.status_code == 200
    exp_data = exp_res.json()["data"]
    assert exp_data["rel_path"] == "notes/对比笔记.pdf"
    assert exp_data["name"] == "对比笔记.pdf"
    assert exp_data["page_count"] >= 1
    pdf_path = Path(exp_data["abs_path"])
    assert pdf_path.is_file()

    # Verify PDF actually contains Chinese text AND the embedded image
    with pymupdf.open(pdf_path) as pdf_doc:
        assert len(pdf_doc) >= 1
        page0_text = pdf_doc[0].get_text("text")
        assert "对比笔记" in page0_text
        assert "单回车第一行" in page0_text
        assert "单回车第二行" in page0_text
        assert len(pdf_doc[0].get_images()) >= 1

    # Tree notes zone now includes the exported PDF file
    tree_res = await client.get(f"/api/v1/notebooks/{nb_id}/tree", headers=auth_headers)
    assert tree_res.status_code == 200
    notes_zone = tree_res.json()["data"]["zones"]["notes"]
    assert any(
        n["node_type"] == "file" and n["rel_path"] == "notes/对比笔记.pdf" for n in notes_zone
    )

    # 6. Resolve node absolute path for "Reveal in Explorer"
    path_res = await client.get(
        f"/api/v1/notebooks/{nb_id}/nodes/path",
        params={"rel_path": "notes/对比笔记.md"},
        headers=auth_headers,
    )
    assert path_res.status_code == 200
    p_data = path_res.json()["data"]
    assert p_data["rel_path"] == "notes/对比笔记.md"
    assert Path(p_data["abs_path"]).is_file()
    assert p_data["is_dir"] is False

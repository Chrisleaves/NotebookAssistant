"""End-to-end API contract verification against Design/01-API-CONTRACT.md."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import AsyncIterator

import pytest
from httpx import AsyncClient

from app.providers.gateway import ResolvedModelTarget, StreamDelta
from tests.conftest import (
    make_sample_docx,
    make_sample_pdf,
    make_sample_pptx,
    parse_sse_events,
)


async def _wait_for_job(
    client: AsyncClient,
    headers: dict[str, str],
    notebook_id: str,
    job_id: str,
    timeout_s: float = 10.0,
) -> dict:
    deadline = asyncio.get_event_loop().time() + timeout_s
    while True:
        resp = await client.get(
            f"/api/v1/notebooks/{notebook_id}/jobs/{job_id}",
            headers=headers,
        )
        assert resp.status_code == 200
        data = resp.json()["data"]
        if data["status"] in ("completed", "failed"):
            return data
        if asyncio.get_event_loop().time() > deadline:
            raise TimeoutError(f"Job {job_id} did not finish within {timeout_s}s")
        await asyncio.sleep(0.05)


class TestHealthAuthAndSettingsContract:
    @pytest.mark.asyncio
    async def test_health_unauthenticated_and_bearer_auth_guard(
        self, api_client: AsyncClient, auth_headers: dict[str, str]
    ):
        # Health requires no auth
        resp = await api_client.get("/api/v1/health")
        assert resp.status_code == 200
        body = resp.json()
        assert body["ok"] is True
        assert body["data"]["status"] == "ok"
        assert body["meta"]["request_id"].startswith("req_")

        # Protected endpoints reject missing or invalid token with 401 UNAUTHORIZED
        unauth = await api_client.get("/api/v1/settings")
        assert unauth.status_code == 401
        assert unauth.json()["ok"] is False
        assert unauth.json()["error"]["code"] == "UNAUTHORIZED"

        wrong = await api_client.get(
            "/api/v1/settings", headers={"Authorization": "Bearer wrong-token"}
        )
        assert wrong.status_code == 401
        assert wrong.json()["error"]["code"] == "UNAUTHORIZED"

        # Valid token succeeds
        ok_resp = await api_client.get("/api/v1/settings", headers=auth_headers)
        assert ok_resp.status_code == 200
        data = ok_resp.json()["data"]
        assert "model_slots" in data
        assert len(data["providers"]) >= 3

    @pytest.mark.asyncio
    async def test_settings_update_and_secret_lifecycle(
        self, api_client: AsyncClient, auth_headers: dict[str, str]
    ):
        # Put provider secret
        r_put = await api_client.put(
            "/api/v1/providers/deepseek/secret",
            headers=auth_headers,
            json={"api_key": "sk-contract-test-8899"},
        )
        assert r_put.status_code == 200
        assert r_put.json()["data"] == {
            "provider_id": "deepseek",
            "has_api_key": True,
            "masked_key": "sk-****8899",
        }

        # GET settings must never expose raw key
        r_get = await api_client.get("/api/v1/settings", headers=auth_headers)
        assert "sk-contract-test-8899" not in r_get.text
        ds = next(p for p in r_get.json()["data"]["providers"] if p["id"] == "deepseek")
        assert ds["has_api_key"] is True
        assert ds["masked_key"] == "sk-****8899"

        # Partial settings update (including 3-tier font_scale, 10-font font_family & 4-lang language validation)
        assert r_get.json()["data"]["font_scale"] == "comfortable"
        assert r_get.json()["data"]["font_family"] == "songti"
        assert r_get.json()["data"]["language"] == "zh-CN"
        r_upd = await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={
                "theme": "dark",
                "font_scale": "large",
                "font_family": "noto-sans",
                "language": "ja",
                "grounding_defaults": {"zero_loss_token_limit": 32000},
            },
        )
        assert r_upd.status_code == 200
        assert r_upd.json()["data"]["theme"] == "dark"
        assert r_upd.json()["data"]["font_scale"] == "large"
        assert r_upd.json()["data"]["font_family"] == "noto-sans"
        assert r_upd.json()["data"]["language"] == "ja"
        assert r_upd.json()["data"]["grounding_defaults"]["zero_loss_token_limit"] == 32000

        r_bad_scale = await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"font_scale": "giant"},
        )
        assert r_bad_scale.status_code == 400
        assert r_bad_scale.json()["error"]["code"] == "VALIDATION_ERROR"

        r_bad_font = await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"font_family": "comic-sans-999"},
        )
        assert r_bad_font.status_code == 400
        assert r_bad_font.json()["error"]["code"] == "VALIDATION_ERROR"

        r_bad_lang = await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"language": "fr-FR"},
        )
        assert r_bad_lang.status_code == 400
        assert r_bad_lang.json()["error"]["code"] == "VALIDATION_ERROR"

        # Delete secret
        r_del = await api_client.delete("/api/v1/providers/deepseek/secret", headers=auth_headers)
        assert r_del.status_code == 200
        assert r_del.json()["data"] == {"provider_id": "deepseek", "has_api_key": False}


class TestFullMVPWorkflowE2E:
    @pytest.mark.asyncio
    async def test_notebook_import_preview_range_notes_chat_and_save_as_note(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        # Configure provider secret for chat
        await api_client.put(
            "/api/v1/providers/deepseek/secret",
            headers=auth_headers,
            json={"api_key": "sk-e2e-secret-4321"},
        )

        # 1. Create Notebook with cover_image, verify PATCH cover_image & duplicate 409
        r_create = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={
                "title": "AI 架构调研",
                "description": "MVP 端到端验收",
                "tags": ["架构", "研读"],
                "cover_image": "/covers/misty-sea.jpg",
            },
        )
        assert r_create.status_code == 200
        nb = r_create.json()["data"]
        nb_id = nb["id"]
        assert nb["storage_mode"] == "managed"
        assert nb["root_path"] == f"notebooks/{nb_id}"
        assert nb["cover_image"] == "/covers/misty-sea.jpg"

        r_patch_cover = await api_client.patch(
            f"/api/v1/notebooks/{nb_id}",
            headers=auth_headers,
            json={"cover_image": "/covers/bamboo-stream.jpg"},
        )
        assert r_patch_cover.status_code == 200
        assert r_patch_cover.json()["data"]["cover_image"] == "/covers/bamboo-stream.jpg"

        r_dup = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "AI 架构调研"},
        )
        assert r_dup.status_code == 409
        assert r_dup.json()["error"]["code"] == "NOTEBOOK_ALREADY_EXISTS"

        # 2. Prepare 1 PDF + 1 DOCX + 1 PPTX and import via /sources/import & /sources/upload
        staging = tmp_path / "external_inputs"
        staging.mkdir()
        pdf_file = make_sample_pdf(staging / "架构方案.pdf")
        docx_file = make_sample_docx(staging / "高可用规格.docx")
        pptx_file = make_sample_pptx(staging / "季度汇报.pptx")
        legacy_doc = staging / "old_format.doc"
        legacy_doc.write_bytes(b"fake legacy doc")

        # Legacy .doc must return 400 UNSUPPORTED_FILE_FORMAT
        r_legacy = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(legacy_doc)], "target_dir": "sources"},
        )
        assert r_legacy.status_code == 400
        assert r_legacy.json()["error"]["code"] == "UNSUPPORTED_FILE_FORMAT"

        # Import PDF + DOCX via native path import
        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={
                "file_paths": [str(pdf_file), str(docx_file)],
                "target_dir": "sources/specs",
                "copy_into_notebook": True,
            },
        )
        assert r_imp.status_code == 200
        imp_data = r_imp.json()["data"]
        assert len(imp_data["imported"]) == 2
        job1 = await _wait_for_job(api_client, auth_headers, nb_id, imp_data["job_id"])
        assert job1["status"] == "completed"

        # Upload PPTX via browser multipart fallback
        r_up = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/upload",
            headers=auth_headers,
            data={"target_dir": "sources/decks"},
            files=[
                (
                    "files",
                    (
                        "季度汇报.pptx",
                        pptx_file.read_bytes(),
                        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                    ),
                )
            ],
        )
        assert r_up.status_code == 200
        up_data = r_up.json()["data"]
        job2 = await _wait_for_job(api_client, auth_headers, nb_id, up_data["job_id"])
        assert job2["status"] == "completed"

        pdf_doc_id = imp_data["imported"][0]["document_id"]
        docx_doc_id = imp_data["imported"][1]["document_id"]
        pptx_doc_id = up_data["imported"][0]["document_id"]

        # 3. Inspect /tree and update /scope
        r_tree = await api_client.get(f"/api/v1/notebooks/{nb_id}/tree", headers=auth_headers)
        assert r_tree.status_code == 200
        tree_data = r_tree.json()["data"]
        assert tree_data["scope_summary"]["selected_count"] == 3
        assert tree_data["scope_summary"]["recommended_mode"] == "zero_loss"

        r_scope = await api_client.patch(
            f"/api/v1/notebooks/{nb_id}/scope",
            headers=auth_headers,
            json={"source_ids": [pdf_doc_id, docx_doc_id]},
        )
        assert r_scope.status_code == 200
        assert set(r_scope.json()["data"]["selected_source_ids"]) == {pdf_doc_id, docx_doc_id}

        # 4. Preview PDF (with normalized bbox) & Raw Range request
        r_prev = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sources/{pdf_doc_id}/preview",
            headers=auth_headers,
        )
        assert r_prev.status_code == 200
        prev = r_prev.json()["data"]
        assert prev["file_ext"] == ".pdf"
        assert prev["raw_url"].startswith(f"/api/v1/notebooks/{nb_id}/sources/{pdf_doc_id}/raw")
        assert len(prev["units"]) >= 2
        assert prev["units"][0]["anchor_code"].startswith("S1-P1-")
        assert len(prev["units"][0]["bbox"]) == 4

        r_raw = await api_client.get(
            prev["raw_url"],
            headers={**auth_headers, "Origin": "http://127.0.0.1:1420", "Range": "bytes=0-31"},
        )
        assert r_raw.status_code == 206
        assert len(r_raw.content) == 32
        assert r_raw.content.startswith(b"%PDF")
        expose = r_raw.headers.get("access-control-expose-headers", "").lower()
        assert "accept-ranges" in expose and "content-range" in expose

        # Phase 1 read-only Studio artifacts endpoint returns 200 OK empty list
        r_studio = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts",
            headers=auth_headers,
        )
        assert r_studio.status_code == 200
        assert r_studio.json()["data"]["items"] == []

        r_studio_bad = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts",
            headers=auth_headers,
            params={"type": "invalid_type"},
        )
        assert r_studio_bad.status_code == 400
        assert r_studio_bad.json()["error"]["code"] == "VALIDATION_ERROR"

        # 5. Global search finds indexed content across notebooks
        r_search = await api_client.get(
            "/api/v1/search/global",
            headers=auth_headers,
            params={"q": "99.95%"},
        )
        assert r_search.status_code == 200
        assert len(r_search.json()["data"]["items"]) >= 1

        # 6. Markdown notes CRUD, wikilinks backlinks, mtime conflict, folder/rename/delete
        r_note1 = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/notes",
            headers=auth_headers,
            json={"rel_path": "notes/总览.md", "content": "# 总览\n参见 [[细则]]。\n"},
        )
        assert r_note1.status_code == 200
        n1 = r_note1.json()["data"]

        r_note2 = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/notes",
            headers=auth_headers,
            json={"rel_path": "notes/细则.md", "content": "# 细则\n详情记录。\n"},
        )
        assert r_note2.status_code == 200
        n2 = r_note2.json()["data"]

        # Backlink on 细则.md should now point back to 总览.md
        r_n2_get = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/notes/{n2['document_id']}",
            headers=auth_headers,
        )
        assert r_n2_get.status_code == 200
        assert len(r_n2_get.json()["data"]["backlinks"]) == 1
        assert r_n2_get.json()["data"]["backlinks"][0]["source_doc_id"] == n1["document_id"]

        # JS IEEE-754 float64-rounded expected_mtime_ns must succeed without false 409 conflict
        js_rounded_mtime = int(float(n1["mtime_ns"]))
        r_js_save = await api_client.put(
            f"/api/v1/notebooks/{nb_id}/notes/{n1['document_id']}",
            headers=auth_headers,
            json={"content": "# 总览\n参见 [[细则]]。\n", "expected_mtime_ns": js_rounded_mtime},
        )
        assert r_js_save.status_code == 200

        # Stale expected_mtime_ns triggers 409 conflict
        r_conflict = await api_client.put(
            f"/api/v1/notebooks/{nb_id}/notes/{n1['document_id']}",
            headers=auth_headers,
            json={"content": "# 修改", "expected_mtime_ns": 12345},
        )
        assert r_conflict.status_code == 409

        # Path traversal on folder/node endpoints denied with 400 PATH_TRAVERSAL_DENIED
        r_trav = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/folders",
            headers=auth_headers,
            json={"rel_path": "notes/../../escaped"},
        )
        assert r_trav.status_code == 400
        assert r_trav.json()["error"]["code"] == "PATH_TRAVERSAL_DENIED"

        # Create folder, rename note, delete permanently
        r_dir = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/folders",
            headers=auth_headers,
            json={"rel_path": "notes/archive"},
        )
        assert r_dir.status_code == 200

        r_ren = await api_client.patch(
            f"/api/v1/notebooks/{nb_id}/nodes/rename",
            headers=auth_headers,
            json={"old_rel_path": "notes/细则.md", "new_rel_path": "notes/archive/细则-v2.md"},
        )
        assert r_ren.status_code == 200

        r_del_node = await api_client.request(
            "DELETE",
            f"/api/v1/notebooks/{nb_id}/nodes",
            headers=auth_headers,
            json={"rel_path": "notes/archive/细则-v2.md", "permanent": True},
        )
        assert r_del_node.status_code == 200
        assert r_del_node.json()["data"]["deleted"] is True

        # 7. Grounded SSE Chat Stream + Save-as-Note + Usage Summary
        r_sess = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions",
            headers=auth_headers,
            json={"title": "高可用指标核查"},
        )
        assert r_sess.status_code == 200
        sess_id = r_sess.json()["data"]["id"]

        async def mock_sse_llm(
            target: ResolvedModelTarget, messages: list[dict[str, str]]
        ) -> AsyncIterator[StreamDelta]:
            yield StreamDelta(kind="token", text="根据《架构方案.pdf》，全年 SLA 需 >= 99.95% ")
            yield StreamDelta(kind="token", text="[S1-P1-B1]，RTO <= 30 秒 [S99-P99]。")
            yield StreamDelta(kind="usage", prompt_tokens=500, completion_tokens=60)

        test_app.state.chat_stream_override = mock_sse_llm

        r_chat = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions/{sess_id}/chat/stream",
            headers=auth_headers,
            json={
                "query": "总结高可用核心指标",
                "source_ids": [pdf_doc_id, docx_doc_id],
                "strict_verify": False,
            },
        )
        assert r_chat.status_code == 200
        assert "text/event-stream" in r_chat.headers["content-type"]

        sse_events = parse_sse_events(r_chat.text)
        names = [e[0] for e in sse_events]
        assert names[0] == "meta"
        assert "token" in names
        assert "citations" in names
        assert names[-1] == "done"

        answer_text = "".join(p["delta"] for e, p in sse_events if e == "token")
        assert "[1]" in answer_text
        assert "[S99-P99]" not in answer_text

        cits = next(p["items"] for e, p in sse_events if e == "citations")
        assert len(cits) == 1
        assert cits[0]["document_id"] == pdf_doc_id
        assert cits[0]["page_no"] == 1
        assert cits[0]["anchor_code"] == "S1-P1"

        assistant_msg_id = next(p["message_id"] for e, p in sse_events if e == "done")

        # Messages persisted
        r_msgs = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sessions/{sess_id}/messages",
            headers=auth_headers,
        )
        assert r_msgs.status_code == 200
        assert len(r_msgs.json()["data"]["items"]) == 2

        # Save assistant message as Markdown note with citation footnotes
        r_save = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/messages/{assistant_msg_id}/save-as-note",
            headers=auth_headers,
            json={"title": "SLA核查结论", "target_dir": "notes"},
        )
        assert r_save.status_code == 200
        saved_note = r_save.json()["data"]
        assert saved_note["rel_path"] == "notes/SLA核查结论.md"

        r_saved_body = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/notes/{saved_note['document_id']}",
            headers=auth_headers,
        )
        assert "## 参考出处" in r_saved_body.json()["data"]["content"]
        assert "架构方案.pdf" in r_saved_body.json()["data"]["content"]

        # Usage summary reflects logged tokens
        r_usage = await api_client.get(
            "/api/v1/usage/summary",
            headers=auth_headers,
            params={"notebook_id": nb_id, "days": 30},
        )
        assert r_usage.status_code == 200
        usage_data = r_usage.json()["data"]
        assert usage_data["total_prompt_tokens"] == 500
        assert usage_data["total_completion_tokens"] == 60
        assert usage_data["by_provider"][0]["provider_id"] == "deepseek"

        # Confirm pptx doc also exists & was indexed cleanly
        r_pptx_prev = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sources/{pptx_doc_id}/preview",
            headers=auth_headers,
        )
        assert r_pptx_prev.status_code == 200
        assert any(u["unit_type"] == "slide_notes" for u in r_pptx_prev.json()["data"]["units"])

        # Delete notebook without deleting files
        r_del_nb = await api_client.delete(
            f"/api/v1/notebooks/{nb_id}",
            headers=auth_headers,
            params={"delete_files": False},
        )
        assert r_del_nb.status_code == 200
        assert r_del_nb.json()["data"]["files_deleted"] is False

        # Getting deleted notebook returns 404 NOTEBOOK_NOT_FOUND
        r_gone = await api_client.get(f"/api/v1/notebooks/{nb_id}", headers=auth_headers)
        assert r_gone.status_code == 404
        assert r_gone.json()["error"]["code"] == "NOTEBOOK_NOT_FOUND"


class TestAdvancedContractEdgeCases:
    @pytest.mark.asyncio
    async def test_provider_connectivity_errors_and_success(
        self, test_app, api_client: AsyncClient, auth_headers: dict[str, str], monkeypatch
    ):
        import httpx
        import openai

        # 1. Missing API key returns 400 PROVIDER_NOT_CONFIGURED
        r_missing = await api_client.post(
            "/api/v1/providers/mimo/test",
            headers=auth_headers,
            json={"model": "mimo-v2.6-pro"},
        )
        assert r_missing.status_code == 400
        assert r_missing.json()["error"]["code"] == "PROVIDER_NOT_CONFIGURED"

        # 2. Mock successful completion via gateway client factory
        class _FakeCompletions:
            async def create(self, **kwargs):
                return {"id": "ok"}

        class _FakeChat:
            completions = _FakeCompletions()

        class _FakeClient:
            chat = _FakeChat()

            async def close(self):
                pass

        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_async_client",
            lambda **kwargs: _FakeClient(),
        )
        r_ok = await api_client.post(
            "/api/v1/providers/mimo/test",
            headers=auth_headers,
            json={"model": "mimo-v2.6-pro", "api_key_override": "sk-temp-override-1111"},
        )
        assert r_ok.status_code == 200
        assert r_ok.json()["data"]["reachable"] is True
        assert r_ok.json()["data"]["model"] == "mimo-v2.6-pro"

        # 3. Upstream 429 maps to 429 PROVIDER_RATE_LIMITED with retryable=True
        class _RateLimitedCompletions:
            async def create(self, **kwargs):
                req = httpx.Request("POST", "https://api.example.com/v1/chat/completions")
                resp = httpx.Response(429, headers={"retry-after": "8"}, request=req)
                raise openai.RateLimitError("rate limited", response=resp, body=None)

        class _RateLimitedClient:
            class chat:
                completions = _RateLimitedCompletions()

            async def close(self):
                pass

        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_async_client",
            lambda **kwargs: _RateLimitedClient(),
        )
        r_429 = await api_client.post(
            "/api/v1/providers/mimo/test",
            headers=auth_headers,
            json={"model": "mimo-v2.6-pro", "api_key_override": "sk-temp-override-1111"},
        )
        assert r_429.status_code == 429
        err = r_429.json()["error"]
        assert err["code"] == "PROVIDER_RATE_LIMITED"
        assert err["retryable"] is True
        assert err["details"].get("retry_after_sec") == 8

    @pytest.mark.asyncio
    async def test_mounted_notebook_hub_filters_reindex_vision_guard_and_tree_hybrid_mode(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        # Create an existing external folder with a scanned PDF & Markdown file
        ext_dir = tmp_path / "my_existing_docs"
        ext_dir.mkdir()
        make_sample_pdf(ext_dir / "scanned_report.pdf", include_scanned_page=True)
        (ext_dir / "intro.md").write_text("# 项目简介\n\n本地挂载目录测试。\n", encoding="utf-8")

        # Mount external directory
        r_mount = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={
                "title": "外部挂载库",
                "tags": ["外部", "挂载"],
                "mount_path": str(ext_dir),
            },
        )
        assert r_mount.status_code == 200
        nb = r_mount.json()["data"]
        nb_id = nb["id"]
        assert nb["storage_mode"] == "mounted"
        assert (ext_dir / ".notebook" / "index.sqlite").exists()
        # Original files must stay untouched at root
        assert (ext_dir / "scanned_report.pdf").exists()

        # Wait briefly for mount background scan task to finish
        for _ in range(40):
            r_tree = await api_client.get(f"/api/v1/notebooks/{nb_id}/tree", headers=auth_headers)
            src_nodes = r_tree.json()["data"]["zones"]["sources"]
            pdf_node = next((n for n in src_nodes if n["name"] == "scanned_report.pdf"), None)
            if pdf_node and pdf_node["index_status"] in ("ready", "needs_vision"):
                break
            await asyncio.sleep(0.05)

        assert pdf_node is not None
        assert pdf_node["index_status"] == "ready"
        assert pdf_node["scanned_pages"] == [3]

        # Set vision_confirm_page_threshold = 0 and verify /reindex triggers 409 VISION_CONFIRMATION_REQUIRED
        await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"grounding_defaults": {"vision_confirm_page_threshold": 0, "zero_loss_token_limit": 5}},
        )
        r_re = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/{pdf_node['id']}/reindex",
            headers=auth_headers,
            json={"enable_vision": False, "vision_pages": []},
        )
        assert r_re.status_code == 409
        assert r_re.json()["error"]["code"] == "VISION_CONFIRMATION_REQUIRED"
        assert r_re.json()["error"]["details"]["scanned_pages"] == [3]

        # Notebook detail reports tree_hybrid recommendation since zero_loss_token_limit=5
        r_det = await api_client.get(f"/api/v1/notebooks/{nb_id}", headers=auth_headers)
        assert r_det.status_code == 200
        assert r_det.json()["data"]["scope_token_estimate"]["recommended_mode"] == "tree_hybrid"

        # PATCH pin/archive & list filtering
        r_patch = await api_client.patch(
            f"/api/v1/notebooks/{nb_id}",
            headers=auth_headers,
            json={"pinned": True, "description": "已更新描述"},
        )
        assert r_patch.status_code == 200
        assert r_patch.json()["data"]["pinned"] is True

        r_list = await api_client.get(
            "/api/v1/notebooks",
            headers=auth_headers,
            params={"q": "挂载", "tag": "外部", "archived": False},
        )
        assert r_list.status_code == 200
        assert [i["id"] for i in r_list.json()["data"]["items"]] == [nb_id]

        # Test tree_hybrid SSE chat stream works seamlessly with FTS5 fallback
        await api_client.put(
            "/api/v1/providers/deepseek/secret",
            headers=auth_headers,
            json={"api_key": "sk-hybrid-1234"},
        )
        r_sess = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions",
            headers=auth_headers,
            json={"title": "超预算模式"},
        )
        sess_id = r_sess.json()["data"]["id"]

        async def mock_hybrid_llm(
            target: ResolvedModelTarget, messages: list[dict[str, str]]
        ) -> AsyncIterator[StreamDelta]:
            yield StreamDelta(kind="token", text="估算月度预算为 12000 USD [S1-P2-B1]。")
            yield StreamDelta(kind="usage", prompt_tokens=150, completion_tokens=20)

        test_app.state.chat_stream_override = mock_hybrid_llm
        r_chat = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions/{sess_id}/chat/stream",
            headers=auth_headers,
            json={"query": "Cost Analysis 12000", "source_ids": [pdf_node["id"]]},
        )
        assert r_chat.status_code == 200
        evs = parse_sse_events(r_chat.text)
        meta = next(p for e, p in evs if e == "meta")
        assert meta["grounding_mode"] == "tree_hybrid"
        cits = next(p["items"] for e, p in evs if e == "citations")
        assert len(cits) == 1
        assert cits[0]["page_no"] == 2

    @pytest.mark.asyncio
    async def test_job_event_bus_cross_thread_publish_wakes_subscriber(self):
        from app.storage.job_bus import JobEventBus

        bus = JobEventBus()
        q = bus.subscribe("nb_thread_test")
        try:
            await asyncio.to_thread(
                bus.publish,
                "nb_thread_test",
                "index_completed",
                {"document_id": "doc_1", "index_status": "ready"},
            )
            msg = await asyncio.wait_for(q.get(), timeout=2.0)
            assert msg["event"] == "index_completed"
            assert msg["data"]["document_id"] == "doc_1"
        finally:
            bus.unsubscribe("nb_thread_test", q)

    @pytest.mark.asyncio
    async def test_session_auto_titles_from_first_message_with_ai_and_fallback(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        await api_client.put(
            "/api/v1/providers/deepseek/secret",
            headers=auth_headers,
            json={"api_key": "sk-title-test-1234"},
        )
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "会话自动命名验证本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        staging = tmp_path / "title_src"
        staging.mkdir()
        pdf_file = make_sample_pdf(staging / "spec.pdf")
        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(pdf_file)], "target_dir": "sources"},
        )
        await _wait_for_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
        doc_id = r_imp.json()["data"]["imported"][0]["document_id"]

        async def mock_chat_stream(
            target: ResolvedModelTarget, messages: list[dict[str, str]]
        ) -> AsyncIterator[StreamDelta]:
            yield StreamDelta(kind="token", text="这是基于来源的简要回答 [S1-P1-B1]。")
            yield StreamDelta(kind="usage", prompt_tokens=60, completion_tokens=15)

        async def mock_ai_title(query: str, model_override: object) -> str:
            return "《高可用容灾架构要点》！"

        test_app.state.chat_stream_override = mock_chat_stream
        test_app.state.chat_title_override = mock_ai_title
        try:
            # 1) Untitled session ("新对话") gets AI-generated concise cleaned title on 1st message
            r_s1 = await api_client.post(
                f"/api/v1/notebooks/{nb_id}/sessions",
                headers=auth_headers,
                json={"title": "新对话"},
            )
            s1_id = r_s1.json()["data"]["id"]
            r_c1 = await api_client.post(
                f"/api/v1/notebooks/{nb_id}/sessions/{s1_id}/chat/stream",
                headers=auth_headers,
                json={"query": "请帮我总结这篇架构方案的高可用容灾设计要点", "source_ids": [doc_id]},
            )
            assert r_c1.status_code == 200
            r_list1 = await api_client.get(
                f"/api/v1/notebooks/{nb_id}/sessions", headers=auth_headers
            )
            s1_rec = next(s for s in r_list1.json()["data"]["items"] if s["id"] == s1_id)
            assert s1_rec["title"] == "高可用容灾架构要点"

            # 2) Subsequent message in the same session does NOT overwrite the existing title
            async def mock_second_title(query: str, model_override: object) -> str:
                return "不应覆盖的标题"

            test_app.state.chat_title_override = mock_second_title
            await api_client.post(
                f"/api/v1/notebooks/{nb_id}/sessions/{s1_id}/chat/stream",
                headers=auth_headers,
                json={"query": "继续追问第二个问题", "source_ids": [doc_id]},
            )
            r_list2 = await api_client.get(
                f"/api/v1/notebooks/{nb_id}/sessions", headers=auth_headers
            )
            s1_after = next(s for s in r_list2.json()["data"]["items"] if s["id"] == s1_id)
            assert s1_after["title"] == "高可用容灾架构要点"

            # 3) If AI title generator raises an error, immediate cleaned query fallback persists
            async def failing_title(query: str, model_override: object) -> str:
                raise RuntimeError("upstream timeout")

            test_app.state.chat_title_override = failing_title
            r_s2 = await api_client.post(
                f"/api/v1/notebooks/{nb_id}/sessions",
                headers=auth_headers,
                json={"title": "新对话"},
            )
            s2_id = r_s2.json()["data"]["id"]
            await api_client.post(
                f"/api/v1/notebooks/{nb_id}/sessions/{s2_id}/chat/stream",
                headers=auth_headers,
                json={"query": "什么是零幻觉溯源机制？", "source_ids": [doc_id]},
            )
            r_list3 = await api_client.get(
                f"/api/v1/notebooks/{nb_id}/sessions", headers=auth_headers
            )
            s2_rec = next(s for s in r_list3.json()["data"]["items"] if s["id"] == s2_id)
            assert s2_rec["title"] == "什么是零幻觉溯源机制"
        finally:
            test_app.state.chat_stream_override = None
            test_app.state.chat_title_override = None

    @pytest.mark.asyncio
    async def test_mid_stream_session_delete_safe_and_max_completion_tokens_fallback(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ):
        # 1) Deleting a session mid-stream must not raise SQLite FOREIGN KEY IntegrityError
        await api_client.put(
            "/api/v1/providers/deepseek/secret",
            headers=auth_headers,
            json={"api_key": "sk-fk-guard-test-1234"},
        )
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "流式删会话回归本"},
        )
        nb_id = r_nb.json()["data"]["id"]
        sample_pdf = tmp_path / "fk_guard.pdf"
        make_sample_pdf(sample_pdf)
        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(sample_pdf)], "target_dir": "sources"},
        )
        assert r_imp.status_code == 200
        await _wait_for_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
        doc_id = r_imp.json()["data"]["imported"][0]["document_id"]

        r_s = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions",
            headers=auth_headers,
            json={"title": "即将被删除的会话"},
        )
        sess_id = r_s.json()["data"]["id"]
        _, _, db = test_app.state.container.workspace.get_notebook_db(nb_id)

        from app.providers.gateway import StreamDelta

        async def mock_stream_deleting_session(*args, **kwargs):
            yield StreamDelta(kind="token", text="测试内容 [S1-P1-B1]")
            # Simulate concurrent user deletion of session before final persistence
            db.delete_session(sess_id)
            yield StreamDelta(kind="usage", prompt_tokens=30, completion_tokens=10)

        test_app.state.chat_stream_override = mock_stream_deleting_session
        try:
            r_stream = await api_client.post(
                f"/api/v1/notebooks/{nb_id}/sessions/{sess_id}/chat/stream",
                headers=auth_headers,
                json={"query": "测试中途删会话", "source_ids": [doc_id]},
            )
            assert r_stream.status_code == 200
            assert "event: done" in r_stream.text
            assert "FOREIGN KEY" not in r_stream.text
        finally:
            test_app.state.chat_stream_override = None

        # 2) complete_chat retries with max_completion_tokens on OpenAI o-series style 400 error
        import httpx
        import openai

        calls: list[dict[str, object]] = []

        class _FallbackCompletions:
            async def create(self, **kwargs):
                calls.append(dict(kwargs))
                if "max_tokens" in kwargs:
                    req = httpx.Request("POST", "https://api.openai.com/v1/chat/completions")
                    resp = httpx.Response(400, request=req)
                    raise openai.BadRequestError(
                        "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
                        response=resp,
                        body=None,
                    )

                class _Msg:
                    content = "测试标题"

                class _Choice:
                    message = _Msg()

                class _Usage:
                    prompt_tokens = 12
                    completion_tokens = 4

                class _Resp:
                    choices = [_Choice()]
                    usage = _Usage()

                return _Resp()

        class _FallbackClient:
            class chat:
                completions = _FallbackCompletions()

            async def close(self):
                pass

        await api_client.put(
            "/api/v1/providers/openai/secret",
            headers=auth_headers,
            json={"api_key": "sk-test-o-series-fallback-9999"},
        )
        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_async_client",
            lambda **kwargs: _FallbackClient(),
        )
        target = ResolvedModelTarget(
            provider_id="openai",
            provider_name="OpenAI",
            base_url="https://api.openai.com/v1",
            model="o3-mini",
            api_key="sk-test-o-series-fallback-9999",
        )
        res = await test_app.state.container.gateway.complete_chat(
            target=target,
            messages=[{"role": "user", "content": "hi"}],
            max_tokens=64,
        )
        assert res.content == "测试标题"
        assert res.prompt_tokens == 12
        assert len(calls) == 2
        assert "max_tokens" in calls[0]
        assert "max_completion_tokens" in calls[1]
        assert calls[1]["max_completion_tokens"] == 64




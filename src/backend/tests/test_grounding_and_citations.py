"""Tests for strict grounding, citation verifier, scope isolation tools, and refusal guardrails."""

from __future__ import annotations

from pathlib import Path
from typing import Any, AsyncIterator

import pytest
from pydantic_ai.models.test import TestModel

from app.agent.citation_verifier import StreamingCitationRewriter, verify_citations_text
from app.agent.grounded_agent import (
    GroundedDeps,
    build_pydantic_grounded_agent,
    run_grounded_chat_stream,
    tool_get_doc_tree,
    tool_list_scoped_sources,
    tool_read_source_pages,
    tool_search_scoped_chunks,
)
from app.core.envelope import generate_id
from app.core.secrets import MemorySecretStore
from app.parsers.indexer import index_single_document
from app.providers.gateway import ProviderGateway, ResolvedModelTarget, StreamDelta
from app.retrieval.context_packer import ExposedUnit, pack_scoped_context
from app.storage.registry import WorkspaceManager
from tests.conftest import make_sample_pdf, make_sample_pptx


def _make_exposed_unit(anchor: str, doc_id: str, page_no: int, bbox: list[float] | None) -> ExposedUnit:
    return ExposedUnit(
        scoped_anchor=anchor,
        unit_id=f"u_{doc_id}_{page_no}",
        document_id=doc_id,
        document_name="架构方案.pdf",
        file_ext=".pdf",
        page_no=page_no,
        heading_path="2.3 高可用设计",
        bbox=bbox,
        content="核心网关集群需满足全年 SLA >= 99.95%，RTO <= 30 秒。",
    )


class TestCitationVerifier:
    def test_strips_fabricated_anchors_and_renumbers_valid_anchors_with_bbox(self):
        exposed = {
            "S1-P1-B1": _make_exposed_unit("S1-P1-B1", "doc_1", 1, [0.1, 0.2, 0.8, 0.3]),
            "S1-P2-B1": _make_exposed_unit("S1-P2-B1", "doc_1", 2, [0.1, 0.4, 0.9, 0.5]),
        }
        raw = (
            "系统全年 SLA 目标为 99.95% [S1-P2-B1]，"
            "这是伪造数据 [S99-P99] 以及另一个不存在块 [S1-P9-B8]，"
            "双活部署可消除单点故障 [S1-P1-B1, S99-P88]，"
            "普通 Markdown [链接](https://example.com) 保持不变，再次引用 [S1-P2-B1]。"
        )

        res = verify_citations_text(raw, exposed)

        assert "[S99-P99]" not in res.cleaned_text
        assert "[S1-P9-B8]" not in res.cleaned_text
        assert "[S99-P88]" not in res.cleaned_text
        assert "99.95% [1]" in res.cleaned_text
        assert "单点故障 [2]" in res.cleaned_text
        assert "再次引用 [1]" in res.cleaned_text
        assert "[链接](https://example.com)" in res.cleaned_text

        assert set(res.stripped_anchors) == {"S99-P99", "S1-P9-B8", "S99-P88"}
        assert len(res.citations) == 2
        assert res.citations[0]["index"] == 1
        assert res.citations[0]["anchor_code"] == "S1-P2-B1"
        assert res.citations[0]["page_no"] == 2
        assert res.citations[0]["bbox"] == [0.1, 0.4, 0.9, 0.5]
        assert res.citations[1]["index"] == 2
        assert res.citations[1]["anchor_code"] == "S1-P1-B1"
        assert res.citations[1]["bbox"] == [0.1, 0.2, 0.8, 0.3]

    def test_streaming_rewriter_handles_split_anchor_tokens(self):
        exposed = {
            "S1-P4-B2": _make_exposed_unit("S1-P4-B2", "doc_1", 4, [0.12, 0.25, 0.88, 0.38]),
        }
        rewriter = StreamingCitationRewriter(exposed)
        chunks = ["SLA 为 99.95% ", "[", "S1", "-P4", "-B2", "]", "，伪造 ", "[", "S99", "-P99", "]", "。"]
        streamed = "".join(rewriter.feed(c) for c in chunks) + rewriter.flush()

        assert streamed == "SLA 为 99.95% [1]，伪造 。"
        assert rewriter.stripped_anchors == ["S99-P99"]
        assert len(rewriter.citations) == 1
        assert rewriter.citations[0]["bbox"] == [0.12, 0.25, 0.88, 0.38]


class TestScopeIsolationAndGroundedAgent:
    @pytest.mark.asyncio
    async def test_unscoped_documents_never_leak_into_tools_or_context(self, tmp_workspace: Path):
        store = MemorySecretStore()
        ws = WorkspaceManager(tmp_workspace, store)
        card, nb_root, db = ws.create_notebook(title="ScopeIsolationTest")

        # Put two distinct docs in sources/
        pdf_path = make_sample_pdf(nb_root / "sources" / "allowed.pdf")
        pptx_path = make_sample_pptx(nb_root / "sources" / "forbidden.pptx")

        doc_allowed = db.upsert_document_placeholder(
            doc_id=generate_id("doc"),
            rel_path="sources/allowed.pdf",
            zone="sources",
            name="allowed.pdf",
            file_ext=".pdf",
            sha256="s1",
            size_bytes=pdf_path.stat().st_size,
            mtime_ns=pdf_path.stat().st_mtime_ns,
            selected_in_scope=1,
        )
        doc_forbidden = db.upsert_document_placeholder(
            doc_id=generate_id("doc"),
            rel_path="sources/forbidden.pptx",
            zone="sources",
            name="forbidden.pptx",
            file_ext=".pptx",
            sha256="s2",
            size_bytes=pptx_path.stat().st_size,
            mtime_ns=pptx_path.stat().st_mtime_ns,
            selected_in_scope=0,
        )

        index_single_document(
            db=db,
            notebook_id=card["id"],
            notebook_root=nb_root,
            document_id=doc_allowed["id"],
            rel_path="sources/allowed.pdf",
        )
        index_single_document(
            db=db,
            notebook_id=card["id"],
            notebook_root=nb_root,
            document_id=doc_forbidden["id"],
            rel_path="sources/forbidden.pptx",
        )

        # Restrict scope ONLY to doc_allowed
        deps = GroundedDeps(
            notebook_id=card["id"],
            scoped_source_ids=[doc_allowed["id"]],
            db=db,
        )

        # 1. Read-only tool functions MUST NEVER return doc_forbidden
        listed = tool_list_scoped_sources(deps)
        assert [d["id"] for d in listed] == [doc_allowed["id"]]

        assert tool_get_doc_tree(deps, doc_forbidden["id"]) == []
        assert len(tool_get_doc_tree(deps, doc_allowed["id"])) >= 1

        assert tool_read_source_pages(deps, doc_forbidden["id"], 1, 2) == []
        assert len(tool_read_source_pages(deps, doc_allowed["id"], 1, 1)) >= 1

        # Searching for unique keyword from forbidden.pptx ("凭据管理器") must return empty
        assert tool_search_scoped_chunks(deps, "凭据管理器") == []
        assert len(tool_search_scoped_chunks(deps, "99.95%")) >= 1

        # 2. Context packer must exclude forbidden doc completely
        packed = pack_scoped_context(
            db=db,
            scoped_source_ids=[doc_allowed["id"]],
            query="SLA",
        )
        assert "forbidden.pptx" not in packed.context_text
        assert "Windows 凭据管理器" not in packed.context_text
        assert "99.95%" in packed.context_text
        assert all(u.document_id == doc_allowed["id"] for u in packed.exposed_anchors.values())

        # 3. Verify PydanticAI Agent constructs and runs cleanly with TestModel
        agent = build_pydantic_grounded_agent(TestModel(call_tools=["list_scoped_sources"]))
        run_res = await agent.run("列出当前已勾选来源", deps=deps)
        assert isinstance(run_res.output, str) and len(run_res.output) > 0

    @pytest.mark.asyncio
    async def test_grounded_chat_stream_with_mock_llm_reasoning_citations_and_refusal(
        self, tmp_workspace: Path
    ):
        store = MemorySecretStore()
        ws = WorkspaceManager(tmp_workspace, store)
        ws.set_provider_secret("deepseek", "sk-test-key-1234")
        gw = ProviderGateway(ws)
        card, nb_root, db = ws.create_notebook(title="GroundedStreamTest")

        pdf_path = make_sample_pdf(nb_root / "sources" / "arch.pdf")
        doc = db.upsert_document_placeholder(
            doc_id=generate_id("doc"),
            rel_path="sources/arch.pdf",
            zone="sources",
            name="arch.pdf",
            file_ext=".pdf",
            sha256="s1",
            size_bytes=pdf_path.stat().st_size,
            mtime_ns=pdf_path.stat().st_mtime_ns,
            selected_in_scope=1,
        )
        index_single_document(
            db=db,
            notebook_id=card["id"],
            notebook_root=nb_root,
            document_id=doc["id"],
            rel_path="sources/arch.pdf",
        )
        sess = db.create_session(generate_id("sess"), title="测试会话")

        # Scenario A: Valid citation + fabricated citation + reasoning stream + strict_verify
        async def mock_stream_valid(
            target: ResolvedModelTarget, messages: list[dict[str, str]]
        ) -> AsyncIterator[StreamDelta]:
            yield StreamDelta(kind="reasoning", text="核对第 1 页 SLA 指标...")
            yield StreamDelta(kind="token", text="根据文档，核心网关 SLA 为 99.95% ")
            yield StreamDelta(kind="token", text="[S1-P1-B1]，不存在来源 [S99-P99]。")
            yield StreamDelta(kind="usage", prompt_tokens=320, completion_tokens=45)

        events_a: list[tuple[str, dict[str, Any]]] = []
        async for ev, payload in run_grounded_chat_stream(
            db=db,
            gateway=gw,
            notebook_id=card["id"],
            session_id=sess["id"],
            message_id=generate_id("msg"),
            query="核心网关 SLA 是多少？",
            scoped_source_ids=[doc["id"]],
            strict_verify=True,
            stream_override=mock_stream_valid,
        ):
            events_a.append((ev, payload))

        ev_names = [e[0] for e in events_a]
        assert "meta" in ev_names
        assert "reasoning" in ev_names
        assert "token" in ev_names
        assert "citations" in ev_names
        assert "critic" in ev_names
        assert ev_names[-1] == "done"

        combined_text = "".join(p["delta"] for e, p in events_a if e == "token")
        assert "[1]" in combined_text
        assert "[S99-P99]" not in combined_text

        cit_payload = next(p for e, p in events_a if e == "citations")
        assert len(cit_payload["items"]) == 1
        assert cit_payload["items"][0]["document_id"] == doc["id"]
        assert cit_payload["items"][0]["page_no"] == 1
        assert cit_payload["items"][0]["anchor_code"] == "S1-P1"

        # Scenario B: Empty scope triggers deterministic refusal without calling LLM
        events_b: list[tuple[str, dict[str, Any]]] = []
        async for ev, payload in run_grounded_chat_stream(
            db=db,
            gateway=gw,
            notebook_id=card["id"],
            session_id=sess["id"],
            message_id=generate_id("msg"),
            query="量子计算机的发明年份是什么？",
            scoped_source_ids=[],
        ):
            events_b.append((ev, payload))

        refusal_text = "".join(p["delta"] for e, p in events_b if e == "token")
        assert "未勾选任何有效来源" in refusal_text
        assert next(p for e, p in events_b if e == "citations")["items"] == []

        # Scenario C: Out-of-scope question where LLM obeys refusal invariant
        async def mock_stream_refusal(
            target: ResolvedModelTarget, messages: list[dict[str, str]]
        ) -> AsyncIterator[StreamDelta]:
            assert "当前勾选的来源文件中未提及相关内容" in messages[0]["content"]
            yield StreamDelta(
                kind="token",
                text="当前勾选的来源文件中未提及相关内容。已查阅文档：《arch.pdf》，未包含量子计算相关信息。",
            )
            yield StreamDelta(kind="usage", prompt_tokens=200, completion_tokens=30)

        events_c: list[tuple[str, dict[str, Any]]] = []
        async for ev, payload in run_grounded_chat_stream(
            db=db,
            gateway=gw,
            notebook_id=card["id"],
            session_id=sess["id"],
            message_id=generate_id("msg"),
            query="量子计算机的发明年份是什么？",
            scoped_source_ids=[doc["id"]],
            stream_override=mock_stream_refusal,
        ):
            events_c.append((ev, payload))

        out_c = "".join(p["delta"] for e, p in events_c if e == "token")
        assert "当前勾选的来源文件中未提及相关内容" in out_c
        assert next(p for e, p in events_c if e == "citations")["items"] == []

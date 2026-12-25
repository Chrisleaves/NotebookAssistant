"""Strict Critic verification loop (rag-critic style): claim decomposition, entailment check, and revision."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Literal

from pydantic import BaseModel, Field

from app.agent.citation_verifier import verify_citations_text
from app.providers.gateway import ProviderGateway, ResolvedModelTarget
from app.retrieval.context_packer import ExposedUnit

_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*(\{.*?\})\s*```", re.DOTALL)
_CIT_INDEX_RE = re.compile(r"\[(\d+)\]")
_SENTENCE_SPLIT_RE = re.compile(r"(?:(?<=[。！？!?\n])|(?<=\.)(?=\s|$|[\u4e00-\u9fff]))\s*")
_NUMBER_RE = re.compile(r"\d+(?:\.\d+)?%?")
_ILLUSTRATIVE_PREFIX_RE = re.compile(
    r"^(?:[-*•]\s*)?(?:\*\*|__)?(?:示例推演|举例说明|通俗类比|基于上述(?:原文)?(?:规则|原理|公式)的?(?:示例|推演|例子|类比))"
)

CRITIC_SYSTEM_PROMPT = """你是极严谨且懂教学推理边界的低幻觉核查审计员（借鉴 rag-critic 思路）。
请对“待核查回答初稿”逐条拆解断言，并严格对照“可用原文证据”进行核验。

输出必须是合法 JSON 对象，字段结构如下：
{
  "claims": [
    {
      "claim": "拆解后的单条断言",
      "verdict": "SUPPORTED | PARTIAL | UNSUPPORTED",
      "evidence_anchors": ["S1-P1"],
      "reason": "简短核查理由"
    }
  ],
  "revised_answer": "若存在 UNSUPPORTED 或夸大的 PARTIAL 断言，请给出删除无依据事实断言、仅保留合法部分的修订版回答（保留原文页级锚点 [S1-P1]）；若全部 SUPPORTED，可设为 null。"
}

核查铁律：
1. 【严格拦截真幻觉】任何声称来自文档的数字、百分比、日期、结论、专有名词若在提供的原文证据中找不到直接对应依据，或被错误挂上了无关页码锚点，必须判定为 UNSUPPORTED；
2. 【合理放行依规推演示例】若回答中某段已明确标注为“示例推演 / 举例说明 / 通俗类比”，且未冒充原文事实（未挂虚假原文锚点），其推导步骤严格符合原文给出的公式、定义或规则且逻辑自洽，则应判定为 SUPPORTED（并关联所依据规则的 evidence_anchors）；仅当该示例违背原文规则、计算错误或偷渡未经声明的外部事实时，才判为 UNSUPPORTED；
3. 【锚点合法性】revised_answer 严禁编造新的锚点编号，只能引用提供的合法 [S*-*] / [N*-*] 锚点；
4. 【全无依据兜底】如果全部核心断言均无依据，revised_answer 必须改写为“当前勾选的来源文件中未提及相关内容。”；
5. 只输出合法 JSON，不要附加 Markdown 以外的说明。"""


class ClaimAudit(BaseModel):
    claim: str
    verdict: Literal["SUPPORTED", "PARTIAL", "UNSUPPORTED"]
    evidence_anchors: list[str] = Field(default_factory=list)
    reason: str = ""


class CriticAuditOutput(BaseModel):
    claims: list[ClaimAudit] = Field(default_factory=list)
    revised_answer: str | None = None


CriticOverrideFn = Callable[
    [str, str, dict[str, ExposedUnit]],
    Awaitable[CriticAuditOutput | dict[str, Any]],
]


@dataclass
class CriticExecutionResult:
    final_content: str
    citations: list[dict[str, Any]]
    report: dict[str, Any]
    claims_audit: list[dict[str, Any]] = field(default_factory=list)
    prompt_tokens: int = 0
    completion_tokens: int = 0
    provider_id: str | None = None
    model_id: str | None = None


def _extract_json_dict(raw: str) -> dict[str, Any] | None:
    text = raw.strip()
    if not text:
        return None
    fenced = _JSON_FENCE_RE.search(text)
    if fenced:
        text = fenced.group(1)
    else:
        first = text.find("{")
        last = text.rfind("}")
        if first != -1 and last > first:
            text = text[first : last + 1]
    try:
        obj = json.loads(text)
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


def _restore_anchor_codes_from_numbered(
    text: str,
    citations: list[dict[str, Any]],
) -> str:
    """Convert numbered citations [1] back to canonical [S1-P1-B1] before re-verification."""
    idx_to_anchor = {int(c["index"]): str(c["anchor_code"]) for c in citations}

    def _repl(match: re.Match[str]) -> str:
        idx = int(match.group(1))
        anchor = idx_to_anchor.get(idx)
        return f"[{anchor}]" if anchor else match.group(0)

    return _CIT_INDEX_RE.sub(_repl, text)


def _format_evidence_for_critic(
    exposed_anchors: dict[str, ExposedUnit],
    citations: list[dict[str, Any]],
    max_units: int = 40,
) -> str:
    """Prioritize cited units first, then include additional exposed units up to max_units."""
    cited_set: set[str] = set()
    ordered: list[ExposedUnit] = []
    seen: set[str] = set()
    for c in citations:
        ac = str(c.get("anchor_code") or "")
        u = exposed_anchors.get(ac)
        if u is not None and ac not in seen:
            seen.add(ac)
            cited_set.add(ac)
            ordered.append(u)
    for ac, u in exposed_anchors.items():
        if len(ordered) >= max_units:
            break
        if ac not in seen:
            seen.add(ac)
            ordered.append(u)

    max_total_chars = 60_000
    used_chars = 0
    blocks: list[str] = []
    for u in ordered:
        per_unit_cap = 3600 if u.scoped_anchor in cited_set else 1500
        remaining = max_total_chars - used_chars
        if remaining <= 200 and blocks:
            break
        snippet = u.content[: min(per_unit_cap, remaining)]
        block = f"[{u.scoped_anchor}] ({u.document_name} P{u.page_no})\n{snippet}"
        blocks.append(block)
        used_chars += len(block)
    return "\n\n".join(blocks)


def _split_atomic_sentences(text: str) -> list[str]:
    pieces: list[str] = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith("#"):
            continue
        for sent in _SENTENCE_SPLIT_RE.split(stripped):
            s = sent.strip()
            if len(s) >= 4:
                pieces.append(s)
    return pieces


def _local_claim_audit(
    *,
    draft_text: str,
    citations: list[dict[str, Any]],
    exposed_anchors: dict[str, ExposedUnit],
    stripped_anchors: list[str],
) -> CriticAuditOutput:
    """Deterministic local claim-entailment fallback preserving Markdown headings & tables."""
    cit_by_idx = {int(c["index"]): c for c in citations}
    all_evidence_text = " ".join(u.content.lower() for u in exposed_anchors.values())

    claims: list[ClaimAudit] = []
    kept_lines: list[str] = []
    any_unsupported = False
    in_code_fence = False

    for raw_line in draft_text.splitlines():
        stripped = raw_line.strip()
        if stripped.startswith("```"):
            in_code_fence = not in_code_fence
            kept_lines.append(raw_line)
            continue
        if (
            in_code_fence
            or not stripped
            or stripped.startswith("#")
            or stripped.startswith("|")
            or stripped in ("---", "***", "___")
        ):
            kept_lines.append(raw_line)
            continue

        line_kept_sents: list[str] = []
        for sent in _SENTENCE_SPLIT_RE.split(stripped):
            s = sent.strip()
            if len(s) < 4:
                if s:
                    line_kept_sents.append(s)
                continue

            found_indices = [int(m) for m in _CIT_INDEX_RE.findall(s)]
            valid_anchors: list[str] = []
            cited_evidence_parts: list[str] = []
            for idx in found_indices:
                c = cit_by_idx.get(idx)
                if c:
                    ac = str(c["anchor_code"])
                    valid_anchors.append(ac)
                    unit = exposed_anchors.get(ac)
                    if unit is not None:
                        cited_evidence_parts.append(unit.content.lower())

            sent_no_tags = _CIT_INDEX_RE.sub("", s).strip()
            nums = _NUMBER_RE.findall(sent_no_tags)

            if valid_anchors:
                cited_blob = " ".join(cited_evidence_parts)
                missing_nums = [
                    n for n in nums if n not in cited_blob and n not in all_evidence_text
                ]
                if missing_nums:
                    any_unsupported = True
                    claims.append(
                        ClaimAudit(
                            claim=sent_no_tags,
                            verdict="UNSUPPORTED",
                            evidence_anchors=valid_anchors,
                            reason=f"数值 {', '.join(missing_nums)} 未出现在引用原文中",
                        )
                    )
                else:
                    claims.append(
                        ClaimAudit(
                            claim=sent_no_tags,
                            verdict="SUPPORTED",
                            evidence_anchors=valid_anchors,
                            reason="具备有效溯源锚点且数值与原文一致",
                        )
                    )
                    line_kept_sents.append(s)
            else:
                if bool(citations) and _ILLUSTRATIVE_PREFIX_RE.match(sent_no_tags):
                    grounded_anchors = [
                        str(c["anchor_code"])
                        for c in citations[:2]
                        if c.get("anchor_code")
                    ]
                    claims.append(
                        ClaimAudit(
                            claim=sent_no_tags,
                            verdict="SUPPORTED",
                            evidence_anchors=grounded_anchors,
                            reason="已显式标注为基于来源规则的示例推演，未冒充原文事实",
                        )
                    )
                    line_kept_sents.append(s)
                    continue

                missing_nums = [n for n in nums if n not in all_evidence_text]
                cleaned_lower = re.sub(r"[\s，。；：、！？,.!?:;()（）]+", "", sent_no_tags.lower())
                has_overlap = False
                if len(cleaned_lower) >= 4:
                    for i in range(0, len(cleaned_lower) - 3, 2):
                        if cleaned_lower[i : i + 4] in all_evidence_text:
                            has_overlap = True
                            break
                if missing_nums or not has_overlap:
                    any_unsupported = True
                    claims.append(
                        ClaimAudit(
                            claim=sent_no_tags,
                            verdict="UNSUPPORTED",
                            evidence_anchors=[],
                            reason="缺乏原文引用锚点且未在来源证据中找到直接支撑",
                        )
                    )
                else:
                    claims.append(
                        ClaimAudit(
                            claim=sent_no_tags,
                            verdict="PARTIAL",
                            evidence_anchors=[],
                            reason="正文片段与原文相近但未显式标注引用锚点",
                        )
                    )
                    line_kept_sents.append(s)

        if line_kept_sents:
            kept_lines.append("".join(line_kept_sents))

    if not claims:
        return CriticAuditOutput(claims=[], revised_answer=None)

    revised_answer: str | None = None
    if any_unsupported:
        has_supported_prose = any(c.verdict != "UNSUPPORTED" for c in claims)
        if has_supported_prose:
            revised_answer = "\n".join(kept_lines).strip()
        else:
            revised_answer = "当前勾选的来源文件中未提及相关内容。"

    return CriticAuditOutput(claims=claims, revised_answer=revised_answer)


async def run_critic_verification(
    *,
    query: str,
    draft_text: str,
    citations: list[dict[str, Any]],
    exposed_anchors: dict[str, ExposedUnit],
    stripped_anchors: list[str] | None = None,
    gateway: ProviderGateway | None = None,
    use_llm: bool = True,
    critic_override: CriticOverrideFn | None = None,
) -> CriticExecutionResult:
    """Execute strict rag-critic verification loop: decompose -> verify -> revise unsupported claims."""
    stripped = list(stripped_anchors or [])
    is_refusal = (
        "未提及相关内容" in draft_text
        or "未勾选任何有效来源" in draft_text
    )
    if is_refusal:
        return CriticExecutionResult(
            final_content=draft_text,
            citations=citations,
            report={
                "passed": True,
                "grounding_score": 1.0,
                "revised": False,
                "removed_claims": [],
            },
        )

    canonical_draft = _restore_anchor_codes_from_numbered(draft_text, citations)
    audit_output: CriticAuditOutput | None = None
    prompt_tokens = 0
    completion_tokens = 0
    provider_id: str | None = None
    model_id: str | None = None

    if critic_override is not None:
        raw_out = await critic_override(query, canonical_draft, exposed_anchors)
        if isinstance(raw_out, CriticAuditOutput):
            audit_output = raw_out
        elif isinstance(raw_out, dict):
            audit_output = CriticAuditOutput.model_validate(raw_out)
        provider_id = "critic_override"
        model_id = "critic_override"
    elif use_llm and gateway is not None:
        try:
            target: ResolvedModelTarget = gateway.resolve_slot_with_fallback(
                primary="reasoning",
                fallback="chat",
            )
            provider_id = target.provider_id
            model_id = target.model
            evidence_block = _format_evidence_for_critic(exposed_anchors, citations)
            user_prompt = (
                f"=== 用户问题 ===\n{query}\n\n"
                f"=== 可用原文证据（唯一事实来源） ===\n{evidence_block}\n\n"
                f"=== 待核查回答初稿 ===\n{canonical_draft}\n\n"
                "请逐条拆解断言、标注 SUPPORTED/PARTIAL/UNSUPPORTED，"
                "并在存在无依据断言时输出修订后的 revised_answer（JSON 格式）。"
            )
            comp = await gateway.complete_chat(
                target=target,
                messages=[
                    {"role": "system", "content": CRITIC_SYSTEM_PROMPT},
                    {"role": "user", "content": user_prompt},
                ],
                temperature=0.0,
                json_mode=True,
                timeout=90.0,
            )
            prompt_tokens = comp.prompt_tokens
            completion_tokens = comp.completion_tokens
            parsed = _extract_json_dict(comp.content)
            if parsed is not None:
                audit_output = CriticAuditOutput.model_validate(parsed)
        except Exception:
            audit_output = None

    if audit_output is None:
        audit_output = _local_claim_audit(
            draft_text=draft_text,
            citations=citations,
            exposed_anchors=exposed_anchors,
            stripped_anchors=stripped,
        )

    total_claims = len(audit_output.claims)
    supported_count = sum(1 for c in audit_output.claims if c.verdict == "SUPPORTED")
    unsupported_claims = [c for c in audit_output.claims if c.verdict == "UNSUPPORTED"]

    if total_claims > 0:
        grounding_score = round(supported_count / total_claims, 2)
    else:
        grounding_score = (
            round(len(citations) / max(1, len(citations) + len(stripped)), 2)
            if citations
            else 0.0
        )

    removed_claims: list[str] = [c.claim for c in unsupported_claims if c.claim.strip()]
    for bad_anchor in stripped:
        removed_claims.append(f"剔除无效锚点: {bad_anchor}")

    final_content = draft_text
    final_citations = list(citations)
    revised = len(stripped) > 0

    if unsupported_claims or (
        audit_output.revised_answer
        and audit_output.revised_answer.strip()
        and audit_output.revised_answer.strip() != canonical_draft.strip()
        and audit_output.revised_answer.strip() != draft_text.strip()
    ):
        candidate_revised = (audit_output.revised_answer or "").strip()
        if not candidate_revised and unsupported_claims:
            # Remove unsupported sentences deterministically from draft
            kept = [
                c.claim
                for c in audit_output.claims
                if c.verdict != "UNSUPPORTED" and c.claim.strip()
            ]
            candidate_revised = (
                "\n".join(kept) if kept else "当前勾选的来源文件中未提及相关内容。"
            )
        if candidate_revised:
            restored = _restore_anchor_codes_from_numbered(candidate_revised, citations)
            re_verified = verify_citations_text(restored, exposed_anchors)
            final_content = re_verified.cleaned_text
            final_citations = re_verified.citations
            revised = True

    passed = (
        len(unsupported_claims) == 0
        and len(stripped) == 0
        and (len(final_citations) > 0 or "未提及相关内容" in final_content)
        and grounding_score >= 0.8
    )

    report = {
        "passed": bool(passed),
        "grounding_score": float(grounding_score),
        "revised": bool(revised),
        "removed_claims": removed_claims,
    }

    return CriticExecutionResult(
        final_content=final_content,
        citations=final_citations,
        report=report,
        claims_audit=[c.model_dump() for c in audit_output.claims],
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        provider_id=provider_id,
        model_id=model_id,
    )

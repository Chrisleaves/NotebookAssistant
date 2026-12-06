"""Streaming & batch citation verifier: strips fabricated anchors and renumbers valid citations [1][2]."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from app.retrieval.context_packer import ExposedUnit

_ANCHOR_TOKEN_RE = re.compile(r"^S\d+-[A-Za-z0-9-]+$")
_BRACKET_ANCHOR_GROUP_RE = re.compile(
    r"^\[\s*(S\d+-[A-Za-z0-9-]+(?:\s*[,，;；]\s*S\d+-[A-Za-z0-9-]+)*)\s*\]$"
)
_SPLIT_ANCHORS_RE = re.compile(r"\s*[,，;；]\s*")


@dataclass
class VerificationResult:
    cleaned_text: str
    citations: list[dict[str, Any]] = field(default_factory=list)
    stripped_anchors: list[str] = field(default_factory=list)


def build_citation_object(index: int, unit: ExposedUnit) -> dict[str, Any]:
    """Construct a contract-compliant CitationObject (01-API-CONTRACT.md §3.4)."""
    flat_excerpt = " ".join(unit.content.split())
    if len(flat_excerpt) > 220:
        flat_excerpt = flat_excerpt[:220] + "..."
    return {
        "index": index,
        "anchor_code": unit.scoped_anchor,
        "unit_id": unit.unit_id,
        "document_id": unit.document_id,
        "document_name": unit.document_name,
        "file_ext": unit.file_ext,
        "page_no": unit.page_no,
        "heading_path": unit.heading_path,
        "bbox": unit.bbox,
        "excerpt": flat_excerpt,
    }


class StreamingCitationRewriter:
    """Stateful streaming rewriter that validates [S*-*] tags against exposed_anchors in real time.

    - Valid anchors in exposed_anchors are assigned sequential 1-based indices [1], [2], ...
    - Fabricated anchors (not in exposed_anchors, e.g. [S99-P99]) are 100% stripped and logged.
    - Non-anchor Markdown brackets (e.g. [link](url) or [注]) pass through untouched.
    """

    MAX_BRACKET_BUFFER = 64

    def __init__(self, exposed_anchors: dict[str, ExposedUnit]) -> None:
        self._exposed = exposed_anchors
        self._anchor_to_index: dict[str, int] = {}
        self._citations: list[dict[str, Any]] = []
        self._stripped: list[str] = []
        self._buffer = ""
        self._in_bracket = False
        self._accumulated_output: list[str] = []

    @property
    def citations(self) -> list[dict[str, Any]]:
        return list(self._citations)

    @property
    def stripped_anchors(self) -> list[str]:
        return list(self._stripped)

    @property
    def full_cleaned_text(self) -> str:
        return "".join(self._accumulated_output)

    def _register_anchor(self, anchor_code: str) -> int | None:
        unit = self._exposed.get(anchor_code)
        if unit is None:
            self._stripped.append(anchor_code)
            return None
        existing_idx = self._anchor_to_index.get(anchor_code)
        if existing_idx is not None:
            return existing_idx
        new_idx = len(self._citations) + 1
        self._anchor_to_index[anchor_code] = new_idx
        self._citations.append(build_citation_object(new_idx, unit))
        return new_idx

    def _rewrite_bracket_expr(self, expr: str) -> str:
        match = _BRACKET_ANCHOR_GROUP_RE.match(expr)
        if not match:
            return expr
        raw_anchors = _SPLIT_ANCHORS_RE.split(match.group(1).strip())
        out_tags: list[str] = []
        seen_in_group: set[int] = set()
        for raw_a in raw_anchors:
            a = raw_a.strip()
            if not _ANCHOR_TOKEN_RE.match(a):
                continue
            idx = self._register_anchor(a)
            if idx is not None and idx not in seen_in_group:
                seen_in_group.add(idx)
                out_tags.append(f"[{idx}]")
        return "".join(out_tags)

    def feed(self, delta: str) -> str:
        """Process an incoming text chunk and return safe rewritten text ready to stream."""
        if not delta:
            return ""

        out: list[str] = []
        for ch in delta:
            if not self._in_bracket:
                if ch == "[":
                    self._in_bracket = True
                    self._buffer = "["
                else:
                    out.append(ch)
            else:
                if ch == "[":
                    # Previous '[' was not a closed anchor; flush it and start a new bracket
                    out.append(self._buffer)
                    self._buffer = "["
                elif ch == "]":
                    expr = self._buffer + "]"
                    self._buffer = ""
                    self._in_bracket = False
                    out.append(self._rewrite_bracket_expr(expr))
                elif ch in ("\n", "\r") or len(self._buffer) >= self.MAX_BRACKET_BUFFER:
                    out.append(self._buffer + ch)
                    self._buffer = ""
                    self._in_bracket = False
                else:
                    self._buffer += ch

        chunk_out = "".join(out)
        if chunk_out:
            self._accumulated_output.append(chunk_out)
        return chunk_out

    def flush(self) -> str:
        """Flush any residual buffered characters at stream end."""
        if not self._buffer:
            return ""
        rest = self._buffer
        self._buffer = ""
        self._in_bracket = False
        self._accumulated_output.append(rest)
        return rest


def verify_citations_text(
    raw_text: str,
    exposed_anchors: dict[str, ExposedUnit],
) -> VerificationResult:
    """Verify and rewrite a complete response string in batch mode."""
    rewriter = StreamingCitationRewriter(exposed_anchors)
    part1 = rewriter.feed(raw_text)
    part2 = rewriter.flush()
    return VerificationResult(
        cleaned_text=part1 + part2,
        citations=rewriter.citations,
        stripped_anchors=rewriter.stripped_anchors,
    )

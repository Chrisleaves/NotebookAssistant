"""Streaming & batch citation verifier: strips fabricated anchors, deduplicates by (doc, page), and collapses repeats."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from app.retrieval.context_packer import ExposedUnit

_ANCHOR_TOKEN_RE = re.compile(r"^S\d+-[A-Za-z0-9-]+$")
_BASE_PAGE_ANCHOR_RE = re.compile(r"^(S\d+-(?:P|SL)\d+)(?:-[A-Za-z0-9-]+)+$")
_BRACKET_ANCHOR_GROUP_RE = re.compile(
    r"^\[\s*(S\d+-[A-Za-z0-9-]+(?:\s*[,，;；]\s*S\d+-[A-Za-z0-9-]+)*)\s*\]$"
)
_SPLIT_ANCHORS_RE = re.compile(r"\s*[,，;；]\s*")


@dataclass
class VerificationResult:
    cleaned_text: str
    citations: list[dict[str, Any]] = field(default_factory=list)
    stripped_anchors: list[str] = field(default_factory=list)


def resolve_exposed_anchor(
    anchor_code: str,
    exposed_anchors: dict[str, ExposedUnit],
) -> ExposedUnit | None:
    """Resolve an anchor strictly against exposed_anchors, mapping sub-block tags to their exposed page anchor."""
    unit = exposed_anchors.get(anchor_code)
    if unit is not None:
        return unit
    # If the model appended a block suffix (e.g. S1-P45-B3) for an exposed page S1-P45, normalize to page anchor.
    # Fabricated unexposed pages (e.g. S1-P99-B1) still fail because S1-P99 is not in exposed_anchors.
    m = _BASE_PAGE_ANCHOR_RE.match(anchor_code)
    if m:
        return exposed_anchors.get(m.group(1))
    return None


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
    """Stateful streaming rewriter validating [S*-*] tags against exposed_anchors in real time.

    - Deduplicates by `(document_id, page_no)`: all anchors pointing to the same page share ONE `[n]` index.
    - Collapses adjacent repeated citation tags (e.g. `[2][2]` or `[2] [2]` -> `[2]`).
    - Fabricated anchors (not in exposed_anchors, e.g. `[S99-P99]`) are 100% stripped and logged.
    - Non-anchor Markdown brackets (e.g. `[link](url)` or `[注]`) pass through untouched.
    """

    MAX_BRACKET_BUFFER = 64

    def __init__(self, exposed_anchors: dict[str, ExposedUnit]) -> None:
        self._exposed = exposed_anchors
        self._page_key_to_index: dict[tuple[str, int], int] = {}
        self._citations: list[dict[str, Any]] = []
        self._stripped: list[str] = []
        self._buffer = ""
        self._in_bracket = False
        self._recent_adjacent_indices: set[int] = set()
        self._pending_sep = ""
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
        unit = resolve_exposed_anchor(anchor_code, self._exposed)
        if unit is None:
            self._stripped.append(anchor_code)
            return None
        page_key = (unit.document_id, int(unit.page_no))
        existing_idx = self._page_key_to_index.get(page_key)
        if existing_idx is not None:
            return existing_idx
        new_idx = len(self._citations) + 1
        self._page_key_to_index[page_key] = new_idx
        self._citations.append(build_citation_object(new_idx, unit))
        return new_idx

    def _rewrite_bracket_expr(self, expr: str) -> tuple[bool, str]:
        """Return (is_anchor_expr, replacement_text)."""
        match = _BRACKET_ANCHOR_GROUP_RE.match(expr)
        if not match:
            return False, expr
        raw_anchors = _SPLIT_ANCHORS_RE.split(match.group(1).strip())
        out_tags: list[str] = []
        seen_in_group: set[int] = set()
        for raw_a in raw_anchors:
            a = raw_a.strip()
            if not _ANCHOR_TOKEN_RE.match(a):
                continue
            idx = self._register_anchor(a)
            if idx is None or idx in seen_in_group or idx in self._recent_adjacent_indices:
                continue
            seen_in_group.add(idx)
            out_tags.append(f"[{idx}]")
        self._recent_adjacent_indices.update(seen_in_group)
        return True, "".join(out_tags)

    def feed(self, delta: str) -> str:
        """Process an incoming text chunk and return safe rewritten text ready to stream."""
        if not delta:
            return ""

        if not self._in_bracket and "[" not in delta:
            if self._recent_adjacent_indices and not delta.strip(" \t"):
                self._pending_sep += delta
                return ""
            if self._pending_sep:
                chunk_out = self._pending_sep + delta
                self._pending_sep = ""
            else:
                chunk_out = delta
            self._recent_adjacent_indices.clear()
            self._accumulated_output.append(chunk_out)
            return chunk_out

        out: list[str] = []
        for ch in delta:
            if not self._in_bracket:
                if ch == "[":
                    self._in_bracket = True
                    self._buffer = "["
                elif self._recent_adjacent_indices and ch in (" ", "\t"):
                    # Hold lightweight horizontal whitespace right after a citation so `[2] [2]` collapses cleanly
                    self._pending_sep += ch
                else:
                    if self._pending_sep:
                        out.append(self._pending_sep)
                        self._pending_sep = ""
                    self._recent_adjacent_indices.clear()
                    out.append(ch)
            else:
                if ch == "[":
                    # Previous '[' was not a closed anchor; flush pending sep + previous buffer
                    if self._pending_sep:
                        out.append(self._pending_sep)
                        self._pending_sep = ""
                    self._recent_adjacent_indices.clear()
                    out.append(self._buffer)
                    self._buffer = "["
                elif ch == "]":
                    expr = self._buffer + "]"
                    self._buffer = ""
                    self._in_bracket = False
                    is_anchor, rewritten = self._rewrite_bracket_expr(expr)
                    if is_anchor:
                        if rewritten:
                            if self._pending_sep:
                                out.append(self._pending_sep)
                                self._pending_sep = ""
                            out.append(rewritten)
                        else:
                            # Duplicate or stripped adjacent anchor -> drop redundant separator space
                            self._pending_sep = ""
                    else:
                        if self._pending_sep:
                            out.append(self._pending_sep)
                            self._pending_sep = ""
                        self._recent_adjacent_indices.clear()
                        out.append(rewritten)
                elif ch in ("\n", "\r") or len(self._buffer) >= self.MAX_BRACKET_BUFFER:
                    if self._pending_sep:
                        out.append(self._pending_sep)
                        self._pending_sep = ""
                    self._recent_adjacent_indices.clear()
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
        parts: list[str] = []
        if self._pending_sep:
            parts.append(self._pending_sep)
            self._pending_sep = ""
        if self._buffer:
            parts.append(self._buffer)
            self._buffer = ""
            self._in_bracket = False
        rest = "".join(parts)
        if rest:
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

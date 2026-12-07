"""Common parser data transfer objects and anchor formatting helpers."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

OLE2_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"


@dataclass
class ParsedUnit:
    id: str
    anchor_code: str
    unit_index: int
    unit_type: str  # paragraph | table | slide | slide_notes | vision_desc | md_section
    page_no: int
    heading_path: str
    bbox: list[float] | None
    content: str
    token_count: int

    def to_db_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "anchor_code": self.anchor_code,
            "unit_index": self.unit_index,
            "unit_type": self.unit_type,
            "page_no": self.page_no,
            "heading_path": self.heading_path,
            "bbox": self.bbox,
            "content": self.content,
            "token_count": self.token_count,
        }


@dataclass
class TreeNodeDto:
    id: str
    parent_id: str | None
    title: str
    level: int
    page_start: int
    page_end: int
    summary: str = ""
    token_count: int = 0
    sort_order: int = 0

    def to_db_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "parent_id": self.parent_id,
            "title": self.title,
            "level": self.level,
            "page_start": self.page_start,
            "page_end": self.page_end,
            "summary": self.summary,
            "token_count": self.token_count,
            "sort_order": self.sort_order,
        }


@dataclass
class WikilinkDto:
    target_raw: str
    context_snippet: str = ""

    def to_db_dict(self) -> dict[str, str]:
        return {
            "target_raw": self.target_raw,
            "context_snippet": self.context_snippet,
        }


@dataclass
class ExtractedMediaDto:
    page_no: int
    filename: str
    width: int
    height: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "page_no": self.page_no,
            "filename": self.filename,
            "width": self.width,
            "height": self.height,
        }


@dataclass
class ParsedDocument:
    page_count: int
    token_count: int
    scanned_pages: list[int] = field(default_factory=list)
    units: list[ParsedUnit] = field(default_factory=list)
    tree_nodes: list[TreeNodeDto] = field(default_factory=list)
    wikilinks: list[WikilinkDto] = field(default_factory=list)
    frontmatter: dict[str, Any] = field(default_factory=dict)
    media_images: list[ExtractedMediaDto] = field(default_factory=list)


def format_scoped_anchor(source_ordinal: int, local_anchor: str) -> str:
    """Attach source ordinal prefix (S1-, S2-, ...) cleanly to a local anchor code."""
    if local_anchor.startswith("S") and "-" in local_anchor:
        prefix, rest = local_anchor.split("-", 1)
        if prefix[1:].isdigit():
            return f"S{source_ordinal}-{rest}"
    return f"S{source_ordinal}-{local_anchor}"

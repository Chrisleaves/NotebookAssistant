"""High-fidelity Markdown note -> PDF exporter using markdown-it-py (breaks=True) + PyMuPDF Story."""

from __future__ import annotations

import html
import io
import os
import re
import uuid
from pathlib import Path
from urllib.parse import unquote

import pymupdf
from markdown_it import MarkdownIt
from PIL import Image

from app.core.envelope import AppError, ErrorCode
from app.storage.atomic_io import os_replace_with_retry

_WIKILINK_RE = re.compile(r"\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]")
_IMG_TAG_RE = re.compile(r"<img\b([^>]*?)>", re.IGNORECASE)
_SRC_ATTR_RE = re.compile(r'\bsrc=(["\'])(.*?)\1', re.IGNORECASE)
_ALT_ATTR_RE = re.compile(r'\balt=(["\'])(.*?)\1', re.IGNORECASE)

_WINDOWS_CJK_FONT_CANDIDATES: tuple[tuple[str, str], ...] = (
    ("msyh.ttc", "msyh.ttc"),
    ("msyh.ttf", "msyh.ttf"),
    ("simhei.ttf", "simhei.ttf"),
    ("Deng.ttf", "Deng.ttf"),
    ("simsun.ttc", "simsun.ttc"),
    ("simkai.ttf", "simkai.ttf"),
)

_WINDOWS_MONO_FONT_CANDIDATES: tuple[tuple[str, str], ...] = (
    ("consola.ttf", "consola.ttf"),
    ("lucon.ttf", "lucon.ttf"),
    ("cour.ttf", "cour.ttf"),
)


def _find_system_font(candidates: tuple[tuple[str, str], ...]) -> Path | None:
    font_dirs: list[Path] = []
    win_dir = os.environ.get("WINDIR") or os.environ.get("SystemRoot") or r"C:\Windows"
    font_dirs.append(Path(win_dir) / "Fonts")
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        font_dirs.append(Path(local_app_data) / "Microsoft" / "Windows" / "Fonts")

    for directory in font_dirs:
        if not directory.is_dir():
            continue
        for filename, _ in candidates:
            cand = directory / filename
            if cand.is_file():
                return cand
    return None


def _resolve_note_image_path(
    *,
    raw_src: str,
    note_dir: Path,
    notebook_root: Path,
) -> Path | None:
    """Resolve a Markdown image src safely inside notebook_root."""
    src = unquote(raw_src.strip())
    if not src or src.startswith(("http://", "https://", "data:", "blob:")):
        return None
    # Strip optional query string / fragment
    src = src.split("?", 1)[0].split("#", 1)[0].strip()
    if not src:
        return None

    nb_resolved = notebook_root.resolve()
    candidates: list[Path] = []
    clean_rel = src.lstrip("/")
    candidates.append((note_dir / clean_rel).resolve(strict=False))
    candidates.append((nb_resolved / clean_rel).resolve(strict=False))

    for cand in candidates:
        try:
            cand.relative_to(nb_resolved)
        except ValueError:
            continue
        if cand.is_file():
            return cand
    return None


def _prepare_archive_image(src_path: Path, dest_dir: Path, index: int) -> str | None:
    """Copy or normalize a local image into the temporary PyMuPDF Story archive with an ASCII name."""
    ext = src_path.suffix.lower()
    try:
        if ext in {".png", ".jpg", ".jpeg", ".gif", ".bmp"}:
            out_ext = ".jpg" if ext == ".jpeg" else ext
            key = f"img_{index}{out_ext}"
            (dest_dir / key).write_bytes(src_path.read_bytes())
            return key
        # Convert WebP / TIFF / other Pillow-supported images to PNG for universal Story compatibility
        with Image.open(src_path) as im:
            rgb = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
            buf = io.BytesIO()
            rgb.save(buf, format="PNG")
            key = f"img_{index}.png"
            (dest_dir / key).write_bytes(buf.getvalue())
            return key
    except Exception:
        return None


def _build_note_html_and_assets(
    *,
    md_text: str,
    note_dir: Path,
    notebook_root: Path,
    archive_dir: Path,
) -> tuple[str, str]:
    """Convert Markdown (breaks=True) to styled HTML and stage local images + fonts into archive_dir."""
    # Replace [[Target|Alias]] outside fenced code blocks cleanly before markdown-it rendering
    def _replace_wikilink(match: re.Match[str]) -> str:
        target = match.group(1).strip()
        alias = (match.group(2) or target).strip()
        return f"`[[{alias}]]`"

    prepped_lines: list[str] = []
    in_fence = False
    for line in md_text.splitlines():
        stripped = line.strip()
        if stripped.startswith("```") or stripped.startswith("~~~"):
            in_fence = not in_fence
            prepped_lines.append(line)
            continue
        prepped_lines.append(line if in_fence else _WIKILINK_RE.sub(_replace_wikilink, line))
    prepped_md = "\n".join(prepped_lines)

    md_engine = MarkdownIt("commonmark", {"breaks": True, "html": False}).enable(
        ["table", "strikethrough"]
    )
    body_html = md_engine.render(prepped_md)

    # Rewrite local image references to ASCII keys inside archive_dir
    img_counter = 0

    def _rewrite_img_tag(match: re.Match[str]) -> str:
        nonlocal img_counter
        attrs = match.group(1)
        src_m = _SRC_ATTR_RE.search(attrs)
        alt_m = _ALT_ATTR_RE.search(attrs)
        raw_src = html.unescape(src_m.group(2)) if src_m else ""
        alt_text = alt_m.group(2) if alt_m else ""
        resolved = _resolve_note_image_path(
            raw_src=raw_src, note_dir=note_dir, notebook_root=notebook_root
        )
        if resolved is None:
            fallback_label = html.escape(unquote(alt_text or raw_src or "图片"))
            return f'<span class="missing-asset">[{fallback_label}]</span>'
        key = _prepare_archive_image(resolved, archive_dir, img_counter)
        if key is None:
            fallback_label = html.escape(unquote(alt_text or resolved.name))
            return f'<span class="missing-asset">[{fallback_label}]</span>'
        img_counter += 1
        safe_alt = html.escape(alt_text)
        return f'<div class="img-wrap"><img src="{key}" alt="{safe_alt}" /></div>'

    body_html = _IMG_TAG_RE.sub(_rewrite_img_tag, body_html)

    # Load Windows CJK font cleanly into archive so Chinese text never turns into tofu
    font_face_rules: list[str] = []
    cjk_font = _find_system_font(_WINDOWS_CJK_FONT_CANDIDATES)
    body_font_family = "sans-serif"
    if cjk_font is not None:
        font_key = f"body_cjk{cjk_font.suffix.lower()}"
        try:
            (archive_dir / font_key).write_bytes(cjk_font.read_bytes())
            font_face_rules.append(
                f'@font-face {{ font-family: "NoteCJK"; src: url("{font_key}"); }}'
            )
            body_font_family = '"NoteCJK", sans-serif'
        except OSError:
            pass

    mono_font = _find_system_font(_WINDOWS_MONO_FONT_CANDIDATES)
    mono_font_family = f'monospace, {body_font_family}'
    if mono_font is not None:
        mono_key = f"mono_font{mono_font.suffix.lower()}"
        try:
            (archive_dir / mono_key).write_bytes(mono_font.read_bytes())
            font_face_rules.append(
                f'@font-face {{ font-family: "NoteMono"; src: url("{mono_key}"); }}'
            )
            mono_font_family = f'"NoteMono", {body_font_family}, monospace'
        except OSError:
            pass

    css = "\n".join(
        [
            *font_face_rules,
            f"body {{ font-family: {body_font_family}; font-size: 10.5pt; line-height: 1.65; color: #1d2830; }}",
            "h1 { font-size: 19pt; line-height: 1.3; color: #11181d; border-bottom: 1px solid #d7e0e6; padding-bottom: 6px; margin: 0 0 12px 0; }",
            "h2 { font-size: 14.5pt; line-height: 1.35; color: #1e3a4c; margin: 16px 0 8px 0; }",
            "h3 { font-size: 12pt; line-height: 1.4; color: #2c4a5e; margin: 12px 0 6px 0; }",
            "h4, h5, h6 { font-size: 10.8pt; color: #365061; margin: 10px 0 4px 0; }",
            "p { margin: 0 0 8px 0; }",
            "ul, ol { margin: 4px 0 10px 0; padding-left: 20px; }",
            "li { margin: 2px 0; }",
            f"code {{ font-family: {mono_font_family}; font-size: 9.5pt; color: #285973; background-color: #eef4f7; padding: 1px 4px; }}",
            f"pre {{ font-family: {mono_font_family}; font-size: 9pt; line-height: 1.5; background-color: #f4f7f9; border: 1px solid #d9e3e8; padding: 10px 12px; margin: 10px 0; white-space: pre-wrap; }}",
            "pre code { background-color: transparent; padding: 0; color: #1d2830; }",
            "blockquote { border-left: 3px solid #47728a; background-color: #f6f9fa; padding: 6px 12px; margin: 8px 0; color: #475a66; }",
            "table { border-collapse: collapse; width: 100%; margin: 10px 0; font-size: 9.5pt; }",
            "th, td { border: 1px solid #cfdbe2; padding: 5px 8px; text-align: left; }",
            "th { background-color: #eef4f7; font-weight: bold; color: #1d2830; }",
            "hr { border: none; border-top: 1px solid #d7e0e6; margin: 14px 0; }",
            "a { color: #285973; text-decoration: underline; }",
            ".img-wrap { margin: 10px 0; text-align: left; }",
            ".img-wrap img { max-width: 100%; height: auto; }",
            ".missing-asset { color: #64748b; font-size: 9.5pt; }",
        ]
    )

    full_html = f"<html><head><meta charset='utf-8' /></head><body>{body_html}</body></html>"
    return full_html, css


def compile_note_markdown_to_pdf(
    *,
    md_text: str,
    note_dir: Path,
    notebook_root: Path,
    target_pdf_path: Path,
) -> int:
    """Render Markdown note (with single-Enter line breaks, CJK fonts & local images) to target_pdf_path atomically.

    Returns the generated PDF page count.
    """
    tmp_root = notebook_root / ".notebook" / "cache" / "note_pdf_tmp" / uuid.uuid4().hex
    archive_dir = tmp_root / "archive"
    archive_dir.mkdir(parents=True, exist_ok=True)
    tmp_pdf = tmp_root / "output.pdf"

    try:
        full_html, css = _build_note_html_and_assets(
            md_text=md_text,
            note_dir=note_dir,
            notebook_root=notebook_root,
            archive_dir=archive_dir,
        )
        archive = pymupdf.Archive(str(archive_dir))
        story = pymupdf.Story(html=full_html, user_css=css, archive=archive)
        mediabox = pymupdf.paper_rect("a4")
        where = mediabox + (46, 46, -46, -46)

        writer = pymupdf.DocumentWriter(str(tmp_pdf))
        page_count = 0
        try:
            more = 1
            while more and page_count < 200:
                device = writer.begin_page(mediabox)
                more, _ = story.place(where)
                story.draw(device)
                writer.end_page()
                page_count += 1
        finally:
            writer.close()
            del writer

        # Subset embedded CJK fonts (reduces 1-page Chinese PDF from ~19.7 MB down to ~38 KB)
        final_tmp_pdf = tmp_pdf
        tmp_pdf_sub = tmp_root / "output_subset.pdf"
        try:
            with pymupdf.open(str(tmp_pdf)) as pdf_doc:
                pdf_doc.subset_fonts()
                pdf_doc.save(str(tmp_pdf_sub), garbage=3, deflate=True)
            if tmp_pdf_sub.is_file() and tmp_pdf_sub.stat().st_size > 0:
                final_tmp_pdf = tmp_pdf_sub
        except Exception:
            final_tmp_pdf = tmp_pdf

        target_pdf_path.parent.mkdir(parents=True, exist_ok=True)
        os_replace_with_retry(final_tmp_pdf, target_pdf_path)
        return max(1, page_count)
    except AppError:
        raise
    except Exception as exc:
        raise AppError(
            ErrorCode.INTERNAL_ERROR,
            f"导出笔记 PDF 失败: {exc}",
            status_code=500,
            details={"reason": str(exc)},
        ) from exc
    finally:
        try:
            pymupdf.TOOLS.store_shrink(100)
        except Exception:
            pass
        if tmp_root.exists():
            import shutil

            shutil.rmtree(tmp_root, ignore_errors=True)

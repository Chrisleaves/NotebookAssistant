"""High-fidelity PPTX slide renderer with SHA-256 disk cache and self-contained bundled LibreOffice support.

Engine resolution policy:
  - When a self-contained bundled LibreOffice runtime is present under `vendor/libreoffice/`
    (or `NOTEBOOK_BUNDLED_LIBREOFFICE_DIR` / frozen PyInstaller resources), renders exclusively
    via the bundled headless engine without touching host PowerPoint/WPS/system LibreOffice.
  - When no bundled runtime is installed (e.g. clean git checkout or unit tests), gracefully
    falls back to installed desktop engines in priority order:
      1. Microsoft PowerPoint COM
      2. WPS Presentation COM
      3. System LibreOffice headless
      4. Graceful structured fallback (`pdf_path=None, engine='fallback'`)
"""

from __future__ import annotations

import base64
import csv
import io
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import pymupdf

from app.core.security import sha256_file
from app.storage.atomic_io import atomic_write_json

logger = logging.getLogger(__name__)

RenderEngine = Literal["powerpoint", "wps", "libreoffice", "fallback"]

_DEFAULT_TIMEOUT_SEC = 45.0
_CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

_RENDER_LOCKS_GUARD = threading.Lock()
_RENDER_LOCKS: dict[tuple[str, str], threading.Lock] = {}
# Limit concurrent headless LibreOffice instances to prevent multi-hundred-MB RAM spikes
_LIBREOFFICE_SEMAPHORE = threading.Semaphore(1)


@dataclass(slots=True)
class PptxRenderResult:
    pdf_path: Path | None
    engine: RenderEngine
    cached: bool = False
    sha256: str = ""
    page_count: int = 0


def _get_doc_lock(notebook_root: Path, document_id: str) -> threading.Lock:
    key = (str(notebook_root.resolve()), document_id)
    with _RENDER_LOCKS_GUARD:
        lock = _RENDER_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _RENDER_LOCKS[key] = lock
        return lock


def get_pptx_render_dir(notebook_root: Path, document_id: str) -> Path:
    return notebook_root / ".notebook" / "cache" / "pptx_render" / document_id


def cleanup_pptx_render_cache(notebook_root: Path, document_id: str) -> None:
    """Safely remove rendered PPTX cache while serialized against concurrent renders."""
    lock = _get_doc_lock(notebook_root, document_id)
    with lock:
        render_dir = get_pptx_render_dir(notebook_root, document_id)
        if render_dir.exists() and render_dir.is_dir():
            shutil.rmtree(render_dir, ignore_errors=True)


def _validate_pdf_file(pdf_path: Path) -> int:
    """Return PDF page count if file is a valid readable PDF, else 0."""
    try:
        if not pdf_path.exists() or not pdf_path.is_file():
            return 0
        if pdf_path.stat().st_size < 100:
            return 0
        with pdf_path.open("rb") as fh:
            if not fh.read(5).startswith(b"%PDF-"):
                return 0
        with pymupdf.open(str(pdf_path)) as doc:
            return int(len(doc))
    except Exception as exc:
        logger.debug("Invalid rendered PDF candidate %s: %s", pdf_path, exc)
        return 0


def get_cached_pptx_pdf(
    notebook_root: Path,
    document_id: str,
    *,
    expected_sha256: str | None = None,
) -> PptxRenderResult | None:
    """Return cached rendered slides.pdf if present, valid, and matching SHA-256."""
    render_dir = get_pptx_render_dir(notebook_root, document_id)
    pdf_path = render_dir / "slides.pdf"
    meta_path = render_dir / "meta.json"
    if not pdf_path.is_file() or not meta_path.is_file():
        return None
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if not isinstance(meta, dict):
            return None
        cached_sha = str(meta.get("sha256") or "")
        if expected_sha256 and cached_sha != expected_sha256:
            return None
        engine_raw = str(meta.get("engine") or "")
        if engine_raw not in ("powerpoint", "wps", "libreoffice"):
            return None
        cached_pages = int(meta.get("page_count") or 0)
        cached_size = meta.get("pdf_size")
        cached_mtime = meta.get("pdf_mtime_ns")
        if cached_pages > 0 and isinstance(cached_size, int) and isinstance(cached_mtime, int):
            st = pdf_path.stat()
            if st.st_size == cached_size and st.st_mtime_ns == cached_mtime and st.st_size >= 100:
                return PptxRenderResult(
                    pdf_path=pdf_path,
                    engine=engine_raw,  # type: ignore[arg-type]
                    cached=True,
                    sha256=cached_sha,
                    page_count=cached_pages,
                )

        pages = _validate_pdf_file(pdf_path)
        if pages <= 0:
            return None
        return PptxRenderResult(
            pdf_path=pdf_path,
            engine=engine_raw,  # type: ignore[arg-type]
            cached=True,
            sha256=cached_sha,
            page_count=pages,
        )
    except Exception as exc:
        logger.debug("Failed to read PPTX render cache metadata %s: %s", meta_path, exc)
        return None


# ----------------------------------------------------------------------
# Engine Detection (Bundled Runtime First, Optional Host Fallback)
# ----------------------------------------------------------------------
def detect_bundled_libreoffice_exe() -> Path | None:
    """Locate self-contained bundled LibreOffice headless binary (no hardcoded user paths)."""
    candidates: list[Path] = []
    env_dir = os.environ.get("NOTEBOOK_BUNDLED_LIBREOFFICE_DIR", "").strip().strip('"')
    if env_dir:
        base = Path(env_dir)
        candidates.extend([base / "program" / "soffice.exe", base / "soffice.exe", base / "program" / "soffice"])

    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        mp = Path(meipass)
        candidates.extend([
            mp / "libreoffice" / "program" / "soffice.exe",
            mp / "vendor" / "libreoffice" / "program" / "soffice.exe",
            mp / "libreoffice" / "program" / "soffice",
        ])

    backend_root = Path(__file__).resolve().parents[2]
    project_root = backend_root.parent.parent
    candidates.extend([
        backend_root / "vendor" / "libreoffice" / "program" / "soffice.exe",
        backend_root / "vendor" / "libreoffice" / "program" / "soffice",
        project_root / "src" / "frontend" / "src-tauri" / "resources" / "libreoffice" / "program" / "soffice.exe",
        project_root / "src" / "frontend" / "src-tauri" / "resources" / "libreoffice" / "program" / "soffice",
    ])

    for cand in candidates:
        if cand.is_file():
            return cand
    return None


def _reg_progid_exists(prog_id: str) -> bool:
    if sys.platform != "win32":
        return False
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, prog_id):
            return True
    except OSError:
        return False


def detect_powerpoint_com() -> bool:
    return _reg_progid_exists("PowerPoint.Application")


def detect_wps_com() -> str | None:
    for prog_id in ("KWPP.Application", "WPP.Application"):
        if _reg_progid_exists(prog_id):
            return prog_id
    return None


def detect_libreoffice_exe() -> Path | None:
    for cmd in ("soffice", "soffice.exe", "libreoffice"):
        found = shutil.which(cmd)
        if found:
            candidate = Path(found)
            if candidate.is_file():
                return candidate

    # Inspect PATH entries for "<dir>/soffice.exe" or "<dir>/program/soffice.exe"
    for raw_dir in os.environ.get("PATH", "").split(os.pathsep):
        raw_dir = raw_dir.strip().strip('"')
        if not raw_dir:
            continue
        base = Path(raw_dir)
        for rel in ("soffice.exe", "program/soffice.exe", "soffice"):
            cand = base / rel
            if cand.is_file():
                return cand

    if sys.platform == "win32":
        win_candidates = [
            Path(os.environ.get("ProgramFiles", r"C:\Program Files"))
            / "LibreOffice"
            / "program"
            / "soffice.exe",
            Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"))
            / "LibreOffice"
            / "program"
            / "soffice.exe",
        ]
        for cand in win_candidates:
            if cand.is_file():
                return cand

        try:
            import winreg

            for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
                try:
                    with winreg.OpenKey(root, r"SOFTWARE\LibreOffice\UNO\InstallPath") as key:
                        val, _ = winreg.QueryValueEx(key, "")
                        if val:
                            cand = Path(str(val)) / "soffice.exe"
                            if cand.is_file():
                                return cand
                except OSError:
                    continue
        except Exception:
            pass

    return None


# ----------------------------------------------------------------------
# Process Hygiene Helpers (Protect User's Open PowerPoint/WPS Windows)
# ----------------------------------------------------------------------
def _list_windows_pids(image_name: str) -> set[int]:
    if sys.platform != "win32":
        return set()
    try:
        proc = subprocess.run(
            ["tasklist", "/FI", f"IMAGENAME eq {image_name}", "/FO", "CSV", "/NH"],
            capture_output=True,
            text=True,
            timeout=5,
            creationflags=_CREATE_NO_WINDOW,
        )
        pids: set[int] = set()
        for row in csv.reader(io.StringIO(proc.stdout or "")):
            if len(row) >= 2 and row[0].lower() == image_name.lower():
                try:
                    pids.add(int(row[1]))
                except ValueError:
                    continue
        return pids
    except Exception:
        return set()


def _kill_windows_pids(pids: set[int]) -> None:
    if sys.platform != "win32" or not pids:
        return
    for pid in pids:
        try:
            subprocess.run(
                ["taskkill", "/PID", str(pid), "/F"],
                capture_output=True,
                timeout=5,
                creationflags=_CREATE_NO_WINDOW,
            )
        except Exception:
            continue


# ----------------------------------------------------------------------
# Isolated Subprocess Runners
# ----------------------------------------------------------------------
_COM_VBS_SCRIPT = r"""On Error Resume Next
Dim sh, env, inPath, outPath, progList, hadExisting
Set sh = CreateObject("WScript.Shell")
Set env = sh.Environment("Process")
inPath = env("NA_PPTX_IN")
outPath = env("NA_PPTX_OUT")
progList = Split(env("NA_PPTX_PROGIDS"), ",")
hadExisting = (env("NA_HAD_EXISTING") = "1")

Dim app, pres, progId
Set app = Nothing
For Each progId In progList
  Err.Clear
  Set app = CreateObject(Trim(progId))
  If Err.Number = 0 And Not (app Is Nothing) Then
    Exit For
  End If
  Set app = Nothing
Next

If app Is Nothing Then
  WScript.StdErr.WriteLine "COM_CREATE_FAILED"
  WScript.Quit 11
End If

Err.Clear
Set pres = app.Presentations.Open(inPath, -1, 0, 0)
If Err.Number <> 0 Or (pres Is Nothing) Then
  Err.Clear
  Set pres = app.Presentations.Open(inPath, True, False, False)
End If

If Err.Number <> 0 Or (pres Is Nothing) Then
  Dim openDesc
  openDesc = Err.Description
  If Not hadExisting Then
    Err.Clear
    If app.Presentations.Count = 0 Then app.Quit
  End If
  Set app = Nothing
  WScript.StdErr.WriteLine "COM_OPEN_FAILED: " & openDesc
  WScript.Quit 12
End If

Err.Clear
pres.ExportAsFixedFormat outPath, 2
If Err.Number <> 0 Then
  Err.Clear
  pres.SaveAs outPath, 32
End If

Dim exportErr, exportDesc
exportErr = Err.Number
exportDesc = Err.Description

Err.Clear
pres.Close
Set pres = Nothing

If Not hadExisting Then
  Err.Clear
  If app.Presentations.Count = 0 Then app.Quit
End If
Set app = Nothing

If exportErr <> 0 Then
  WScript.StdErr.WriteLine "COM_EXPORT_FAILED: " & exportErr & " " & exportDesc
  WScript.Quit 13
End If
WScript.Quit 0
"""

_COM_PS_SCRIPT = r"""$ErrorActionPreference = 'Stop'
$inPath = $env:NA_PPTX_IN
$outPath = $env:NA_PPTX_OUT
$progIds = $env:NA_PPTX_PROGIDS -split ','
$hadExisting = ($env:NA_HAD_EXISTING -eq '1')
$app = $null
$pres = $null
try {
    foreach ($pidName in $progIds) {
        $trimmed = $pidName.Trim()
        if (-not $trimmed) { continue }
        try {
            $app = New-Object -ComObject $trimmed
            if ($app -ne $null) { break }
        } catch {
            $app = $null
        }
    }
    if ($app -eq $null) { exit 11 }
    $pres = $app.Presentations.Open($inPath, -1, 0, 0)
    try {
        $pres.ExportAsFixedFormat($outPath, 2)
    } catch {
        $pres.SaveAs($outPath, 32)
    }
} finally {
    if ($pres -ne $null) {
        try { $pres.Close() } catch {}
        try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($pres) } catch {}
    }
    if ($app -ne $null) {
        if (-not $hadExisting) {
            try {
                if ($app.Presentations.Count -eq 0) { $app.Quit() }
            } catch {}
        }
        try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch {}
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
"""


def _run_com_via_cscript(
    prog_ids: list[str],
    process_image: str,
    pptx_path: Path,
    out_pdf: Path,
    timeout_sec: float,
) -> bool:
    """Invoke late-bound Windows COM via cscript.exe (immune to .NET PIA TypeLib errors)."""
    if sys.platform != "win32":
        return False
    cscript = shutil.which("cscript.exe") or shutil.which("cscript")
    if not cscript:
        return False

    pre_pids = _list_windows_pids(process_image)
    had_existing = len(pre_pids) > 0

    vbs_path = out_pdf.parent / f"_render_{os.getpid()}_{time.monotonic_ns()}.vbs"
    env = os.environ.copy()
    env["NA_PPTX_IN"] = str(pptx_path.resolve())
    env["NA_PPTX_OUT"] = str(out_pdf.resolve())
    env["NA_PPTX_PROGIDS"] = ",".join(prog_ids)
    env["NA_HAD_EXISTING"] = "1" if had_existing else "0"

    try:
        vbs_path.write_bytes(_COM_VBS_SCRIPT.encode("utf-16"))
        proc = subprocess.run(
            [cscript, "//nologo", "//B", str(vbs_path)],
            env=env,
            capture_output=True,
            timeout=timeout_sec,
            creationflags=_CREATE_NO_WINDOW,
        )
        if proc.returncode == 0 and _validate_pdf_file(out_pdf) > 0:
            return True
        logger.debug(
            "cscript COM render failed for %s (rc=%s, stderr=%s)",
            prog_ids,
            proc.returncode,
            (proc.stderr or b"").decode("utf-8", errors="ignore").strip(),
        )
        return False
    except subprocess.TimeoutExpired:
        logger.warning("cscript COM render timed out after %.1fs for %s", timeout_sec, pptx_path.name)
        if not had_existing:
            new_pids = _list_windows_pids(process_image) - pre_pids
            _kill_windows_pids(new_pids)
        return False
    except Exception as exc:
        logger.debug("cscript COM render error for %s: %s", prog_ids, exc)
        return False
    finally:
        try:
            vbs_path.unlink(missing_ok=True)
        except OSError:
            pass


def _run_com_via_powershell(
    prog_ids: list[str],
    process_image: str,
    pptx_path: Path,
    out_pdf: Path,
    timeout_sec: float,
) -> bool:
    """Fallback PowerShell COM runner when cscript.exe is disabled or unavailable."""
    if sys.platform != "win32":
        return False
    ps_exe = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps_exe:
        return False

    pre_pids = _list_windows_pids(process_image)
    had_existing = len(pre_pids) > 0

    env = os.environ.copy()
    env["NA_PPTX_IN"] = str(pptx_path.resolve())
    env["NA_PPTX_OUT"] = str(out_pdf.resolve())
    env["NA_PPTX_PROGIDS"] = ",".join(prog_ids)
    env["NA_HAD_EXISTING"] = "1" if had_existing else "0"

    encoded = base64.b64encode(_COM_PS_SCRIPT.encode("utf-16-le")).decode("ascii")
    try:
        proc = subprocess.run(
            [
                ps_exe,
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-EncodedCommand",
                encoded,
            ],
            env=env,
            capture_output=True,
            timeout=timeout_sec,
            creationflags=_CREATE_NO_WINDOW,
        )
        if proc.returncode == 0 and _validate_pdf_file(out_pdf) > 0:
            return True
        logger.debug(
            "PowerShell COM render failed for %s (rc=%s, stderr=%s)",
            prog_ids,
            proc.returncode,
            (proc.stderr or b"").decode("utf-8", errors="ignore").strip(),
        )
        return False
    except subprocess.TimeoutExpired:
        logger.warning(
            "PowerShell COM render timed out after %.1fs for %s", timeout_sec, pptx_path.name
        )
        if not had_existing:
            new_pids = _list_windows_pids(process_image) - pre_pids
            _kill_windows_pids(new_pids)
        return False
    except Exception as exc:
        logger.debug("PowerShell COM render error for %s: %s", prog_ids, exc)
        return False


def render_with_powerpoint(
    pptx_path: Path, out_pdf: Path, *, timeout_sec: float = _DEFAULT_TIMEOUT_SEC
) -> bool:
    if _run_com_via_cscript(
        ["PowerPoint.Application"], "POWERPNT.EXE", pptx_path, out_pdf, timeout_sec
    ):
        return True
    return _run_com_via_powershell(
        ["PowerPoint.Application"], "POWERPNT.EXE", pptx_path, out_pdf, timeout_sec
    )


def render_with_wps(
    pptx_path: Path,
    out_pdf: Path,
    *,
    prog_id: str | None = None,
    timeout_sec: float = _DEFAULT_TIMEOUT_SEC,
) -> bool:
    prog_ids = [prog_id] if prog_id else ["KWPP.Application", "WPP.Application"]
    if _run_com_via_cscript(prog_ids, "wpp.exe", pptx_path, out_pdf, timeout_sec):
        return True
    return _run_com_via_powershell(prog_ids, "wpp.exe", pptx_path, out_pdf, timeout_sec)


def _kill_process_tree(pid: int) -> None:
    """Terminate a subprocess and all its children (prevents orphaned soffice.bin on Windows)."""
    if sys.platform == "win32":
        try:
            subprocess.run(
                ["taskkill", "/T", "/F", "/PID", str(pid)],
                capture_output=True,
                timeout=5,
                creationflags=_CREATE_NO_WINDOW,
            )
            return
        except Exception:
            pass
    try:
        os.kill(pid, 9)
    except Exception:
        pass


def render_with_libreoffice(
    pptx_path: Path,
    out_pdf: Path,
    *,
    soffice_exe: Path,
    timeout_sec: float = _DEFAULT_TIMEOUT_SEC,
) -> bool:
    """Convert .pptx -> .pdf via LibreOffice headless with an isolated user profile."""
    with _LIBREOFFICE_SEMAPHORE:
        tmp_dir = tempfile.mkdtemp(prefix="na_lo_")
        tmp_root = Path(tmp_dir)
        try:
            profile_dir = tmp_root / "profile"
            out_dir = tmp_root / "out"
            profile_dir.mkdir(parents=True, exist_ok=True)
            out_dir.mkdir(parents=True, exist_ok=True)

            profile_uri = profile_dir.resolve().as_uri()
            cmd = [
                str(soffice_exe),
                f"-env:UserInstallation={profile_uri}",
                "--headless",
                "--nologo",
                "--nodefault",
                "--norestore",
                "--convert-to",
                "pdf",
                "--outdir",
                str(out_dir),
                str(pptx_path.resolve()),
            ]
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=_CREATE_NO_WINDOW,
            )
            try:
                _, stderr_bytes = proc.communicate(timeout=timeout_sec)
            except subprocess.TimeoutExpired:
                logger.warning(
                    "LibreOffice render timed out after %.1fs for %s; killing process tree",
                    timeout_sec,
                    pptx_path.name,
                )
                _kill_process_tree(proc.pid)
                try:
                    proc.communicate(timeout=3)
                except Exception:
                    pass
                return False

            if proc.returncode != 0:
                logger.debug(
                    "LibreOffice render failed (rc=%s): %s",
                    proc.returncode,
                    (stderr_bytes or b"").decode("utf-8", errors="ignore").strip(),
                )
                return False
            produced = out_dir / f"{pptx_path.stem}.pdf"
            if not produced.is_file():
                pdfs = list(out_dir.glob("*.pdf"))
                if not pdfs:
                    return False
                produced = pdfs[0]
            if _validate_pdf_file(produced) <= 0:
                return False
            shutil.copyfile(produced, out_pdf)
            return _validate_pdf_file(out_pdf) > 0
        except Exception as exc:
            logger.debug("LibreOffice render error for %s: %s", pptx_path.name, exc)
            return False
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)


# ----------------------------------------------------------------------
# Main Cached Orchestrator
# ----------------------------------------------------------------------
def ensure_pptx_rendered_pdf(
    notebook_root: Path,
    document_id: str,
    pptx_path: Path,
    *,
    sha256: str | None = None,
    timeout_sec: float = _DEFAULT_TIMEOUT_SEC,
    allow_native: bool = True,
) -> PptxRenderResult:
    """Ensure a high-fidelity slides.pdf exists in SHA-256 cache for a .pptx file.

    Never raises on engine unavailability or conversion failure; gracefully returns
    `PptxRenderResult(pdf_path=None, engine='fallback')` so the caller can fall back
    to structured text + extracted media preview seamlessly.
    """
    if not pptx_path.exists() or not pptx_path.is_file():
        return PptxRenderResult(pdf_path=None, engine="fallback", cached=False, sha256=sha256 or "")

    digest = sha256 or sha256_file(pptx_path)
    lock = _get_doc_lock(notebook_root, document_id)

    with lock:
        cached = get_cached_pptx_pdf(notebook_root, document_id, expected_sha256=digest)
        if cached is not None:
            return cached

        if not allow_native:
            return PptxRenderResult(pdf_path=None, engine="fallback", cached=False, sha256=digest)

        render_dir = get_pptx_render_dir(notebook_root, document_id)
        render_dir.mkdir(parents=True, exist_ok=True)
        final_pdf = render_dir / "slides.pdf"
        meta_path = render_dir / "meta.json"

        attempts: list[tuple[RenderEngine, object]] = []
        bundled_soffice = detect_bundled_libreoffice_exe()
        if bundled_soffice is not None:
            # Self-contained Scheme B mode: use bundled headless runtime exclusively,
            # never invoking host PowerPoint/WPS COM or system LibreOffice.
            attempts.append(
                (
                    "libreoffice",
                    lambda target_pdf, exe=bundled_soffice: render_with_libreoffice(
                        pptx_path, target_pdf, soffice_exe=exe, timeout_sec=timeout_sec
                    ),
                )
            )
        else:
            if detect_powerpoint_com():
                attempts.append(
                    (
                        "powerpoint",
                        lambda target_pdf: render_with_powerpoint(
                            pptx_path, target_pdf, timeout_sec=timeout_sec
                        ),
                    )
                )
            wps_prog = detect_wps_com()
            if wps_prog:
                attempts.append(
                    (
                        "wps",
                        lambda target_pdf, p=wps_prog: render_with_wps(
                            pptx_path, target_pdf, prog_id=p, timeout_sec=timeout_sec
                        ),
                    )
                )
            soffice = detect_libreoffice_exe()
            if soffice is not None:
                attempts.append(
                    (
                        "libreoffice",
                        lambda target_pdf, exe=soffice: render_with_libreoffice(
                            pptx_path, target_pdf, soffice_exe=exe, timeout_sec=timeout_sec
                        ),
                    )
                )

        for engine_name, runner in attempts:
            tmp_pdf = render_dir / f"slides.tmp.{os.getpid()}.{time.monotonic_ns()}.pdf"
            try:
                ok_flag = bool(runner(tmp_pdf))  # type: ignore[operator]
                pages = _validate_pdf_file(tmp_pdf) if ok_flag else 0
                if pages > 0:
                    os.replace(tmp_pdf, final_pdf)
                    st = final_pdf.stat()
                    atomic_write_json(
                        meta_path,
                        {
                            "document_id": document_id,
                            "sha256": digest,
                            "engine": engine_name,
                            "page_count": pages,
                            "pdf_size": int(st.st_size),
                            "pdf_mtime_ns": int(st.st_mtime_ns),
                            "rendered_at": int(time.time()),
                        },
                    )
                    logger.info(
                        "Rendered PPTX '%s' (%d slides) via %s -> %s",
                        pptx_path.name,
                        pages,
                        engine_name,
                        final_pdf.name,
                    )
                    return PptxRenderResult(
                        pdf_path=final_pdf,
                        engine=engine_name,
                        cached=False,
                        sha256=digest,
                        page_count=pages,
                    )
            except Exception as exc:
                logger.warning(
                    "PPTX render engine '%s' failed for %s: %s", engine_name, pptx_path.name, exc
                )
            finally:
                try:
                    tmp_pdf.unlink(missing_ok=True)
                except OSError:
                    pass

        return PptxRenderResult(pdf_path=None, engine="fallback", cached=False, sha256=digest)

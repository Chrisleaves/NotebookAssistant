"""High-fidelity PPTX slide renderer with SHA-256 disk cache and native desktop priority.

Engine resolution policy (host-native only, no heavy bundled runtime):
  1. Microsoft PowerPoint COM (fastest, highest OOXML fidelity)
  2. WPS Presentation COM (fast, high Chinese typography fidelity)
  3. Host LibreOffice headless (parallel up to 2-3 workers)
  4. Graceful fallback (`pdf_path=None, engine='fallback', missing_engine=True` when none installed)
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
import weakref
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Literal

import pymupdf

from app.core.security import sha256_file
from app.storage.atomic_io import atomic_write_json, os_replace_with_retry

logger = logging.getLogger(__name__)

RenderEngine = Literal["powerpoint", "wps", "libreoffice", "fallback"]

_DEFAULT_TIMEOUT_SEC = 45.0
_CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

class _WeakLock:
    """Weak-referenceable lock wrapper so idle per-document lock entries auto-GC."""

    __slots__ = ("_lock", "__weakref__")

    def __init__(self) -> None:
        self._lock = threading.Lock()

    def acquire(self, blocking: bool = True, timeout: float = -1) -> bool:
        return self._lock.acquire(blocking, timeout) if timeout >= 0 else self._lock.acquire(blocking)

    def release(self) -> None:
        self._lock.release()

    def __enter__(self) -> bool:
        return self._lock.acquire()

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self._lock.release()


_RENDER_LOCKS_GUARD = threading.Lock()
_RENDER_LOCKS: weakref.WeakValueDictionary[tuple[str, str], _WeakLock] = weakref.WeakValueDictionary()
# Serialize host Office/WPS COM calls so concurrent requests never fight over one COM server
_COM_RENDER_LOCK = threading.Lock()
# Allow 2-3 parallel headless LibreOffice conversions when falling back to host LibreOffice
_LO_CONCURRENCY = min(3, max(2, (os.cpu_count() or 4) // 2))
_LIBREOFFICE_SEMAPHORE = threading.Semaphore(_LO_CONCURRENCY)


@dataclass(slots=True)
class PptxRenderResult:
    pdf_path: Path | None
    engine: RenderEngine
    cached: bool = False
    sha256: str = ""
    page_count: int = 0
    missing_engine: bool = False


def _get_doc_lock(notebook_root: Path, document_id: str) -> _WeakLock:
    key = (str(notebook_root.resolve()), document_id)
    with _RENDER_LOCKS_GUARD:
        lock = _RENDER_LOCKS.get(key)
        if lock is None:
            lock = _WeakLock()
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
    finally:
        try:
            pymupdf.TOOLS.store_shrink(100)
        except Exception:
            pass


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
# Engine Detection (Host Native Priority: PowerPoint -> WPS -> LibreOffice)
# ----------------------------------------------------------------------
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
app.DisplayAlerts = 1
Err.Clear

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
    try { $app.DisplayAlerts = 1 } catch {}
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


_COM_BATCH_VBS_SCRIPT = r"""On Error Resume Next
Dim sh, env, fso, manifestPath, progList, hadExisting
Set sh = CreateObject("WScript.Shell")
Set env = sh.Environment("Process")
Set fso = CreateObject("Scripting.FileSystemObject")
manifestPath = env("NA_PPTX_MANIFEST")
progList = Split(env("NA_PPTX_PROGIDS"), ",")
hadExisting = (env("NA_HAD_EXISTING") = "1")

Dim app, progId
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
app.DisplayAlerts = 1
Err.Clear

Dim ts, line, parts, inPath, outPath, pres, idx
Set ts = fso.OpenTextFile(manifestPath, 1, False, -1)
idx = 0
Do While Not ts.AtEndOfStream
  line = Trim(ts.ReadLine)
  If Len(line) > 0 Then
    parts = Split(line, vbTab)
    If UBound(parts) >= 1 Then
      inPath = parts(0)
      outPath = parts(1)
      Err.Clear
      Set pres = Nothing
      Set pres = app.Presentations.Open(inPath, -1, 0, 0)
      If Err.Number <> 0 Or (pres Is Nothing) Then
        Err.Clear
        Set pres = app.Presentations.Open(inPath, True, False, False)
      End If
      If Err.Number = 0 And Not (pres Is Nothing) Then
        Err.Clear
        pres.ExportAsFixedFormat outPath, 2
        If Err.Number <> 0 Then
          Err.Clear
          pres.SaveAs outPath, 32
        End If
        Err.Clear
        pres.Close
        Set pres = Nothing
      End If
      Err.Clear
      WScript.StdOut.WriteLine "ITEM_DONE" & vbTab & CStr(idx)
    End If
    idx = idx + 1
  End If
Loop
ts.Close

If Not hadExisting Then
  Err.Clear
  If app.Presentations.Count = 0 Then app.Quit
End If
Set app = Nothing
WScript.Quit 0
"""


def _run_batch_com_via_cscript(
    prog_ids: list[str],
    process_image: str,
    pairs: list[tuple[Path, Path]],
    timeout_sec: float,
    on_index_done: Callable[[int], None] | None = None,
) -> bool:
    """Convert multiple PPTX files reusing ONE background Office/WPS COM instance."""
    if sys.platform != "win32" or not pairs:
        return False
    cscript = shutil.which("cscript.exe") or shutil.which("cscript")
    if not cscript:
        return False

    with _COM_RENDER_LOCK:
        pre_pids = _list_windows_pids(process_image)
        had_existing = len(pre_pids) > 0
        tmp_dir = tempfile.mkdtemp(prefix="na_com_batch_")
        tmp_root = Path(tmp_dir)
        vbs_path = tmp_root / "batch_render.vbs"
        manifest_path = tmp_root / "manifest.tsv"
        timed_out = threading.Event()
        proc: subprocess.Popen[bytes] | None = None
        timer: threading.Timer | None = None
        try:
            lines = [f"{src.resolve()}\t{dst.resolve()}" for src, dst in pairs]
            manifest_path.write_bytes(("\r\n".join(lines) + "\r\n").encode("utf-16"))
            vbs_path.write_bytes(_COM_BATCH_VBS_SCRIPT.encode("utf-16"))
            env = os.environ.copy()
            env["NA_PPTX_MANIFEST"] = str(manifest_path.resolve())
            env["NA_PPTX_PROGIDS"] = ",".join(prog_ids)
            env["NA_HAD_EXISTING"] = "1" if had_existing else "0"
            batch_timeout = max(timeout_sec, 25.0 * len(pairs))
            proc = subprocess.Popen(
                [cscript, "//nologo", "//B", str(vbs_path)],
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                creationflags=_CREATE_NO_WINDOW,
            )

            def _abort_on_timeout() -> None:
                timed_out.set()
                logger.warning(
                    "Batch COM render timed out after %.1fs for %d files (%s)",
                    batch_timeout,
                    len(pairs),
                    prog_ids,
                )
                if proc is not None and proc.poll() is None:
                    _kill_process_tree(proc.pid)
                if not had_existing:
                    new_pids = _list_windows_pids(process_image) - pre_pids
                    _kill_windows_pids(new_pids)

            timer = threading.Timer(batch_timeout, _abort_on_timeout)
            timer.daemon = True
            timer.start()

            if proc.stdout is not None:
                for raw_line in proc.stdout:
                    line = raw_line.decode("utf-8", errors="ignore").strip()
                    if line.startswith("ITEM_DONE\t") and on_index_done is not None:
                        try:
                            done_idx = int(line.split("\t", 1)[1].strip())
                            on_index_done(done_idx)
                        except Exception:
                            pass

            rc = proc.wait(timeout=10)
            return (not timed_out.is_set()) and rc == 0
        except Exception as exc:
            logger.debug("Batch COM render error for %s: %s", prog_ids, exc)
            if proc is not None and proc.poll() is None:
                _kill_process_tree(proc.pid)
            if not had_existing:
                new_pids = _list_windows_pids(process_image) - pre_pids
                _kill_windows_pids(new_pids)
            return False
        finally:
            if timer is not None:
                timer.cancel()
            if proc is not None and proc.stdout is not None:
                try:
                    proc.stdout.close()
                except Exception:
                    pass
            shutil.rmtree(tmp_dir, ignore_errors=True)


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
    with _COM_RENDER_LOCK:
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
    with _COM_RENDER_LOCK:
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
def _commit_rendered_pdf(
    *,
    render_dir: Path,
    document_id: str,
    digest: str,
    engine_name: RenderEngine,
    tmp_pdf: Path,
) -> PptxRenderResult | None:
    pages = _validate_pdf_file(tmp_pdf)
    if pages <= 0:
        return None
    final_pdf = render_dir / "slides.pdf"
    meta_path = render_dir / "meta.json"
    os_replace_with_retry(tmp_pdf, final_pdf)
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
    return PptxRenderResult(
        pdf_path=final_pdf,
        engine=engine_name,
        cached=False,
        sha256=digest,
        page_count=pages,
        missing_engine=False,
    )


def ensure_pptx_rendered_pdf(
    notebook_root: Path,
    document_id: str,
    pptx_path: Path,
    *,
    sha256: str | None = None,
    timeout_sec: float = _DEFAULT_TIMEOUT_SEC,
    allow_native: bool = True,
    skip_engines: set[str] | None = None,
) -> PptxRenderResult:
    """Ensure a high-fidelity slides.pdf exists in SHA-256 cache for a .pptx file.

    Priority: Microsoft PowerPoint COM -> WPS Presentation COM -> Host LibreOffice headless.
    Never raises on engine unavailability; sets `missing_engine=True` when none is installed.
    """
    if not pptx_path.exists() or not pptx_path.is_file():
        return PptxRenderResult(pdf_path=None, engine="fallback", cached=False, sha256=sha256 or "")

    digest = sha256 or sha256_file(pptx_path)
    lock = _get_doc_lock(notebook_root, document_id)
    skipped = skip_engines or set()

    with lock:
        cached = get_cached_pptx_pdf(notebook_root, document_id, expected_sha256=digest)
        if cached is not None:
            return cached

        if not allow_native:
            return PptxRenderResult(pdf_path=None, engine="fallback", cached=False, sha256=digest)

        render_dir = get_pptx_render_dir(notebook_root, document_id)
        render_dir.mkdir(parents=True, exist_ok=True)

        attempts: list[tuple[RenderEngine, Callable[[Path], bool]]] = []
        if "powerpoint" not in skipped and detect_powerpoint_com():
            attempts.append(
                (
                    "powerpoint",
                    lambda target_pdf: render_with_powerpoint(
                        pptx_path, target_pdf, timeout_sec=timeout_sec
                    ),
                )
            )
        wps_prog = None if "wps" in skipped else detect_wps_com()
        if wps_prog:
            attempts.append(
                (
                    "wps",
                    lambda target_pdf, p=wps_prog: render_with_wps(
                        pptx_path, target_pdf, prog_id=p, timeout_sec=timeout_sec
                    ),
                )
            )
        soffice = None if "libreoffice" in skipped else detect_libreoffice_exe()
        if soffice is not None:
            attempts.append(
                (
                    "libreoffice",
                    lambda target_pdf, exe=soffice: render_with_libreoffice(
                        pptx_path, target_pdf, soffice_exe=exe, timeout_sec=timeout_sec
                    ),
                )
            )

        if not attempts:
            return PptxRenderResult(
                pdf_path=None,
                engine="fallback",
                cached=False,
                sha256=digest,
                missing_engine=(len(skipped) == 0),
            )

        for engine_name, runner in attempts:
            tmp_pdf = render_dir / f"slides.tmp.{os.getpid()}.{time.monotonic_ns()}.pdf"
            try:
                ok_flag = bool(runner(tmp_pdf))
                if ok_flag:
                    committed = _commit_rendered_pdf(
                        render_dir=render_dir,
                        document_id=document_id,
                        digest=digest,
                        engine_name=engine_name,
                        tmp_pdf=tmp_pdf,
                    )
                    if committed is not None:
                        logger.info(
                            "Rendered PPTX '%s' (%d slides) via %s",
                            pptx_path.name,
                            committed.page_count,
                            engine_name,
                        )
                        return committed
            except Exception as exc:
                logger.warning(
                    "PPTX render engine '%s' failed for %s: %s", engine_name, pptx_path.name, exc
                )
            finally:
                try:
                    tmp_pdf.unlink(missing_ok=True)
                except OSError:
                    pass

        return PptxRenderResult(
            pdf_path=None,
            engine="fallback",
            cached=False,
            sha256=digest,
            missing_engine=False,
        )


def render_batch_pptx_pdfs(
    notebook_root: Path,
    items: list[tuple[str, Path, str]],
    *,
    allow_native: bool = True,
    pptx_render_override: Any | None = None,
    on_item_done: Callable[[str, PptxRenderResult], None] | None = None,
) -> dict[str, PptxRenderResult]:
    """High-speed batch PPTX rendering:
    - Single shared Office/WPS COM instance for all uncached decks (1.5-3s per deck), OR
    - Parallel host LibreOffice pool (2-3 concurrent workers) when COM is unavailable.
    """
    results: dict[str, PptxRenderResult] = {}
    if not items:
        return results

    def _emit(doc_id: str, res: PptxRenderResult) -> None:
        results[doc_id] = res
        if on_item_done is not None:
            try:
                on_item_done(doc_id, res)
            except Exception:
                pass

    if pptx_render_override is not None:
        for doc_id, pptx_path, digest in items:
            res = pptx_render_override(notebook_root, doc_id, pptx_path, digest)
            _emit(doc_id, res)
        return results

    pending: list[tuple[str, Path, str]] = []
    for doc_id, pptx_path, digest in items:
        cached = get_cached_pptx_pdf(notebook_root, doc_id, expected_sha256=digest)
        if cached is not None:
            _emit(doc_id, cached)
        else:
            pending.append((doc_id, pptx_path, digest))

    if not pending or not allow_native:
        for doc_id, _, digest in pending:
            _emit(doc_id, PptxRenderResult(pdf_path=None, engine="fallback", sha256=digest))
        return results

    has_ppt = detect_powerpoint_com()
    wps_prog = detect_wps_com()
    has_lo = detect_libreoffice_exe() is not None
    if not has_ppt and not wps_prog and not has_lo:
        for doc_id, _, digest in pending:
            _emit(
                doc_id,
                PptxRenderResult(
                    pdf_path=None, engine="fallback", sha256=digest, missing_engine=True
                ),
            )
        return results

    # Fast path A: Reuse a SINGLE PowerPoint or WPS COM server across all pending decks
    com_candidates: list[tuple[RenderEngine, list[str], str]] = []
    if len(pending) >= 2:
        if has_ppt:
            com_candidates.append(("powerpoint", ["PowerPoint.Application"], "POWERPNT.EXE"))
        if wps_prog:
            com_candidates.append(("wps", [wps_prog], "wpp.exe"))

    remaining = list(pending)
    failed_com_engines: set[str] = set()
    for engine_name, prog_ids, proc_img in com_candidates:
        if len(remaining) < 2:
            break
        staged: list[tuple[str, Path, str, Path, Path]] = []
        for doc_id, pptx_path, digest in remaining:
            rdir = get_pptx_render_dir(notebook_root, doc_id)
            rdir.mkdir(parents=True, exist_ok=True)
            tmp_pdf = rdir / f"slides.batch.{os.getpid()}.{time.monotonic_ns()}.pdf"
            staged.append((doc_id, pptx_path, digest, rdir, tmp_pdf))

        committed_indices: set[int] = set()

        def _try_commit_staged(idx: int, *, blocking: bool = True) -> bool:
            if idx < 0 or idx >= len(staged) or idx in committed_indices:
                return False
            doc_id, pptx_path, digest, rdir, tmp_pdf = staged[idx]
            lock = _get_doc_lock(notebook_root, doc_id)
            # Never block on doc_lock while holding _COM_RENDER_LOCK (prevents AB-BA deadlock with /preview)
            if not lock.acquire(blocking=blocking):
                return False
            try:
                existing = get_cached_pptx_pdf(notebook_root, doc_id, expected_sha256=digest)
                if existing is not None:
                    committed_indices.add(idx)
                    _emit(doc_id, existing)
                    return True
                committed = _commit_rendered_pdf(
                    render_dir=rdir,
                    document_id=doc_id,
                    digest=digest,
                    engine_name=engine_name,
                    tmp_pdf=tmp_pdf,
                )
            except Exception as exc:
                logger.debug("Failed committing batch-rendered PPTX %s: %s", pptx_path.name, exc)
                committed = None
            finally:
                lock.release()

            if committed is not None:
                committed_indices.add(idx)
                logger.info(
                    "Batch-rendered PPTX '%s' (%d slides) via %s",
                    pptx_path.name,
                    committed.page_count,
                    engine_name,
                )
                _emit(doc_id, committed)
                return True
            return False

        _run_batch_com_via_cscript(
            prog_ids,
            proc_img,
            [(p, t) for _, p, _, _, t in staged],
            timeout_sec=_DEFAULT_TIMEOUT_SEC,
            on_index_done=lambda i: _try_commit_staged(i, blocking=False),
        )

        # Now that _COM_RENDER_LOCK is released, safely commit any remaining rendered PDFs with blocking doc_lock
        still_pending: list[tuple[str, Path, str]] = []
        for idx, (doc_id, pptx_path, digest, _rdir, tmp_pdf) in enumerate(staged):
            if idx not in committed_indices and not _try_commit_staged(idx, blocking=True):
                still_pending.append((doc_id, pptx_path, digest))
            try:
                tmp_pdf.unlink(missing_ok=True)
            except OSError:
                pass
        if not committed_indices:
            failed_com_engines.add(engine_name)
        remaining = still_pending

    # Fast path B: Remaining files (single PPTX, COM fallback, or parallel host LibreOffice)
    if remaining:
        com_still_viable = (
            (has_ppt and "powerpoint" not in failed_com_engines)
            or (bool(wps_prog) and "wps" not in failed_com_engines)
        )
        max_workers = _LO_CONCURRENCY if (not com_still_viable and has_lo) else 1
        if max_workers <= 1 or len(remaining) == 1:
            for doc_id, pptx_path, digest in remaining:
                res = ensure_pptx_rendered_pdf(
                    notebook_root,
                    doc_id,
                    pptx_path,
                    sha256=digest,
                    allow_native=True,
                    skip_engines=failed_com_engines,
                )
                _emit(doc_id, res)
        else:
            with ThreadPoolExecutor(max_workers=max_workers) as pool:
                fut_map = {
                    pool.submit(
                        ensure_pptx_rendered_pdf,
                        notebook_root,
                        doc_id,
                        pptx_path,
                        sha256=digest,
                        allow_native=True,
                        skip_engines=failed_com_engines,
                    ): doc_id
                    for doc_id, pptx_path, digest in remaining
                }
                for fut in as_completed(fut_map):
                    did = fut_map[fut]
                    try:
                        res = fut.result()
                    except Exception:
                        res = PptxRenderResult(pdf_path=None, engine="fallback")
                    _emit(did, res)

    return results

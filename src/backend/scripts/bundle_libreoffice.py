"""Build a self-contained trimmed LibreOffice runtime dedicated to headless PPTX -> PDF rendering.

Usage:
    conda run -n NAenv python src/backend/scripts/bundle_libreoffice.py \\
        --source "<path-to-libreoffice-install>" \\
        --verify-pptx "testdata/工业互联网课件/ppt/第1章_物联网概述.pptx"

No user-specific absolute paths are hardcoded; pass `--source` or set `LIBREOFFICE_SOURCE_DIR`.
The destination directory (`src/backend/vendor/libreoffice/` by default) is gitignored.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pymupdf

BACKEND_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DEST = BACKEND_ROOT / "vendor" / "libreoffice"

SKIP_TOP_LEVEL_DIRS = {
    "help",
    "readmes",
    "sdk",
}
SKIP_TOP_LEVEL_GLOBS = (
    "*.msi",
    "CREDITS.*",
    "update-settings.ini",
)

SKIP_SHARE_DIRS = {
    "extensions",
    "gallery",
    "xpdfimport",
    "template",
    "wizards",
    "basic",
    "firebird",
    "Scripts",
    "autocorr",
    "autotext",
    "labels",
    "numbertext",
    "tipoftheday",
    "classification",
    "emojiconfig",
    "theme_definitions",
    "xslt",
    "palette",
    "fingerprint",
    "dtd",
    "themes",
    "toolbarmode",
}

SKIP_SHARE_CONFIG_GLOBS = (
    "images_*.zip",
)

# Non-Impress desktop UI definition directories under share/config/soffice.cfg/
SKIP_SOFFICE_CFG_DIRS = {
    "cui",
    "dbaccess",
    "fps",
    "writerperfect",
    "xmlsec",
}

SKIP_SOFFICE_CFG_MODULES = {
    "BasicIDE",
    "dbreport",
    "dbapp",
    "dbbrowser",
    "dbquery",
    "dbrelation",
    "dbtable",
    "dbtdata",
    "sabpilot",
    "sbibliography",
    "scalc",
    "scanner",
    "sdraw",
    "sglobal",
    "spropctrlr",
    "sweb",
    "swform",
    "swreport",
    "swriter",
    "swxform",
}

SKIP_PROGRAM_DIRS = (
    "python-core-*",
    "classes",
    "shlxthdl",
    "wizards",
    "__pycache__",
    "intl",
)

# Non-Impress modules & desktop GUI entrypoints safely pruned for headless PPTX -> PDF export.
# Keeps mergedlo.dll (and its static PE imports), sdlo.dll, skialo.dll, pdfiumlo.dll, smlo.dll,
# libcrypto-3/libssl-3 (dynamically loaded by PDF/OOXML export), icu*, chart*, oox*, etc.
SKIP_PROGRAM_FILES = {
    "swlo.dll",
    "sclo.dll",
    "scfiltlo.dll",
    "scuilo.dll",
    "mswordlo.dll",
    "sw_writerfilterlo.dll",
    "swuilo.dll",
    "vbaobjlo.dll",
    "vbaswobjlo.dll",
    "engine12.dll",
    "python312.dll",
    "pythonloaderlo.dll",
    "python.exe",
    "xpdfimport.exe",
    "dbalo.dll",
    "dbulo.dll",
    "dbpool2.dll",
    "sbase.exe",
    "scalc.exe",
    "swriter.exe",
    "smath.exe",
    "sweb.exe",
    "simpress.exe",
    "sdraw.exe",
    "quickstart.exe",
    "senddoc.exe",
    "unopkg.exe",
    "unopkg.bin",
    "unopkg.com",
    "regmerge.exe",
    "regview.exe",
    "odbcconfig.exe",
    "gengal.exe",
    # PE-verified unreferenced DB / GUI / updater binaries (safe for headless Impress PDF export)
    "postgresql-sdbc-impllo.dll",
    "libpq.dll",
    "pcrlo.dll",
    "pdfimportlo.dll",
    "deploymentgui.dll",
    "scnlo.dll",
    "jdbclo.dll",
    "hsqldb.dll",
    "dbplo.dll",
    "abplo.dll",
    "calclo.dll",
    "updater.exe",
    "mar.exe",
    "minidump_upload.exe",
    "gpgme-w32spawn.exe",
}


def _matches_any(name: str, patterns: tuple[str, ...]) -> bool:
    lower = name.lower()
    return any(fnmatch.fnmatch(lower, pat.lower()) for pat in patterns)


def _dir_size_bytes(path: Path) -> tuple[int, int]:
    total = 0
    files = 0
    for root, _, names in os.walk(path):
        for fn in names:
            fp = Path(root) / fn
            try:
                total += fp.stat().st_size
                files += 1
            except OSError:
                pass
    return total, files


def trim_and_copy_libreoffice(source: Path, dest: Path) -> dict[str, object]:
    src = source.resolve()
    soffice_src = src / "program" / "soffice.exe"
    if not soffice_src.is_file():
        raise FileNotFoundError(f"Expected LibreOffice binary not found: {soffice_src}")

    src_bytes, src_files = _dir_size_bytes(src)

    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True, exist_ok=True)

    skipped_files = 0
    copied_files = 0

    for entry in src.iterdir():
        name = entry.name
        if entry.is_dir():
            if name in SKIP_TOP_LEVEL_DIRS:
                continue
            if name == "share":
                _copy_share_dir(entry, dest / "share")
            elif name == "program":
                _copy_program_dir(entry, dest / "program")
            else:
                shutil.copytree(entry, dest / name)
        else:
            if _matches_any(name, SKIP_TOP_LEVEL_GLOBS):
                skipped_files += 1
                continue
            shutil.copy2(entry, dest / name)
            copied_files += 1

    dst_bytes, dst_files = _dir_size_bytes(dest)
    manifest = {
        "schema_version": 1,
        "bundled_at": int(time.time()),
        "source_bytes": src_bytes,
        "source_files": src_files,
        "bundled_bytes": dst_bytes,
        "bundled_files": dst_files,
        "saved_bytes": max(0, src_bytes - dst_bytes),
        "saved_pct": round((1.0 - dst_bytes / max(1, src_bytes)) * 100.0, 2),
        "entrypoint": "program/soffice.exe",
    }
    (dest / "bundle_manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return manifest


def _copy_share_dir(src_share: Path, dst_share: Path) -> None:
    dst_share.mkdir(parents=True, exist_ok=True)
    for entry in src_share.iterdir():
        if entry.is_dir():
            if entry.name in SKIP_SHARE_DIRS:
                continue
            if entry.name == "config":
                _copy_share_config(entry, dst_share / "config")
            else:
                shutil.copytree(entry, dst_share / entry.name)
        else:
            shutil.copy2(entry, dst_share / entry.name)


def _copy_share_config(src_cfg: Path, dst_cfg: Path) -> None:
    dst_cfg.mkdir(parents=True, exist_ok=True)
    for entry in src_cfg.iterdir():
        if entry.is_dir():
            if entry.name == "soffice.cfg":
                _copy_soffice_cfg(entry, dst_cfg / "soffice.cfg")
            else:
                shutil.copytree(entry, dst_cfg / entry.name)
        else:
            if _matches_any(entry.name, SKIP_SHARE_CONFIG_GLOBS):
                continue
            shutil.copy2(entry, dst_cfg / entry.name)


def _copy_soffice_cfg(src_soffice_cfg: Path, dst_soffice_cfg: Path) -> None:
    dst_soffice_cfg.mkdir(parents=True, exist_ok=True)
    for entry in src_soffice_cfg.iterdir():
        if entry.is_dir():
            if entry.name in SKIP_SOFFICE_CFG_DIRS:
                continue
            if entry.name == "modules":
                dst_mods = dst_soffice_cfg / "modules"
                dst_mods.mkdir(parents=True, exist_ok=True)
                for mod in entry.iterdir():
                    if mod.is_dir():
                        if mod.name in SKIP_SOFFICE_CFG_MODULES:
                            continue
                        shutil.copytree(mod, dst_mods / mod.name)
                    else:
                        shutil.copy2(mod, dst_mods / mod.name)
            else:
                shutil.copytree(entry, dst_soffice_cfg / entry.name)
        else:
            shutil.copy2(entry, dst_soffice_cfg / entry.name)


def prune_existing_bundle(dest: Path) -> dict[str, object]:
    """Apply the latest pruning rules in-place to an existing vendor/libreoffice bundle."""
    root = dest.resolve()
    before_bytes, before_files = _dir_size_bytes(root)

    share_dir = root / "share"
    if share_dir.is_dir():
        for name in SKIP_SHARE_DIRS:
            cand = share_dir / name
            if cand.is_dir():
                shutil.rmtree(cand, ignore_errors=True)
        soffice_cfg = share_dir / "config" / "soffice.cfg"
        if soffice_cfg.is_dir():
            for name in SKIP_SOFFICE_CFG_DIRS:
                cand = soffice_cfg / name
                if cand.is_dir():
                    shutil.rmtree(cand, ignore_errors=True)
            mods_dir = soffice_cfg / "modules"
            if mods_dir.is_dir():
                for name in SKIP_SOFFICE_CFG_MODULES:
                    cand = mods_dir / name
                    if cand.is_dir():
                        shutil.rmtree(cand, ignore_errors=True)

    prog_dir = root / "program"
    if prog_dir.is_dir():
        for entry in list(prog_dir.iterdir()):
            if entry.is_dir() and _matches_any(entry.name, SKIP_PROGRAM_DIRS):
                shutil.rmtree(entry, ignore_errors=True)
            elif entry.is_file() and entry.name.lower() in SKIP_PROGRAM_FILES:
                try:
                    entry.unlink(missing_ok=True)
                except OSError:
                    pass

    after_bytes, after_files = _dir_size_bytes(root)
    manifest_path = root / "bundle_manifest.json"
    orig_source_bytes = before_bytes
    orig_source_files = before_files
    if manifest_path.is_file():
        try:
            old = json.loads(manifest_path.read_text(encoding="utf-8"))
            orig_source_bytes = int(old.get("source_bytes") or before_bytes)
            orig_source_files = int(old.get("source_files") or before_files)
        except Exception:
            pass
    manifest = {
        "schema_version": 1,
        "bundled_at": int(time.time()),
        "source_bytes": orig_source_bytes,
        "source_files": orig_source_files,
        "bundled_bytes": after_bytes,
        "bundled_files": after_files,
        "saved_bytes": max(0, orig_source_bytes - after_bytes),
        "saved_pct": round((1.0 - after_bytes / max(1, orig_source_bytes)) * 100.0, 2),
        "pruned_delta_bytes": max(0, before_bytes - after_bytes),
        "entrypoint": "program/soffice.exe",
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return manifest


def _copy_program_dir(src_prog: Path, dst_prog: Path) -> None:
    dst_prog.mkdir(parents=True, exist_ok=True)
    for entry in src_prog.iterdir():
        if entry.is_dir():
            if _matches_any(entry.name, SKIP_PROGRAM_DIRS):
                continue
            shutil.copytree(entry, dst_prog / entry.name)
        else:
            if entry.name.lower() in SKIP_PROGRAM_FILES:
                continue
            shutil.copy2(entry, dst_prog / entry.name)


def verify_bundled_render(dest: Path, pptx_paths: list[Path], timeout_sec: float = 60.0) -> list[dict[str, object]]:
    """Run isolated headless PPTX -> PDF conversion using ONLY the bundled runtime."""
    soffice_exe = dest / "program" / "soffice.exe"
    if not soffice_exe.is_file():
        raise FileNotFoundError(f"Bundled soffice.exe missing at {soffice_exe}")

    results: list[dict[str, object]] = []
    # Strip host LibreOffice / Office directories from PATH to guarantee zero external DLL leakage
    clean_env = {
        "SYSTEMROOT": os.environ.get("SYSTEMROOT", r"C:\Windows"),
        "WINDIR": os.environ.get("WINDIR", r"C:\Windows"),
        "TEMP": os.environ.get("TEMP", tempfile.gettempdir()),
        "TMP": os.environ.get("TMP", tempfile.gettempdir()),
        "PATH": os.pathsep.join(
            [
                str(soffice_exe.parent),
                os.path.join(os.environ.get("SYSTEMROOT", r"C:\Windows"), "System32"),
            ]
        ),
    }

    for pptx in pptx_paths:
        src = pptx.resolve()
        if not src.is_file():
            raise FileNotFoundError(f"Verification PPTX not found: {src}")
        with tempfile.TemporaryDirectory(prefix="na_lo_verify_") as td:
            td_path = Path(td)
            profile_dir = td_path / "profile"
            out_dir = td_path / "out"
            profile_dir.mkdir(parents=True, exist_ok=True)
            out_dir.mkdir(parents=True, exist_ok=True)
            cmd = [
                str(soffice_exe),
                f"-env:UserInstallation={profile_dir.resolve().as_uri()}",
                "--headless",
                "--nologo",
                "--nodefault",
                "--norestore",
                "--convert-to",
                "pdf",
                "--outdir",
                str(out_dir),
                str(src),
            ]
            t0 = time.perf_counter()
            proc = subprocess.run(
                cmd,
                env=clean_env,
                capture_output=True,
                timeout=timeout_sec,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            pdfs = list(out_dir.glob("*.pdf"))
            if proc.returncode != 0 or not pdfs:
                stderr = (proc.stderr or b"").decode("utf-8", errors="ignore").strip()
                stdout = (proc.stdout or b"").decode("utf-8", errors="ignore").strip()
                raise RuntimeError(
                    f"Bundled LibreOffice verification failed for {src.name} "
                    f"(rc={proc.returncode}): stderr={stderr!r} stdout={stdout!r}"
                )
            with pymupdf.open(str(pdfs[0])) as doc:
                pages = int(len(doc))
                pdf_size = pdfs[0].stat().st_size
            if pages <= 0:
                raise RuntimeError(f"Rendered PDF has 0 pages for {src.name}")
            results.append(
                {
                    "file": src.name,
                    "pages": pages,
                    "pdf_kb": round(pdf_size / 1024.0, 1),
                    "elapsed_ms": round(elapsed_ms, 1),
                }
            )
    return results


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Copy and trim LibreOffice into a self-contained headless PPTX renderer."
    )
    parser.add_argument(
        "--source",
        default=os.environ.get("LIBREOFFICE_SOURCE_DIR", ""),
        help="Path to source LibreOffice installation directory (or set LIBREOFFICE_SOURCE_DIR).",
    )
    parser.add_argument(
        "--dest",
        default=str(DEFAULT_DEST),
        help=f"Target bundled directory (default: {DEFAULT_DEST}).",
    )
    parser.add_argument(
        "--prune-in-place",
        action="store_true",
        help="Prune an existing bundled runtime at --dest in-place without requiring --source.",
    )
    parser.add_argument(
        "--verify-pptx",
        action="append",
        default=[],
        help="Optional .pptx file(s) to render via the trimmed runtime to verify completeness.",
    )
    args = parser.parse_args(argv)
    dest = Path(args.dest)
    if args.prune_in_place:
        manifest = prune_existing_bundle(dest)
        print(
            f"PRUNED_LIBREOFFICE: bundled={manifest['bundled_bytes'] / 1048576:.2f}MB "
            f"(delta=-{manifest['pruned_delta_bytes'] / 1048576:.2f}MB, "
            f"total saved {manifest['saved_pct']}%, files={manifest['bundled_files']})"
        )
    else:
        if not args.source:
            parser.error("Please pass --source <libreoffice_dir> or set LIBREOFFICE_SOURCE_DIR.")
        source = Path(args.source)
        manifest = trim_and_copy_libreoffice(source, dest)
        print(
            f"BUNDLED_LIBREOFFICE: source={manifest['source_bytes'] / 1048576:.2f}MB "
            f"-> bundled={manifest['bundled_bytes'] / 1048576:.2f}MB "
            f"(saved {manifest['saved_pct']}%, files={manifest['bundled_files']})"
        )

    if args.verify_pptx:
        ver_results = verify_bundled_render(dest, [Path(p) for p in args.verify_pptx])
        for item in ver_results:
            print(
                f"VERIFY_OK: {item['file']} -> {item['pages']} pages, "
                f"{item['pdf_kb']} KB in {item['elapsed_ms']} ms"
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

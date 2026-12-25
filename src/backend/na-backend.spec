# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller --onedir build spec for NotebookAssistant standalone Python backend (na-backend.exe)."""

from PyInstaller.utils.hooks import collect_data_files, collect_submodules

datas = []
datas += collect_data_files("tiktoken_ext")
datas += collect_data_files("docx")
datas += collect_data_files("pptx")
datas += collect_data_files("certifi")

hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    "tiktoken_ext.openai_public",
    "keyring.backends.Windows",
    "win32ctypes.pywin32",
    "win32ctypes.pywin32.pywintypes",
    "win32ctypes.pywin32.win32cred",
    "multipart",
    "python_multipart",
    "email.mime.multipart",
    "email.mime.text",
]
hiddenimports += collect_submodules("tiktoken_ext")
hiddenimports += collect_submodules("keyring.backends")
hiddenimports += collect_submodules("markdown_it")

excludes = [
    "pytest",
    "_pytest",
    "tkinter",
    "_tkinter",
    "matplotlib",
    "scipy",
    "numpy",
    "pandas",
    "IPython",
    "jupyter",
    "notebook",
    "PyQt5",
    "PyQt6",
    "PySide6",
    "wx",
    "test",
    "unittest",
    "logfire",
    "pip",
    "wheel",
    "pygments",
    "rich",
    "jedi",
    "parso",
    "babel",
    "docutils",
    "sphinx",
    "xmlrpc",
    "pydoc",
    "doctest",
    "lib2to3",
    "ensurepip",
    "venv",
    "idlelib",
    "turtledemo",
    "PIL.ImageQt",
    "PIL.ImageTk",
]

a = Analysis(
    ["run_server.py"],
    pathex=["."],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
    optimize=1,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="na-backend",
    contents_directory="lib",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="na-backend",
)

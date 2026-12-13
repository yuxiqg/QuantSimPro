# -*- mode: python ; coding: utf-8 -*-
import os
import ssl
from PyInstaller.utils.hooks import collect_data_files, collect_submodules

datas = [
    ("../frontend/dist", "static"),
]
_codex_pem = os.path.join(os.path.dirname(ssl.__file__), "codex-rejected-cas.pem")
if os.path.isfile(_codex_pem):
    datas.append((_codex_pem, "."))
datas += collect_data_files("tzdata")
datas += collect_data_files("exchange_calendars")
datas += collect_data_files("certifi")
datas += collect_data_files("webview", includes=["lib/**/*.dll", "lib/*.dll", "js/**/*"])
datas += collect_data_files("pythonnet", includes=["runtime/*.dll"])
datas += collect_data_files("clr_loader", includes=["ffi/dlls/**/*.dll"])

hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.protocols.websockets.websockets_impl",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "sqlalchemy.dialects.sqlite.aiosqlite",
    "aiosqlite",
    "sqlite3",
    "greenlet",
    "app",
    "app.main",
    "app.auth",
    "app.core",
    "app.db",
    "app.hub",
    "app.market",
    "app.portfolio",
    "app.schemas",
    "app.trading",
    "app.replay",
    "app.histstore",
    "webview.platforms.winforms",
    "webview.platforms.edgechromium",
    "clr",
    "pythonnet",
]
hiddenimports += collect_submodules("exchange_calendars")
hiddenimports += collect_submodules("websockets")
hiddenimports += collect_submodules("tzdata")

a = Analysis(
    ["launcher.py"],
    pathex=["."],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=["pyi_rth_ssl_pem.py"],
    excludes=["tkinter", "matplotlib", "pytest", "IPython"],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="QuantSimPro",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    icon="quantsim.ico",
    contents_directory="_terminal" if os.getenv("QUANTSIM_SIDE_BY_SIDE") == "1" else "_desktop",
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
    name="QuantSimPro",
)

"""QuantSim Pro 桌面启动器，源码模式也支持浏览器访问。"""

import ctypes
import os
import socket
import sys
import tempfile
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

import uvicorn

HOST = os.getenv("QUANTSIM_HOST", "127.0.0.1")
FROZEN = getattr(sys, "frozen", False)
SELF_TEST = "--self-test" in sys.argv
DESKTOP = SELF_TEST or ((FROZEN or "--desktop" in sys.argv) and os.getenv("QUANTSIM_NO_BROWSER") != "1")
PREFERRED_PORT = int(os.getenv("QUANTSIM_PORT", "18761" if DESKTOP else "8000"))
TITLE = "QuantSim Pro"


def _apply_titlebar_theme(dark: bool = True) -> None:
    """Sync Windows 10/11 native titlebar color with app dark/light theme via DWM."""
    try:
        user32 = ctypes.windll.user32
        dwmapi = ctypes.windll.dwmapi
        user32.FindWindowW.restype = ctypes.c_void_p
        hwnd = user32.FindWindowW(None, TITLE)
        if not hwnd:
            return
        hwnd_p = ctypes.c_void_p(hwnd)
        use_dark = ctypes.c_int(1 if dark else 0)
        # DWMWA_USE_IMMERSIVE_DARK_MODE (20 for Win10 20H1+/Win11, 19 for older Win10)
        for attr in (20, 19):
            dwmapi.DwmSetWindowAttribute(hwnd_p, attr, ctypes.byref(use_dark), ctypes.sizeof(use_dark))
        # Win11 DWMWA_BORDER_COLOR (34), DWMWA_CAPTION_COLOR (35) & DWMWA_TEXT_COLOR (36), COLORREF = 0x00BBGGRR
        border_color = ctypes.c_uint32(0x00160F0B if dark else 0x00E2E8F0)
        caption_color = ctypes.c_uint32(0x00160F0B if dark else 0x00FFFFFF)
        text_color = ctypes.c_uint32(0x00F8F2ED if dark else 0x0020120B)
        dwmapi.DwmSetWindowAttribute(hwnd_p, 34, ctypes.byref(border_color), ctypes.sizeof(border_color))
        dwmapi.DwmSetWindowAttribute(hwnd_p, 35, ctypes.byref(caption_color), ctypes.sizeof(caption_color))
        dwmapi.DwmSetWindowAttribute(hwnd_p, 36, ctypes.byref(text_color), ctypes.sizeof(text_color))
        # Force non-client frame repaint to eliminate stale light border artifacts
        user32.SetWindowPos(hwnd_p, None, 0, 0, 0, 0, 0x0027)
    except Exception:
        pass


class _DesktopApi:
    def set_titlebar_theme(self, theme: str) -> None:
        _apply_titlebar_theme(theme != "light")


def is_quantsim_running(host: str, port: int) -> bool:
    try:
        with urllib.request.urlopen(
            f"http://{host}:{port}/api/v1/markets/fx-rates", timeout=1.5
        ) as resp:
            return resp.status == 200
    except (OSError, ValueError):
        return False


def is_port_free(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.3)
        return sock.connect_ex((host, port)) != 0


def choose_port(host: str, preferred: int) -> tuple[int, bool]:
    """返回 (port, already_running)。"""
    if not is_port_free(host, preferred):
        if is_quantsim_running(host, preferred):
            return preferred, True
        for candidate in range(preferred + 1, preferred + 30):
            if is_port_free(host, candidate):
                return candidate, False
        raise RuntimeError(f"端口 {preferred}~{preferred + 29} 均被占用，请关闭占用程序后重试。")
    return preferred, False


def open_browser_when_ready(url: str, host: str, port: int) -> None:
    for _ in range(40):
        if is_quantsim_running(host, port):
            webbrowser.open(url)
            return
        time.sleep(0.25)


def desktop(app):
    import webview

    from app.core import DATA

    user32 = ctypes.windll.user32
    kernel = ctypes.windll.kernel32
    kernel.CreateMutexW.restype = ctypes.c_void_p
    mutex = None if SELF_TEST else kernel.CreateMutexW(None, False, "Local\\QuantSimPro.Desktop")
    if mutex and kernel.GetLastError() == 183:
        user32.FindWindowW.restype = ctypes.c_void_p
        handle = user32.FindWindowW(None, TITLE)
        if handle:
            user32.ShowWindow(ctypes.c_void_p(handle), 9)
            user32.SetForegroundWindow(ctypes.c_void_p(handle))
        return
    host = "127.0.0.1"
    port = next(p for p in range(PREFERRED_PORT, PREFERRED_PORT + 30) if is_port_free(host, p))
    server = uvicorn.Server(uvicorn.Config(app, host=host, port=port, log_level="warning",
                                           timeout_graceful_shutdown=6, use_colors=False))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        for _ in range(200):
            if server.started or not thread.is_alive():
                break
            time.sleep(0.1)
        if not server.started:
            raise RuntimeError("本机交易服务启动失败")
        window = webview.create_window(
            TITLE, f"http://{host}:{port}", width=1440, height=940,
            min_size=(1080, 680), background_color="#06080C", maximized=not SELF_TEST, hidden=SELF_TEST,
            js_api=_DesktopApi(),
        )
        passed = threading.Event()

        def on_shown():
            _apply_titlebar_theme(True)

        window.events.shown += on_shown
        window.events.loaded += on_shown

        def verify():
            try:
                if window.events.loaded.wait(25):
                    for _ in range(50):
                        if window.evaluate_js("document.body.innerText.includes('行情大厅') || document.body.innerText.includes('历史')"):
                            passed.set()
                            break
                        time.sleep(0.1)
            finally:
                window.destroy()

        webview.start(verify if SELF_TEST else None, gui="edgechromium", private_mode=SELF_TEST,
                      storage_path=None if SELF_TEST else str(DATA / "WebView2"))
        if SELF_TEST and not passed.is_set():
            raise RuntimeError("桌面页面未能加载")
    finally:
        server.should_exit = True
        thread.join(12)
        if SELF_TEST and thread.is_alive():
            raise RuntimeError("交易服务未能退出")


def main() -> None:
    if getattr(sys, "frozen", False):
        base_dir = Path(sys.executable).resolve().parent
    else:
        base_dir = Path(__file__).resolve().parent
        if str(base_dir) not in sys.path:
            sys.path.insert(0, str(base_dir))
    os.chdir(base_dir)

    from app.main import app as fastapi_app

    if DESKTOP:
        desktop(fastapi_app)
        return

    port, already_running = choose_port(HOST, PREFERRED_PORT)
    url = f"http://{HOST}:{port}"

    print("=" * 56)
    print("  QuantSim Pro · 实时多市场股票交易终端")
    print("=" * 56)

    if already_running:
        print(f"  检测到服务已在运行：{url}")
        print("  正在为您打开浏览器...")
        webbrowser.open(url)
        time.sleep(1.5)
        return

    print(f"  访问地址：{url}")
    print(f"  接口文档：{url}/docs")
    print("  数据范围：A股 / 美股 / 港股")
    print("-" * 56)
    print("  提示：保持本窗口开启即可使用；关闭窗口或按 Ctrl+C 停止服务。")
    print("=" * 56)

    if os.getenv("QUANTSIM_NO_BROWSER", "").lower() not in {"1", "true", "yes"}:
        threading.Thread(
            target=open_browser_when_ready, args=(url, HOST, port), daemon=True
        ).start()

    uvicorn.run(
        fastapi_app,
        host=HOST,
        port=port,
        log_level="warning",
    )


if __name__ == "__main__":
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")  # noqa: SIM115 - process-wide stream for windowed boot
    if sys.stderr is None:
        sys.stderr = sys.stdout
    if SELF_TEST:
        with tempfile.TemporaryDirectory() as tmp:
            os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///" + (Path(tmp) / "test.db").as_posix()
            os.environ["JWT_SECRET"] = os.urandom(32).hex()
            try:
                main()
            except Exception:
                if not FROZEN:
                    raise
                import traceback
                Path(sys.executable).with_suffix(".self-test.log").write_text(traceback.format_exc(), encoding="utf-8")
                raise SystemExit(1) from None
            print("Desktop self-test passed")
    elif DESKTOP:
        try:
            main()
        except Exception as exc:
            ctypes.windll.user32.MessageBoxW(None, f"启动失败，请检查 WebView2 和目录权限。\n{exc}", TITLE, 16)
            raise SystemExit(1) from exc
    else:
        main()

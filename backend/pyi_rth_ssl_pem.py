"""PyInstaller runtime hook: load bundled codex-rejected-cas.pem via cadata when frozen."""

import os
import ssl
import sys

if getattr(sys, "frozen", False):
    pem_path = os.path.join(getattr(sys, "_MEIPASS", ""), "codex-rejected-cas.pem")
    _pem_data = None
    if os.path.isfile(pem_path):
        with open(pem_path, "r", encoding="ascii") as _f:
            _pem_data = _f.read()

    _base_new = ssl._SSLContext.__new__

    def _frozen_ssl_new(cls, protocol=ssl.PROTOCOL_TLS, *args, **kwargs):
        ctx = _base_new(cls, protocol)
        if _pem_data:
            try:
                ssl._SSLContext.load_verify_locations(ctx, cadata=_pem_data)
            except Exception:
                pass
        return ctx

    ssl.SSLContext.__new__ = staticmethod(_frozen_ssl_new)

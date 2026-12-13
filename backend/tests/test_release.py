import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from package_release import deploy_to_live, package


class Release(unittest.TestCase):
    def test_archive_excludes_user_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            app = folder / "QuantSimPro"
            (app / "_desktop/static").mkdir(parents=True)
            (app / "_desktop/static/index.html").touch()
            (app / "QuantSimPro.exe").touch()
            (app / "data").mkdir()
            for name in (".jwt-secret", "quantsim.db", "quantsim.db-wal"):
                (app / "data" / name).touch()
            archive_path = package(folder, "v1.0.0")
            self.assertEqual(archive_path.name, "QuantSimPro-v1.0.0.zip")
            with ZipFile(archive_path) as archive:
                self.assertEqual(set(archive.namelist()), {
                    "QuantSimPro/QuantSimPro.exe", "QuantSimPro/_desktop/static/index.html",
                })
            self.assertTrue((app / "data/quantsim.db").exists())
            (app / "_desktop/.jwt-secret").touch()
            with self.assertRaises(ValueError):
                package(folder, "v1.0.1")

    def test_deploy_to_live_replaces_runtime_and_preserves_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "v1.2.5" / "QuantSimPro"
            (src / "_desktop/static").mkdir(parents=True)
            (src / "_desktop/static/index.html").write_text("new-ui", encoding="utf-8")
            (src / "QuantSimPro.exe").write_bytes(b"new-exe-bytes")

            live = root / "QuantSimPro"
            (live / "_desktop/static").mkdir(parents=True)
            (live / "_desktop/static/index.html").write_text("old-ui", encoding="utf-8")
            (live / "_desktop/stale.dll").write_bytes(b"stale")
            (live / "QuantSimDesktop.exe").write_bytes(b"old-exe-bytes")
            (live / "data/WebView2").mkdir(parents=True)
            (live / "data/quantsim.db").write_bytes(b"user-db-content")
            (live / "data/history_bars.db").write_bytes(b"history-db-content")
            (live / "data/.jwt-secret").write_text("keep-secret", encoding="utf-8")

            deploy_to_live(src, live, "1.2.5")

            self.assertEqual((live / "_desktop/static/index.html").read_text(encoding="utf-8"), "new-ui")
            self.assertFalse((live / "_desktop/stale.dll").exists())
            self.assertEqual((live / "QuantSimPro.exe").read_bytes(), b"new-exe-bytes")
            self.assertEqual((live / "QuantSimDesktop.exe").read_bytes(), b"new-exe-bytes")
            self.assertEqual((live / "VERSION").read_text(encoding="utf-8").strip(), "1.2.5")
            # All user data must remain completely untouched
            self.assertEqual((live / "data/quantsim.db").read_bytes(), b"user-db-content")
            self.assertEqual((live / "data/history_bars.db").read_bytes(), b"history-db-content")
            self.assertEqual((live / "data/.jwt-secret").read_text(encoding="utf-8"), "keep-secret")
            self.assertTrue((live / "data/WebView2").is_dir())

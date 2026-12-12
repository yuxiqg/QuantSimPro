import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from package_release import package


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

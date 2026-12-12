"""Build a clean versioned desktop release (e.g. release/v1.1.0/QuantSimPro-v1.1.0.zip)."""

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

BACKEND = Path(__file__).resolve().parent
ROOT = BACKEND.parent
VERSION_FILE = ROOT / "VERSION"
FRONTEND_PKG = ROOT / "frontend" / "package.json"
SEMVER = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$")


def read_version() -> str:
    if VERSION_FILE.is_file():
        raw = VERSION_FILE.read_text(encoding="utf-8").strip()
        if raw:
            return raw.lstrip("v")
    if FRONTEND_PKG.is_file():
        data = json.loads(FRONTEND_PKG.read_text(encoding="utf-8"))
        if data.get("version"):
            return str(data["version"]).lstrip("v")
    return "1.1.0"


def bump_version(current: str, part: str) -> str:
    match = SEMVER.match(current)
    if not match:
        raise ValueError(f"无法解析当前版本号: {current}")
    major, minor, patch = map(int, match.groups())
    if part == "major":
        return f"{major + 1}.0.0"
    if part == "minor":
        return f"{major}.{minor + 1}.0"
    return f"{major}.{minor}.{patch + 1}"


def write_version(ver: str) -> None:
    clean = ver.lstrip("v")
    if not SEMVER.match(clean):
        raise ValueError(f"非法语义化版本号: {ver}")
    VERSION_FILE.write_text(clean + "\n", encoding="utf-8")
    if FRONTEND_PKG.is_file():
        data = json.loads(FRONTEND_PKG.read_text(encoding="utf-8"))
        if data.get("version") != clean:
            data["version"] = clean
            FRONTEND_PKG.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def package(folder: Path, tag: str) -> Path:
    app = folder / "QuantSimPro"
    exe = app / "QuantSimPro.exe"
    runtime = app / "_desktop"
    if not exe.is_file() or not (runtime / "static" / "index.html").is_file():
        raise RuntimeError("缺少程序或前端静态资源")
    files = [exe, *(p for p in runtime.rglob("*") if p.is_file())]
    for file in files:
        if not file.resolve().is_relative_to(app.resolve()) or file.name.lower().startswith(
            (".jwt-secret", "quantsim.db")
        ) or file.suffix.lower() in {".db", ".sqlite", ".sqlite3"}:
            raise ValueError(f"禁止打包本地数据或外部文件 {file}")
    archive = folder / f"QuantSimPro-{tag}.zip"
    with ZipFile(archive, "x", compression=ZIP_DEFLATED) as z:
        for file in files:
            z.write(file, file.relative_to(folder))
    return archive


def main() -> None:
    parser = argparse.ArgumentParser(description="Build versioned QuantSim Pro desktop release.")
    parser.add_argument("--version", help="Explicit semver (e.g. 1.1.0 or v1.1.0).")
    parser.add_argument("--bump", choices=["patch", "minor", "major"], help="Auto-increment version before building.")
    parser.add_argument("--overwrite", action="store_true", help="Overwrite existing target version directory.")
    parser.add_argument("--build-frontend", action="store_true", help="Run `npm run build` in frontend/ before packaging.")
    args = parser.parse_args()

    ver = read_version()
    if args.version:
        ver = args.version.lstrip("v")
        write_version(ver)
    elif args.bump:
        ver = bump_version(ver, args.bump)
        write_version(ver)

    tag = f"v{ver}"
    output = ROOT / "release" / tag
    if output.exists():
        if not args.overwrite:
            raise SystemExit(
                f"目标版本目录已存在: {output}\n"
                "请使用 --bump patch/minor/major 递增版本号，或传 --version / --overwrite。"
            )
        shutil.rmtree(output)

    if args.build_frontend:
        subprocess.run(["npm", "run", "build"], cwd=ROOT / "frontend", check=True, shell=True)

    output.mkdir(parents=True, exist_ok=False)
    subprocess.run(
        [
            sys.executable,
            "-m",
            "PyInstaller",
            "--distpath",
            str(output),
            "--workpath",
            str(BACKEND / "build"),
            "quantsim.spec",
        ],
        cwd=BACKEND,
        check=True,
    )
    archive = package(output, tag)
    print(f"VERSION {tag}")
    print(f"ZIP {archive}")


if __name__ == "__main__":
    main()

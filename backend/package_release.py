"""Build a clean versioned desktop release (e.g. release/v1.1.0/QuantSimPro-v1.1.0.zip)."""

import argparse
import json
import os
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
DEFAULT_DEPLOY_DIR = ROOT / "release" / "QuantSimPro"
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


def deploy_to_live(source_app: Path, target_app: Path, version: str) -> Path:
    """Safely replace runtime files in `target_app` (e.g. release/QuantSimPro) while preserving `data/`."""
    src_exe = source_app / "QuantSimPro.exe"
    src_runtime = source_app / "_desktop"
    if not src_exe.is_file() or not src_runtime.is_dir():
        raise RuntimeError(f"发布构建目录不完整，无法部署: {source_app}")

    target_app.mkdir(parents=True, exist_ok=True)
    dst_runtime = target_app / "_desktop"
    staging_runtime = target_app / "_desktop.new"
    backup_runtime = target_app / "_desktop.bak"
    dst_exe = target_app / "QuantSimPro.exe"
    staging_exe = target_app / "QuantSimPro.exe.new"
    legacy_exe = target_app / "QuantSimDesktop.exe"
    staging_legacy = target_app / "QuantSimDesktop.exe.new"

    def cleanup_staging() -> None:
        for p in (staging_runtime, staging_exe, staging_legacy):
            if p.is_dir():
                shutil.rmtree(p, ignore_errors=True)
            elif p.exists():
                p.unlink(missing_ok=True)

    cleanup_staging()
    if backup_runtime.exists():
        shutil.rmtree(backup_runtime, ignore_errors=True)

    shutil.copytree(src_runtime, staging_runtime)
    shutil.copy2(src_exe, staging_exe)
    sync_legacy = legacy_exe.is_file()
    if sync_legacy:
        shutil.copy2(src_exe, staging_legacy)

    moved_old_runtime = False
    try:
        if dst_runtime.exists():
            os.replace(dst_runtime, backup_runtime)
            moved_old_runtime = True
        os.replace(staging_runtime, dst_runtime)
        os.replace(staging_exe, dst_exe)
        if sync_legacy:
            os.replace(staging_legacy, legacy_exe)
    except PermissionError as exc:
        if dst_runtime.exists() and moved_old_runtime:
            shutil.rmtree(dst_runtime, ignore_errors=True)
        if moved_old_runtime and backup_runtime.exists() and not dst_runtime.exists():
            os.replace(backup_runtime, dst_runtime)
        cleanup_staging()
        raise RuntimeError(
            f"无法替换 {target_app}：程序可能正在运行，请先关闭 QuantSim Pro 窗口后重试（data 数据目录未受影响）。"
        ) from exc
    except OSError:
        if dst_runtime.exists() and moved_old_runtime:
            shutil.rmtree(dst_runtime, ignore_errors=True)
        if moved_old_runtime and backup_runtime.exists() and not dst_runtime.exists():
            os.replace(backup_runtime, dst_runtime)
        cleanup_staging()
        raise

    if backup_runtime.exists():
        shutil.rmtree(backup_runtime, ignore_errors=True)
    (target_app / "VERSION").write_text(version.lstrip("v") + "\n", encoding="utf-8")
    return target_app


def main() -> None:
    parser = argparse.ArgumentParser(description="Build versioned QuantSim Pro desktop release.")
    parser.add_argument("--version", help="Explicit semver (e.g. 1.1.0 or v1.1.0).")
    parser.add_argument("--bump", choices=["patch", "minor", "major"], help="Auto-increment version before building.")
    parser.add_argument("--overwrite", action="store_true", help="Overwrite existing target version directory.")
    parser.add_argument("--build-frontend", action="store_true", help="Run `npm run build` in frontend/ before packaging.")
    parser.add_argument("--no-deploy", action="store_true", help="Skip updating release/QuantSimPro after building.")
    parser.add_argument(
        "--deploy-dir",
        type=Path,
        default=DEFAULT_DEPLOY_DIR,
        help="Target live directory to update in-place while preserving data/ (default: release/QuantSimPro).",
    )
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
    if not args.no_deploy:
        deployed = deploy_to_live(output / "QuantSimPro", args.deploy_dir, ver)
        print(f"DEPLOYED {deployed} (data/ preserved)")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""把笔记目录里的所有普通文件按原相对路径打成一个 Zip；跳过已有压缩包、临时锁文件和打包输出目录。"""
import argparse
import json
import os
import sys
import zipfile
from pathlib import Path

for stream in (sys.stdout, sys.stderr):
    try:
        stream.reconfigure(encoding="utf-8")
    except Exception:
        pass

SKIP_EXTENSIONS = {".zip", ".tmp", ".part", ".bak", ".crdownload"}
SKIP_PREFIXES = ("~$", ".")


def pack(source: Path, output: Path):
    source = source.resolve()
    output = output.resolve()
    if not source.is_dir():
        raise RuntimeError(f"笔记目录不存在：{source}")
    output.parent.mkdir(parents=True, exist_ok=True)
    excluded_dir = output.parent
    temp = output.with_name(f".{output.name}.{os.getpid()}.tmp")
    files = []
    skipped = 0
    for current, dirs, names in os.walk(source, topdown=True, followlinks=False):
        current_path = Path(current)
        kept_dirs = []
        for name in sorted(dirs):
            path = current_path / name
            if path.is_symlink():
                skipped += 1
                continue
            try:
                if path.resolve() == excluded_dir:
                    skipped += 1
                    continue
            except OSError:
                skipped += 1
                continue
            kept_dirs.append(name)
        dirs[:] = kept_dirs
        for name in sorted(names):
            path = current_path / name
            if path.is_symlink() or not path.is_file():
                skipped += 1
                continue
            if name.startswith(SKIP_PREFIXES) or path.suffix.lower() in SKIP_EXTENSIONS:
                skipped += 1
                continue
            try:
                if path.resolve() in (output, temp):
                    skipped += 1
                    continue
            except OSError:
                skipped += 1
                continue
            files.append(path)

    total_bytes = sum(path.stat().st_size for path in files)
    if not files:
        raise RuntimeError("笔记目录里没有可打包的文件")
    try:
        with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as archive:
            for path in files:
                relative = path.relative_to(source).as_posix()
                archive.write(path, relative)
        os.replace(temp, output)
    except Exception:
        try:
            temp.unlink(missing_ok=True)
        except OSError:
            pass
        raise
    return {
        "ok": True,
        "files": len(files),
        "skipped": skipped,
        "bytes": total_bytes,
        "zipBytes": output.stat().st_size,
        "output": str(output),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", help="要打包的笔记根目录")
    parser.add_argument("output", help="输出的 ZIP 完整路径")
    args = parser.parse_args()
    try:
        result = pack(Path(args.source), Path(args.output))
        print(json.dumps(result, ensure_ascii=False))
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""把一门课程里的成品文件按原相对路径打成 ZIP；所有模式都排除 Markdown、旧压缩包、临时文件和输出目录。"""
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

SKIP_EXTENSIONS = {".zip", ".tmp", ".part", ".bak", ".crdownload", ".md", ".markdown", ".mdown", ".mkd"}
WORD_EXTENSIONS = {".docx", ".doc"}
HTML_EXTENSIONS = {".html", ".htm"}
SKIP_PREFIXES = ("~$", ".")
KIND_LABEL = {"all": "成品资料", "html": "HTML 文件", "word": "Word 文档"}


def allowed(path: Path, kind: str) -> bool:
    suffix = path.suffix.lower()
    if suffix in SKIP_EXTENSIONS:
        return False
    if kind == "html":
        return suffix in HTML_EXTENSIONS
    if kind == "word":
        return suffix in WORD_EXTENSIONS
    return True


def pack(source: Path, output: Path, prefix: str = "", kind: str = "all"):
    source = source.resolve()
    output = output.resolve()
    prefix = prefix.strip("/\\")
    if kind not in KIND_LABEL:
        raise RuntimeError(f"不支持的打包类型：{kind}")
    if not source.is_dir():
        raise RuntimeError(f"课程目录不存在：{source}")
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
            if name.startswith(SKIP_PREFIXES) or not allowed(path, kind):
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
        raise RuntimeError(f"本课程还没有可打包的{KIND_LABEL[kind]}（Markdown 不参与打包）")
    try:
        with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as archive:
            for path in files:
                relative = path.relative_to(source).as_posix()
                archive.write(path, f"{prefix}/{relative}" if prefix else relative)
        os.replace(temp, output)
    except Exception:
        try:
            temp.unlink(missing_ok=True)
        except OSError:
            pass
        raise
    return {
        "ok": True,
        "kind": kind,
        "files": len(files),
        "skipped": skipped,
        "bytes": total_bytes,
        "zipBytes": output.stat().st_size,
        "output": str(output),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", help="要打包的课程目录")
    parser.add_argument("output", help="输出的 ZIP 完整路径")
    parser.add_argument("--prefix", default="", help="可选：压缩包内顶层文件夹名（例如课程名）")
    parser.add_argument("--kind", choices=sorted(KIND_LABEL), default="all", help="all=全部成品（不含 Markdown）；html=仅 HTML；word=仅 Word")
    args = parser.parse_args()
    try:
        result = pack(Path(args.source), Path(args.output), args.prefix, args.kind)
        print(json.dumps(result, ensure_ascii=False))
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

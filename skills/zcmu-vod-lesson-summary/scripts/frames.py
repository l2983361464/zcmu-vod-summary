#!/usr/bin/env python3
"""从课堂录播抽帧并（可选）拼成带时间标记的总览图，供视觉阅读课件/板书。

用法：
  python frames.py --input "https://.../view5.mp4?auth_key=..." --out work/123/frames --interval 60
  python frames.py --input lesson.mp4 --out frames --interval 30 --start 0 --duration 600

输出：
  frame-0001.jpg ...  按 interval 秒抽取的画面
  frames.csv          文件名、帧号、时间秒
  sheet-1.jpg ...     每 cols×rows 帧一张总览图（需要 Pillow；没有就跳过）
"""
import argparse
import csv
import math
import subprocess
import sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--input", required=True, help="视频 URL 或本地文件")
    p.add_argument("--out", required=True)
    p.add_argument("--interval", type=float, default=60.0, help="每隔多少秒抽一帧")
    p.add_argument("--start", type=float, default=0.0)
    p.add_argument("--duration", type=float, default=None)
    p.add_argument("--width", type=int, default=1280)
    p.add_argument("--crop", default="", help="可选裁剪，格式 x:y:w:h（先裁后缩放）")
    p.add_argument("--cols", type=int, default=3)
    p.add_argument("--rows", type=int, default=3)
    args = p.parse_args()

    outdir = Path(args.out)
    outdir.mkdir(parents=True, exist_ok=True)
    for old in outdir.glob("frame-*.jpg"):
        old.unlink()

    vf = []
    if args.crop:
        x, y, w, h = args.crop.split(":")
        vf.append(f"crop={w}:{h}:{x}:{y}")
    vf.append(f"fps=1/{args.interval}")
    vf.append(f"scale={args.width}:-2")
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
    if args.start:
        cmd += ["-ss", str(args.start)]
    cmd += ["-i", args.input]
    if args.duration is not None:
        cmd += ["-t", str(args.duration)]
    cmd += ["-vf", ",".join(vf), "-q:v", "3", str(outdir / "frame-%04d.jpg")]
    subprocess.run(cmd, check=True)

    frames = sorted(outdir.glob("frame-*.jpg"))
    with open(outdir / "frames.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["file", "index", "seconds", "time"])
        for i, fp in enumerate(frames, 1):
            sec = args.start + (i - 1) * args.interval
            w.writerow([fp.name, i, round(sec, 1), f"{int(sec) // 60:02d}:{int(sec) % 60:02d}"])
    print(f"抽帧完成：{len(frames)} 张，输出 {outdir}")

    try:
        from PIL import Image, ImageDraw
    except Exception:
        print("未安装 Pillow，跳过总览图（pip install pillow 后可用）")
        return

    per = args.cols * args.rows
    sheets = []
    for si in range(0, len(frames), per):
        chunk = frames[si : si + per]
        if not chunk:
            continue
        with Image.open(chunk[0]) as first:
            fw, fh = first.size
        sheet = Image.new("RGB", (fw * args.cols, fh * args.rows), (30, 30, 30))
        draw = ImageDraw.Draw(sheet)
        for j, fp in enumerate(chunk):
            im = Image.open(fp).convert("RGB")
            im = im.resize((fw, fh))
            x = (j % args.cols) * fw
            y = (j // args.cols) * fh
            sheet.paste(im, (x, y))
            sec = args.start + (si + j) * args.interval
            label = f"F{si + j + 1:03d} {int(sec) // 60:02d}:{int(sec) % 60:02d}"
            draw.rectangle([x, y, x + 170, y + 28], fill=(0, 0, 0))
            draw.text((x + 6, y + 6), label, fill=(255, 255, 0))
        sp = outdir / f"sheet-{si // per + 1}.jpg"
        sheet.save(sp, quality=82)
        sheets.append(sp.name)
    print(f"总览图：{len(sheets)} 张 -> {', '.join(sheets)}")


if __name__ == "__main__":
    main()

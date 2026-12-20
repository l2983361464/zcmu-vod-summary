#!/usr/bin/env python3
"""用本机 faster-whisper 把课堂录音/视频转写成带时间戳的中文文字。

用法：
  python transcribe.py --input lesson.wav --out work/lesson-123/asr
  python transcribe.py --input "https://.../xxx.mp4?auth_key=..." --out work/lesson-123/asr

说明：
- 输入是 URL 时会让 ffmpeg 读取该地址（视频里通常带 auth_key，尽快使用）。
- 先统一做 loudnorm 响度标准化：云课堂录播（尤其课件通道）音量常低到 -40 dB 以下，
  不放大时 VAD 会判定无人声、Whisper 可能只吐提示词。
- --device auto 时优先 GPU（需要 ctranslate2 能加载 CUDA 库），失败自动退回 CPU int8。
- 国内网络可设置 HF_ENDPOINT=https://hf-mirror.com 以从镜像下载模型。
"""
import argparse
import json
import os
import sys
import time
import wave
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass

# 如果模型缓存放在 skill 根目录的 models/huggingface（D 盘部署时），优先使用它
_HERE = Path(__file__).resolve()
_LOCAL_HF_HOME = _HERE.parents[3] / "models" / "huggingface" if len(_HERE.parents) > 3 else None
if _LOCAL_HF_HOME and _LOCAL_HF_HOME.is_dir():
    os.environ.setdefault("HF_HOME", str(_LOCAL_HF_HOME))


def _safe_name(value):
    return value.split("?", 1)[0]


def _add_nvidia_dll_dirs():
    """Windows 下把 pip 安装的 nvidia-* 包的 bin 目录加进 DLL 搜索路径。"""
    if os.name != "nt":
        return
    try:
        import site

        roots = []
        for sp in site.getsitepackages():
            roots.append(Path(sp))
        user_sp = site.getusersitepackages()
        if user_sp:
            roots.append(Path(user_sp))
        for root in roots:
            nv = root / "nvidia"
            if not nv.is_dir():
                continue
            for d in nv.iterdir():
                b = d / "bin"
                if b.is_dir():
                    try:
                        os.add_dll_directory(str(b))
                    except OSError:
                        pass
                    os.environ["PATH"] = str(b) + os.pathsep + os.environ.get("PATH", "")
    except Exception:
        pass


def _extract_audio(video, outdir, start=None, duration=None, normalize=True):
    outdir.mkdir(parents=True, exist_ok=True)
    wav = outdir / "audio-16k.wav"
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
    if start is not None:
        cmd += ["-ss", str(start)]
    cmd += ["-i", video]
    if duration is not None:
        cmd += ["-t", str(duration)]
    cmd += ["-vn", "-ac", "1", "-ar", "16000"]
    if normalize:
        cmd += ["-af", "loudnorm=I=-16:TP=-1.5:LRA=11"]
    cmd += ["-c:a", "pcm_s16le", str(wav)]
    import subprocess

    subprocess.run(cmd, check=True)
    return wav


def _read_wav(wav):
    import numpy as np

    with wave.open(str(wav), "rb") as w:
        n = w.getnframes()
        sr = w.getframerate()
        raw = w.readframes(n)
    arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    return arr, sr


def _fmt(t):
    t = int(t)
    return f"{t // 60:02d}:{t % 60:02d}"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--input", required=True, help="本地音频/视频文件或 http(s) URL")
    p.add_argument("--out", required=True, help="输出目录")
    p.add_argument("--model", default="small", help="Whisper 模型名：tiny/base/small/medium/large-v3")
    p.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda"])
    p.add_argument("--language", default="zh")
    p.add_argument("--start", type=float, default=None, help="只处理从第几秒开始的片段")
    p.add_argument("--duration", type=float, default=None, help="只处理多少秒")
    p.add_argument("--beam-size", type=int, default=5)
    p.add_argument("--batch-size", type=int, default=16, help="批处理大小；16 在 GPU 上约 16 倍实时；0 表示不用批处理")
    p.add_argument("--initial-prompt", default="", help="可选：术语提示（可能被模型复读，慎用）")
    args = p.parse_args()

    _add_nvidia_dll_dirs()
    outdir = Path(args.out)
    outdir.mkdir(parents=True, exist_ok=True)
    t0 = time.time()

    wav = _extract_audio(args.input, outdir, args.start, args.duration)
    print(f"[1/3] 音频已准备好：{wav} ({time.time() - t0:.1f}s)", flush=True)
    audio, sr = _read_wav(wav)
    print(f"      采样率 {sr}，时长 {len(audio) / sr:.1f}s", flush=True)

    from faster_whisper import BatchedInferencePipeline, WhisperModel

    import ctranslate2

    device = args.device
    if device == "auto":
        device = "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"

    def _run(dev):
        compute = "float16" if dev == "cuda" else "int8"
        model = WhisperModel(args.model, device=dev, compute_type=compute, cpu_threads=os.cpu_count() or 4)
        kws = dict(
            language=args.language or None,
            beam_size=args.beam_size,
            vad_filter=True,
            condition_on_previous_text=False,
        )
        if args.initial_prompt:
            kws["initial_prompt"] = args.initial_prompt
        if args.batch_size > 0:
            runner = BatchedInferencePipeline(model=model)
            kws.update(without_timestamps=False, batch_size=args.batch_size)
            transcribe = runner.transcribe
        else:
            transcribe = model.transcribe
        segments, info = transcribe(audio, **kws)
        segs = [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()} for s in segments]
        if not segs:
            kws["vad_filter"] = False
            segments, info = transcribe(audio, **kws)
            segs = [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()} for s in segments]
        return segs, dev

    try:
        segs, used = _run(device)
    except Exception as e:
        if device == "cuda" and args.device == "auto":
            print(f"GPU 转写失败（{e}），退回 CPU int8 ...", flush=True)
            segs, used = _run("cpu")
        else:
            raise

    (outdir / "transcript.json").write_text(json.dumps(segs, ensure_ascii=False, indent=1), encoding="utf-8")
    lines = [f"[{_fmt(s['start'])}] {s['text']}" for s in segs]
    (outdir / "transcript.txt").write_text("\n".join(lines), encoding="utf-8")
    meta = {
        "input": _safe_name(args.input),
        "model": args.model,
        "device": used,
        "batchSize": args.batch_size,
        "segments": len(segs),
        "durationSec": round(len(audio) / sr, 1),
        "elapsedSec": round(time.time() - t0, 1),
    }
    (outdir / "transcript-meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[2/3] 转写完成：{len(segs)} 段，用时 {time.time() - t0:.1f}s，设备 {used}", flush=True)
    print(f"[3/3] 已写入 {outdir / 'transcript.txt'}")
    if lines:
        print("--- 开头预览 ---")
        print("\n".join(lines[:12]))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""ZCMU 云课堂点播 API 小工具：课程/课堂清单、单堂课的元数据、字幕、课件 OCR 切片、视频地址。

鉴权：请求头 `Jwt-Token`（不是 Bearer）。token 从浏览器登录后的
sessionStorage['jy-mobile-resourcemanage-ui_UserState'] 的 token 字段取得。
读取顺序：--token / 环境变量 ZCMU_JWT_TOKEN / --token-file / 环境变量 ZCMU_TOKEN_FILE /
当前目录 .zcmu-token / ~/.dsh/zcmu-token / ~/.zcmu-token
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import time
from pathlib import Path

BASE = "https://live.zcmu.edu.cn/jy-application-resourcemanage"

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass


def find_token(args):
    token = getattr(args, "token", None) or os.environ.get("ZCMU_JWT_TOKEN")
    if token:
        return token.strip().strip('"')
    candidates = []
    tf = getattr(args, "token_file", None) or os.environ.get("ZCMU_TOKEN_FILE")
    if tf:
        candidates.append(Path(tf).expanduser())
    candidates += [
        Path(".zcmu-token"),
        Path.home() / ".dsh" / "zcmu-token",
        Path.home() / ".zcmu-token",
    ]
    for p in candidates:
        try:
            if p.is_file():
                t = p.read_text(encoding="utf-8-sig").strip().strip('"')
                if t:
                    return t
        except OSError:
            pass
    sys.exit(
        "缺少 ZCMU JWT token。先在浏览器登录 https://live.zcmu.edu.cn/jy-mobile-resourcemanage-ui/ ，"
        "然后从 sessionStorage 的 jy-mobile-resourcemanage-ui_UserState 里取 token，"
        "保存到 ~/.dsh/zcmu-token 或设置环境变量 ZCMU_JWT_TOKEN。"
    )


def get_json(path, args):
    url = BASE + path
    req = urllib.request.Request(
        url,
        headers={
            "Jwt-Token": find_token(args),
            "Accept": "application/json, text/plain, */*",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            text = resp.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")[:500]
        sys.exit(f"HTTP {e.code}: {url}\n{body}")
    except urllib.error.URLError as e:
        sys.exit(f"网络错误: {e}")
    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        sys.exit(f"返回不是 JSON: {text[:500]}")
    if obj.get("ok") is False or (obj.get("status") not in (None, 200)):
        msg = obj.get("message") or text[:500]
        sys.exit(f"API 错误: {path}\n{msg}")
    return obj


def fmt_sec(seconds):
    seconds = int(seconds or 0)
    return f"{seconds // 60:02d}:{seconds % 60:02d}"


def fmt_ms(ms):
    if not ms:
        return None
    return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(int(ms) / 1000))


def transcript_by_minute(entries):
    buckets = {}
    for e in entries:
        bg = e.get("bg") or 0
        k = int(bg // 60000)
        buckets.setdefault(k, []).append((e.get("res") or "").strip())
    lines = []
    for k in sorted(buckets):
        text = "".join(buckets[k])
        lines.append(f"[{fmt_sec(k * 60)}] {text}")
    return "\n".join(lines)


def slides_ocr_lines(docs):
    seen = set()
    lines = []
    for d in docs:
        txt = " ".join((d.get("ocrText") or "").split())
        if not txt:
            continue
        key = txt[:80]
        if key in seen:
            continue
        seen.add(key)
        lines.append(f"[{fmt_sec(d.get('imageSeekTime') or 0)}] {txt}")
    return "\n".join(lines)


def cmd_courses(args):
    path = (
        "/mobile/union/vod_live_new?orgaIds=&courTransferFlag=&labeIds="
        "&page.pageIndex=1&page.pageSize=100&page.orders[0].asc=false"
        "&page.orders[0].field=courBeginTime&courStatus=1"
    )
    obj = get_json(path, args)
    recs = (obj.get("data") or {}).get("records") or []
    out = []
    for r in recs:
        out.append(
            {
                "teclId": r.get("teclId"),
                "name": r.get("subjName"),
                "teachers": r.get("teacNames"),
                "subjCode": r.get("subjCode"),
                "orgaNames": r.get("orgaNames"),
                "sessionCount": r.get("vodCourseNum"),
                "yearTerm": f"{r.get('acyeBeginYear')}-{r.get('acyeEndYear')}学年第{r.get('acteName')}学期",
            }
        )
    print(json.dumps(out, ensure_ascii=False, indent=2))


def cmd_lessons(args):
    path = (
        "/v1/subject_vod_list_new?page.pageIndex=1&page.pageSize=1000"
        f"&teclIds={args.tecl_id}"
        "&page.orders%5B0%5D.asc=true&page.orders%5B0%5D.field=courBeginTime"
    )
    obj = get_json(path, args)
    recs = (obj.get("data") or {}).get("records") or []
    out = []
    for i, r in enumerate(recs):
        out.append(
            {
                "index": i,
                "courseId": r.get("id"),
                "begin": r.get("courBeginTime"),
                "end": r.get("courEndTime"),
                "week": r.get("weekNo"),
                "leti": r.get("letiNumber"),
                "room": r.get("clroName"),
                "hasPptSlice": r.get("coursePptSliceStatus") == 5,
                "subjName": r.get("subjName"),
                "teachers": r.get("teacNames"),
            }
        )
    print(json.dumps(out, ensure_ascii=False, indent=2))


def cmd_fetch(args):
    cid = args.course_id
    outdir = Path(args.out)
    outdir.mkdir(parents=True, exist_ok=True)

    videoinfo = get_json(f"/v1/course_vod_videoinfos?courseId={cid}", args)
    subtitles = get_json(f"/v1/course_vod_subtitle_with_keyword?courseId={cid}", args)
    ppt = get_json(f"/v1/course/ai/ppt?courseId={cid}", args)
    urls = get_json(f"/v1/course_vod_urls_new?courseId={cid}", args)

    for name, obj in [
        ("videoinfo.json", videoinfo),
        ("subtitles.json", subtitles),
        ("ai_ppt.json", ppt),
        ("urls.json", urls),
    ]:
        (outdir / name).write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")

    d = urls.get("data") or {}
    vi = (videoinfo.get("data") or {})
    entries = ((subtitles.get("data") or {}).get("courseTransferEsDtoList")) or []
    docs = ((ppt.get("data") or {}).get("docList")) or []
    views = []
    for v in d.get("courseVodViewList") or []:
        views.append(
            {
                "viewNum": v.get("viewNum"),
                "durationSec": v.get("vodTime"),
                "url": v.get("url"),
                **({"note": v.get("message")} if not v.get("url") and v.get("message") else {}),
            }
        )
    summary = {
        "courseId": int(cid) if str(cid).isdigit() else cid,
        "courseName": d.get("subjName") or vi.get("subjName"),
        "teacher": d.get("tecName") or vi.get("tecName"),
        "begin": fmt_ms(d.get("courBeginTime") or vi.get("courBeginTime")),
        "end": fmt_ms(d.get("courEndTime") or vi.get("courEndTime")),
        "room": d.get("classRoomName") or vi.get("classRoomName"),
        "letiNumber": d.get("letiNumber") or vi.get("letiNumber"),
        "weekNo": d.get("weekNo"),
        "transcriptSegments": len(entries),
        "hasTranscript": len(entries) > 0,
        "pptSliceCount": len(docs),
        "views": views,
        "files": str(outdir.resolve()),
    }
    (outdir / "lesson.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")

    if entries:
        (outdir / "transcript-by-minute.txt").write_text(transcript_by_minute(entries), encoding="utf-8")
    if docs:
        (outdir / "slides-ocr.txt").write_text(slides_ocr_lines(docs), encoding="utf-8")

    print(json.dumps(summary, ensure_ascii=False, indent=2))


def main():
    p = argparse.ArgumentParser(description="ZCMU 云课堂点播助手")
    p.add_argument("--token", help="JWT token（也可用 ZCMU_JWT_TOKEN 环境变量或 token 文件）")
    p.add_argument("--token-file", help="保存了 JWT token 的文本文件")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("courses", help="列出点播课程").set_defaults(func=cmd_courses)

    p2 = sub.add_parser("lessons", help="列出某门课的节次清单")
    p2.add_argument("tecl_id")
    p2.set_defaults(func=cmd_lessons)

    p3 = sub.add_parser("fetch", help="取单堂课的元数据、字幕、课件 OCR、视频地址")
    p3.add_argument("course_id")
    p3.add_argument("--out", default="zcmu-lesson-work")
    p3.set_defaults(func=cmd_fetch)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()

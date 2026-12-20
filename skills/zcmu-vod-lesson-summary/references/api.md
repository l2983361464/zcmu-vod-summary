# ZCMU 云课堂点播接口笔记（2026-12 验证）

> 这是私有接口，可能随平台更新变化。全部请求都需要登录头 **`Jwt-Token: <token>`**（不是 `Authorization: Bearer`）。
> token 来自浏览器登录后的 `sessionStorage['jy-mobile-resourcemanage-ui_UserState']` 里的 `token` 字段（约 24 小时过期）。
> Base：`https://live.zcmu.edu.cn/jy-application-resourcemanage`

## 已用到的接口

| 用途 | 方法 & 路径 | 关键返回 |
|---|---|---|
| 点播课程列表 | `GET /mobile/union/vod_live_new?orgaIds=&courTransferFlag=&labeIds=&page.pageIndex=1&page.pageSize=100&page.orders[0].asc=false&page.orders[0].field=courBeginTime&courStatus=1` | `data.records[]`：`teclId`、`subjName`、`teacNames`、`vodCourseNum`、`subjCode`、`orgaNames` |
| 某门课的节次 | `GET /v1/subject_vod_list_new?page.pageIndex=1&page.pageSize=1000&teclIds=<teclId>&page.orders%5B0%5D.asc=true&page.orders%5B0%5D.field=courBeginTime` | `data.records[]`：`id`（= courseId）、`courBeginTime`、`courEndTime`、`weekNo`、`letiNumber`、`clroName`、`teacNames`、`subjName`、`coursePptSliceStatus`（5 表示有 AI PPT 切片） |
| 单堂课元数据 | `GET /v1/course_vod_videoinfos?courseId=<id>` | `data`：`subjName`、`tecName`、`classRoomName`、`courBeginTime`、`courEndTime`、`letiNumber`、`teclId`、`teclDescription`（常为 null） |
| 字幕/转写 | `GET /v1/course_vod_subtitle_with_keyword?courseId=<id>` | `data.courseTransferEsDtoList`：`[{bg, ed, res, courId, ...}]`，`bg/ed` 毫秒，`res` 文本；没转写时是 `null` |
| 课件 OCR 切片 | `GET /v1/course/ai/ppt?courseId=<id>` | `data.docList`：`[{imageSeekTime, ocrText, imageUrl, ...}]`，`imageSeekTime` 秒；没有时 `data` 为 `null` |
| 视频地址 | `GET /v1/course_vod_urls_new?courseId=<id>` | `data.courseVodViewList`：`[{viewNum, vodTime, url}]`，`url` 是带 `auth_key` 的 mp4；`vodTime` 秒 |
| 课程表时间 | `GET /mobile/getServerDateTime` | `data.todayBeginTime` 等（可选） |

## 视角（viewNum）

- 观察到的录播一般每条有多个视角：
  - `viewNum = 1`：老师/教室摄像头（能看到教室和投影，屏幕字较小）
  - `viewNum = 5`：课件录屏（只拍投影/电脑画面，最适合 OCR 或抽帧）
  - 也可能出现 `3` 等其他编号；脚本只看 `viewNum`。
- 优先用 `viewNum=5`。已知例外：
  - **Web后端开发**：`viewNum=5` 全是“信号丢失”蓝屏（帧体积约 12KB、几乎纯蓝），只有 `viewNum=1` 可用（需要裁投影屏幕区域再 OCR/看）。
  - **数字电路基础**：部分后期的 `viewNum=5` 是纯黑帧（约 6KB），建议改用 `viewNum=1` 或只抽前几次课。
- MP4 通常 214MB/45min，含 H.264 + AAC 单声道；URL 的 `auth_key` 有效期有限，取到后尽快用。`ffprobe -show_entries stream=index,codec_type` 可确认音轨。

## 音量坑

- 教室录播音轨音量极低：实测 `mean_volume` 在 **-40 ~ -45 dB**，前几分钟甚至 -55 dB。
- 不放大直接喂给 faster-whisper（带 `vad_filter`）会判定无人声，只输出提示词或空结果。
- 必须先用 ffmpeg 做响度标准化，例如：
  `-af "loudnorm=I=-16:TP=-1.5:LRA=11"`（`scripts/transcribe.py` 已内置）。
- 静音段很长时，可只转写有人声的片段（脚本支持 `--start/--duration`）；转写后仍要结合课件 OCR 校对人名、术语、公式。

## 字幕/课件切片的可用性（2026-12 实测）

- 6 门点播课里，只有「软件测试」有转写字幕（24 节中 16 节有）和 AI PPT 切片（24 节中 13 节有）。
- 其余 5 门（计算机网络A、Web后端开发、软件工程、智能终端应用开发、数字电路基础）**没有字幕，也没有 AI PPT 切片**；它们的单堂课总结必须走 ASR + 抽帧/视觉。

## 其它已知情况

- 点播列表上的“共 X 节”就是 `subject_vod_list_new` 的记录数；同一门课可能有停课周导致的日期缺口。
- 视频没有可用的章节标题；课次只能靠日期+节次+时间确定（主题要自己从内容提炼）。
- 录制视频和 `ai/ppt` 的 OCR 文字属于教师/学校内容，仅用于个人学习总结，不要外传。

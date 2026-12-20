---
name: zcmu-vod-lesson-summary
description: 把浙江中医药大学云课堂（live.zcmu.edu.cn）点播里的**某一堂课/某一节录播**整理成可用于复习的单堂课总结，每堂课输出一个独立 Markdown 文件。用户说“总结某一堂课/某一节录播/按每节课总结/用这堂课复习”时使用；按课次处理，不是只给课程级概览。没有字幕的视频用本地语音转写（faster-whisper）+ 课件 OCR/抽帧重建内容。
---

# ZCMU 单堂课复习总结

把点播里的一节课变成一份可直接复习的笔记：课堂信息、时间轴、知识点、例题、易错点、自测题。

## 产出

- 每节课一份 Markdown，默认路径：`点播课总结/<课程名>/<YYYY-MM-DD>-<第几节>-<主题>.md`（主题看不清就用日期+序号）。
- 结构按 `references/notes-template.md`。
- 原始材料（字幕、转写、课件 OCR、抽帧）放在工作目录，方便回查。
- 最终回复只给：选了哪节课、输出文件路径、一句话概括、待核对点。

## 登录：用内置浏览器完成（不要用户复制粘贴 token）

如果 `zcmu_vod_health` 显示 token 未配置，或云课堂接口返回 401/未授权/登录失效：

1. 用内置浏览器打开 `https://live.zcmu.edu.cn/jy-mobile-resourcemanage-ui/#/liveList`，并在对话里明确提示用户在浏览器窗口完成账号登录（账号、密码、验证码由用户本人输入，不要猜）。
2. 等用户登录成功、页面进入点播列表后，在页面上下文（如 ego_js）执行：
   `JSON.parse(sessionStorage.getItem('jy-mobile-resourcemanage-ui_UserState')).token`
3. 调用 `zcmu_vod_set_token({ token })` 工具保存（**不要把 token 显示、复述或写进笔记**，工具调用参数里的 token 也不要转述给用户）。
   （备选：如果面板提示里带了 `nonce` 和 DSH 地址，也可以在云课堂页面里 `fetch POST <DSH地址>/zcmu-vod/token`；但内置浏览器里跨域访问 localhost 可能被拦截，所以优先用工具。）
4. 成功后告诉用户「登录完成」，请其回到「课堂总结」面板点「我已登录，刷新状态」。
5. 没有内置浏览器工具时，才让用户走面板里的「手动粘贴 token（备用）」或控制台方式。

## 优先：如果当前环境有 zcmu_vod_* 插件工具

装了「云课堂课堂总结」插件时，优先走这条（桌面 Web 面板和 DSH Go 远程都能用，数据和面板共用同一份）：

1. 先 `zcmu_vod_health` 看环境/token 是否就绪；没登录或 token 失效时按上面的「登录」流程，用内置浏览器处理。如果提示云端转写未配置，告诉用户在「课堂总结」面板的「转写方式」下拉里选厂商、填 Key 并保存。
2. 没指定课次时：`zcmu_vod_courses` → `zcmu_vod_lessons({ teclId })` 选出一节；有歧义就问用户。
3. `zcmu_vod_prepare({ courseId })` 取这堂课的材料（平台字幕 → 没有就转写 → 课件切片/抽帧），返回带 `[mm:ss]` 的文稿和课件文字；被截断时用 `zcmu_vod_transcript` 续读。
4. 按 `references/notes-template.md` 写完整的单堂课复习笔记（只写本堂课内容）。
5. `zcmu_vod_save({ id, summary, takeaways, title })` 保存：既写进「课堂总结」面板记录，也写出 Markdown 文件（默认 `notesDir`）。
6. 最后告诉用户：笔记标题、文件路径、一句话概括、待核对点。

只有当前环境没有 `zcmu_vod_*` 工具时，才走下面基于脚本的流程。

## 准备（脚本地方式，每台机器一次）

1. 打开 `https://live.zcmu.edu.cn/jy-mobile-resourcemanage-ui/#/liveList`，让用户自己在浏览器里完成 CAS 登录（账号、密码、验证码都由用户输入）。
2. 取登录 token：在已登录的页面上下文执行

   ```js
   JSON.parse(sessionStorage.getItem('jy-mobile-resourcemanage-ui_UserState')).token
   ```

   把结果保存到 `~/.dsh/zcmu-token`（或者设置环境变量 `ZCMU_JWT_TOKEN`）。
   **不要把 token 写进笔记、仓库或聊天记录。** token 过期后重新登录再取。
3. 依赖：Python 3.10+、`ffmpeg`；`pip install -r requirements.txt`。
   - Whisper 模型首次使用会下载（small 约 460MB）；国内网络设置 `HF_ENDPOINT=https://hf-mirror.com`。
   - **GPU 强烈建议**；Windows 下 `pip install nvidia-cublas-cu12 nvidia-cudnn-cu12`（阿里云/清华镜像更快），脚本会自动把 DLL 目录加入 PATH 并在 GPU 失败时退回 CPU。
4. 自检：`python scripts/zcmu.py courses` 应列出 6 门点播课程。

### 速度预期

- 有字幕的课：直接读 `transcript-by-minute.txt`，最快。
- 无字幕：`transcribe.py` 默认用批处理（batch=16）。实测 RTX 5070 + small 模型约 16 倍实时，一节 45 分钟课约 **4 分钟**（含抽音和模型加载）；纯 CPU 约 15–20 分钟。
- 赶时间可让抽帧间隔从 60s 放宽到 120s，减少读图数量。
- 只想要提纲时可跳过 ASR，只用课件切片/抽帧，并在笔记里注明“未使用语音转写”。

## 步骤

1. **确认课次**。用户没指定时，先 `python scripts/zcmu.py courses` 列课程，再
   `python scripts/zcmu.py lessons <teclId>` 列节次（含日期、时间、教室、是否有课件切片）。
   根据用户说的日期/第几节/主题找到唯一一节；有歧义就问。
2. **取这节课的数据**：

   ```
   python scripts/zcmu.py fetch <courseId> --out <工作目录>/<courseId>
   ```

   输出 `lesson.json`（课程、教师、开始时间、教室、视频视角 URL、字幕段数、课件切片数等）以及：
   - `transcript-by-minute.txt`：平台自带字幕（可能没有）
   - `slides-ocr.txt`：平台 AI 课件 OCR 切片（可能没有）
   - `subtitles.json` / `ai_ppt.json` / `urls.json` / `videoinfo.json`：原始数据
3. **按数据来源优先级重建内容**：
   - **字幕**（最准）：直接读 `transcript-by-minute.txt`。
   - **课件切片**：读 `slides-ocr.txt`，注意时间戳是 `imageSeekTime`（秒）。
   - **没有字幕 → 语音转写**：
     ```
     python scripts/transcribe.py --input "<lesson.json 里 views 的某个 URL>" --out <工作目录>/<courseId>/asr --model small
     ```
     优先选 `viewNum: 5`（课件通道），如果它没有音轨/画面损坏，用 `viewNum: 1`（老师视角），音频一般相同。
     要更准可用 `--model medium`（更慢）。脚本会自动做 loudnorm：**云课堂音轨常常极低（-40dB 以下），不放大时 VAD 会误判无人声。**
     默认 `--device auto` 会优先用 GPU；有 CUDA 库时 45 分钟课约 4 分钟，没 GPU 时约 15–20 分钟（可与后台任务并行去抽帧）。
   - **没有课件切片 → 抽帧看课件**：
     ```
     python scripts/frames.py --input "<视图 URL>" --out <工作目录>/<courseId>/frames --interval 60
     ```
     用视觉读 `sheet-*.jpg`（必要时看单帧放大）。如果课件通道是“信号丢失”或黑屏，改用 viewNum 1，并可视需要裁剪投影区域：`--crop 400:0:800:540`。求快可把 `--interval` 放为 90–120；要注意覆盖不同阶段的课件。
4. **写单堂课复习笔记**：按 `references/notes-template.md`，先通读时间轴，再提炼覆盖整节课的内容。必须有：
   - 本节主题一句话、学习目标；
   - 按时间顺序的教学流程（带 `[mm:ss]` 时间点）；
   - 核心知识点的定义/公式/步骤；
   - 课上出现的全部例题（题干、解法、答案）；
   - 老师反复强调的考点/易错点（如有原话可短引）；
   - 3–6 道自测题与简要答案；
   - 数据来源与不确定项。
5. **自检**：定义、公式、例题答案回查原文/转写；ASR 错字用课件 OCR 校正，但补不出来的别编造，标“待核对”。交付时不要把整段转写贴给用户。

## 硬规则

- 只总结**这一堂课**实际出现的内容；不要把课程其他章节或常识冒充成本节内容。区分“课上明确讲了”和“推断/常识补充”。
- 没有字幕的课，必须先真正转写（ASR）或读课件画面后再写总结，不能只凭课程名猜。
- 一次课一个文件。批量处理时按课次循环，已完成的可跳过；长视频转写可放后台，但最终要确认产物存在。
- 不泄露 token、cookie 或学生/教师个人信息；`Jwt-Token` 不能出现在任何输出里。
- 平台接口是私有的、可能变化；失败时报告真实报错，不要编。

## 参考

- `references/api.md`：接口、字段、已知坑（视角编号、信号丢失、音量、token）。
- `references/notes-template.md`：单堂课复习笔记结构。
- `README.md`：装到其他机器的步骤。

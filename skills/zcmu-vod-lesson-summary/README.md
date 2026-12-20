# zcmu-vod-lesson-summary

DeepSeek Harness 的 skill：把浙江中医药大学云课堂点播里的**某一堂课**录播，整理成一份可直接用于复习的单堂课笔记（Markdown）。

- 有平台字幕：直接用字幕。
- 有课件 AI OCR 切片：用切片文字。
- 都没有：下载/读取录播音轨 → ffmpeg 响度标准化 → faster-whisper 本地中文转写 → 抽帧看课件 → 合成复习笔记。

## 目录结构

```
zcmu-vod-lesson-summary/
├── SKILL.md                    # agent 读的执行说明
├── README.md                   # 安装与迁移说明
├── requirements.txt
├── scripts/
│   ├── zcmu.py                 # 课程/节次清单、单堂课元数据+字幕+课件OCR+视频URL
│   ├── transcribe.py           # 本地语音转写（faster-whisper）
│   └── frames.py               # 抽帧/总览图（课件或板书）
└── references/
    ├── api.md                  # 接口字段与已知坑
    └── notes-template.md       # 单堂课复习笔记模板
```

## 放在哪里（本机 / 迁移到另一台机器）

把 `zcmu-vod-lesson-summary/` 放在自己有读写权限的目录，例如：

```
<你的 AI 目录>\
├── skills\zcmu-vod-lesson-summary\   # 本 skill（复制这个包到其它机器）
├── models\huggingface\               # Whisper 模型缓存（可选；transcribe.py 会自动识别）
└── 点播课总结\...                    # 单堂课复习笔记
```

让 DSH 识别自定义目录里的 skill：在目标机器 DSH profile 的 `cordis.patch.yml` 里加一行针对 `skill-filesystem` 的配置：

```yaml
- id: skill-filesystem
  name: "@deepseek-ai/dsh-skill-filesystem"
  config:
    customSkillDirs:
      - "<你的目录>/skills"
```

（路径换成目标机器实际路径；`config` 是整块替换，若该行原本另有配置请一并保留。）保存后重启 DSH / 新开会话，skill 列表里应该能看到 `zcmu-vod-lesson-summary`。

## 依赖与 token（每台机器一次）

1. 安装 Python 依赖（Python 3.10+）：
   ```bash
   pip install -r requirements.txt
   ```
2. 安装 `ffmpeg` 并确保在 PATH 中。
   - **GPU 强烈建议**：Windows 上 `pip install nvidia-cublas-cu12 nvidia-cudnn-cu12`（用阿里云镜像更快：`-i https://mirrors.aliyun.com/pypi/simple/`）；脚本会自动挂 DLL，GPU 失败会退回 CPU。
   - 国内下载 Whisper 模型：设置环境变量 `HF_ENDPOINT=https://hf-mirror.com`。
   - 如果 `<你的目录>/models/huggingface` 已有模型缓存，`transcribe.py` 会自动把它设为 `HF_HOME`，不必再下载；没有这个目录时会用默认用户缓存或自动下载。
   - 速度参考：RTX 5070 + small 模型、批处理 batch=16 约 16 倍实时，45 分钟课约 4 分钟（含抽音、模型加载）；纯 CPU 约 15–20 分钟。
3. 登录并保存 token：
   - 浏览器打开 `https://live.zcmu.edu.cn/jy-mobile-resourcemanage-ui/#/liveList`，本人完成 CAS 登录。
   - 在已登录页面的控制台执行：
     ```js
     JSON.parse(sessionStorage.getItem('jy-mobile-resourcemanage-ui_UserState')).token
     ```
   - 把返回的字符串保存到本机一个不公开的路径（如 `<你的目录>/zcmu-token`），并把它所在路径设为环境变量 `ZCMU_TOKEN_FILE`；或直接设环境变量 `ZCMU_JWT_TOKEN` / 放当前目录 `.zcmu-token` / `~/.dsh/zcmu-token`。
   - token 约 24 小时过期，过期后重新登录再取；不要把 token 写进笔记或提交到仓库。
4. 自检：
   ```bash
   python scripts/zcmu.py courses
   ```
   能列出点播课程即可。

## 使用

在 DSH 里发起请求，例如：

- “用 zcmu-vod-lesson-summary 总结《计算机网络A》2026-10-14 10:10 那堂课”
- “把《软件测试》2026-10-27 13:55 那节做成复习笔记”
- “按每堂课给我总结《计算机…》前两节”

agent 会自己确定课次，然后按 `scripts/zcmu.py fetch` → 字幕/转写/课件 → 生成单堂课笔记，默认写到 `点播课总结/<课程名>/<日期>-第N节-主题.md`。

手动跑脚本的例子：

```bash
# 1) 列课程、列节次
python scripts/zcmu.py courses
python scripts/zcmu.py lessons 49962

# 2) 取单堂课数据（示例 courseId=524843）
python scripts/zcmu.py fetch 524843 --out work/524843

# 3) 没有字幕时转写音轨（URL 从 work/524843/lesson.json 的 views 里取）
python scripts/transcribe.py --input "https://.../xxx.mp4?auth_key=..." --out work/524843/asr --model small

# 4) 没有课件切片时抽帧（每 60 秒一帧，生成 sheet-*.jpg）
python scripts/frames.py --input "https://.../xxx.mp4?auth_key=..." --out work/524843/frames --interval 60
```

## 在 DSH Go 上使用

- **推荐：DSH Go 通过 Remote 连回这台电脑用**。这时对话、终端、脚本都在电脑上执行，手机只是界面；只要电脑的 DSH 已加载本 skill，就可以用，耗时同电脑（取决于电脑 GPU/CPU），跟手机性能无关。
- **DSH Go 手机本机引擎不能直接跑**：本 skill 依赖 Python 3.10+、ffmpeg、faster-whisper/CUDA 和电脑上的文件；手机上的本机引擎没有这些运行环境。把文件拷进手机的 `<DSH_HOME>/skills` 虽能被技能列表发现，但脚本执行会失败。手机本机引擎只适合“有字幕直接走 API 的字幕整理”这类无脚本场景，目前没有做这个适配。

## 注意

- 这是对学校私有接口的自动化，接口可能变化；以实际返回报错为准。
- token 不要提交到仓库或写进笔记。
- 课程音视频和 OCR 文本仅用于个人学习，不要外传。

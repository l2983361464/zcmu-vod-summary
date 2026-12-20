# 云课堂课堂总结（dsh-zcmu-vod-summary）

> 非官方第三方工具，与浙江中医药大学及云课堂平台无关。平台接口可能随时变化；请仅用于本人学习，并遵守学校与课程内容的使用规定。

DeepSeek Harness（DSH）插件：把浙江中医药大学云课堂「点播」里的**一节课**整理成可复习的单堂课笔记，并把记录归档在侧栏面板里。支持平台字幕、本地 faster-whisper 转写和阿里云/腾讯云转写；桌面 DSH 与 DSH Go（Remote 连回电脑时）可共用同一份记录。

## 功能

- 左侧栏「课堂总结」入口：选课程 → 选节次 → 生成这堂课的复习笔记
- 整门课批量生成：选好课程后可一次生成整门课所有节次（默认只处理尚未总结的节次，可勾选重做已有笔记）
- 归档记录：搜索、状态筛选（全部 / 已总结 / 待总结 / 失败）、详情、回到原会话、删除
- 详细版 / 精简版：生成时可选择只生成详细版、只生成精简版或两者都生成；详情页可切换版本；精简版只有一种「分级精简版」
- 生成试卷：把题型、题量、分值、范围等要求粘贴进去，agent 读取该课程全部课堂总结后出题，输出试卷正文、参考答案与评分标准、命题说明/双向细目表
- 导出：复制全文、导出独立 HTML、用本机 Python 导出 Word（需要 `python-docx`）；导出内容跟随当前选中的详细版/精简版
- 登录云课堂：没有登录态或 token 过期时面板主动提示；「在浏览器中登录」由 agent 通过内置浏览器打开登录页，用户自己完成账号登录，token 自动保存
- 转写方式下拉：本地 faster-whisper / 阿里云百炼 Paraformer / 腾讯云录音文件识别
- 环境状态条：当前转写方式、登录态、GPU/CPU、Whisper 模型等

## 环境要求

- DSH 0.2.x（插件包声明的 peer 依赖：`@deepseek-ai/cordis ^4.0.1`、`@deepseek-ai/dsh-tools >=0.2.1-rc.1 <0.3.0`）
- Node.js ≥ 22（仅在从源码构建时需要）
- **本地 faster-whisper 模式**：Python 3.10+、`ffmpeg`，以及 Python 包 `faster-whisper`；GPU 可选（Windows 可安装 `nvidia-cublas-cu12` 与 `nvidia-cudnn-cu12`）。Whisper 模型首次使用时会下载（`small` 约 460MB）
- **云端转写模式**：本机不需要 Python/ffmpeg；在面板里填写所选云厂商的 Key 即可
- **Word 导出**：需要 `pythonPath` 指向的 Python 已安装 `python-docx`
- 自动登录流程需要宿主环境中有内置浏览器工具（例如 dsh-ego-browser 提供的 `ego_*` 工具）；没有时可用手动粘贴 token 的备用方式

## 安装

### 方式一：从 Release 压缩包安装（推荐）

1. 在本仓库的 Releases 下载 `dsh-zcmu-vod-summary-<版本>.zip` 并解压，确认解压后根目录里有 `package.json`。
2. 在 DSH 中打开插件管理界面，选择「添加插件 / Add plugin」，选中解压后的目录。
3. 按提示启用并重启 DSH（如果安装结果提示 `restart-required`，必须完全重启 DSH 才会加载新的宿主代码）。
4. 左侧栏会出现「课堂总结」。

> DSH 的插件安装也可以使用 `plugin_manager` 的 `install_bundle`，target 填写插件目录的绝对路径。

### 方式二：从源码构建

仓库已提交构建好的 `lib/`；不修改源码时无需构建。修改源码后：

```bash
npm install --legacy-peer-deps
npm run build
```

`npm run build` 使用 `esbuild` 生成 `lib/index.js`（宿主）和 `lib/client.js`（客户端），并复制转写/抽帧/Python Word 导出脚本到 `lib/`。

## 首次使用

1. 重启 DSH，打开左侧「课堂总结」。
2. 如果提示「需要登录云课堂」，点「在浏览器中登录」，在新会话里按 agent 提示，在打开的内置浏览器窗口完成 CAS 登录（账号、密码、验证码都由本人输入）。登录成功后 token 自动写入本机数据目录；面板里点「我已登录，刷新状态」。
3. 在「转写方式」下拉里选择引擎并保存：
   - **本地 faster-whisper**：需要本机已安装 Python + ffmpeg + faster-whisper（不填 Key）。
   - **阿里云百炼 · Paraformer**：填百炼 **DashScope API Key**；可选填 Workspace ID（默认留空使用通用端点）和模型（默认 `paraformer-v2`）。直接把云课堂视频 URL 交给阿里云转写。
   - **腾讯云 · 录音文件识别**：填 **SecretId / SecretKey**；可选 Region（默认 `ap-guangzhou`）和引擎（默认 `16k_zh_en_2.0`）。直接提交视频 URL（支持 mp4）。
4. 选择课程和节次，点「生成这堂课的复习笔记」，在新会话里按回车发送。有平台字幕/AI PPT 切片时直接使用；没有字幕时按所选转写方式准备文稿，然后由 agent 写笔记并保存。

### 云厂商 Key 在哪填

- **阿里云**：登录[阿里云百炼控制台](https://bailian.console.aliyun.com/)（建议地域「华北2（北京）」），进入 API-KEY 页面创建 Key；创建成功时立即复制保存（完整 Key 通常只显示一次）。不要使用其他地域创建的 Key，它们不能跨地域混用。
- **腾讯云**：在腾讯云控制台开通语音识别服务，创建 CAM 用户的 SecretId / SecretKey（需要录音文件识别权限），填入插件的两个字段。

Key 只保存在本机插件数据目录的 `transcription.json` 中（权限 600）；面板和接口只返回「是否已保存」，不会回显明文，也不会写进笔记。**不要把 Key、云课堂 token 或 `plugin-data/` 提交到任何仓库。**

## 数据与配置

默认数据目录：

```
~/.dsh/zcmu-vod-summary/
  library.json               # 记录（课程/教师/时间/状态/详细版与精简版/文件路径等）
  library.json.bak           # 上一版备份
  token.txt                  # 云课堂登录 token（约 24 小时过期）
  transcription.json         # 转写方式与云厂商 Key
  transcripts/<id>.json      # 转录稿分段
  slides/<id>.txt            # 平台 AI PPT OCR 文字
  work/<id>/                 # 转写/抽帧工作目录（临时音频会清理）
  notes/<课程名>/            # 笔记和导出文件
```

笔记默认写到 `notes/<课程名>/`：

- `md/`：Markdown 原文（详细版/精简版）
- `详细版/`、`精简版/`：对应的 Word/HTML 导出
- `试卷/`：生成的试卷、参考答案、命题说明

文件按上课开始时间命名，例如 `2026-10-14-10-10-详细版.md`；整组导出放在对应版本目录。

可在 DSH 的 profile 配置中覆盖插件选项：

| 配置项 | 默认值 | 说明 |
|---|---|---|
| `dataDir` | `~/.dsh/zcmu-vod-summary` | 插件数据目录 |
| `notesDir` | `<dataDir>/notes` | 笔记输出目录 |
| `tokenFile` | `<dataDir>/token.txt` | 云课堂 token 文件 |
| `hfHome` | `~/.cache/huggingface` | Whisper 模型缓存目录 |
| `whisperModel` | `small` | 本地 Whisper 模型 |
| `pythonPath` | 自动探测 | 装有 faster-whisper / python-docx 的 Python 解释器 |
| `frameInterval` | `60` | 课件抽帧间隔（秒） |
| `maxChars` | `24000` | 单次返回给 agent 的转录稿上限 |
| `framesEnabled` | `true` | 没有平台 PPT 切片时是否抽帧 |
| `device` | `auto` | 本地转写设备：`auto`/`cuda`/`cpu` |
| `transcribeTimeoutSec` | `2100` | 准备材料的超时时间（秒） |

## 工具（agent 用）

| 工具 | 作用 |
|---|---|
| `zcmu_vod_health` | 检查当前转写方式、环境/Key、登录态 |
| `zcmu_vod_courses` | 列出点播课程 |
| `zcmu_vod_lessons({teclId})` | 列出某门课的节次 |
| `zcmu_vod_prepare({courseId, force?, fast?})` | 准备单堂课材料：元数据 → 字幕或所选转写引擎 → 课件 OCR/抽帧 → 建/更新归档记录 |
| `zcmu_vod_save({id, summary?, conciseSummary?, takeaways?, title?})` | 保存详细版/精简版复习笔记，并写出导出文件 |
| `zcmu_vod_list({query?, limit?})` | 列出归档记录 |
| `zcmu_vod_transcript({id, offset?, maxChars?})` | 分段读取长转录稿 |
| `zcmu_vod_set_token({token})` | 备用：内置浏览器自动保存失败时保存 token |

配套 skill 位于仓库的 `skills/zcmu-vod-lesson-summary/`（npm 包里只包含插件本体，不包含 skill），需要的话可按 skill 目录里的说明安装到自己的 DSH skill 目录；不装 skill 也可以直接使用插件工具和面板。

## DSH Go 双端说明

- **DSH Go 通过 Remote 连回运行 DSH 的电脑**：会话和工具都在电脑上执行，插件工具和面板记录共用同一份 host 数据；在手机里用对话请求「总结《课程名》某日期某节」即可。
- **DSH Go 手机本机引擎**：可以安装插件，但本地 faster-whisper 模式仍需要 Python、ffmpeg 和模型文件；选云端转写（阿里云/腾讯云）可以免去本机转写依赖，但 Word 导出仍需要本机 Python + python-docx。手机本机引擎的插件安装与运行需要自行验证。

## 已知限制

- 平台接口为私有接口，课程/字幕/PPT/视频地址字段可能变化；登录 token 约 24 小时过期。
- 部分课程的「课件通道」可能出现信号丢失/黑屏：此时转录使用老师视角音轨，课件部分靠抽帧或人工核对。
- 无字幕课依赖 ASR，专业术语可能有同音错字；笔记末尾应结合原始转录稿核对。
- AI 生成的复习笔记和试卷内容请自行核对，不能替代老师课堂要求。
- 云端转写会把本节课录播 URL 提交给所选厂商；费用按厂商规则计，Key 由用户自行申请和保管。

## 开发与发布

```bash
npm install --legacy-peer-deps
npm run build
npm pack --dry-run   # 查看 npm 包会包含哪些文件
```

发布到 npm（可选）：确认包名未被占用并完成必要登录后执行 `npm publish --access public`。不发布 npm 也可以直接通过 GitHub Release 压缩包和 DSH 本地目录安装。

## 许可与致谢

- MIT License，见 [LICENSE](LICENSE)。
- UI 结构（侧栏面板 + 主面板）、存库/原子写入模式和 Markdown 渲染器参考并改编自 [Limsanity/dsh-video-summary](https://github.com/Limsanity/dsh-video-summary)（MIT）；详见 [NOTICE](NOTICE)。
- 云课堂 API 集成、转写流程、笔记/导出功能为本项目原创。

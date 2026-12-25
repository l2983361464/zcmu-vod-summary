# 云课堂课堂总结（dsh-zcmu-vod-summary）

DeepSeek Harness 插件：把浙江中医药大学云课堂「点播」里的课堂转成可复习的笔记，并把每次记录归档在一个面板里。当前版本 **0.2.3**。

## 现在怎么用

1. 左侧栏打开 **课堂总结**，选课程、选节次、选生成版本（详细版 / 精简版 / 两个都生成）。
2. 点 **自动总结这堂课** 或 **一键自动总结整门课**。插件会在宿主直接调用 DSH 已配置的模型，依次完成材料准备、总结、保存；**不需要用户发送提示词，也不需要按回车**。
3. 每节保存成功后立刻出现在下方笔记库，可直接点开查看详细版/精简版、转录稿和转写方式；不用等整门课都跑完。全部结束后任务报告会给出成功/失败/取消数量、逐节错误原因和本次云端费用估算。
4. 长任务可点 **取消任务**；已完成并保存的课节不会丢。宿主重启时，未完成的任务会标记为中断，已完成节次保留。

批量默认只补齐当前版本缺少的节次；勾选「已有对应版本的节次也重新生成」才会覆盖对应版本。重新生成优先复用已存转录稿，不重复触发云端转写；只有尚未拿到文本时才重新取材料/转写。只有新生成的总结保存成功后才覆盖旧稿，失败时旧稿仍保留。

### 页面滚动

主面板与笔记详情统一使用整页纵向滚动（右侧细滚动条），不再把滚轮限制在笔记列表内部。即使登录设置、自动总结任务卡片和转写设置把上方内容撑高，也能用鼠标滚轮从顶部一直滚到课表、筛选标签和笔记列表底部；运行中的自动任务不会因刷新样式受影响。

### 课表状态点

节次下拉列表的每个选项末尾都有一个圆点（同时带可读状态文字，悬浮可看原因）：

| 圆点 | 含义 |
| --- | --- |
| 绿色 | 已总结，且详细版或精简版正文可用 |
| 红色 | 异常未总结或上次失败（含标记已总结但正文缺失） |
| 灰色 | 尚未总结 / 未执行；材料已准备或正在执行也归为尚未完成 |

### 转写方式标注

笔记卡片底部、节次选择提示、详情页「转写方式」以及任务报告都会标明来源：`平台字幕`、`本地语音转写`、`云端转写（阿里云百炼 · Paraformer）`、`云端转写（腾讯云 · 录音文件识别）`。总结提示词也要求模型在笔记的「数据来源与不确定项」中写明转写方式；这是模型输出的内容，以记录中的实际来源为准。

## 云端费用汇报

任务结束（成功、部分失败、取消、异常）时报告保留在面板顶部，可展开看构成：

- **总结模型**：统计调用次数、输入/输出/缓存命中/缓存写入 Token；目前内置 DeepSeek 官方 `deepseek-flash`（含旧别名）和 `deepseek-v4-pro` 的人民币牌价，按北京时间工作日 09:00–12:00、14:00–18:00 为高峰、其余为空闲估算。
- **云端语音转写**：只统计本次任务**新调用成功**的云转写，复用的旧转录稿不重复计费。阿里云百炼 `paraformer-v2` 按 0.00008 元/秒；腾讯云录音文件识别大模型 2.0 引擎（如默认 `16k_zh_en_2.0`）按 0.8 元/小时。优先采用厂商返回的音频时长；未返回时用文稿最后一个时间戳并注明「按文稿末时间估算时长」。
- 金额均为**公开牌价估算**，不读取账单、不扣减免费额度/资源包/代金券/限时优惠，法定节假日按工作日近似；实际扣费以云厂商账单为准。未内置牌价的模型/引擎仍显示 Token 或音频时长，金额标「未计价」。

牌价参考（2026-12-24 查询）：[DeepSeek 模型与价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)、[阿里云百炼模型调用价格](https://help.aliyun.com/zh/model-studio/model-pricing)、[腾讯云语音识别计费概述](https://cloud.tencent.com/document/product/1093/35686)。

## 转写方式（面板里的设置）

没有平台字幕时用哪个引擎转写；选云端后填 Key 保存到 `<dataDir>/transcription.json`（权限 600，仅保存在本机，不进入笔记）：

| 选项 | 需要填 | 说明 |
| --- | --- | --- |
| 本地 faster-whisper | 无 | 本机 Python + ffmpeg + Whisper；不产生云转写费 |
| 阿里云百炼 · Paraformer | DashScope API Key（可选 Workspace ID、模型，默认 `paraformer-v2`） | 将录播 URL 交给阿里云转写 |
| 腾讯云 · 录音文件识别 | SecretId、SecretKey（可选 Region、引擎，默认 `16k_zh_en_2.0`） | 将录播 URL 交给腾讯云转写 |

云端转写会把本节课录播 URL 提交给所选厂商，请确认课程内容的使用许可。

### 云课堂一键登录

顶部检测到未登录或 token 过期时，点 **「在浏览器中登录」**：插件会在宿主创建并自动提交一个后台登录任务，**不切换到会话、不填入草稿、不需要用户按回车**；课堂总结面板保持打开并显示「等待浏览器登录中…」。宿主环境装有 `dsh-ego-browser` 等内置浏览器工具时，会自动弹出云课堂统一身份认证登录页，用户只需在浏览器窗口里输入自己的账号、密码或验证码（凭据不经过插件）。

后台登录任务会在同一次执行内轮询页面 `sessionStorage`（最多约 10 分钟），登录成功后自动调用 `zcmu_vod_set_token` 校验并保存 token。**只有确认 token 校验并保存成功后**，它才自动关闭本次打开的所有云课堂/CAS 登录标签；浏览器窗口没有其他标签时会随之关闭，绝不关闭 DeepSeek Harness 或其他无关页面。若轮询超时未拿到 token，登录页会保持打开，方便继续操作。token 写入 `<dataDir>/token.txt`（权限 600，只保存会话 token，不保存账号、密码或验证码）；面板轮询课程接口，检测到可用后自动刷新课程列表并解除等待状态，无需回复“已登录”或手动刷新。「我已登录，刷新状态」仅作手动兜底，没有内置浏览器工具时可展开「手动粘贴 token」备用。

## Agent 工具

手动/自动流程共用同一套宿主准备与保存逻辑，DSH Go 远程仍可用以下工具：

| 工具 | 作用 |
| --- | --- |
| `zcmu_vod_health` | 探测本地转写环境/云转写配置/token；探测改为异步，普通面板健康检查走 60 秒缓存 |
| `zcmu_vod_courses` / `zcmu_vod_lessons` | 课程与节次 |
| `zcmu_vod_prepare({courseId, force?, fast?})` | 准备转录稿与课件 OCR；已有材料可复用，`force` 只刷新材料，不再先清空旧笔记 |
| `zcmu_vod_save({id, summary?, conciseSummary?, takeaways?, title?})` | 保存笔记、写 Markdown 并生成 Word/HTML；导出失败通过 `artifactErrors` 返回，不再静默吞掉 |
| `zcmu_vod_list` / `zcmu_vod_transcript` / `zcmu_vod_set_token` | 归档、分段读稿、保存登录 token |

同源接口：`/zcmu-vod/{health,courses,lessons,transcription-config,login-nonce,token,library,item,jobs,jobs/cancel,export-docx,export-docx-group,save-html}`。`/library` 列表只返回元数据、短预览和版本标志，不再回传全文；`/item` 才返回完整正文，支持搜索时返回匹配 id 列表。

## 配置

见同目录 `cordis.patch.yml`。除 `pythonPath`、`dataDir`、`notesDir`、`hfHome`、`whisperModel`、`frameInterval`、`maxChars` 外，自动总结可选配置（默认跟随 DSH 当前默认模型）：

```yaml
summaryProvider: "deepseek-official"
summaryModel: "deepseek-flash"
summaryReasoningEffort: "low"
summaryMaxTokens: 16000
summaryRetries: 1
```

`summaryRetries` 仅对限流/网络/5xx 等瞬时错误重试；输出被截断、鉴权失败、协议错误直接记该节失败并继续下一节。课堂材料超出模型上下文时，会按顺序分块提取再合并，不静默截断；分块笔记合并后仍超限则明确失败，不保存不完整总结。

## 文件整理规则（固定）

- 每门课一个目录：`<notesDir>/<课程名>/`；`md/` 放 Markdown 原稿，`详细版/` 和 `精简版/` 放对应版本的 Word/HTML。
- 单节文件按上课时间命名：`<YYYY-MM-DD-HH-MM>-详细版.md/.docx/.html`、`<YYYY-MM-DD-HH-MM>-精简版.*`。整组导出为 `<课程名>-整组-详细版.*`、`<课程名>-整组-精简版.*`；试卷放 `<notesDir>/<课程名>/试卷/`。
- 精简版只有「分级精简版」一种。`/item` 详情页可切换详细版/精简版，复制全文、导出 HTML、导出 Word 跟随当前版本。
- 保存时先写 Markdown 与 `library.json`，面板立刻可访问；随后生成 HTML/Word，失败只在任务报告提示导出问题，笔记本身仍标已保存。

## 数据在哪

```
<dataDir>/
  library.json               # 笔记记录（正文、来源、状态、文件路径等）
  library.json.bak           # 上一版
  summary-jobs.json          # 最近 20 个自动总结任务的进度/费用报告（不含正文）
  token.txt                  # 云课堂登录 token（不写进笔记/不提交）
  transcription.json         # 转写方式与云厂商 Key（权限 600，不提交）
  transcripts/<id>.json      # 转录稿分段
  slides/<id>.txt            # 课件 OCR 文字
  work/<id>/                 # 转写/抽帧工作目录
```

默认情况下，数据写入 DSH 数据目录下的 `zcmu-vod-summary/`，笔记写入其中的 `notes/`；可在自己的 DSH profile 配置里覆盖 `dataDir`、`notesDir`、`tokenFile`、`hfHome` 和 `pythonPath`。仓库不包含任何真实数据目录或凭据。记录 id 只接受字母、数字、下划线和连字符，课程目录名过滤路径字符/控制符/末尾点/Windows 保留名，删除接口不会对不存在或非法记录执行递归清理。

## 构建、测试与安装

```powershell
cd <插件目录>
npm install --no-save esbuild
npm run build   # esbuild 压缩，生成 lib/index.js、lib/client.js 并复制三个 Python 脚本
npm test        # node:test 回归：计费、解析、逐节保存/失败续跑/分块、Store 与任务持久化、状态映射
```

本地开发或安装后，修改代码需重新构建并在插件管理里重新加载/重启 DSH。`node_modules` 只是开发依赖，不进入发布白名单；`lib/` 是实际入口，`lib/*.py` 是宿主 `new URL('./*.py', import.meta.url)` 的运行时副本，不能删除。

## 限制

- 登录 token 约 24 小时过期；过期时请重新登录。平台接口为私有接口，可能变化。
- 自动总结通过宿主直接调用 DSH 已配置的 LLM，不走可见会话，因此不生成「回到会话」链接；旧记录已有的会话链接仍保留。
- 未提供课件 OCR 时只依据转录稿总结并在结果中注明；转录稿存在同音错字风险，重要内容请对照原课核对。
- 生成试卷仍是「新开可见会话并填入命题要求」的旧流程，不属于本次自动课堂总结范围。

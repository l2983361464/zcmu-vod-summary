import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  addAsrUsage,
  addLlmUsage,
  emptyCostReport,
  estimateAsrCny,
  estimateLlmCny,
  isDeepSeekPeak,
  normalizeUsage,
} from '../src/host/billing.js'
import { Store } from '../src/host/store.js'
import { SummaryJobStore } from '../src/host/summary-jobs.js'
import { AccountStore, labelFromToken, tokenSubject } from '../src/host/accounts.js'
import { humanizeError, extractTechnicalDetail, NO_SPEECH_MESSAGE } from '../src/shared/human-errors.js'
import {
  AutoSummaryRunner,
  buildDerivationRequest,
  buildSummaryRequest,
  composeMaterial,
  deriveSourceFor,
  estimateTokens,
  parseSummaryOutput,
  splitTextForBudget,
  versionsToGenerate,
} from '../src/host/auto-summary.js'
import { formatCny, lessonTone, loginAttemptCompleted } from '../src/client/format.js'
import { cleanBriefText, extractCardBrief, normalizeCardBrief } from '../src/shared/card-brief.js'

const OFFPEAK = Date.parse('2026-12-24T14:00:00Z') // 北京时间周四 22:00
const PEAK = Date.parse('2026-12-24T02:00:00Z') // 北京时间周四 10:00
const WEEKEND = Date.parse('2026-12-26T02:00:00Z') // 北京时间周六 10:00

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'zcmu-vod-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('计费：DeepSeek 峰谷时段与 token 分桶估算', () => {
  assert.equal(isDeepSeekPeak(OFFPEAK), false)
  assert.equal(isDeepSeekPeak(PEAK), true)
  assert.equal(isDeepSeekPeak(WEEKEND), false)
  const usage = { inputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0, outputTokens: 1_000_000 }
  assert.equal(estimateLlmCny({ provider: 'deepseek-official', model: 'deepseek-flash', usage, atMs: OFFPEAK }), 5.02)
  assert.equal(estimateLlmCny({ provider: 'deepseek-official', model: 'deepseek-flash', usage, atMs: PEAK }), 10.04)
  assert.equal(estimateLlmCny({ provider: 'deepseek-official', model: 'deepseek-v4.1-flash', usage, atMs: OFFPEAK }), 5.02)
  assert.equal(estimateLlmCny({ provider: 'other-provider', model: 'deepseek-flash', usage, atMs: OFFPEAK }), null)
  assert.equal(estimateLlmCny({ provider: 'deepseek-official', model: 'unknown-model', usage, atMs: OFFPEAK }), null)
  assert.deepEqual(normalizeUsage({ inputTokens: -1, outputTokens: '12' }), {
    inputTokens: 0,
    outputTokens: 12,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
  })
})

test('计费：云转写按录音文件识别牌价估算并生成完整费用报告', () => {
  assert.equal(estimateAsrCny({ provider: 'dashscope', model: 'paraformer-v2', durationSec: 2700 }), 0.216)
  assert.equal(estimateAsrCny({ provider: 'tencent', model: '16k_zh_en_2.0', durationSec: 1800 }), 0.4)
  assert.equal(estimateAsrCny({ provider: 'tencent', model: 'other-engine', durationSec: 1800 }), null)
  const report = emptyCostReport({ provider: 'deepseek-official', model: 'deepseek-flash' })
  addLlmUsage(report, {
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    usage: { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0 },
    atMs: OFFPEAK,
  })
  addAsrUsage(report, { courseId: '1', title: '第一课', provider: 'dashscope', model: 'paraformer-v2', durationSec: 2700 })
  assert.equal(report.llm.costCny, 5)
  assert.equal(report.asr.totalCny, 0.216)
  assert.equal(report.totalCny, 5.216)
  assert.equal(report.complete, true)
  addAsrUsage(report, { provider: 'unknown', model: 'x', durationSec: 10 })
  assert.equal(report.complete, false)
  assert.equal(report.hasUnpriced, true)
  assert.equal(report.totalCny, 5.216)
  assert.equal(formatCny(0.216), '¥0.22')
  assert.equal(formatCny(0.003004), '¥0.0030')
})

test('自动总结：提示词覆盖全文与来源，分块不丢原文', () => {
  const transcript = '第一段：定义与例子\n第二段：公式 [12:30] 与易错点\n最后一行内容不可截断'
  const request = buildSummaryRequest({
    transcript,
    slidesText: '课件 OCR 要点',
    sourceText: '阿里云百炼 · Paraformer',
    mode: 'both',
    record: { courseName: '针灸推拿学', beginText: '2026-12-24 10:00', letiNumber: 3, teacher: '吕老师' },
  })
  assert.match(request.user, /阿里云百炼 · Paraformer/)
  assert.ok(request.user.includes(transcript))
  assert.ok(request.user.includes('课件 OCR 要点'))
  assert.match(request.user, /<<<DETAILED>>>/)
  assert.match(request.user, /<<<CONCISE>>>/)
  assert.ok(composeMaterial(transcript, '').includes('课件未识别'))
  const long = Array.from({ length: 220 }, (_, i) => `[${i}:00] 第${i}句课堂内容，包含定义、公式与老师强调的易错点。`).join('\n')
  const chunks = splitTextForBudget(long, 280)
  assert.ok(chunks.length > 2)
  assert.equal(chunks.join(''), long)
  assert.ok(chunks.every((chunk) => estimateTokens(chunk) <= 282))
})

test('自动总结：输出解析严格区分单版、双版和残缺结果', () => {
  const detailed = '# 详细版标题\n\n## 一句话主题\n这是详细的课堂内容总结，覆盖整堂课的核心知识。'
  const brief = '# 精简版标题\n\n## 先记这一句\n这是精简版总结，包含分级重点和依据。'
  const both = `<<<DETAILED>>>\n${detailed}\n<<<END_DETAILED>>>\n<<<CONCISE>>>\n${brief}\n<<<END_CONCISE>>>`
  assert.deepEqual(parseSummaryOutput(`\`\`\`markdown\n${both}\n\`\`\``, 'both'), { summary: detailed, conciseSummary: brief })
  assert.deepEqual(parseSummaryOutput(`\`\`\`markdown\n${detailed}\n\`\`\``, 'full'), { summary: detailed })
  assert.deepEqual(parseSummaryOutput(brief, 'brief'), { conciseSummary: brief })
  assert.throws(() => parseSummaryOutput(`<<<DETAILED>>>\n${detailed}`, 'both'), /分隔内容/)
  assert.throws(() => parseSummaryOutput('太短', 'full'), /太短/)
})

test('自动总结：按已有版本只补齐缺少内容', () => {
  const summarizedFull = { status: 'summarized', summary: '完整详细版正文超过二十字用于测试', conciseSummary: '' }
  const summarizedBoth = { ...summarizedFull, conciseSummary: '精简版正文超过二十字用于测试内容' }
  assert.deepEqual(versionsToGenerate('full', null, false), ['full'])
  assert.deepEqual(versionsToGenerate('both', summarizedFull, false), ['brief'])
  assert.deepEqual(versionsToGenerate('both', summarizedBoth, false), [])
  assert.deepEqual(versionsToGenerate('both', summarizedFull, true), ['full', 'brief'])
  assert.deepEqual(versionsToGenerate('brief', { status: 'failed', summary: '旧稿仍保留' }, false), ['brief'])
})

test('课表状态：绿已总结、红异常或失败、灰未执行', () => {
  assert.equal(lessonTone(null), 'gray')
  assert.equal(lessonTone({ status: 'working', hasSummary: false, hasConcise: false }), 'gray')
  assert.equal(lessonTone({ status: 'transcribed', hasSummary: false, hasConcise: false }), 'gray')
  assert.equal(lessonTone({ status: 'summarized', hasSummary: true, hasConcise: false }), 'green')
  assert.equal(lessonTone({ status: 'summarized', hasSummary: false, hasConcise: false }), 'red')
  assert.equal(lessonTone({ status: 'failed', hasSummary: true, hasConcise: false }), 'red')
  assert.equal(lessonTone({ status: 'weird', hasSummary: false, hasConcise: false }), 'gray')
})

test('登录监听：旧账号仍能读课程时不能误判本次新增/重登已完成', () => {
  const before = [{ id: 'a', label: '旧账号', updatedAt: '2026-12-26T05:05:37.000Z' }]
  const adding = { createNew: true, beforeCount: 1, beforeActiveId: 'a', beforeUpdated: { a: before[0].updatedAt } }
  const unchanged = { activeId: 'a', accounts: before }
  assert.equal(loginAttemptCompleted(adding, unchanged, true), false)
  assert.equal(loginAttemptCompleted(adding, { activeId: 'a', accounts: [{ ...before[0], updatedAt: '2026-12-26T05:20:00.000Z' }] }, true), false)
  assert.equal(loginAttemptCompleted(adding, { activeId: 'b', accounts: [...before, { id: 'b', updatedAt: '2026-12-26T05:38:41.000Z' }] }, true), true)
  assert.equal(loginAttemptCompleted(adding, { activeId: 'b', accounts: [...before, { id: 'b', updatedAt: '2026-12-26T05:38:41.000Z' }] }, false), false)
  const relogin = { createNew: false, beforeCount: 1, beforeActiveId: 'a', beforeUpdated: { a: before[0].updatedAt } }
  assert.equal(loginAttemptCompleted(relogin, unchanged, true), false)
  assert.equal(loginAttemptCompleted(relogin, { activeId: 'a', accounts: [{ ...before[0], updatedAt: '2026-12-26T05:40:00.000Z' }] }, true), true)
  assert.equal(loginAttemptCompleted(relogin, unchanged, false), false)
})

test('卡片小结：从精简版最高优先级提炼三条，清理 Markdown 与时间标记', () => {
  const conciseSummary = [
    '# 《软件工程》· 2026-11-02 13:55 第7节 分级精简版',
    '',
    '## 先记这一句',
    '这堂课讲模块耦合与内聚。',
    '',
    '## ★★★ 非常重要（老师亲口明确说）',
    '- **耦合设计原则**：应尽可能使用数据耦合，少用控制耦合，内容耦合完全不要使用。[06:16–07:07]',
    '- **内聚与耦合的关系**：倡导高内聚、低耦合；内聚程度高，模块间耦合必然低。[19:40–19:45]',
    '- **影响范围应放在控制范围之内**：C、D 结构中 D 更好。[36:37–42:14]',
    '- 第四条不应进入右侧小结。',
    '',
    '## ★★ 重点',
    '- 备用重点。',
  ].join('\n')
  const brief = extractCardBrief({ conciseSummary })
  assert.equal(brief.version, 1)
  assert.equal(brief.basis, 'concise')
  assert.equal(brief.items.length, 3)
  assert.equal(brief.items[0].text, '耦合设计原则：应尽可能使用数据耦合，少用控制耦合，内容耦合完全不要使用。')
  assert.equal(brief.items[1].text, '内聚与耦合的关系：倡导高内聚、低耦合；内聚程度高，模块间耦合必然低。')
  assert.ok(brief.items[2].text.startsWith('影响范围应放在控制范围之内：'))
  assert.ok(brief.items.every((item) => !/\[\d|\*\*|^\s*-/m.test(item.text)))
})

test('卡片小结：详细版优先取老师强调，跳过纯标题并保留完整要点', () => {
  const summary = [
    '# 针灸推拿 · 复习笔记',
    '## 核心知识点',
    '### 一、交叉综合征',
    '- 上交叉综合征表现为颈肩疼痛。',
    '## 易错点',
    '1. 把紧张肌群与薄弱肌群记混。',
    '## 老师反复强调 / 考试提示',
    '- 教材第76–79页内容需掌握（肌肉起止、功能、活动度）。',
    '- 上、下交叉综合征是本课重点：肌肉失衡模式及临床应用。',
    '- 治疗要“松解＋锻炼”结合，整条肌链处理，而非单点。',
  ].join('\n')
  const brief = extractCardBrief({ summary })
  assert.equal(brief.basis, 'detailed')
  assert.deepEqual(brief.items.map((item) => item.text), [
    '教材第76–79页内容需掌握（肌肉起止、功能、活动度）。',
    '上、下交叉综合征是本课重点：肌肉失衡模式及临床应用。',
    '治疗要“松解＋锻炼”结合，整条肌链处理，而非单点。',
  ])
  const nested = extractCardBrief({
    conciseSummary: [
      '## ★★★ 非常重要',
      '- **过程模型不能死板套用**：可以结合多个模型、随时变换，目标是在约定时间交付高质量软件。[34:40]–[35:13]',
      '## ★★ 重点',
      '- **四种已有模型回顾** [3:40]–[12:35]',
      '  - 瀑布模型：阶段严格、文档驱动，回退困难。',
      '  - 快速原型模型：通过建立原型明确需求。',
      '- **喷泉模型（第五个）** [12:35]–[15:42]',
      '  - 最适合面向对象开发，阶段之间没有明显界限。',
    ].join('\n'),
  })
  assert.equal(nested.items.length, 3)
  assert.ok(nested.items[1].text.startsWith('瀑布模型：'))
  assert.ok(nested.items[2].text.startsWith('快速原型模型：'))
  assert.ok(!nested.items.some((item) => /^四种已有模型回顾$/.test(item.text)))
})

test('卡片小结：单版只取对应正文；清洗时间与残缺标点；空记录不编造', () => {
  assert.equal(cleanBriefText('**重点**：面向对象的时序图属于详细设计（[02:10]，转录作“持序图”）。'), '重点：面向对象的时序图属于详细设计（转录作“持序图”）。')
  assert.equal(cleanBriefText('成绩构成（15:46–16:54）：期末笔试 60%。'), '成绩构成：期末笔试 60%。')
  assert.deepEqual(extractCardBrief({}), { version: 1, basis: 'none', items: [] })
  assert.deepEqual(extractCardBrief({ summary: '# 标题\n\n只有标题。' }).items, [])
  const fromDetailed = extractCardBrief({
    summary: '## 老师反复强调 / 考试提示\n- 重点公式必须掌握，并能说明每个符号的含义。\n- 做题时先判断条件是否成立，再代入计算。',
    conciseSummary: '没有可识别分级标题的内容。',
  })
  assert.equal(fromDetailed.basis, 'detailed')
  assert.equal(fromDetailed.items.length, 2)
  assert.deepEqual(normalizeCardBrief({ items: [{ text: '  已保存的小结  ' }, { text: '' }, null] }), {
    version: 1,
    basis: 'stored',
    items: [{ text: '已保存的小结' }],
  })
  assert.equal(normalizeCardBrief(null), null)
})

function fakeToken(sub, suffix = 'a') {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub, iat: 1 })}.${suffix}`
}

test('按课程打包：全部/仅HTML/仅Word三种范围均排除 Markdown，只含本课程并保留课程顶层目录', async (t) => {
  const python = process.env.ZCMU_TEST_PYTHON || 'python'
  const available = spawnSync(python, ['--version'], { encoding: 'utf8' })
  if (available.error || available.status !== 0) {
    t.skip('当前环境没有可直接调用的 Python，跳过 ZIP 实际打包测试')
    return
  }
  const dir = await tempDir(t)
  const notesRoot = join(dir, '点播课总结')
  const courseName = '课程A'
  const source = join(notesRoot, courseName)
  const files = {
    'md/第一课.md': '# 第一课\n',
    'md/旧稿.MD': '# 旧稿\n',
    '精简版/第一课.html': '<h1>第一课</h1>',
    '详细版/第一课.htm': '<h1>详细版</h1>',
    '详细版/第一课.docx': 'fake docx',
    '旧版/第一课.doc': 'fake doc',
    '试卷/参考答案.pdf': 'fake pdf',
    '试卷/说明.md': '不应打包',
  }
  for (const [relative, text] of Object.entries(files)) {
    const full = join(source, ...relative.split('/'))
    await mkdir(join(full, '..'), { recursive: true })
    await writeFile(full, text, 'utf8')
  }
  const otherCourse = join(notesRoot, '课程B', 'md')
  await mkdir(otherCourse, { recursive: true })
  await writeFile(join(otherCourse, '别的课.html'), '不应混入', 'utf8')
  const packageDir = join(source, '打包文件')
  await mkdir(packageDir, { recursive: true })
  await writeFile(join(packageDir, '旧包.zip'), 'old archive')
  await writeFile(join(source, '旧压缩包.zip'), 'old')
  await writeFile(join(source, '试卷', 'OLD.ZIP'), 'old')
  await writeFile(join(source, '~$第一课.docx'), 'lock')
  await writeFile(join(source, '.hidden'), 'hidden')
  const script = fileURLToPath(new URL('../src/host/pack_archive.py', import.meta.url))
  const run = (kind, fileName) => {
    const target = join(packageDir, fileName)
    const args = [script, source, target, '--prefix', courseName]
    if (kind) args.push('--kind', kind)
    const result = spawnSync(python, args, { encoding: 'utf8', timeout: 30000 })
    assert.equal(result.status, 0, result.stderr)
    const info = JSON.parse(result.stdout.trim())
    const listing = spawnSync(
      python,
      ['-c', 'import json,sys,zipfile; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))', target],
      { encoding: 'utf8', timeout: 30000 },
    )
    assert.equal(listing.status, 0, listing.stderr)
    return { info, names: JSON.parse(listing.stdout).sort() }
  }
  const all = run('', `${courseName}-全部文件-测试.zip`)
  assert.equal(all.info.ok, true)
  assert.equal(all.info.files, 5)
  assert.ok(all.info.skipped >= 8)
  assert.ok(all.info.zipBytes > 0)
  const expected = (pattern) => Object.keys(files).filter((relative) => pattern.test(relative)).map((relative) => `${courseName}/${relative}`).sort()
  assert.deepEqual(all.names, expected(/\.(?:html?|docx?|pdf)$/i))
  assert.ok(!all.names.some((name) => /\.md$/i.test(name)))
  assert.ok(!all.names.some((name) => /课程B|\.zip$|~\$|打包文件|\.hidden/i.test(name)))
  const html = run('html', `${courseName}-HTML-测试.zip`)
  assert.deepEqual(html.names, expected(/\.html?$/i))
  const word = run('word', `${courseName}-Word-测试.zip`)
  assert.deepEqual(word.names, expected(/\.docx?$/i))
  assert.ok([...all.names, ...html.names, ...word.names].every((name) => name.startsWith(`${courseName}/`)))
  assert.ok(![...html.names, ...word.names].some((name) => /\.md$|课程B|\.zip$|~\$|\.hidden/i.test(name)))
})

test('报错翻译：无声录播、鉴权、余额、限流、网络、下载、文件与未知机器码都变成可执行的中文提示', () => {
  assert.equal(humanizeError('自动总结失败：阿里云百炼转写失败：SUCCESS_WITH_NO_VALID_FRAGMENT'), NO_SPEECH_MESSAGE)
  assert.equal(humanizeError('阿里云百炼转写失败：SUCCESS_WITH_NO_VALID_FRAGMENT'), '这节课的录播没有声音或信号丢失，无法转写，请联系老师补录。')
  assert.match(humanizeError('阿里云百炼提交转写任务失败（HTTP 401）：InvalidApiKey'), /API Key|密钥/)
  assert.match(humanizeError('腾讯云 CreateRecTask 失败：FailedOperation.ErrorDownloadFile'), /录播文件暂时无法读取/)
  assert.match(humanizeError('阿里云百炼转写失败：Arrearage'), /余额不足|欠费/)
  assert.match(humanizeError('Throttling.RateQuota'), /请求太频繁/)
  assert.match(humanizeError('阿里云百炼提交转写任务请求失败：fetch failed'), /网络不稳定|连接云端服务失败/)
  assert.match(humanizeError('腾讯云转写失败：Unsupported audio format'), /格式无法被云端转写识别/)
  assert.match(humanizeError('InternalError: unexpected server error'), /云端服务暂时出故障/)
  assert.match(humanizeError('用户jwt过期'), /云课堂登录已过期/)
  const unknown = humanizeError('XRPC_99182_UNKNOWN_FAILURE')
  assert.match(unknown, /处理没有成功/)
  assert.ok(!/XRPC|UNKNOWN/.test(unknown))
  assert.equal(humanizeError('自动总结失败：课堂材料超过模型上下文，无法安全拆分，未生成不完整总结'), '自动总结失败：课堂材料超过模型上下文，无法安全拆分，未生成不完整总结')
  assert.equal(humanizeError('已取消'), '已取消')
  assert.equal(extractTechnicalDetail('自动总结失败：阿里云百炼转写失败：SUCCESS_WITH_NO_VALID_FRAGMENT'), 'SUCCESS_WITH_NO_VALID_FRAGMENT')
})

test('旧任务与旧记录中的机器报错在读取时自动翻译，不重新调用云端', async (t) => {
  const dir = await tempDir(t)
  const jobsFile = join(dir, 'summary-jobs.json')
  await writeFile(
    jobsFile,
    JSON.stringify({
      version: 1,
      jobs: [
        {
          id: 'old-job',
          status: 'completed',
          createdAt: '2026-12-25T00:00:00.000Z',
          error: '',
          items: [{ courseId: '568783', status: 'failed', error: '阿里云百炼转写失败：SUCCESS_WITH_NO_VALID_FRAGMENT' }],
        },
      ],
    }),
    'utf8',
  )
  const jobs = new SummaryJobStore(jobsFile, { log: { warn() {} } })
  await jobs.ensureLoaded()
  const latest = jobs.latest()
  assert.equal(latest.items[0].error, NO_SPEECH_MESSAGE)
  assert.equal(latest.items[0].errorDetail, 'SUCCESS_WITH_NO_VALID_FRAGMENT')
  assert.ok(!latest.items[0].error.includes('SUCCESS_WITH'))

  const store = new Store(join(dir, 'library.json'), { log: { warn() {} } })
  await store.upsert({ id: '568783', status: 'failed', error: '自动总结失败：阿里云百炼转写失败：SUCCESS_WITH_NO_VALID_FRAGMENT' })
  assert.ok(store.get('568783').error.includes('SUCCESS_WITH'))
})

test('多账号：旧 token 自动迁移，保存第二账号不覆盖第一个，可手动切换并分别更新', async (t) => {
  const dir = await tempDir(t)
  const file = join(dir, 'accounts.json')
  const mirror = join(dir, 'token.txt')
  const first = fakeToken('202512243102005', 'first')
  const second = fakeToken('202599990101001', 'second')
  const refreshedFirst = fakeToken('202512243102005', 'first-refreshed')
  await writeFile(mirror, first, 'utf8')
  let seq = 0
  const store = new AccountStore({ file, mirrorFile: mirror, log: { warn() {} }, now: () => '2026-12-26T01:00:00.000Z', newId: () => `acc-${++seq}` })
  assert.equal(tokenSubject(first), '202512243102005')
  assert.equal(labelFromToken(first), '账号 2025…2005')
  assert.equal(await store.activeToken(), first)
  const migrated = store.snapshot()
  assert.equal(migrated.accounts.length, 1)
  assert.equal(migrated.activeId, 'acc-1')
  assert.equal(migrated.accounts[0].label, '账号 2025…2005')
  assert.ok(!JSON.stringify(migrated).includes(first))
  assert.ok(!('token' in migrated.accounts[0]))
  assert.equal(JSON.parse(await readFile(file, 'utf8')).accounts.length, 1)

  const added = await store.saveToken({ token: second, createNew: true })
  assert.equal(added.mode, 'created')
  assert.equal(added.accounts.accounts.length, 2)
  assert.equal(added.activeId, 'acc-2')
  assert.equal(await store.activeToken(), second)
  assert.equal(await readFile(mirror, 'utf8'), second)
  assert.ok(!JSON.stringify(added.accounts).includes(second))
  const disk = JSON.parse(await readFile(file, 'utf8'))
  assert.deepEqual(disk.accounts.map((account) => account.token), [first, second])

  const switched = await store.setActive('acc-1')
  assert.equal(switched.activeId, 'acc-1')
  assert.equal(await store.activeToken(), first)
  assert.equal(await readFile(mirror, 'utf8'), first)

  const refreshed = await store.saveToken({ token: refreshedFirst, accountId: 'acc-1' })
  assert.equal(refreshed.mode, 'updated')
  assert.equal(refreshed.accounts.accounts.length, 2)
  assert.equal(await store.activeToken(), refreshedFirst)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).accounts.find((account) => account.id === 'acc-2').token, second)

  const refreshedSecond = fakeToken('202599990101001', 'second-refreshed')
  const duplicate = await store.saveToken({ token: refreshedSecond, createNew: true })
  assert.equal(duplicate.mode, 'existing')
  assert.equal(duplicate.accounts.accounts.length, 2)
  // 添加账号却登录成已有账号时必须是只读去重：不切换当前账号，也不更新旧槽位的时间或 token。
  assert.equal(duplicate.activeId, 'acc-1')
  assert.equal(await store.activeToken(), refreshedFirst)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).accounts.find((account) => account.id === 'acc-2').token, second)

  const removed = await store.remove('acc-2')
  assert.equal(removed.removed, true)
  assert.equal(removed.accounts.length, 1)
  assert.equal(removed.activeId, 'acc-1')
  assert.equal(await store.activeToken(), refreshedFirst)
})

test('多账号：文件损坏停止写入，镜像仍可读取当前 token，且最多限制账号数量', async (t) => {
  const dir = await tempDir(t)
  const file = join(dir, 'accounts.json')
  const mirror = join(dir, 'token.txt')
  const first = fakeToken('202500000000001', 'one')
  const second = fakeToken('202500000000002', 'two')
  const third = fakeToken('202500000000003', 'three')
  await writeFile(mirror, first, 'utf8')
  let seq = 0
  const limited = new AccountStore({ file, mirrorFile: mirror, log: { warn() {} }, max: 2, newId: () => `acc-${++seq}` })
  await limited.saveToken({ token: second, createNew: true })
  await assert.rejects(limited.saveToken({ token: third, createNew: true }), /最多保存 2 个/)
  assert.equal((await limited.snapshot()).accounts.length, 2)

  await writeFile(file, '{broken json', 'utf8')
  const broken = new AccountStore({ file, mirrorFile: mirror, log: { warn() {} } })
  await broken.ensureLoaded()
  assert.equal(await broken.activeToken(), second)
  await assert.rejects(broken.saveToken({ token: third, createNew: true }), /文件损坏/)
  assert.equal(await readFile(file, 'utf8'), '{broken json')
})

test('Store：并发写串行化、失败不污染内存且队列可恢复', async (t) => {
  const dir = await tempDir(t)
  const file = join(dir, 'library.json')
  const store = new Store(file, { log: { warn() {} } })
  await Promise.all(Array.from({ length: 12 }, (_, i) => store.upsert({ id: `lesson-${i}`, status: 'working', createdAt: new Date(i).toISOString() })))
  assert.equal(store.list().length, 12)
  const disk = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(disk.items.length, 12)

  const original = store.writeRecords.bind(store)
  let failOnce = true
  store.writeRecords = async (records) => {
    if (failOnce) {
      failOnce = false
      throw new Error('模拟磁盘写入失败')
    }
    return original(records)
  }
  await assert.rejects(store.upsert({ id: 'bad', status: 'working' }), /模拟磁盘写入失败/)
  assert.equal(store.get('bad'), null)
  await store.upsert({ id: 'after-failure', status: 'working' })
  assert.equal(store.get('after-failure')?.status, 'working')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).items.some((item) => item.id === 'bad'), false)

  store.writeRecords = original
  assert.equal(await store.remove('after-failure'), true)
  const reloaded = new Store(file, { log: { warn() {} } })
  await reloaded.ensureLoaded()
  assert.equal(reloaded.list().length, 12)
})

test('任务记录：重启后回收中断任务，保留已完成条目', async (t) => {
  const dir = await tempDir(t)
  const file = join(dir, 'summary-jobs.json')
  const first = new SummaryJobStore(file, { log: { warn() {} } })
  await first.save({
    id: 'job-old',
    status: 'running',
    createdAt: '2026-12-24T01:00:00.000Z',
    items: [{ courseId: '1', status: 'success' }, { courseId: '2', status: 'running' }, { courseId: '3', status: 'pending' }],
  })
  assert.equal(first.latest()?.items[0].status, 'success')
  const second = new SummaryJobStore(file, { log: { warn() {} } })
  await second.ensureLoaded()
  const recovered = second.latest()
  assert.equal(recovered.status, 'failed')
  assert.match(recovered.error, /重启/)
  assert.deepEqual(recovered.items.map((item) => item.status), ['success', 'failed', 'skipped'])
})

test('版本转换：只有一版时确定转换方向；明确重新生成时不走转换', () => {
  const fullOnly = { status: 'summarized', summary: '详细版原文', conciseSummary: '' }
  const briefOnly = { status: 'summarized', summary: '', conciseSummary: '精简版原文' }
  assert.equal(deriveSourceFor(fullOnly, ['brief']), 'full')
  assert.equal(deriveSourceFor(briefOnly, ['full']), 'brief')
  assert.equal(deriveSourceFor(fullOnly, ['full', 'brief']), '')
  assert.equal(deriveSourceFor(fullOnly, ['brief'], true), '')
  assert.equal(deriveSourceFor({ status: 'failed', summary: '旧详细稿', conciseSummary: '' }, ['brief']), '')
  assert.equal(deriveSourceFor(briefOnly, ['brief']), '')
})

test('版本转换提示词：详细版→精简版只压缩已有内容，精简版→详细版明确缺口不编造', () => {
  const record = { courseName: '测试课程', beginText: '2026-12-24 10:00', letiNumber: 3 }
  const detailed = '# 详细版\n\n## 一句话主题\n只讲测试知识。\n\n## 老师反复强调 / 考试提示\n- 老师明确说：定义必须会背。'
  const toBrief = buildDerivationRequest({ record, from: 'full', to: 'brief', note: detailed })
  assert.match(toBrief.system, /不是重新听课/)
  assert.match(toBrief.system, /唯一的信息来源/)
  assert.ok(toBrief.user.includes('【已有详细版全文开始】'))
  assert.ok(toBrief.user.includes(detailed))
  assert.match(toBrief.user, /不提供课堂转录稿或课件/)
  assert.match(toBrief.user, /由已生成的详细版整理，未重新读取课堂转录稿或课件/)
  assert.match(toBrief.user, /★★★ 只能来自已有详细版中明确写为老师亲口强调/)
  assert.match(toBrief.user, /时间点只沿用已有笔记中已有的/)
  assert.ok(toBrief.user.includes('## ★★★ 非常重要（老师亲口明确说）'))
  assert.ok(!toBrief.user.includes('【课堂转录稿全文开始】'))
  assert.equal(toBrief.sourceChars, detailed.length)

  const concise = '# 精简版\n\n## 先记这一句\n只讲测试知识，老师说定义必须会背。\n\n## ★★★ 非常重要（老师亲口明确说）\n- 定义必须会背。'
  const toFull = buildDerivationRequest({ record, from: 'brief', to: 'full', note: concise })
  assert.ok(toFull.user.includes('【已有精简版全文开始】'))
  assert.ok(toFull.user.includes(concise))
  assert.match(toFull.user, /缺少具体时间.*明确写.*未记录具体时间/)
  assert.match(toFull.user, /不能自行造题冒充课堂原题/)
  assert.match(toFull.user, /必须标明是自测练习、不是老师课堂原题/)
  assert.match(toFull.user, /由已生成的精简版整理，未重新读取课堂转录稿或课件/)
  assert.ok(toFull.user.includes('## 本节学习目标'))
  assert.ok(toFull.user.includes('## 数据来源与不确定项'))
  assert.ok(!toFull.user.includes('【课堂转录稿全文开始】'))
  assert.throws(() => buildDerivationRequest({ record, from: 'brief', to: 'brief', note: concise }), /互相转换/)
  assert.throws(() => buildDerivationRequest({ record, from: 'full', to: 'brief', note: '   ' }), /正文为空/)
})

test('自动总结：已有详细版时只把详细版交给模型生成精简版，不准备材料、不读转录稿、不调用云转写', async (t) => {
  const calls = []
  const detailed = '# 测试课程 详细版\n\n## 一句话主题\n老师讲解测试知识，并明确要求记住核心定义。\n\n## 数据来源与不确定项\n云端转写，部分同音字待确认。'
  const concise = '# 《测试课程》· 2026-12-24 10:00 第1节 分级精简版\n\n> 本精简版由已生成的详细版整理，未重新读取课堂转录稿或课件；原始转写方式与不确定项沿用详细版。\n\n## 先记这一句\n老师明确要求记住核心定义。\n\n## ★★★ 非常重要（老师亲口明确说）\n- **核心定义**：老师明确要求记住。\n\n## 分级边界\n仅据已有详细版整理，未新增事实。'
  const { runner, store, jobs, saved } = await makeRunner(t, {
    recordIds: ['301'],
    llm: async function* (options) {
      calls.push(options)
      yield { type: 'text-delta', text: concise }
      yield { type: 'usage', usage: { inputTokens: 420, outputTokens: 180, cacheReadTokens: 0 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  await store.upsert({ id: '301', status: 'summarized', summary: detailed, conciseSummary: '' })
  let prepared = 0
  let read = 0
  runner.prepareLesson = async () => {
    prepared += 1
    throw new Error('不应准备材料')
  }
  runner.readTranscript = async () => {
    read += 1
    throw new Error('不应读取转录稿')
  }
  const job = await runner.start({ teclId: '9', courseName: '测试课程', lessons: [{ courseId: '301', leti: 1 }], mode: 'brief', regenerate: false })
  assert.equal(job.total, 1)
  assert.equal(job.items[0].deriveFrom, 'full')
  assert.deepEqual(job.items[0].versions, ['brief'])
  await runner.waitForIdle()
  const state = runner.getState()
  assert.equal(state.job.status, 'completed')
  assert.equal(state.job.completed, 1)
  assert.equal(state.job.items[0].strategy, 'derive-brief-from-full')
  assert.equal(prepared, 0)
  assert.equal(read, 0)
  assert.equal(calls.length, 1)
  assert.match(calls[0].system, /不是重新听课/)
  assert.ok(calls[0].messages[0].content[0].text.includes(detailed))
  assert.ok(!calls[0].messages[0].content[0].text.includes('【课堂转录稿全文开始】'))
  assert.equal(saved.length, 1)
  assert.equal(saved[0].conciseSummary, concise)
  assert.ok(!Object.prototype.hasOwnProperty.call(saved[0], 'summary'))
  assert.equal(store.get('301').summary, detailed)
  assert.equal(store.get('301').conciseSummary, concise)
  assert.equal(state.job.cost.llm.calls, 1)
  assert.equal(state.job.cost.asr.calls, 0)
  assert.equal(jobs.get('summary-test').items[0].sourceText, '已有详细版（版本转换，未重新读取转录稿或课件）')
})

test('自动总结：只有一个精简版时也能直接整理成详细版，并保留精简版原文', async (t) => {
  const calls = []
  const concise = '# 精简版\n\n## 先记这一句\n这堂课只讲了两个步骤，第一步观察，第二步记录。\n\n## ★★ 重点\n- 先观察再记录。\n\n## 分级边界\n分钟级流程未记录。'
  const detailed = '# 测试课程 详细版\n\n> 本详细版由已生成的精简版整理，未重新读取课堂转录稿或课件；课堂流程、原话和例题细节可能不完整。\n\n## 一句话主题\n本课讲观察与记录两个步骤。\n\n## 本节学习目标\n掌握先观察再记录的顺序。\n\n## 教学流程\n| 时间 | 内容 |\n| --- | --- |\n| 已有精简版未记录具体时间 | 先观察再记录 |\n\n## 核心知识点\n先观察，再记录。\n\n## 课上例题与答案\n已有精简版未包含完整例题与答案。\n\n## 易错点\n不要把顺序颠倒。\n\n## 老师反复强调 / 考试提示\n已有精简版未记录老师原话或考试提示。\n\n## 自测题与简要答案\n1. 先做什么？答：观察。这是自测练习，不是老师课堂原题。\n\n## 数据来源与不确定项\n由已有精简版整理，完整课堂细节未记录。'
  const { runner, store, saved } = await makeRunner(t, {
    recordIds: ['302'],
    llm: async function* (options) {
      calls.push(options)
      yield { type: 'text-delta', text: detailed }
      yield { type: 'usage', usage: { inputTokens: 300, outputTokens: 260 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  await store.upsert({ id: '302', status: 'summarized', summary: '', conciseSummary: concise })
  let prepared = 0
  runner.prepareLesson = async () => {
    prepared += 1
    throw new Error('不应准备材料')
  }
  let read = 0
  runner.readTranscript = async () => {
    read += 1
    throw new Error('不应读取转录稿')
  }
  const job = await runner.start({ teclId: '9', courseName: '测试课程', lessons: [{ courseId: '302', leti: 1 }], mode: 'both', regenerate: false })
  assert.equal(job.items[0].deriveFrom, 'brief')
  assert.deepEqual(job.items[0].versions, ['full'])
  await runner.waitForIdle()
  const state = runner.getState()
  assert.equal(state.job.ok, true)
  assert.equal(state.job.items[0].strategy, 'derive-full-from-brief')
  assert.equal(prepared, 0)
  assert.equal(read, 0)
  assert.equal(calls.length, 1)
  assert.match(calls[0].messages[0].content[0].text, /已有精简版未记录具体时间/)
  assert.ok(calls[0].messages[0].content[0].text.includes(concise))
  assert.equal(saved.length, 1)
  assert.equal(saved[0].summary, detailed)
  assert.ok(!Object.prototype.hasOwnProperty.call(saved[0], 'conciseSummary'))
  assert.equal(store.get('302').conciseSummary, concise)
  assert.equal(store.get('302').summary, detailed)
  assert.equal(state.job.cost.asr.calls, 0)
})

test('版本转换失败或取消时保留原版本与已总结状态，不把旧笔记标成失败', async (t) => {
  const detailed = '# 已有详细版\n\n## 一句话主题\n这是原有且有效的详细版正文，不应因附加转换失败而被破坏。'
  const { runner, store } = await makeRunner(t, {
    recordIds: ['303'],
    llm: async function* () {
      yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 0 } }
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: '模拟转换调用失败' } } }
    },
  })
  await store.upsert({ id: '303', status: 'summarized', summary: detailed, conciseSummary: '', error: '' })
  await runner.start({ teclId: '9', courseName: '测试课程', lessons: [{ courseId: '303', leti: 1 }], mode: 'brief', regenerate: false })
  await runner.waitForIdle()
  const state = runner.getState()
  assert.equal(state.job.failed, 1)
  assert.equal(state.job.items[0].deriveFrom, 'full')
  assert.equal(state.job.items[0].status, 'failed')
  assert.match(state.job.items[0].error, /模拟转换调用失败/)
  const record = store.get('303')
  assert.equal(record.status, 'summarized')
  assert.equal(record.summary, detailed)
  assert.equal(record.conciseSummary,'')
})

async function makeRunner(t, { llm, modelInfo, config = {}, prepareAudit, recordIds = ['101', '102'] } = {}) {
  const dir = await tempDir(t)
  const store = new Store(join(dir, 'library.json'), { log: { warn() {} } })
  for (const id of recordIds) {
    await store.upsert({ id, title: `课程 ${id}`, courseName: '测试课程', beginText: '2026-12-24 10:00', letiNumber: 1, status: 'transcribed', slidesText: '', source: 'cloud', provider: 'dashscope' })
  }
  const jobs = new SummaryJobStore(join(dir, 'jobs.json'), { log: { warn() {} } })
  const saved = []
  const ctx = {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low' }) }
      return undefined
    },
    llm: {
      resolveModel: async () => modelInfo ?? { context: { contextWindow: 1_000_000 }, defaultMaxTokens: 32_768 },
      stream: llm,
    },
  }
  const runner = new AutoSummaryRunner({
    ctx,
    config: { summaryRetries: 0, ...config },
    log: { info() {}, warn() {} },
    store,
    jobs,
    prepareLesson: async ({ courseId }) => {
      const record = store.get(courseId)
      return { id: courseId, source: record.source, sourceText: record.source === 'cloud' ? '阿里云百炼 · Paraformer' : '平台字幕', provider: record.provider || '' }
    },
    prepareAudit,
    readTranscript: async () => ({ segments: [{ start: 0, end: 10, text: '第一段课堂内容。' }, { start: 60, end: 120, text: '最后一行内容不可截断。' }] }),
    saveNote: async (args) => {
      saved.push(args)
      const patch = { id: args.id, status: 'summarized', error: '' }
      if (Object.prototype.hasOwnProperty.call(args, 'summary')) patch.summary = args.summary || ''
      if (Object.prototype.hasOwnProperty.call(args, 'conciseSummary')) patch.conciseSummary = args.conciseSummary || ''
      const updated = await store.upsert(patch)
      return { summaryChars: String(updated.summary || '').length, conciseChars: String(updated.conciseSummary || '').length, artifactErrors: [] }
    },
    now: () => OFFPEAK,
    newId: () => 'summary-test',
  })
  return { runner, store, jobs, saved }
}

test('自动停止：中止当前模型调用、跳过后续节次、保留已完成笔记且不把取消标成失败', async (t) => {
  let startedResolve
  const started = new Promise((resolve) => {
    startedResolve = resolve
  })
  let sawAbort = false
  const { runner, store, jobs } = await makeRunner(t, {
    llm: async function* (options) {
      startedResolve()
      await new Promise((resolve, reject) => {
        const onAbort = () => {
          sawAbort = true
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        }
        if (options.signal?.aborted) onAbort()
        else options.signal?.addEventListener('abort', onAbort, { once: true })
      })
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  runner.prepareLesson = async ({ courseId }) => {
    await store.upsert({ id: courseId, status: 'working', stage: 'transcribe', error: '' })
    return { id: courseId, source: 'cloud', sourceText: '阿里云百炼 · Paraformer', provider: 'dashscope' }
  }
  const job = await runner.start({ teclId: '9', courseName: '测试课程', lessons: [{ courseId: '101', leti: 1 }, { courseId: '102', leti: 2 }], mode: 'full' })
  await started
  assert.equal(runner.cancel(job.id), true)
  await runner.waitForIdle()
  const state = runner.getState()
  assert.equal(sawAbort, true)
  assert.equal(state.active, false)
  assert.equal(state.job.status, 'cancelled')
  assert.equal(state.job.ok, false)
  assert.equal(state.job.completed, 0)
  assert.equal(state.job.cancelled, 1)
  assert.equal(state.job.failed, 0)
  assert.deepEqual(state.job.items.map((item) => item.status), ['cancelled', 'skipped'])
  assert.equal(state.job.items[0].error, '已取消')
  assert.equal(state.job.items[1].error, '任务已取消')
  assert.equal(store.get('101').status, 'transcribed')
  assert.notEqual(store.get('101').status, 'failed')
  assert.equal(store.get('102').status, 'transcribed')
  assert.equal(jobs.get(job.id).status, 'cancelled')
  assert.equal(runner.cancel(job.id), false)
})

test('自动总结：逐节保存后才处理下一节，结束时汇总模型和云转写费用', async (t) => {
  const seen = []
  const sawPreviousSaved = []
  let runnerRef
  const audit = new Map([
    ['101', { fresh: true, asr: { provider: 'dashscope', model: 'paraformer-v2', durationSec: 2700, durationSource: 'reported' } }],
    ['102', { fresh: true, asr: null }],
  ])
  const { runner, store, jobs, saved } = await makeRunner(t, {
    prepareAudit: audit,
    llm: async function* (options) {
      const prompt = options.messages[0].content[0].text
      seen.push(prompt)
      sawPreviousSaved.push(store.get('101')?.status === 'summarized')
      yield { type: 'text-delta', index: 0, text: `# 测试笔记\n\n## 一句话主题\n这是第 ${seen.length} 堂课完整且有效的自动总结正文。\n\n## 数据来源与不确定项\n转写方式已标注。` }
      yield { type: 'usage', usage: { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 200 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  runnerRef = runner
  await store.upsert({ id: '102', source: 'subtitle', provider: '' })
  const job = await runner.start({
    teclId: '9',
    courseName: '测试课程',
    lessons: [
      { courseId: '101', begin: '2026-12-24 10:00', leti: 1, courseName: '测试课程' },
      { courseId: '102', begin: '2026-12-24 11:00', leti: 2, courseName: '测试课程' },
    ],
    mode: 'full',
  })
  assert.equal(job.status, 'running')
  assert.equal(job.total, 2)
  await runner.waitForIdle()
  const state = runnerRef.getState()
  assert.equal(state.active, false)
  assert.equal(state.job.status, 'completed')
  assert.equal(state.job.ok, true)
  assert.equal(state.job.completed, 2)
  assert.equal(state.job.failed, 0)
  assert.equal(saved.length, 2)
  assert.equal(seen.length, 2)
  assert.ok(seen.every((prompt) => prompt.includes('最后一行内容不可截断。')))
  assert.ok(seen[0].includes('阿里云百炼 · Paraformer'))
  assert.ok(seen[1].includes('平台字幕'))
  assert.deepEqual(sawPreviousSaved, [false, true])
  assert.equal(store.get('101').status, 'summarized')
  assert.match(store.get('102').summary, /第 2 堂课/)
  assert.equal(state.job.cost.llm.calls, 2)
  assert.equal(state.job.cost.llm.inputTokens, 2000)
  assert.equal(state.job.cost.llm.cacheReadTokens, 400)
  assert.equal(state.job.cost.llm.outputTokens, 1000)
  assert.equal(state.job.cost.llm.costCny, 0.006008)
  assert.equal(state.job.cost.asr.calls, 1)
  assert.equal(state.job.cost.asr.totalCny, 0.216)
  assert.equal(state.job.cost.totalCny, 0.222008)
  assert.equal(state.job.items[0].sourceText, '阿里云百炼 · Paraformer')
  assert.equal(state.job.items[1].sourceText, '平台字幕')
  assert.equal(state.job.items[0].costCny, 0.219004)
  assert.equal(state.job.items[1].costCny, 0.003004)
  const persisted = jobs.get('summary-test')
  assert.equal(persisted.cost.totalCny, 0.222008)
})

test('自动总结：模型输出异常时该节标红、继续下一节', async (t) => {
  let calls = 0
  const { runner, store } = await makeRunner(t, {
    llm: async function* () {
      calls += 1
      if (calls === 1) {
        yield { type: 'usage', usage: { inputTokens: 1000, outputTokens: 100 } }
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: '模拟鉴权失败' } } }
        return
      }
      yield { type: 'text-delta', text: '# 测试笔记\n\n## 一句话主题\n第二节课在第一节失败后仍然成功生成并保存了正文。' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  await runner.start({ teclId: '9', courseName: '测试课程', lessons: [{ courseId: '101', leti: 1 }, { courseId: '102', leti: 2 }], mode: 'full' })
  await runner.waitForIdle()
  const { job } = runner.getState()
  assert.equal(job.status, 'completed')
  assert.equal(job.ok, false)
  assert.equal(job.completed, 1)
  assert.equal(job.failed, 1)
  assert.equal(job.items[0].status, 'failed')
  assert.match(job.items[0].error, /模拟鉴权失败/)
  assert.equal(job.items[1].status, 'success')
  assert.equal(store.get('101').status, 'failed')
  assert.match(store.get('101').error, /自动总结失败/)
  assert.equal(store.get('102').status, 'summarized')
  assert.equal(job.cost.llm.calls, 1)
  assert.equal(job.cost.llm.costCny, 0.0014)
})

test('自动总结：超长材料自动分块整理再合并，不截断原文', async (t) => {
  const prompts = []
  const { runner, store } = await makeRunner(t, {
    recordIds: ['201'],
    modelInfo: { context: { contextWindow: 12_000 }, defaultMaxTokens: 8_000 },
    llm: async function* (options) {
      const prompt = options.messages[0].content[0].text
      prompts.push(prompt)
      const extraction = prompt.includes('请把本段整理成信息密集的中文原始笔记')
      yield {
        type: 'text-delta',
        text: extraction
          ? '本段原始要点：保留定义、公式、时间点和老师强调的易错点，供最终合并。'
          : '# 长课堂笔记\n\n## 一句话主题\n这是超长课堂经过全部分块提取后合并得到的最终详细总结正文。\n\n## 数据来源与不确定项\n已覆盖全部分块。',
      }
      yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 50 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  runner.readTranscript = async () => ({
    segments: Array.from({ length: 420 }, (_, i) => ({ start: i, end: i + 1, text: `[${i}:00] 第${i}个知识点：定义、公式、例题与老师强调的易错点必须完整保留。` })),
  })
  await runner.start({ teclId: '9', courseName: '测试课程', lessons: [{ courseId: '201', leti: 1 }], mode: 'full' })
  await runner.waitForIdle()
  const { job } = runner.getState()
  assert.equal(job.status, 'completed')
  assert.equal(job.items[0].strategy, 'chunked')
  assert.ok(prompts.length >= 3)
  assert.ok(prompts[0].includes('第0个知识点'))
  assert.ok(prompts.some((prompt) => prompt.includes('第419个知识点：')))
  assert.ok(prompts.at(-1).includes('共 ') && prompts.at(-1).includes('分块笔记'))
  assert.ok(store.get('201').summary.includes('最终详细总结正文'))
})

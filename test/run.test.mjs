import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
import {
  AutoSummaryRunner,
  buildSummaryRequest,
  composeMaterial,
  estimateTokens,
  parseSummaryOutput,
  splitTextForBudget,
  versionsToGenerate,
} from '../src/host/auto-summary.js'
import { formatCny, lessonTone } from '../src/client/format.js'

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
      const updated = await store.upsert({ id: args.id, status: 'summarized', summary: args.summary || '', conciseSummary: args.conciseSummary || '', error: '' })
      return { summaryChars: updated.summary.length, conciseChars: updated.conciseSummary.length, artifactErrors: [] }
    },
    now: () => OFFPEAK,
    newId: () => 'summary-test',
  })
  return { runner, store, jobs, saved }
}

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

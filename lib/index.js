// src/host/index.js
import { mkdir as mkdir2, readFile as readFile3, rename as rename2, rm as rm2, writeFile as writeFile2 } from "node:fs/promises";
import { existsSync as existsSync2 } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir as homedir2 } from "node:os";
import { basename, dirname as dirname2, join as join3 } from "node:path";
import { fileURLToPath } from "node:url";
import { defineTool } from "@deepseek-ai/dsh-tools";

// src/host/store.js
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
var VERSION = 1;
var MAX_ITEMS = 500;
function nowIso() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
var Store = class {
  constructor(file, { max = MAX_ITEMS, log = console } = {}) {
    this.file = file;
    this.max = max;
    this.log = log;
    this.records = [];
    this.loaded = false;
    this.loadFailed = false;
    this.pending = Promise.resolve();
  }
  async ensureLoaded() {
    if (this.loaded || this.loadFailed) return;
    try {
      const raw = await readFile(this.file, "utf8");
      const data = JSON.parse(raw);
      const items = Array.isArray(data?.items) ? data.items : [];
      this.records = items.filter((item) => item && typeof item.id === "string" && item.id).map((item) => ({ ...item })).sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
      this.loaded = true;
    } catch (error) {
      if (error?.code === "ENOENT") {
        this.loaded = true;
        this.records = [];
        return;
      }
      this.loadFailed = true;
      this.log.warn?.(`zcmu-vod-summary: \u8BFB\u53D6 ${this.file} \u5931\u8D25\uFF0C\u672C\u6B21\u62D2\u7EDD\u5199\u76D8\uFF1A${error?.message ?? error}`);
    }
  }
  list() {
    return this.records.map((item) => ({ ...item }));
  }
  get(id) {
    const hit = this.records.find((item) => item.id === id);
    return hit ? { ...hit } : null;
  }
  async upsert(patch) {
    await this.ensureLoaded();
    const id = String(patch?.id ?? "").trim();
    if (!id) throw new Error("upsert \u9700\u8981 id");
    if (this.loadFailed) throw new Error("\u8BB0\u5F55\u6587\u4EF6\u635F\u574F\uFF0C\u5DF2\u505C\u6B62\u5199\u5165\uFF08\u8BF7\u5148\u4FEE\u597D library.json\uFF09");
    const at = nowIso();
    const index = this.records.findIndex((item) => item.id === id);
    let record;
    if (index >= 0) {
      record = { ...this.records[index], ...patch, id, updatedAt: at };
      this.records[index] = record;
    } else {
      record = { createdAt: at, status: "working", ...patch, id, updatedAt: at };
      this.records.unshift(record);
    }
    this.records.sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
    if (this.records.length > this.max) this.records.length = this.max;
    await this.flush();
    return { ...record };
  }
  async remove(id) {
    await this.ensureLoaded();
    if (this.loadFailed) throw new Error("\u8BB0\u5F55\u6587\u4EF6\u635F\u574F\uFF0C\u5DF2\u505C\u6B62\u5199\u5165");
    const before = this.records.length;
    this.records = this.records.filter((item) => item.id !== id);
    if (this.records.length !== before) await this.flush();
    return before !== this.records.length;
  }
  async flush() {
    if (!this.loaded || this.loadFailed) return;
    this.pending = this.pending.then(async () => {
      const payload = JSON.stringify({ version: VERSION, items: this.records }, null, 1);
      await mkdir(dirname(this.file), { recursive: true });
      try {
        await copyFile(this.file, `${this.file}.bak`);
      } catch {
      }
      const tmp = join(dirname(this.file), `.library.${process.pid}.${Date.now()}.tmp`);
      await writeFile(tmp, payload, "utf8");
      await rename(tmp, this.file);
    });
    return this.pending;
  }
};

// src/host/cloud.js
import { createHash, createHmac } from "node:crypto";
var TRANSCRIPTION_PROVIDERS = [
  {
    id: "local",
    label: "\u672C\u5730 faster-whisper",
    description: "\u7528\u672C\u673A Python\u3001ffmpeg \u548C Whisper \u6A21\u578B\u8F6C\u5199\uFF0C\u97F3\u9891\u4E0D\u79BB\u5F00\u7535\u8111\uFF1B\u9700\u8981\u5F53\u524D\u7535\u8111\u88C5\u597D\u8FD0\u884C\u73AF\u5883\u3002",
    fields: []
  },
  {
    id: "dashscope",
    label: "\u963F\u91CC\u4E91\u767E\u70BC \xB7 Paraformer",
    description: "\u586B\u767E\u70BC API Key\uFF0C\u76F4\u63A5\u628A\u4E91\u8BFE\u5802\u89C6\u9891 URL \u4EA4\u7ED9\u963F\u91CC\u4E91\u8F6C\u5199\uFF0C\u4E0D\u9700\u8981\u672C\u673A Python \u6216 ffmpeg\u3002\u53EF\u9009\u586B\u4E1A\u52A1\u7A7A\u95F4 ID\uFF08\u63A7\u5236\u53F0\u663E\u793A\u7684 WorkspaceId\uFF09\uFF1B\u7559\u7A7A\u4F7F\u7528\u901A\u7528 DashScope \u7AEF\u70B9\u3002",
    fields: [
      { key: "apiKey", label: "DashScope API Key", secret: true, required: true, placeholder: "sk-...", hint: "\u963F\u91CC\u4E91\u767E\u70BC\u63A7\u5236\u53F0 \u2192 API-KEY" },
      { key: "workspaceId", label: "Workspace ID\uFF08\u53EF\u9009\uFF09", secret: false, required: false, placeholder: "\u7559\u7A7A\u4F7F\u7528\u901A\u7528\u7AEF\u70B9" },
      { key: "model", label: "\u6A21\u578B", secret: false, required: false, default: "paraformer-v2" }
    ]
  },
  {
    id: "tencent",
    label: "\u817E\u8BAF\u4E91 \xB7 \u5F55\u97F3\u6587\u4EF6\u8BC6\u522B",
    description: "\u586B\u817E\u8BAF\u4E91 SecretId \u548C SecretKey\uFF0C\u76F4\u63A5\u63D0\u4EA4\u4E91\u8BFE\u5802\u5F55\u64AD URL\uFF08\u652F\u6301 mp4\uFF0C\u6700\u957F 5 \u5C0F\u65F6\uFF09\uFF0C\u4E0D\u9700\u8981\u672C\u673A Python \u6216 ffmpeg\u3002",
    fields: [
      { key: "secretId", label: "SecretId", secret: true, required: true, placeholder: "AKID..." },
      { key: "secretKey", label: "SecretKey", secret: true, required: true },
      { key: "region", label: "Region", secret: false, required: false, default: "ap-guangzhou" },
      {
        key: "engine",
        label: "EngineModelType",
        secret: false,
        required: false,
        default: "16k_zh_en_2.0",
        hint: "\u4E2D\u82F1\u5927\u6A21\u578B 2.0 \u5F15\u64CE\uFF0C\u652F\u6301\u4E2D\u6587\u3001\u82F1\u8BED\u548C\u591A\u79CD\u65B9\u8A00"
      }
    ]
  }
];
function getTranscriptionProvider(id) {
  return TRANSCRIPTION_PROVIDERS.find((item) => item.id === id) ?? null;
}
function resolveProviderSettings(providerId, saved = {}) {
  const provider = getTranscriptionProvider(providerId);
  if (!provider) return {};
  const out = {};
  for (const field of provider.fields) {
    const value = saved?.[field.key];
    out[field.key] = String(value ?? field.default ?? "").trim();
  }
  return out;
}
function isProviderConfigured(providerId, settings = {}) {
  if (providerId === "local") return true;
  const provider = getTranscriptionProvider(providerId);
  if (!provider) return false;
  return provider.fields.filter((field) => field.required).every((field) => String(settings?.[field.key] ?? "").trim().length > 0);
}
function abortError() {
  const error = new Error("\u5DF2\u53D6\u6D88");
  error.name = "AbortError";
  return error;
}
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
function withTimeout(signal, ms) {
  if (typeof AbortSignal === "undefined" || typeof AbortSignal.timeout !== "function") return signal;
  const timeout = AbortSignal.timeout(ms);
  if (signal && typeof AbortSignal.any === "function") return AbortSignal.any([signal, timeout]);
  return timeout;
}
function extractError(data, text) {
  if (data && typeof data === "object") {
    const nested = data.error?.message || data.error?.code || data.error;
    return String(data.message || data.msg || data.error?.message || nested || "").slice(0, 500) || String(text || "").slice(0, 500);
  }
  return String(text || "").slice(0, 500);
}
async function requestJson(url, init = {}, label, { timeoutMs = 12e4 } = {}) {
  const signal = withTimeout(init.signal, timeoutMs);
  let response;
  try {
    response = await fetch(url, { ...init, signal });
  } catch (error) {
    throw new Error(`${label}\u8BF7\u6C42\u5931\u8D25\uFF1A${String(error?.message ?? error)}`);
  }
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (response.ok) throw new Error(`${label}\u8FD4\u56DE\u7684\u4E0D\u662F JSON\uFF1A${text.slice(0, 300)}`);
    }
  }
  if (!response.ok) {
    throw new Error(`${label}\u5931\u8D25\uFF08HTTP ${response.status}\uFF09\uFF1A${extractError(data, text) || "\u65E0\u9519\u8BEF\u4FE1\u606F"}`);
  }
  if (data && typeof data === "object" && data.code && data.message && !data.output) {
    throw new Error(`${label}\u5931\u8D25\uFF1A${data.code} ${data.message}`);
  }
  return data ?? {};
}
function seconds(ms) {
  const value = Number(ms);
  return Number.isFinite(value) && value > 0 ? value / 1e3 : 0;
}
function parseDashScopeResult(raw) {
  const segments = [];
  const transcripts = Array.isArray(raw?.transcripts) ? raw.transcripts : [];
  for (const transcript of transcripts) {
    const sentences = Array.isArray(transcript?.sentences) ? transcript.sentences : [];
    if (sentences.length) {
      for (const sentence of sentences) {
        const text = String(sentence?.text ?? "").trim();
        if (!text) continue;
        segments.push({ start: seconds(sentence?.begin_time), end: seconds(sentence?.end_time), text });
      }
    } else {
      const text = String(transcript?.text ?? "").trim();
      if (text) segments.push({ start: 0, end: 0, text });
    }
  }
  if (!segments.length && raw?.text) segments.push({ start: 0, end: 0, text: String(raw.text).trim() });
  return segments;
}
async function transcribeDashScope({ settings, videoUrl, signal, timeoutMs, onProgress }) {
  const apiKey = String(settings.apiKey ?? "").trim();
  if (!apiKey) throw new Error("\u672A\u586B\u5199 DashScope API Key\uFF0C\u8BF7\u5148\u5728\u300C\u8F6C\u5199\u65B9\u5F0F\u300D\u91CC\u586B\u5199\u5E76\u4FDD\u5B58\u3002");
  const model = String(settings.model || "paraformer-v2").trim() || "paraformer-v2";
  const workspaceId = String(settings.workspaceId ?? "").trim();
  if (workspaceId && !/^[A-Za-z0-9_-]+$/.test(workspaceId)) {
    throw new Error("DashScope Workspace ID \u53EA\u80FD\u5305\u542B\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u548C\u8FDE\u5B57\u7B26\u3002");
  }
  const base = workspaceId ? `https://${workspaceId}.cn-beijing.maas.aliyuncs.com/api/v1` : "https://dashscope.aliyuncs.com/api/v1";
  const auth = { authorization: `Bearer ${apiKey}` };
  const submitted = await requestJson(
    `${base}/services/audio/asr/transcription`,
    {
      method: "POST",
      headers: { ...auth, "content-type": "application/json", "x-dashscope-async": "enable" },
      body: JSON.stringify({
        model,
        input: { file_urls: [videoUrl] },
        parameters: { channel_id: [0], language_hints: ["zh", "en"] }
      }),
      signal
    },
    "\u963F\u91CC\u4E91\u767E\u70BC\u63D0\u4EA4\u8F6C\u5199\u4EFB\u52A1"
  );
  const taskId = submitted?.output?.task_id;
  if (!taskId) throw new Error(`\u963F\u91CC\u4E91\u767E\u70BC\u6CA1\u6709\u8FD4\u56DE task_id\uFF1A${JSON.stringify(submitted).slice(0, 300)}`);
  onProgress?.("submitted");
  const deadline = Date.now() + timeoutMs;
  let delay = 4e3;
  while (true) {
    if (Date.now() > deadline) throw new Error("\u963F\u91CC\u4E91\u767E\u70BC\u8F6C\u5199\u8D85\u65F6\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
    await sleep(delay, signal);
    const queried = await requestJson(
      `${base}/tasks/${encodeURIComponent(taskId)}`,
      { method: "POST", headers: { ...auth, "content-type": "application/json" }, signal },
      "\u963F\u91CC\u4E91\u767E\u70BC\u67E5\u8BE2\u8F6C\u5199\u4EFB\u52A1",
      { timeoutMs: 6e4 }
    );
    const output = queried?.output ?? {};
    const status = String(output.task_status ?? "");
    if (status === "SUCCEEDED") {
      const results = Array.isArray(output.results) ? output.results : [];
      const success = results.find((item) => item.subtask_status === "SUCCEEDED" && item.transcription_url);
      if (!success) {
        const failed = results.find((item) => item.subtask_status === "FAILED");
        throw new Error(`\u963F\u91CC\u4E91\u767E\u70BC\u8F6C\u5199\u5931\u8D25\uFF1A${failed?.message || failed?.code || "\u6CA1\u6709\u8FD4\u56DE\u53EF\u7528\u7ED3\u679C"}`);
      }
      const raw = await requestJson(success.transcription_url, { signal }, "\u8BFB\u53D6\u963F\u91CC\u4E91\u767E\u70BC\u8F6C\u5199\u7ED3\u679C", { timeoutMs: 12e4 });
      const segments = parseDashScopeResult(raw);
      if (!segments.length) throw new Error("\u963F\u91CC\u4E91\u767E\u70BC\u8FD4\u56DE\u7684\u8F6C\u5199\u7ED3\u679C\u4E3A\u7A7A\u3002");
      return { provider: "dashscope", model, segments, text: segments.map((item) => item.text).join("\n") };
    }
    if (status === "FAILED" || status === "CANCELED" || status === "CANCELLED" || status === "UNKNOWN") {
      const failed = (output.results ?? []).find((item) => item.subtask_status === "FAILED");
      throw new Error(`\u963F\u91CC\u4E91\u767E\u70BC\u8F6C\u5199\u5931\u8D25\uFF1A${failed?.message || failed?.code || status}`);
    }
    onProgress?.("waiting");
    delay = Math.min(delay + 2e3, 15e3);
  }
}
function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}
function hmac(key, value) {
  return createHmac("sha256", key).update(value).digest();
}
function hmacHex(key, value) {
  return createHmac("sha256", key).update(value).digest("hex");
}
async function tencentRequest({ settings, action, payload, signal }) {
  const secretId = String(settings.secretId ?? "").trim();
  const secretKey = String(settings.secretKey ?? "").trim();
  if (!secretId || !secretKey) throw new Error("\u672A\u586B\u5199\u817E\u8BAF\u4E91 SecretId / SecretKey\uFF0C\u8BF7\u5148\u5728\u300C\u8F6C\u5199\u65B9\u5F0F\u300D\u91CC\u586B\u5199\u5E76\u4FDD\u5B58\u3002");
  const region = String(settings.region || "ap-guangzhou").trim();
  const host = "asr.tencentcloudapi.com";
  const service = "asr";
  const version = "2019-06-14";
  const timestamp = Math.floor(Date.now() / 1e3);
  const date = new Date(timestamp * 1e3).toISOString().slice(0, 10);
  const payloadText = JSON.stringify(payload);
  const contentType = "application/json; charset=utf-8";
  const signedHeaders = "content-type;host";
  const canonicalHeaders = `content-type:${contentType}
host:${host}
`;
  const canonicalRequest = `POST
/

${canonicalHeaders}
${signedHeaders}
${sha256Hex(payloadText)}`;
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = `TC3-HMAC-SHA256
${timestamp}
${credentialScope}
${sha256Hex(canonicalRequest)}`;
  const secretDate = hmac(`TC3${secretKey}`, date);
  const secretService = hmac(secretDate, service);
  const secretSigning = hmac(secretService, "tc3_request");
  const signature = hmacHex(secretSigning, stringToSign);
  const authorization = `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const result = await requestJson(
    `https://${host}`,
    {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": contentType,
        "X-TC-Action": action,
        "X-TC-Timestamp": String(timestamp),
        "X-TC-Version": version,
        "X-TC-Region": region
      },
      body: payloadText,
      signal
    },
    `\u817E\u8BAF\u4E91 ${action}`,
    { timeoutMs: 12e4 }
  );
  const response = result?.Response;
  if (!response) throw new Error("\u817E\u8BAF\u4E91\u6CA1\u6709\u8FD4\u56DE Response\u3002");
  if (response.Error) {
    throw new Error(`\u817E\u8BAF\u4E91 ${action} \u5931\u8D25\uFF1A${response.Error.Code || ""} ${response.Error.Message || ""}`.trim());
  }
  return response;
}
async function transcribeTencent({ settings, videoUrl, signal, timeoutMs, onProgress }) {
  const engine = String(settings.engine || "16k_zh_en_2.0").trim() || "16k_zh_en_2.0";
  const created = await tencentRequest({
    settings,
    action: "CreateRecTask",
    payload: { EngineModelType: engine, ChannelNum: 1, ResTextFormat: 0, SourceType: 0, Url: videoUrl },
    signal
  });
  const taskId = created.TaskId ?? created.Data?.TaskId;
  if (taskId === void 0 || taskId === null || taskId === "") {
    throw new Error("\u817E\u8BAF\u4E91\u6CA1\u6709\u8FD4\u56DE TaskId\u3002");
  }
  onProgress?.("submitted");
  const deadline = Date.now() + timeoutMs;
  let delay = 5e3;
  while (true) {
    if (Date.now() > deadline) throw new Error("\u817E\u8BAF\u4E91\u8F6C\u5199\u8D85\u65F6\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
    await sleep(delay, signal);
    const queried = await tencentRequest({
      settings,
      action: "DescribeTaskStatus",
      payload: { TaskId: taskId },
      signal
    });
    const data = queried?.Data ?? {};
    const status = Number(data.Status);
    if (status === 2) {
      const details = Array.isArray(data.ResultDetail) ? data.ResultDetail : [];
      const segments = [];
      for (const item of details) {
        const text = String(item.FinalSentence ?? item.SliceSentence ?? item.LatestTextSummary ?? "").trim();
        if (!text) continue;
        segments.push({ start: seconds(item.StartMs), end: seconds(item.EndMs), text });
      }
      if (!segments.length && data.Result) segments.push({ start: 0, end: 0, text: String(data.Result).trim() });
      if (!segments.length) throw new Error("\u817E\u8BAF\u4E91\u8FD4\u56DE\u7684\u8F6C\u5199\u7ED3\u679C\u4E3A\u7A7A\u3002");
      return { provider: "tencent", model: engine, segments, text: segments.map((item) => item.text).join("\n") };
    }
    if (status === 3) throw new Error(`\u817E\u8BAF\u4E91\u8F6C\u5199\u5931\u8D25\uFF1A${data.ErrorMsg || data.StatusStr || "\u672A\u77E5\u9519\u8BEF"}`);
    onProgress?.("waiting");
    delay = Math.min(delay + 3e3, 15e3);
  }
}
async function transcribeCloud({ providerId, settings, videoUrl, signal, timeoutMs = 35 * 60 * 1e3, onProgress }) {
  if (providerId === "dashscope") return transcribeDashScope({ settings, videoUrl, signal, timeoutMs, onProgress });
  if (providerId === "tencent") return transcribeTencent({ settings, videoUrl, signal, timeoutMs, onProgress });
  throw new Error(`\u4E0D\u652F\u6301\u7684\u4E91\u7AEF\u8F6C\u5199\u5382\u5546\uFF1A${providerId}`);
}

// src/host/pipeline.js
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile as readFile2, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join as join2 } from "node:path";
function formatSec(seconds2) {
  const value = Math.max(0, Math.round(Number(seconds2) || 0));
  const h = Math.floor(value / 3600);
  const m = Math.floor(value % 3600 / 60);
  const s = value % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
function formatTranscript(segments, { maxChars = 24e3, offset = 0 } = {}) {
  const lines = (segments ?? []).map((s) => `[${formatSec(s.start)}] ${String(s.text ?? "").trim()}`).filter((line) => line.length > 4);
  const full = lines.join("\n");
  const total = full.length;
  const off = Math.max(0, Math.min(Number(offset) || 0, total));
  const end = Math.min(total, off + Math.max(1e3, Number(maxChars) || 24e3));
  return {
    total,
    offset: off,
    nextOffset: end < total ? end : off,
    text: full.slice(off, end),
    truncated: end < total
  };
}
function subtitleSegments(entries) {
  return (entries ?? []).filter((e) => e && String(e.res ?? "").trim()).map((e) => ({
    start: Math.round((Number(e.bg) || 0) / 1e3),
    end: Math.round((Number(e.ed) || 0) / 1e3),
    text: String(e.res ?? "").trim()
  }));
}
function slidesFromPpt(docs) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const doc of docs ?? []) {
    const text = String(doc?.ocrText ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const key = text.slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ seek: Number(doc?.imageSeekTime) || 0, text });
  }
  out.sort((a, b) => a.seek - b.seek);
  return {
    count: out.length,
    text: out.map((s) => `[${formatSec(s.seek)}] ${s.text}`).join("\n")
  };
}
function spawnCapture(command, args, { env, signal, timeoutMs = 30 * 60 * 1e3, cwd } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, { env: { ...process.env, ...env ?? {} }, cwd, windowsHide: true });
    } catch (error) {
      reject(error);
      return;
    }
    let stdout = "";
    let stderr = "";
    const append = (chunk, toErr) => {
      const text = chunk.toString("utf8");
      if (toErr) stderr = (stderr + text).slice(-6e3);
      else stdout = (stdout + text).slice(-6e3);
    };
    child.stdout?.on("data", (c) => append(c, false));
    child.stderr?.on("data", (c) => append(c, true));
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      fn(value);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
      }
      finish(reject, new Error(`\u8FDB\u7A0B\u8D85\u65F6\uFF08${Math.round(timeoutMs / 1e3)} \u79D2\uFF09\uFF1A${command}`));
    }, timeoutMs);
    const onAbort = () => {
      try {
        child.kill();
      } catch {
      }
      const err = new Error("\u5DF2\u53D6\u6D88");
      err.name = "AbortError";
      finish(reject, err);
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    child.on("error", (error) => finish(reject, error));
    child.on("close", (code) => finish(resolve, { code, stdout, stderr }));
  });
}
function tail(text, count = 500) {
  const clean = String(text || "").trim();
  return clean.slice(-count);
}
var PY_PROBE = `import json, importlib.util as u
out = {}
try:
    import faster_whisper
    out['fasterWhisper'] = getattr(faster_whisper, '__version__', 'ok')
    import ctranslate2
    out['cudaDevices'] = int(ctranslate2.get_cuda_device_count())
except Exception as e:
    out['error'] = str(e)
for name in ('cublas', 'cudnn'):
    try:
        out[name] = bool(u.find_spec('nvidia.' + name))
    except Exception:
        out[name] = False
print(json.dumps(out))`;
function probeEnvironment(config = {}) {
  const ffmpegPath = config.ffmpegPath || "ffmpeg";
  let ffmpegOk = false;
  let ffmpegDetail = "";
  try {
    const r = spawnSync(ffmpegPath, ["-version"], { encoding: "utf8", timeout: 15e3 });
    ffmpegOk = r.status === 0;
    ffmpegDetail = r.status === 0 ? String(r.stdout || "").split(/\r?\n/)[0].slice(0, 120) : tail(r.stderr || r.error, 200);
  } catch (error) {
    ffmpegDetail = String(error?.message ?? error);
  }
  const candidates = [...new Set([config.pythonPath, process.env.ZCMU_PYTHON, "python", "python3", "py"].filter(Boolean))];
  let pythonPath = "";
  let pythonInfo = null;
  let pythonError = "";
  for (const candidate of candidates) {
    try {
      const r = spawnSync(candidate, ["-c", PY_PROBE], { encoding: "utf8", timeout: 3e4 });
      if (r.status !== 0) {
        pythonError = tail(r.stderr || r.error, 300);
        continue;
      }
      const parsed = JSON.parse(String(r.stdout || "").trim().split(/\r?\n/).pop());
      if (parsed.fasterWhisper) {
        pythonPath = candidate;
        pythonInfo = parsed;
        break;
      }
      pythonError = parsed.error || "\u672A\u5B89\u88C5 faster_whisper";
    } catch (error) {
      pythonError = String(error?.message ?? error);
    }
  }
  const model = String(config.whisperModel || "small");
  const hfHome = String(config.hfHome || process.env.HF_HOME || join2(homedir(), ".cache", "huggingface"));
  const modelDir = join2(hfHome, "hub", `models--Systran--faster-whisper-${model}`);
  const hasModel = existsSync(modelDir);
  const cudaReady = Boolean(pythonInfo && Number(pythonInfo.cudaDevices) > 0 && pythonInfo.cublas && pythonInfo.cudnn);
  return {
    ready: ffmpegOk && Boolean(pythonPath),
    ffmpeg: { ok: ffmpegOk, path: ffmpegPath, detail: ffmpegDetail },
    python: { ok: Boolean(pythonPath), path: pythonPath || (pythonError ? candidates[0] || "" : ""), detail: pythonError },
    fasterWhisper: pythonInfo?.fasterWhisper ?? "",
    cudaDevices: Number(pythonInfo?.cudaDevices) || 0,
    backend: cudaReady ? "CUDA" : "CPU",
    cudaReady,
    model,
    hfHome,
    hasModel,
    dataDir: config.dataDir || ""
  };
}
async function runTranscribe({ scriptPath, pythonPath, input, outDir, model, device, hfHome, signal, timeoutMs = 35 * 60 * 1e3 }) {
  const env = {
    HF_HOME: hfHome,
    PYTHONIOENCODING: "utf-8",
    HF_HUB_DISABLE_SYMLINKS_WARNING: "1"
  };
  if (!process.env.HF_ENDPOINT) env.HF_ENDPOINT = "https://hf-mirror.com";
  const r = await spawnCapture(
    pythonPath,
    [scriptPath, "--input", input, "--out", outDir, "--model", model, "--device", device, "--language", "zh", "--batch-size", "16"],
    { env, signal, timeoutMs }
  );
  if (r.code !== 0) {
    throw new Error(`\u8BED\u97F3\u8F6C\u5199\u5931\u8D25\uFF08\u9000\u51FA\u7801 ${r.code}\uFF09\uFF1A${tail(r.stderr || r.stdout, 700)}`);
  }
  const parsed = JSON.parse(await readFile2(join2(outDir, "transcript.json"), "utf8"));
  const segments = (Array.isArray(parsed) ? parsed : []).map((s) => ({
    start: Number(s.start) || 0,
    end: Number(s.end) || 0,
    text: String(s.text ?? "").trim()
  })).filter((s) => s.text);
  await rm(join2(outDir, "audio-16k.wav"), { force: true }).catch(() => {
  });
  return segments;
}
async function runFrames({ scriptPath, pythonPath, input, outDir, interval, signal, timeoutMs = 20 * 60 * 1e3 }) {
  const r = await spawnCapture(
    pythonPath,
    [scriptPath, "--input", input, "--out", outDir, "--interval", String(interval), "--width", "1280"],
    { signal, timeoutMs }
  );
  if (r.code !== 0) {
    throw new Error(`\u8BFE\u4EF6\u62BD\u5E27\u5931\u8D25\uFF08\u9000\u51FA\u7801 ${r.code}\uFF09\uFF1A${tail(r.stderr || r.stdout, 700)}`);
  }
  return r.stdout;
}
function pickView(urlsData) {
  const views = Array.isArray(urlsData?.courseVodViewList) ? urlsData.courseVodViewList : [];
  return views.find((v) => v.viewNum === 5 && v.url) || views.find((v) => v.viewNum === 1 && v.url) || views.find((v) => v.url) || null;
}
function lessonMetaFromRaw(raw) {
  const d = raw?.urls?.data || {};
  const vi = raw?.videoinfo?.data || {};
  const teacher = d.tecName || vi.tecName || (Array.isArray(vi.tecList) ? vi.tecList[0]?.userName : "") || "";
  const beginMs = d.courBeginTime || vi.courBeginTime || null;
  return {
    courseName: String(d.subjName || vi.subjName || ""),
    teacher: String(teacher),
    beginMs: beginMs ? Number(beginMs) : null,
    endMs: Number(d.courEndTime || vi.courEndTime) || null,
    room: String(d.classRoomName || vi.classRoomName || ""),
    letiNumber: d.letiNumber ?? vi.letiNumber ?? null,
    teclId: d.teclId ?? vi.teclId ?? null
  };
}

// src/client/note.js
var TONE_ORDER = ["blue", "sky", "indigo", "teal", "amber", "rose", "violet", "green", "slate"];
function toneForTitle(title, index = 0) {
  const text = String(title ?? "");
  const rules = [
    [/先记这一句/, "blue"],
    [/非常重要/, "red"],
    [/★★\s*重点|重点（老师反复讲解/, "amber"],
    [/★\s*一般/, "teal"],
    [/○\s*了解|了解（/, "slate"],
    [/分级边界|边界说明/, "slate"],
    [/一句话主题|主题|导读|概述/, "blue"],
    [/学习目标|目标/, "amber"],
    [/教学流程|时间轴|流程/, "indigo"],
    [/核心知识|知识点|正文|课程|诊法|望诊/, "teal"],
    [/案例|例题|问答|讨论/, "amber"],
    [/易错|易混|注意|陷阱/, "rose"],
    [/反复强调|考试|考核|提示|成绩/, "violet"],
    [/自测|练习|习题|测验/, "green"],
    [/数据来源|不确定|参考|说明/, "slate"]
  ];
  for (const [pattern, tone] of rules) if (pattern.test(text)) return tone;
  return TONE_ORDER[index % TONE_ORDER.length];
}
function splitTableRow(line) {
  let value = String(line ?? "").trim();
  if (value.startsWith("|")) value = value.slice(1);
  if (value.endsWith("|")) value = value.slice(0, -1);
  return value.split("|").map((cell) => cell.trim());
}
function isTableSeparator(line) {
  const value = String(line ?? "").trim();
  return value.includes("-") && /^\|?[\s:|-]+\|?$/.test(value);
}
function isListLine(line) {
  return /^\s*([-*+]|\d+[.)])\s+/.test(line);
}
function isBlockStart(line) {
  return /^(#{1,6})\s+/.test(line) || /^(-{3,}|\*{3,})\s*$/.test(line.trim()) || /^>\s?/.test(line) || /^\s*```/.test(line) || line.trim().startsWith("|");
}
function parseList(lines, start) {
  let root = null;
  const stack = [];
  let i = start;
  while (i < lines.length) {
    const raw = lines[i];
    if (!raw.trim()) break;
    const match = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(raw);
    if (!match) {
      const top = stack[stack.length - 1];
      const currentItem = top?.list.items[top.list.items.length - 1];
      if (currentItem && !isBlockStart(raw)) {
        currentItem.extra.push(raw.trim());
        i++;
        continue;
      }
      break;
    }
    const indent = match[1].replace(/\t/g, "  ").length;
    const ordered = /\d/.test(match[2]);
    const text = match[3].trim();
    if (!root) {
      root = { ordered, items: [] };
      stack.push({ indent, list: root });
    } else {
      while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
      const top = stack[stack.length - 1];
      if (indent > top.indent) {
        const parentItem = top.list.items[top.list.items.length - 1];
        if (parentItem) {
          const child = { ordered, items: [] };
          parentItem.children.push(child);
          stack.push({ indent, list: child });
        }
      } else if (indent < top.indent) {
        stack.length = 0;
        root = { ordered, items: [] };
        stack.push({ indent, list: root });
      }
    }
    const target = stack[stack.length - 1]?.list;
    if (!target) break;
    target.items.push({ text, children: [], extra: [] });
    i++;
  }
  return { block: root ? { type: "list", ordered: root.ordered, items: root.items } : null, next: i };
}
function parseMarkdown(source) {
  const lines = String(source ?? "").replace(/\r/g, "").split("\n");
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      i++;
      continue;
    }
    if (/^\s*```/.test(line)) {
      const code = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line.trim())) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }
    if (line.trim().startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", header, rows });
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, "").trimEnd());
        i++;
      }
      blocks.push({ type: "quote", lines: quoteLines });
      continue;
    }
    if (isListLine(line)) {
      const parsed = parseList(lines, i);
      if (parsed.block) blocks.push(parsed.block);
      i = parsed.next;
      continue;
    }
    const paragraph = [line.trim()];
    i++;
    while (i < lines.length) {
      const next = lines[i];
      if (!next.trim() || /^\s*```/.test(next) || /^(#{1,6})\s+/.test(next) || /^(-{3,}|\*{3,})\s*$/.test(next.trim()) || /^>\s?/.test(next) || isListLine(next) || next.trim().startsWith("|")) {
        break;
      }
      paragraph.push(next.trim());
      i++;
    }
    blocks.push({ type: "paragraph", text: paragraph.join(" ") });
  }
  return blocks;
}
function groupNote(blocks) {
  const cover = { title: "", blocks: [] };
  const sections = [];
  let current = null;
  for (const block of blocks) {
    if (block.type === "heading" && block.level === 1 && !cover.title) {
      cover.title = block.text;
      continue;
    }
    if (block.type === "heading" && block.level === 2) {
      current = { title: block.text, blocks: [] };
      sections.push(current);
      continue;
    }
    if (current) current.blocks.push(block);
    else cover.blocks.push(block);
  }
  return { cover, sections };
}
function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function inlineHtml(text) {
  const source = String(text ?? "");
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let out = "";
  let last = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    out += escapeHtml(source.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("**")) {
      out += `<strong>${escapeHtml(token.slice(2, -2))}</strong>`;
    } else if (token.startsWith("`")) {
      out += `<code class="code-inline">${escapeHtml(token.slice(1, -1))}</code>`;
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      const href = String(link?.[2] ?? "").trim();
      const safe = /^(https?:|mailto:)/i.test(href);
      if (safe) {
        out += `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer noopener">${escapeHtml(link?.[1] ?? href)}</a>`;
      } else {
        out += escapeHtml(link?.[1] ?? token);
      }
    }
    last = match.index + token.length;
  }
  out += escapeHtml(source.slice(last));
  return out;
}
function renderListHtml(list) {
  const tag = list.ordered ? "ol" : "ul";
  const items = list.items.map((item) => {
    const extra = (item.extra ?? []).map((line) => `<p class="note-list-extra">${inlineHtml(line)}</p>`).join("");
    const children = (item.children ?? []).map((child) => renderListHtml(child)).join("");
    return `<li>${inlineHtml(item.text)}${extra}${children}</li>`;
  }).join("");
  return `<${tag} class="note-list">${items}</${tag}>`;
}
function renderBlockHtml(block) {
  if (block.type === "paragraph") return `<p>${inlineHtml(block.text)}</p>`;
  if (block.type === "heading") {
    const tag = block.level <= 3 ? "h4" : "h5";
    return `<${tag} class="note-sub">${inlineHtml(block.text)}</${tag}>`;
  }
  if (block.type === "list") return renderListHtml(block);
  if (block.type === "quote") {
    return `<blockquote class="note-quote">${block.lines.map((line) => inlineHtml(line)).join("<br>")}</blockquote>`;
  }
  if (block.type === "table") {
    const head = block.header.map((cell) => `<th>${inlineHtml(cell)}</th>`).join("");
    const rows = block.rows.map((row) => `<tr>${row.map((cell) => `<td>${inlineHtml(cell)}</td>`).join("")}</tr>`).join("");
    return `<div class="note-table-wrap"><table class="note-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  if (block.type === "code") return `<pre class="note-pre"><code>${escapeHtml(block.text)}</code></pre>`;
  if (block.type === "hr") return '<hr class="note-hr">';
  return "";
}
function renderBlocksHtml(blocks) {
  return (blocks ?? []).map((block) => renderBlockHtml(block)).join("\n");
}
function renderSectionsHtml(sections) {
  return sections.map((section, index) => {
    const tone = toneForTitle(section.title, index);
    const number = String(index + 1).padStart(2, "0");
    return `<section class="note-sec tone-${tone}">
  <div class="note-sec-head"><span class="note-sec-num">${number}</span><h2 class="note-sec-title">${inlineHtml(section.title)}</h2></div>
  <div class="note-sec-body">
${renderBlocksHtml(section.blocks)}
  </div>
</section>`;
  }).join("\n");
}
var TONE_CSS = `
:root{--ink:#1f2933;--muted:#64707d;--line:#e5e0d6;--paper:#fffdf8;--page:#f3f0e8;--red:#b91c1c;--blue:#2563eb;--sky:#0369a1;--indigo:#5457c9;--teal:#0f766e;--amber:#b45309;--rose:#c2415d;--violet:#7c3aed;--green:#287a53;--slate:#64748b}
*{box-sizing:border-box}
html{background:var(--page)}
body{margin:0;color:var(--ink);font-family:"Noto Sans SC","Microsoft YaHei","PingFang SC",system-ui,-apple-system,"Segoe UI",sans-serif;font-size:15px;line-height:1.8;background-color:var(--page);background-image:radial-gradient(rgba(15,23,42,.05) 1px,transparent 1px);background-size:22px 22px}
.page{max-width:920px;margin:0 auto;padding:34px 22px 72px}
.note{display:flex;flex-direction:column;gap:16px}
.note-cover{position:relative;overflow:hidden;border-radius:18px;padding:30px 34px 24px;color:#fff;background:linear-gradient(135deg,#153c63 0%,#156080 55%,#0f766e 100%);box-shadow:0 18px 42px rgba(15,50,80,.18)}
.note-cover::after{content:"";position:absolute;right:-70px;top:-90px;width:260px;height:260px;border-radius:50%;background:rgba(255,255,255,.08);pointer-events:none}
.note-kicker{font-size:11px;font-weight:700;letter-spacing:.22em;color:rgba(255,255,255,.82);text-transform:uppercase}
.note-title{margin:8px 0 10px;font-family:"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;font-size:29px;line-height:1.42;font-weight:700;letter-spacing:.01em}
.note-meta{position:relative;z-index:1;font-size:13px;line-height:1.8;color:rgba(255,255,255,.86)}
.note-meta p{margin:0}
.note-meta strong{color:#fff}
.note-sec{--accent:var(--blue);position:relative;margin:0;padding:19px 23px 17px;border:1px solid var(--line);border-left:5px solid var(--accent);border-radius:14px;background:var(--paper);background:linear-gradient(135deg,color-mix(in srgb,var(--accent) 7%,var(--paper)),var(--paper) 56%);box-shadow:0 6px 18px rgba(15,23,42,.04)}
.note-sec.tone-red{--accent:var(--red)}
.note-sec.tone-blue{--accent:var(--blue)}
.note-sec.tone-sky{--accent:var(--sky)}
.note-sec.tone-indigo{--accent:var(--indigo)}
.note-sec.tone-teal{--accent:var(--teal)}
.note-sec.tone-amber{--accent:var(--amber)}
.note-sec.tone-rose{--accent:var(--rose)}
.note-sec.tone-violet{--accent:var(--violet)}
.note-sec.tone-green{--accent:var(--green)}
.note-sec.tone-slate{--accent:var(--slate)}
.note-sec-head{display:flex;align-items:center;gap:11px;margin-bottom:10px}
.note-sec-num{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:26px;padding:0 8px;border-radius:8px;background:var(--accent);color:#fff;font-size:11px;font-weight:700;letter-spacing:.08em;box-shadow:0 3px 8px color-mix(in srgb,var(--accent) 28%,transparent);user-select:none}
.note-sec-title{margin:0;font-size:19px;line-height:1.45;font-weight:700;color:var(--ink);letter-spacing:.01em}
.note-sec-body{font-size:15px;line-height:1.82}
.note-sec-body > :last-child{margin-bottom:0}
.note-sec-body p{margin:0 0 10px}
.note-sec-body strong{font-weight:700;background:linear-gradient(transparent 64%,color-mix(in srgb,var(--accent) 27%,transparent) 64%);padding:0 1px}
.note-sec-body h4,.note-sec-body h5{display:flex;align-items:center;gap:8px;margin:17px 0 8px;font-weight:700;color:var(--ink)}
.note-sec-body h4{font-size:16px}
.note-sec-body h5{font-size:14.5px;color:#46515d;margin-top:13px}
.note-sec-body h4::before,.note-sec-body h5::before{content:"";flex:none;background:var(--accent);transform:rotate(45deg);border-radius:2px}
.note-sec-body h4::before{width:7px;height:7px}
.note-sec-body h5::before{width:5px;height:5px}
.note-list{margin:4px 0 11px;padding-left:22px}
.note-list li{margin:4px 0;padding-left:2px}
.note-list .note-list{margin:4px 0 3px;padding-left:19px}
.note-list-extra{margin:2px 0 6px;color:#46515d}
.note-quote{margin:8px 0 12px;padding:10px 14px;border-left:3px solid var(--accent);border-radius:0 10px 10px 0;color:#46515d;background:color-mix(in srgb,var(--accent) 7%,var(--paper));font-size:14px;line-height:1.8}
.note-table-wrap{margin:9px 0 14px;overflow-x:auto;border:1px solid var(--line);border-radius:11px;background:var(--paper)}
.note-table{width:100%;border-collapse:collapse;font-size:14px;line-height:1.65}
.note-table th{text-align:left;padding:9px 12px;font-weight:700;color:var(--ink);background:color-mix(in srgb,var(--accent) 11%,var(--paper));border-bottom:1px solid var(--line);white-space:nowrap}
.note-table td{padding:8px 12px;color:#46515d;border-bottom:1px solid var(--line);vertical-align:top}
.note-table tr:last-child td{border-bottom:0}
.note-table tbody tr:nth-child(even) td{background:color-mix(in srgb,var(--accent) 3%,transparent)}
.code-inline{padding:1px 5px;border-radius:5px;background:color-mix(in srgb,var(--accent) 10%,var(--paper));font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em}
.note-pre{margin:8px 0 12px;padding:11px 13px;border-radius:9px;overflow-x:auto;background:#1f2933;color:#f8fafc;font-size:13px;line-height:1.65}
.note-hr{border:0;border-top:1px solid var(--line);margin:12px 0}
.note-foot{max-width:920px;margin:16px auto 0;padding:0 22px;color:var(--muted);font-size:12px;line-height:1.7;text-align:right}
.note-toolbar{position:fixed;right:22px;bottom:22px;display:flex;flex-direction:column;gap:8px;z-index:50}
.note-toolbar button{cursor:pointer;border:1px solid rgba(15,23,42,.12);border-radius:999px;padding:9px 15px;background:rgba(255,255,255,.94);color:#1f2933;font-family:inherit;font-size:13px;font-weight:600;box-shadow:0 4px 14px rgba(15,23,42,.12);transition:transform .15s,box-shadow .15s}
.note-toolbar button:hover{transform:translateY(-1px);box-shadow:0 7px 18px rgba(15,23,42,.17)}
.note-toolbar button:active{transform:translateY(0)}
.note-toast{position:fixed;left:50%;bottom:26px;transform:translate(-50%,12px);padding:8px 16px;border-radius:999px;background:#1f2933;color:#fff;font-size:13px;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;z-index:60}
.note-toast.show{opacity:.95;transform:translate(-50%,0)}
@media (max-width:640px){.page{padding:18px 12px 74px}.note-cover{padding:23px 19px 19px;border-radius:15px}.note-title{font-size:23px}.note-sec{padding:16px 15px 14px}.note-sec-title{font-size:17px}.note-toolbar{right:12px;bottom:12px}.note-foot{padding:0 12px}}
@media print{html,body{-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#fff;background-image:none}.page{max-width:none;padding:0}.note-cover{box-shadow:none;color:#1f2933 !important;background:#fff !important;border:1px solid #cfc8bc;padding:20px 22px}.note-cover::after{display:none}.note-kicker{color:#0369a1 !important}.note-title{color:#1f2933 !important}.note-meta{color:#46515d !important}.note-sec{box-shadow:none;break-inside:avoid}.note-sec-num{color:#1f2933 !important;background:#fff !important;border:1px solid #94a3b8;box-shadow:none}.note-table th{background:#f1f5f9 !important}.note-toolbar,.note-toast{display:none}}
.group-cover{background:linear-gradient(135deg,#1f2a44 0%,#155e75 58%,#0f766e 100%)}
.group-toc{margin:2px 0 4px;padding:18px 22px;border:1px solid var(--line);border-radius:14px;background:var(--paper);box-shadow:0 6px 18px rgba(15,23,42,.04)}
.group-toc-title{margin:0 0 10px;font-family:"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;font-size:19px;line-height:1.4;color:var(--ink)}
.group-toc-list{list-style:none;margin:0;padding:0;display:grid;gap:5px}
.group-toc-list a{display:flex;align-items:baseline;gap:10px;padding:7px 9px;border-radius:8px;text-decoration:none;color:var(--ink);background:color-mix(in srgb,var(--blue) 5%,transparent)}
.group-toc-list a:hover{background:color-mix(in srgb,var(--blue) 11%,transparent)}
.group-toc-no{flex:none;font-size:11px;font-weight:700;color:var(--blue);font-variant-numeric:tabular-nums}
.group-toc-text{display:flex;flex-direction:column;gap:1px;min-width:0}
.group-toc-text strong{font-size:14px;font-weight:700;line-height:1.5}
.group-toc-text em{font-style:normal;font-size:11.5px;color:var(--muted)}
.group-lesson{display:flex;flex-direction:column;gap:14px}
.group-lesson-head{padding:6px 2px 0}
.group-lesson-kicker{font-size:11px;font-weight:700;letter-spacing:.18em;color:var(--blue);text-transform:uppercase}
.group-lesson-title{margin:5px 0 4px;font-family:"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;font-size:24px;line-height:1.42;font-weight:700;color:var(--ink)}
.group-lesson-meta{font-size:12.5px;line-height:1.75;color:var(--muted)}
.group-lesson-meta p{margin:0}
.group-lesson-source{margin-top:4px;padding:9px 12px;border-radius:9px;background:var(--paper);border:1px solid var(--line);font-size:12.5px;line-height:1.75;color:var(--muted)}
.group-lesson-source p{margin:0}
.group-lesson-source strong{color:var(--ink)}
.group-note{gap:20px}
@media print{.group-toc{break-after:page}.group-lesson{break-before:page}.group-lesson:first-of-type{break-before:auto}.group-lesson-head{break-after:avoid}}
`;
var EXPORT_SCRIPT = `
<script>
(function(){
  function toast(msg){var el=document.getElementById('note-toast');if(!el)return;el.textContent=msg;el.classList.add('show');clearTimeout(el._t);el._t=setTimeout(function(){el.classList.remove('show')},1800);}
  window.copyNote=async function(){
    var note=document.getElementById('note');if(!note)return;
    var clone=note.cloneNode(true);
    clone.style.position='fixed';clone.style.left='-9999px';clone.style.top='0';clone.style.width='760px';
    document.body.appendChild(clone);
    var text=(clone.innerText||clone.textContent||'').replace(/\\n{3,}/g,'\\n\\n').trim();
    clone.remove();
    try{await navigator.clipboard.writeText(text);toast('\u5DF2\u590D\u5236\u5168\u6587');}
    catch(e){var ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');toast('\u5DF2\u590D\u5236\u5168\u6587');}catch(_){toast('\u590D\u5236\u5931\u8D25\uFF0C\u8BF7\u624B\u52A8\u9009\u62E9\u6587\u672C');}ta.remove();}
  };
})();
</script>
`;
function renderStandaloneHtml(source, meta = {}) {
  const { cover, sections } = groupNote(parseMarkdown(source));
  const title = cover.title || meta.title || "\u590D\u4E60\u7B14\u8BB0";
  const coverHtml = cover.title || cover.blocks.length ? `<header class="note-cover">
  <div class="note-kicker">\u8BFE\u5802\u603B\u7ED3 \xB7 \u590D\u4E60\u7B14\u8BB0</div>
  ${cover.title ? `<h1 class="note-title">${inlineHtml(cover.title)}</h1>` : ""}
  ${cover.blocks.length ? `<div class="note-meta">${renderBlocksHtml(cover.blocks)}</div>` : ""}
</header>` : "";
  const sectionsHtml = renderSectionsHtml(sections);
  const footParts = [meta.courseName, meta.beginText ? `${meta.beginText} \u7B2C${meta.letiNumber ?? ""}\u8282` : "", meta.teacher ? `\u4E3B\u8BB2 ${meta.teacher}` : "", meta.id ? `\u8BB0\u5F55 id ${meta.id}` : ""].filter(Boolean);
  const footer = `<footer class="note-foot">${escapeHtml(footParts.join(" \xB7 "))}${footParts.length ? " \xB7 " : ""}\u7531\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u751F\u6210</footer>`;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${TONE_CSS}</style>
</head>
<body>
<div class="page">
<article id="note" class="note">
${coverHtml}
${sectionsHtml}
</article>
${footer}
</div>
<div class="note-toolbar">
  <button type="button" onclick="copyNote()">\u590D\u5236\u5168\u6587</button>
  <button type="button" onclick="window.print()">\u6253\u5370 / \u5B58\u4E3A PDF</button>
</div>
<div id="note-toast" class="note-toast" role="status" aria-live="polite"></div>
${EXPORT_SCRIPT}
</body>
</html>
`;
}

// src/host/api.js
var BASE = "https://live.zcmu.edu.cn/jy-application-resourcemanage";
function cnTime(ms) {
  if (!ms) return "";
  const d = new Date(Number(ms) + 8 * 3600 * 1e3);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 16).replace("T", " ");
}
async function apiGet(path, token, { signal } = {}) {
  if (!token) throw new Error("\u5C1A\u672A\u914D\u7F6E ZCMU \u767B\u5F55 token\uFF1A\u8BF7\u5728\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u7C98\u8D34 token\uFF0C\u6216\u8BBE\u7F6E\u73AF\u5883\u53D8\u91CF ZCMU_JWT_TOKEN\u3002");
  let res;
  try {
    res = await fetch(BASE + path, {
      headers: { "Jwt-Token": token, Accept: "application/json, text/plain, */*" },
      signal
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error(`\u65E0\u6CD5\u8FDE\u63A5\u4E91\u8BFE\u5802\u63A5\u53E3\uFF1A${error?.message ?? error}`);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`\u4E91\u8BFE\u5802\u63A5\u53E3 HTTP ${res.status}\uFF1A${text.slice(0, 200)}`);
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("\u4E91\u8BFE\u5802\u63A5\u53E3\u8FD4\u56DE\u7684\u4E0D\u662F JSON");
  }
  if (json?.ok === false || json?.status != null && Number(json.status) !== 200) {
    throw new Error(String(json?.message || `\u4E91\u8BFE\u5802\u63A5\u53E3\u9519\u8BEF\uFF08status ${json?.status ?? "\u672A\u77E5"}\uFF09`));
  }
  return json;
}
async function listCourses(token, opts = {}) {
  const path = "/mobile/union/vod_live_new?orgaIds=&courTransferFlag=&labeIds=&page.pageIndex=1&page.pageSize=100&page.orders[0].asc=false&page.orders[0].field=courBeginTime&courStatus=1";
  const data = await apiGet(path, token, opts);
  const records = data?.data?.records ?? [];
  return records.map((r) => ({
    teclId: r.teclId,
    name: String(r.subjName ?? ""),
    teachers: Array.isArray(r.teacNames) ? r.teacNames.join("\u3001") : String(r.teacNames ?? ""),
    subjCode: String(r.subjCode ?? ""),
    org: Array.isArray(r.orgaNames) ? r.orgaNames.join(" / ") : String(r.orgaNames ?? ""),
    sessionCount: Number(r.vodCourseNum) || 0,
    yearTerm: `${r.acyeBeginYear ?? ""}-${r.acyeEndYear ?? ""}\u5B66\u5E74\u7B2C${r.acteName ?? ""}\u5B66\u671F`
  }));
}
async function listLessons(teclId, token, opts = {}) {
  const id = String(teclId ?? "").trim();
  if (!id) throw new Error("teclId \u4E0D\u80FD\u4E3A\u7A7A");
  const path = `/v1/subject_vod_list_new?page.pageIndex=1&page.pageSize=1000&teclIds=${encodeURIComponent(id)}&page.orders%5B0%5D.asc=true&page.orders%5B0%5D.field=courBeginTime`;
  const data = await apiGet(path, token, opts);
  const records = data?.data?.records ?? [];
  return records.map((r, index) => ({
    index,
    courseId: String(r.id),
    courseName: String(r.subjName ?? ""),
    teachers: Array.isArray(r.teacNames) ? r.teacNames.join("\u3001") : String(r.teacNames ?? ""),
    begin: String(r.courBeginTime ?? ""),
    end: String(r.courEndTime ?? ""),
    week: r.weekNo ?? null,
    leti: r.letiNumber ?? null,
    room: String(r.clroName ?? ""),
    hasPpt: r.coursePptSliceStatus === 5
  }));
}
async function fetchLessonRaw(courseId, token, opts = {}) {
  const id = String(courseId ?? "").trim();
  if (!id) throw new Error("courseId \u4E0D\u80FD\u4E3A\u7A7A");
  const [videoinfo, subtitles, ppt, urls] = await Promise.all([
    apiGet(`/v1/course_vod_videoinfos?courseId=${encodeURIComponent(id)}`, token, opts),
    apiGet(`/v1/course_vod_subtitle_with_keyword?courseId=${encodeURIComponent(id)}`, token, opts),
    apiGet(`/v1/course/ai/ppt?courseId=${encodeURIComponent(id)}`, token, opts),
    apiGet(`/v1/course_vod_urls_new?courseId=${encodeURIComponent(id)}`, token, opts)
  ]);
  return { videoinfo, subtitles, ppt, urls };
}
async function fetchCoursesRaw(token, opts = {}) {
  const path = "/mobile/union/vod_live_new?orgaIds=&courTransferFlag=&labeIds=&page.pageIndex=1&page.pageSize=100&page.orders[0].asc=false&page.orders[0].field=courBeginTime&courStatus=1";
  const data = await apiGet(path, token, opts);
  return data?.data?.records ?? [];
}

// src/host/index.js
var name = "zcmu-vod-summary";
var inject = ["tools", "webServer"];
var DSH_HOME = process.env.DSH_HOME || join3(homedir2(), ".dsh");
var STATUS_TEXT = {
  working: "\u51C6\u5907\u4E2D",
  transcribed: "\u5F85\u603B\u7ED3",
  summarized: "\u5DF2\u603B\u7ED3",
  failed: "\u5931\u8D25"
};
var SOURCE_TEXT = { subtitle: "\u5E73\u53F0\u5B57\u5E55", asr: "\u672C\u5730\u8BED\u97F3\u8F6C\u5199", cloud: "\u4E91\u7AEF\u8BED\u97F3\u8F6C\u5199", none: "\u672A\u8F6C\u5199" };
function sourceTextOf(record) {
  if (record?.source === "cloud") {
    const label = getTranscriptionProvider(record.provider)?.label ?? "";
    return label ? `\u4E91\u7AEF\u8F6C\u5199\uFF08${label}\uFF09` : "\u4E91\u7AEF\u8F6C\u5199";
  }
  return SOURCE_TEXT[record?.source] ?? record?.source ?? "";
}
function tidy(value, max = 100) {
  return String(value ?? "").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
function lessonTimeKey(record) {
  const text = String(record?.beginText || "").trim();
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/.exec(text);
  if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3]}`;
  const date = (text || "\u672A\u5B9A\u65E5\u671F").slice(0, 10);
  return `${date}-\u7B2C${Number(record?.letiNumber) || 0}\u8282`;
}
function notePaths(notesDir, record) {
  const courseDir = tidy(record?.courseName || "\u672A\u547D\u540D\u8BFE\u7A0B", 60) || "\u672A\u547D\u540D\u8BFE\u7A0B";
  const timeKey = lessonTimeKey(record);
  const mdDir = join3(notesDir, courseDir, "md");
  const fullDir = join3(notesDir, courseDir, "\u8BE6\u7EC6\u7248");
  const briefDir = join3(notesDir, courseDir, "\u7CBE\u7B80\u7248");
  return {
    courseDir,
    timeKey,
    mdDir,
    fullDir,
    briefDir,
    fullMd: join3(mdDir, `${timeKey}-\u8BE6\u7EC6\u7248.md`),
    fullDocx: join3(fullDir, `${timeKey}-\u8BE6\u7EC6\u7248.docx`),
    fullHtml: join3(fullDir, `${timeKey}-\u8BE6\u7EC6\u7248.html`),
    briefMd: join3(mdDir, `${timeKey}-\u7CBE\u7B80\u7248.md`),
    briefDocx: join3(briefDir, `${timeKey}-\u7CBE\u7B80\u7248.docx`),
    briefHtml: join3(briefDir, `${timeKey}-\u7CBE\u7B80\u7248.html`)
  };
}
function idOf(courseId) {
  return String(courseId ?? "").trim();
}
function resolveNoteFile(notesDir, record) {
  const paths = notePaths(notesDir, record);
  if (existsSync2(paths.fullMd)) return paths.fullMd;
  if (existsSync2(paths.briefMd)) return paths.briefMd;
  const original = String(record?.filePath || "");
  if (!original) return "";
  if (existsSync2(original)) return original;
  const courseDir = tidy(record?.courseName || "\u672A\u547D\u540D\u8BFE\u7A0B", 60) || "\u672A\u547D\u540D\u8BFE\u7A0B";
  const base = basename(original);
  for (const sub of ["\u8BE6\u7EC6\u7248", "\u7CBE\u7B80\u7248", "md"]) {
    const candidate = join3(notesDir, courseDir, sub, base);
    if (existsSync2(candidate)) return candidate;
  }
  return original;
}
function docxAstFor(record, summary = record.summary) {
  const blocks = parseMarkdown(summary ?? "");
  const grouped = groupNote(blocks);
  return {
    record: {
      id: record.id,
      title: record.title,
      courseName: record.courseName,
      teacher: record.teacher,
      beginText: record.beginText,
      room: record.room,
      letiNumber: record.letiNumber,
      filePath: record.filePath,
      chars: record.chars
    },
    cover: grouped.cover,
    sections: grouped.sections.map((section, index) => ({
      ...section,
      tone: toneForTitle(section.title, index),
      number: String(index + 1).padStart(2, "0")
    }))
  };
}
function apply(ctx, config = {}) {
  const log = ctx.logger ?? console;
  const dataDir = String(config.dataDir || process.env.ZCMU_VOD_DATA_DIR || join3(DSH_HOME, "zcmu-vod-summary"));
  const notesDir = String(config.notesDir || join3(dataDir, "notes"));
  const tokenFile = String(config.tokenFile || join3(dataDir, "token.txt"));
  const transcriptionFile = join3(dataDir, "transcription.json");
  const hfHome = String(config.hfHome || process.env.HF_HOME || join3(homedir2(), ".cache", "huggingface"));
  const whisperModel = String(config.whisperModel || "small");
  const pythonPath = String(config.pythonPath || "");
  const frameInterval = Math.max(10, Number(config.frameInterval) || 60);
  const maxChars = Math.max(4e3, Number(config.maxChars) || 24e3);
  const framesEnabled = config.framesEnabled !== false;
  const transcribeScript = fileURLToPath(new URL("./transcribe.py", import.meta.url));
  const framesScript = fileURLToPath(new URL("./frames.py", import.meta.url));
  const docxScript = fileURLToPath(new URL("./docx_export.py", import.meta.url));
  const store = new Store(join3(dataDir, "library.json"), { log });
  const transcriptDir = join3(dataDir, "transcripts");
  const slidesDir = join3(dataDir, "slides");
  const workRoot = join3(dataDir, "work");
  async function getToken() {
    if (config.token) return String(config.token).trim();
    if (process.env.ZCMU_JWT_TOKEN) return String(process.env.ZCMU_JWT_TOKEN).trim();
    try {
      return (await readFile3(tokenFile, "utf8")).trim();
    } catch {
      return "";
    }
  }
  async function saveToken(token) {
    await mkdir2(dataDir, { recursive: true });
    await writeFile2(tokenFile, token, { encoding: "utf8", mode: 384 });
  }
  async function hasToken() {
    return Boolean(await getToken());
  }
  const LOGIN_ORIGIN = "https://live.zcmu.edu.cn";
  let loginChallenge = { nonce: "", expiresAt: 0 };
  function issueLoginNonce() {
    loginChallenge = { nonce: randomBytes(18).toString("hex"), expiresAt: Date.now() + 15 * 60 * 1e3 };
    return loginChallenge;
  }
  function checkLoginNonce(value) {
    return Boolean(
      value && loginChallenge.nonce && Date.now() <= loginChallenge.expiresAt && String(value) === loginChallenge.nonce
    );
  }
  function clearLoginNonce() {
    loginChallenge = { nonce: "", expiresAt: 0 };
  }
  async function loadTranscriptionConfig() {
    let raw = {};
    try {
      raw = JSON.parse(await readFile3(transcriptionFile, "utf8")) || {};
    } catch {
      raw = {};
    }
    const provider = TRANSCRIPTION_PROVIDERS.some((item) => item.id === raw.provider) ? raw.provider : "local";
    const providers = {};
    for (const item of TRANSCRIPTION_PROVIDERS) {
      const saved = raw.providers && typeof raw.providers[item.id] === "object" ? raw.providers[item.id] : {};
      providers[item.id] = resolveProviderSettings(item.id, saved);
    }
    return { provider, providers };
  }
  async function saveTranscriptionConfig(cfg) {
    await mkdir2(dataDir, { recursive: true });
    await writeFile2(transcriptionFile, JSON.stringify(cfg, null, 2), { encoding: "utf8", mode: 384 });
  }
  function transcriptionConfigView(cfg) {
    const activeProvider = getTranscriptionProvider(cfg.provider);
    return {
      active: cfg.provider,
      activeLabel: activeProvider?.label ?? cfg.provider,
      providers: TRANSCRIPTION_PROVIDERS.map((item) => {
        const settings = cfg.providers[item.id] ?? {};
        return {
          id: item.id,
          label: item.label,
          description: item.description ?? "",
          ready: item.id === "local" ? true : isProviderConfigured(item.id, settings),
          fields: item.fields.map((field) => ({
            key: field.key,
            label: field.label,
            secret: Boolean(field.secret),
            required: Boolean(field.required),
            placeholder: field.placeholder ?? "",
            hint: field.hint ?? "",
            saved: Boolean(String(settings[field.key] ?? "").trim()),
            value: field.secret ? "" : String(settings[field.key] ?? "")
          }))
        };
      })
    };
  }
  async function buildHealth(force = false) {
    const probe = await getProbe(force);
    const token = await hasToken();
    await store.ensureLoaded();
    const cfg = await loadTranscriptionConfig();
    const providerId = cfg.provider;
    const settings = cfg.providers[providerId] ?? {};
    const provider = getTranscriptionProvider(providerId);
    const engineReady = providerId === "local" ? Boolean(probe.ready) : isProviderConfigured(providerId, settings);
    const transcription = {
      provider: providerId,
      label: provider?.label ?? providerId,
      ready: Boolean(engineReady)
    };
    const hints = [];
    if (providerId === "local") {
      if (!probe.ffmpeg?.ok) hints.push("\u7F3A\u5C11 ffmpeg");
      if (!probe.python?.ok) hints.push(`Python/faster-whisper \u4E0D\u53EF\u7528\uFF1A${probe.python?.detail || "\u8BF7\u8BBE\u7F6E pythonPath"}`);
      if (!probe.hasModel) hints.push(`\u6A21\u578B ${probe.model} \u672A\u5728 ${probe.hfHome} \u627E\u5230\uFF08\u9996\u6B21\u8F6C\u5199\u4F1A\u4E0B\u8F7D\uFF1B\u6216\u914D\u7F6E hfHome\uFF09`);
    } else if (!engineReady) {
      hints.push(`\u4E91\u7AEF\u8F6C\u5199\uFF08${transcription.label}\uFF09\u672A\u914D\u7F6E\u5B8C\u6574\uFF0C\u8BF7\u5728\u9762\u677F\u7684\u300C\u8F6C\u5199\u65B9\u5F0F\u300D\u91CC\u586B\u5199 Key \u5E76\u4FDD\u5B58`);
    }
    if (!token) hints.push("\u8FD8\u6CA1\u6709\u4E91\u8BFE\u5802\u767B\u5F55\u6001\uFF0C\u8BF7\u70B9\u9762\u677F\u7684\u300C\u5728\u6D4F\u89C8\u5668\u4E2D\u767B\u5F55\u300D");
    return {
      probe,
      token,
      cfg,
      providerId,
      settings,
      transcription,
      ready: Boolean(token && engineReady),
      hint: hints.join("\uFF1B")
    };
  }
  let probeCache = { at: 0, value: null, pending: null };
  function getProbe(force = false) {
    if (!force && probeCache.value && Date.now() - probeCache.at < 6e4) return probeCache.value;
    if (probeCache.pending) return probeCache.pending;
    probeCache.pending = Promise.resolve().then(() => probeEnvironment({ pythonPath, hfHome, whisperModel, dataDir })).then((value) => {
      probeCache = { at: Date.now(), value, pending: null };
      return value;
    }).catch((error) => {
      probeCache.pending = null;
      throw error;
    });
    return probeCache.pending;
  }
  async function atomicWrite(file, text) {
    await mkdir2(dirname2(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile2(tmp, text, "utf8");
    await rename2(tmp, file);
  }
  async function writeTranscript(id, payload) {
    await atomicWrite(join3(transcriptDir, `${id}.json`), JSON.stringify(payload));
  }
  async function readTranscript(id) {
    try {
      return JSON.parse(await readFile3(join3(transcriptDir, `${id}.json`), "utf8"));
    } catch {
      return null;
    }
  }
  async function writeSlides(id, text) {
    await mkdir2(slidesDir, { recursive: true });
    await writeFile2(join3(slidesDir, `${id}.txt`), text, "utf8");
  }
  async function cleanupLesson(id) {
    await rm2(join3(transcriptDir, `${id}.json`), { force: true }).catch(() => {
    });
    await rm2(join3(slidesDir, `${id}.txt`), { force: true }).catch(() => {
    });
    await rm2(join3(workRoot, id), { recursive: true, force: true }).catch(() => {
    });
  }
  function recordView(record) {
    return {
      id: record.id,
      courseId: record.courseId ?? record.id,
      courseName: record.courseName ?? "",
      teacher: record.teacher ?? "",
      beginText: record.beginText ?? "",
      room: record.room ?? "",
      letiNumber: Number(record.letiNumber) || 0,
      title: record.title ?? "",
      status: record.status ?? "",
      statusText: STATUS_TEXT[record.status] ?? record.status ?? "",
      stage: record.stage ?? "",
      source: record.source ?? "",
      sourceText: sourceTextOf(record),
      provider: record.provider ?? "",
      chars: Number(record.chars) || 0,
      segments: Number(record.segments) || 0,
      slidesCount: Number(record.slidesCount) || 0,
      summary: record.summary ?? "",
      conciseSummary: record.conciseSummary ?? "",
      takeaways: Array.isArray(record.takeaways) ? record.takeaways : [],
      summaryHead: String(record.summary || record.conciseSummary || "").replace(/\s+/g, " ").slice(0, 140),
      error: record.error ?? "",
      sessionId: record.sessionId ?? "",
      filePath: resolveNoteFile(notesDir, record),
      createdAt: record.createdAt ?? "",
      updatedAt: record.updatedAt ?? ""
    };
  }
  function packet(record, segments, slidesText, { note = "" } = {}) {
    const formatted = formatTranscript(segments, { maxChars });
    const header = [
      `# ${record.courseName || "\u4E91\u8BFE\u5802"} \xB7 ${record.beginText || ""}\uFF08\u7B2C${record.letiNumber ?? ""}\u8282\uFF09`,
      [
        record.teacher ? `\u4E3B\u8BB2 ${record.teacher}` : "",
        record.room ? `\u6559\u5BA4 ${record.room}` : "",
        record.source ? `\u6587\u7A3F\u6765\u6E90 ${sourceTextOf(record)}` : ""
      ].filter(Boolean).join(" \xB7 "),
      `\u8BB0\u5F55 id: ${record.id}`
    ].filter(Boolean).join("\n");
    const parts = [header, "", `## \u8F6C\u5F55\u7A3F\uFF08\u5168\u6587 ${formatted.total} \u5B57\uFF09`, formatted.text || "\uFF08\u6CA1\u6709\u8F6C\u5F55\u7A3F\uFF09"];
    if (formatted.truncated) {
      parts.push(
        "",
        `> \u8F6C\u5F55\u7A3F\u592A\u957F\uFF0C\u53EA\u7ED9\u4E86\u524D ${formatted.text.length} \u5B57\uFF1B\u7EE7\u7EED\u8BFB\u8BF7\u8C03\u7528 zcmu_vod_transcript({ id: "${record.id}", offset: ${formatted.nextOffset} })\u3002`
      );
    }
    parts.push("", "## \u8BFE\u4EF6 OCR \u5207\u7247");
    if (slidesText) parts.push(slidesText);
    else if (record.slidesDir) {
      parts.push(
        `\uFF08\u672C\u5802\u8BFE\u6CA1\u6709\u5E73\u53F0 AI PPT \u5207\u7247\uFF1B\u8BFE\u4EF6\u62BD\u5E27\u603B\u89C8\u56FE\u5728 ${record.slidesDir}\uFF0C\u5982\u53EF\u770B\u56FE\u53EF\u81EA\u884C\u67E5\u770B sheet-*.jpg\uFF1B\u4E5F\u53EF\u4EE5\u53EA\u4F9D\u636E\u8F6C\u5F55\u7A3F\u603B\u7ED3\uFF0C\u5E76\u6CE8\u660E\u8BFE\u4EF6\u672A\u8BC6\u522B\u3002\uFF09`
      );
    } else parts.push("\uFF08\u65E0\u8BFE\u4EF6\u6587\u5B57\uFF0C\u4E14\u6CA1\u6709\u62BD\u5230\u8BFE\u4EF6\u56FE\uFF09");
    parts.push("", "---");
    if (record.summary || record.conciseSummary) {
      parts.push(
        `\u8FD9\u6761\u8BB0\u5F55\u4E4B\u524D\u5DF2\u6709\u7B14\u8BB0\uFF0C\u53EF\u76F4\u63A5\u8F6C\u8FF0\u7ED9\u7528\u6237\uFF1B\u82E5\u8981\u91CD\u65B0\u51C6\u5907\uFF0C\u8BF7\u8C03\u7528 zcmu_vod_prepare({ courseId: "${record.id}", force: true })\u3002`
      );
    } else {
      parts.push(
        `\u4E0B\u4E00\u6B65\uFF1A\u6309\u7528\u6237/\u9762\u677F\u8981\u6C42\u7684\u7248\u672C\u5199\u603B\u7ED3\uFF0C\u5FC5\u987B\u8986\u76D6\u6574\u5802\u8BFE\u3002\u8BE6\u7EC6\u7248\u6309\u300C\u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0\u300D\u7ED3\u6784\uFF08\u4E00\u53E5\u8BDD\u4E3B\u9898\u3001\u672C\u8282\u5B66\u4E60\u76EE\u6807\u3001\u6559\u5B66\u6D41\u7A0B\u7528 [mm:ss] \u65F6\u95F4\u70B9\u3001\u6838\u5FC3\u77E5\u8BC6\u70B9/\u516C\u5F0F/\u6B65\u9AA4\u3001\u8BFE\u4E0A\u4F8B\u9898\u4E0E\u7B54\u6848\u3001\u6613\u9519\u70B9\u3001\u8001\u5E08\u53CD\u590D\u5F3A\u8C03/\u8003\u8BD5\u63D0\u793A\u30013\u20136 \u9053\u81EA\u6D4B\u9898\u4E0E\u7B80\u8981\u7B54\u6848\u3001\u6570\u636E\u6765\u6E90\u4E0E\u4E0D\u786E\u5B9A\u9879\uFF09\uFF1B\u7CBE\u7B80\u7248\u6309\u300C\u5206\u7EA7\u7CBE\u7B80\u7248\u300D\u683C\u5F0F\uFF08\u5148\u8BB0\u8FD9\u4E00\u53E5 + \u2605\u2605\u2605\u975E\u5E38\u91CD\u8981/\u2605\u2605\u91CD\u70B9/\u2605\u4E00\u822C/\u25CB\u4E86\u89E3\uFF0C\u6BCF\u6761\u9644\u4F9D\u636E\u65F6\u95F4\u70B9\uFF09\u3002\u53EA\u5199\u672C\u5802\u8BFE\u5B9E\u9645\u51FA\u73B0\u7684\u5185\u5BB9\u3002\u5199\u5B8C\u540E\u8C03\u7528 zcmu_vod_save({ id: "${record.id}", summary: "<\u8BE6\u7EC6\u7248Markdown>", conciseSummary: "<\u7CBE\u7B80\u7248Markdown>", takeaways: ["..."] }) \u4FDD\u5B58\u5BF9\u5E94\u7248\u672C\uFF08\u53EA\u751F\u6210\u5176\u4E2D\u4E00\u79CD\u65F6\u53EA\u4F20\u5BF9\u5E94\u5B57\u6BB5\uFF09\u3002`
      );
    }
    return {
      id: record.id,
      courseId: record.courseId ?? record.id,
      title: record.title ?? "",
      courseName: record.courseName ?? "",
      teacher: record.teacher ?? "",
      begin: record.beginText ?? "",
      room: record.room ?? "",
      letiNumber: Number(record.letiNumber) || 0,
      source: record.source ?? "",
      sourceText: sourceTextOf(record),
      provider: record.provider ?? "",
      chars: Number(record.chars) || 0,
      segments: Array.isArray(segments) ? segments.length : 0,
      slidesCount: Number(record.slidesCount) || 0,
      slidesDir: record.slidesDir ?? "",
      truncated: formatted.truncated,
      existing: Boolean(record.summary || record.conciseSummary),
      note,
      text: parts.join("\n")
    };
  }
  function lessonPrompt(record) {
    const title = `${record.courseName || "\u4E91\u8BFE\u5802"} ${record.beginText || ""} \u7B2C${record.letiNumber ?? ""}\u8282`;
    return `\u8BF7\u7528 zcmu_vod \u63D2\u4EF6\u5DE5\u5177\u603B\u7ED3\u6D59\u6C5F\u4E2D\u533B\u836F\u5927\u5B66\u4E91\u8BFE\u5802\u70B9\u64AD\u7684\u8FD9\u5802\u8BFE\uFF1A${title}\uFF08courseId=${record.id}\uFF09\u3002\u5148\u8C03\u7528 zcmu_vod_prepare({ courseId: "${record.id}" }) \u83B7\u53D6/\u8F6C\u5199\u672C\u5802\u8BFE\u5185\u5BB9\uFF0C\u518D\u6309\u300C\u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0\u300D\u7ED3\u6784\u5199\u5B8C\u6574\u4E2D\u6587\u603B\u7ED3\uFF0C\u6700\u540E\u8C03\u7528 zcmu_vod_save({ id: "${record.id}", summary, takeaways }) \u4FDD\u5B58\u5230\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u3002`;
  }
  const inflight = /* @__PURE__ */ new Map();
  async function prepareLesson({ courseId, force = false, fast = false, sessionId = "", signal }) {
    const id = idOf(courseId);
    if (!id) throw new Error("courseId \u4E0D\u80FD\u4E3A\u7A7A");
    await store.ensureLoaded();
    if (!force) {
      const existing = store.get(id);
      if (existing) {
        const stored = await readTranscript(id);
        if ((existing.summary || existing.conciseSummary) && existing.status === "summarized" && stored) {
          return packet(existing, stored.segments ?? [], existing.slidesText ?? "", {
            note: "\u5DF2\u6709\u7B14\u8BB0\uFF0C\u76F4\u63A5\u56DE\u653E\uFF1B\u8981\u91CD\u65B0\u51C6\u5907\u8BF7\u4F20 force=true"
          });
        }
        if (existing.status === "transcribed" && stored) {
          return packet(existing, stored.segments ?? [], existing.slidesText ?? "", {
            note: "\u590D\u7528\u4E86\u5DF2\u51C6\u5907\u597D\u7684\u8BFE\u5802\u6750\u6599\uFF08\u5C1A\u672A\u5199\u603B\u7ED3\uFF09\uFF1B\u8BF7\u76F4\u63A5\u5199\u603B\u7ED3\u5E76\u8C03\u7528 zcmu_vod_save"
          });
        }
      }
    }
    if (inflight.has(id)) return inflight.get(id);
    const task = (async () => {
      const token = await getToken();
      if (!token) throw new Error("\u8FD8\u6CA1\u6709\u914D\u7F6E\u4E91\u8BFE\u5802\u767B\u5F55 token\uFF1A\u5148\u5728\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u4FDD\u5B58 token\uFF0C\u6216\u8BBE\u7F6E\u73AF\u5883\u53D8\u91CF ZCMU_JWT_TOKEN\u3002");
      let record = store.get(id);
      const seed = record ? { id } : { id, status: "working", stage: "meta", courseId: id };
      await store.upsert({
        ...seed,
        sessionId: sessionId || record?.sessionId || void 0,
        ...force ? { summary: "", conciseSummary: "", takeaways: [], filePath: "" } : {}
      });
      try {
        const raw = await fetchLessonRaw(id, token, { signal });
        const meta = lessonMetaFromRaw(raw);
        const beginText = cnTime(meta.beginMs);
        const titleBase = `${meta.courseName || "\u4E91\u8BFE\u5802"} \xB7 ${beginText}`;
        record = await store.upsert({
          id,
          courseId: id,
          teclId: meta.teclId,
          courseName: meta.courseName,
          teacher: meta.teacher,
          beginMs: meta.beginMs,
          beginText,
          room: meta.room,
          letiNumber: meta.letiNumber,
          title: record?.title || titleBase,
          status: "working",
          stage: "parse",
          sessionId: sessionId || record?.sessionId || void 0,
          error: ""
        });
        const subEntries = raw.subtitles?.data?.courseTransferEsDtoList ?? [];
        const subSegments = subtitleSegments(subEntries);
        const pptDocs = raw.ppt?.data?.docList ?? [];
        const slides = slidesFromPpt(pptDocs);
        const view = pickView(raw.urls?.data);
        const videoUrl = view?.url || "";
        const probe = await getProbe();
        const transcriptionCfg = await loadTranscriptionConfig();
        const engineId = transcriptionCfg.provider;
        const engineSettings = transcriptionCfg.providers[engineId] ?? {};
        let segments = [];
        let source = "none";
        let framesNote = "";
        if (subSegments.length > 0) {
          segments = subSegments;
          source = "subtitle";
        } else if (fast) {
          source = "none";
        } else {
          if (!videoUrl) throw new Error("\u6CA1\u6709\u53EF\u7528\u7684\u89C6\u9891\u5730\u5740\uFF08\u8FD9\u8282\u8BFE\u53EF\u80FD\u6CA1\u6709\u751F\u6210\u5F55\u64AD\uFF09");
          if (engineId === "local") {
            if (!probe.python.ok) {
              throw new Error("\u627E\u4E0D\u5230\u88C5\u6709 faster_whisper \u7684 Python\u3002\u8BF7\u5728\u63D2\u4EF6\u914D\u7F6E\u91CC\u8BBE\u7F6E pythonPath\uFF0C\u6216\u5728\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u628A\u8F6C\u5199\u65B9\u5F0F\u6539\u4E3A\u4E91\u7AEF\u5382\u5546\u3002");
            }
            await store.upsert({ id, status: "working", stage: "transcribe" });
            const asrDir = join3(workRoot, id, "asr");
            const transcribeTask = runTranscribe({
              scriptPath: transcribeScript,
              pythonPath: probe.python.path,
              input: videoUrl,
              outDir: asrDir,
              model: whisperModel,
              device: String(config.device || "auto"),
              hfHome,
              signal,
              timeoutMs: Number(config.transcribeTimeoutSec || 2100) * 1e3
            });
            const frameTask = framesEnabled && slides.count === 0 ? runFrames({
              scriptPath: framesScript,
              pythonPath: probe.python.path,
              input: videoUrl,
              outDir: join3(workRoot, id, "frames"),
              interval: frameInterval,
              signal,
              timeoutMs: Number(config.framesTimeoutSec || 1200) * 1e3
            }) : Promise.resolve("");
            const [asrResult, frameResult] = await Promise.allSettled([transcribeTask, frameTask]);
            if (asrResult.status === "rejected") throw asrResult.reason;
            segments = asrResult.value;
            source = "asr";
            if (frameResult.status === "fulfilled") framesNote = frameResult.value;
            else log.warn?.("zcmu-vod-summary: \u62BD\u5E27\u5931\u8D25\uFF08\u4E0D\u5F71\u54CD\u8F6C\u5199\uFF09: " + String(frameResult.reason?.message ?? frameResult.reason));
          } else {
            if (!isProviderConfigured(engineId, engineSettings)) {
              throw new Error(
                `\u4E91\u7AEF\u8F6C\u5199\uFF08${getTranscriptionProvider(engineId)?.label ?? engineId}\uFF09\u672A\u914D\u7F6E\u5B8C\u6574\uFF1A\u8BF7\u5728\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u7684\u300C\u8F6C\u5199\u65B9\u5F0F\u300D\u91CC\u586B\u5199 Key \u5E76\u4FDD\u5B58\u3002`
              );
            }
            await store.upsert({ id, status: "working", stage: "cloud" });
            const cloudResult = await transcribeCloud({
              providerId: engineId,
              settings: engineSettings,
              videoUrl,
              signal,
              timeoutMs: Number(config.transcribeTimeoutSec || 2100) * 1e3,
              onProgress: (stage) => log.info?.(`zcmu-vod-summary: \u4E91\u7AEF\u8F6C\u5199 ${engineId} ${stage}`)
            });
            segments = cloudResult.segments;
            source = "cloud";
          }
        }
        if (framesEnabled && slides.count === 0 && source !== "asr" && videoUrl && probe.python.ok) {
          const frameTask = runFrames({
            scriptPath: framesScript,
            pythonPath: probe.python.path,
            input: videoUrl,
            outDir: join3(workRoot, id, "frames"),
            interval: frameInterval,
            signal,
            timeoutMs: Number(config.framesTimeoutSec || 1200) * 1e3
          });
          try {
            framesNote = await frameTask;
          } catch (error) {
            log.warn?.("zcmu-vod-summary: \u62BD\u5E27\u5931\u8D25: " + String(error?.message ?? error));
          }
        }
        const chars = segments.reduce((sum, seg) => sum + String(seg.text ?? "").length, 0);
        if (!fast && chars === 0) throw new Error("\u51C6\u5907\u8BFE\u5802\u6750\u6599\u540E\u6CA1\u6709\u62FF\u5230\u4EFB\u4F55\u6587\u5B57\uFF08\u6CA1\u6709\u5B57\u5E55\uFF0C\u8BED\u97F3\u8F6C\u5199\u4E5F\u4E3A\u7A7A\uFF09\u3002");
        await writeTranscript(id, { source, lang: "zh", segments, provider: source === "cloud" ? engineId : "" });
        if (slides.text) await writeSlides(id, slides.text);
        const framesDir = join3(workRoot, id, "frames");
        const hasFrames = existsSync2(framesDir) && framesNote !== "";
        record = await store.upsert({
          id,
          status: "transcribed",
          stage: "",
          source,
          provider: source === "cloud" ? engineId : "",
          chars,
          segments: segments.length,
          slidesCount: slides.count,
          slidesText: slides.text,
          slidesDir: hasFrames ? framesDir : "",
          error: ""
        });
        return packet(record, segments, slides.text, { note: fast ? "fast \u6A21\u5F0F\uFF1A\u6CA1\u6709\u505A\u8BED\u97F3\u8F6C\u5199\uFF0C\u4EC5\u7528\u8BFE\u4EF6\u6750\u6599" : "" });
      } catch (error) {
        if (id) {
          await store.upsert({ id, status: "failed", stage: "", error: String(error?.message ?? error) }).catch(() => {
          });
        }
        throw error;
      }
    })();
    inflight.set(id, task);
    try {
      return await task;
    } finally {
      inflight.delete(id);
    }
  }
  function textResult(text) {
    return [{ type: "text", text }];
  }
  ctx.tools.register(
    defineTool({
      name: "zcmu_vod_health",
      description: "\u68C0\u67E5\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u63D2\u4EF6\u662F\u5426\u5C31\u7EEA\uFF1A\u5F53\u524D\u8F6C\u5199\u65B9\u5F0F\uFF08\u672C\u5730 faster-whisper \u6216\u4E91\u7AEF\u5382\u5546\uFF09\u3001\u6240\u9700\u73AF\u5883/Key\u3001\u4E91\u8BFE\u5802\u767B\u5F55\u6001\u3002\u51C6\u5907\u8BFE\u5802\u524D\u53EF\u5148\u67E5\u4E00\u6B21\u3002",
      parameters: {},
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            ok: { type: "boolean", required: true },
            ready: { type: "boolean", required: true },
            backend: { type: "string", required: true },
            model: { type: "string", required: true },
            transcription: {
              type: "object",
              required: true,
              additionalProperties: false,
              properties: {
                provider: { type: "string", required: true },
                label: { type: "string", required: true },
                ready: { type: "boolean", required: true }
              }
            },
            hasToken: { type: "boolean", required: true },
            dataDir: { type: "string", required: true },
            notesDir: { type: "string", required: true },
            hint: { type: "string", required: true }
          }
        },
        render: (_a, v) => textResult(
          `\u73AF\u5883\uFF1A${v.ready ? "\u5C31\u7EEA" : "\u672A\u5C31\u7EEA"} \xB7 \u8F6C\u5199\u65B9\u5F0F ${v.transcription.label}${v.transcription.ready ? "" : "\uFF08\u672A\u914D\u7F6E\uFF09"} \xB7 token ${v.hasToken ? "\u5DF2\u914D\u7F6E" : "\u672A\u914D\u7F6E"}${v.hint ? `
${v.hint}` : ""}`
        )
      },
      async execute() {
        const health = await buildHealth(true);
        return {
          ok: true,
          ready: health.ready,
          backend: health.probe.backend,
          model: health.probe.model,
          transcription: health.transcription,
          hasToken: health.token,
          dataDir,
          notesDir,
          hint: health.hint
        };
      }
    })
  );
  ctx.tools.register(
    defineTool({
      name: "zcmu_vod_courses",
      description: "\u5217\u51FA\u6D59\u6C5F\u4E2D\u533B\u836F\u5927\u5B66\u4E91\u8BFE\u5802\u300C\u70B9\u64AD\u300D\u91CC\u7684\u8BFE\u7A0B\uFF08\u9700\u8981\u5DF2\u914D\u7F6E\u767B\u5F55 token\uFF09\u3002\u8FD4\u56DE teclId\u3001\u8BFE\u7A0B\u540D\u3001\u6559\u5E08\u7B49\uFF0C\u7528\u6765\u8BA9\u7528\u6237\u9009\u62E9\u8BFE\u7A0B\u3002",
      parameters: {},
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            courses: {
              type: "array",
              required: true,
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  teclId: { type: "integer", required: true },
                  name: { type: "string", required: true },
                  teachers: { type: "string", required: true },
                  yearTerm: { type: "string", required: true }
                }
              }
            }
          }
        },
        render: (_a, v) => textResult(v.courses.map((c) => `- ${c.name}\uFF08${c.teachers || "\u672A\u77E5\u6559\u5E08"}\uFF09teclId=${c.teclId}`).join("\n") || "\u6CA1\u6709\u70B9\u64AD\u8BFE\u7A0B")
      },
      async execute() {
        const token = await getToken();
        const courses = await listCourses(token);
        return {
          courses: courses.map((c) => ({
            teclId: Number(c.teclId) || 0,
            name: c.name || "",
            teachers: c.teachers || "",
            yearTerm: c.yearTerm || ""
          }))
        };
      }
    })
  );
  ctx.tools.register(
    defineTool({
      name: "zcmu_vod_lessons",
      description: "\u5217\u51FA\u67D0\u95E8\u4E91\u8BFE\u5802\u70B9\u64AD\u8BFE\u7A0B\u7684\u8282\u6B21\uFF08\u65E5\u671F\u3001\u8282\u6B21\u3001\u6559\u5BA4\u3001\u662F\u5426\u6709 AI PPT \u5207\u7247\u3001courseId\uFF09\u3002\u6CE8\u610F\u300C\u8282\u6B21\u300D\u5C31\u662F\u5E73\u53F0\u7684\u4E00\u6B21\u8BFE\u8BB0\u5F55\uFF1B\u603B\u7ED3\u65F6\u7528 courseId \u8C03\u7528 zcmu_vod_prepare\u3002",
      parameters: {
        teclId: { type: "string", required: true, description: "\u8BFE\u7A0B teclId\uFF08\u4ECE zcmu_vod_courses \u5F97\u5230\uFF09" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            lessons: {
              type: "array",
              required: true,
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  courseId: { type: "string", required: true },
                  begin: { type: "string", required: true },
                  end: { type: "string", required: true },
                  leti: { type: "integer", required: true },
                  room: { type: "string", required: true },
                  hasPpt: { type: "boolean", required: true },
                  courseName: { type: "string", required: true }
                }
              }
            }
          }
        },
        render: (_a, v) => textResult(
          v.lessons.map((x) => `- ${x.begin}\uFF08\u7B2C${x.leti}\u8282\uFF09${x.room} \xB7 courseId=${x.courseId}${x.hasPpt ? " \xB7 \u6709PPT\u5207\u7247" : ""}`).join("\n") || "\u8FD9\u8282\u8BFE\u6CA1\u6709\u8282\u6B21"
        )
      },
      async execute(args) {
        const token = await getToken();
        const lessons = await listLessons(String(args.teclId ?? ""), token);
        return {
          lessons: lessons.map((l) => ({
            courseId: String(l.courseId),
            begin: l.begin || "",
            end: l.end || "",
            leti: Number(l.leti) || 0,
            room: l.room || "",
            hasPpt: Boolean(l.hasPpt),
            courseName: l.courseName || ""
          }))
        };
      }
    })
  );
  ctx.tools.register(
    defineTool({
      name: "zcmu_vod_prepare",
      description: "\u51C6\u5907\u4E00\u5802\u4E91\u8BFE\u5802\u70B9\u64AD\u8BFE\u7684\u6750\u6599\uFF1A\u53D6\u5143\u6570\u636E \u2192 \u6709\u5E73\u53F0\u5B57\u5E55\u5C31\u7528\u5B57\u5E55\uFF0C\u6CA1\u6709\u5C31\u6309\u9762\u677F\u91CC\u8BBE\u7F6E\u7684\u8F6C\u5199\u65B9\u5F0F\u5904\u7406\uFF08\u672C\u5730 faster-whisper\uFF0C\u6216\u963F\u91CC\u4E91\u767E\u70BC/\u817E\u8BAF\u4E91\u7B49\u4E91\u7AEF\u5382\u5546\uFF09\u2192 \u6709 AI PPT \u5207\u7247\u5C31\u7528\uFF0C\u6CA1\u6709\u5C31\u62BD\u5E27\u7559\u56FE \u2192 \u5728\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u5EFA/\u66F4\u65B0\u4E00\u6761\u8BB0\u5F55\uFF0C\u8FD4\u56DE\u5E26 [mm:ss] \u7684\u8F6C\u5F55\u7A3F\u4E0E\u8BFE\u4EF6\u6587\u5B57\u3002\u62FF\u5230\u6750\u6599\u540E\u8BF7\u5199\u5B8C\u6574\u7684\u4E2D\u6587\u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0\uFF0C\u518D\u8C03\u7528 zcmu_vod_save \u5B58\u56DE\u540C\u4E00\u6761\u8BB0\u5F55\u3002\u540C\u4E00 courseId \u518D\u6B21\u8C03\u7528\u4F1A\u590D\u7528\u5DF2\u5B58\u6750\u6599\uFF08\u9664\u975E force=true\uFF09\u3002",
      parameters: {
        courseId: { type: "string", required: true, description: "\u8282\u6B21\u7684 courseId\uFF08\u4ECE zcmu_vod_lessons \u5F97\u5230\uFF0C\u6216\u9762\u677F\u9009\u8BFE\u5F97\u5230\uFF09" },
        force: { type: "boolean", description: "\u5DF2\u51C6\u5907\u8FC7\u4E5F\u91CD\u65B0\u53D6/\u91CD\u65B0\u8F6C\u5199\uFF08\u9ED8\u8BA4 false \u590D\u7528\uFF09" },
        fast: { type: "boolean", description: "\u5FEB\u901F\u6A21\u5F0F\uFF1A\u8DF3\u8FC7\u8BED\u97F3\u8F6C\u5199\uFF0C\u53EA\u7528\u5E73\u53F0\u5B57\u5E55/\u8BFE\u4EF6\uFF08\u65E0\u5B57\u5E55\u7684\u8BFE\u4F1A\u6CA1\u6709\u6B63\u6587\uFF09" }
      },
      timeoutMs: 40 * 60 * 1e3,
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "string", required: true },
            courseId: { type: "string", required: true },
            title: { type: "string", required: true },
            courseName: { type: "string", required: true },
            teacher: { type: "string", required: true },
            begin: { type: "string", required: true },
            room: { type: "string", required: true },
            letiNumber: { type: "integer", required: true },
            source: { type: "string", required: true },
            sourceText: { type: "string", required: true },
            provider: { type: "string", required: true },
            chars: { type: "integer", required: true },
            segments: { type: "integer", required: true },
            slidesCount: { type: "integer", required: true },
            slidesDir: { type: "string", required: true },
            truncated: { type: "boolean", required: true },
            existing: { type: "boolean", required: true },
            note: { type: "string", required: true },
            text: { type: "string", required: true }
          }
        },
        render: (_a, v) => textResult(v.text)
      },
      async execute(args, exec) {
        const sessionId = exec?.agent?.session?.id ?? "";
        const result = await prepareLesson({
          courseId: String(args.courseId ?? ""),
          force: args.force === true,
          fast: args.fast === true,
          sessionId,
          signal: exec?.signal
        });
        return result;
      }
    })
  );
  async function writeNoteArtifacts(record, variant, summary) {
    const paths = notePaths(notesDir, record);
    const htmlTarget = variant === "brief" ? paths.briefHtml : paths.fullHtml;
    await mkdir2(dirname2(htmlTarget), { recursive: true });
    await atomicWrite(htmlTarget, renderStandaloneHtml(summary, record));
    const target = variant === "brief" ? paths.briefDocx : paths.fullDocx;
    const workDir = join3(workRoot, record.id);
    await mkdir2(workDir, { recursive: true });
    const inputFile = join3(workDir, `docx-auto-${variant}-${randomBytes(4).toString("hex")}.json`);
    await writeFile2(inputFile, JSON.stringify(docxAstFor(record, summary)), "utf8");
    await mkdir2(dirname2(target), { recursive: true });
    const probe = await Promise.resolve(getProbe()).catch(() => null);
    const python = pythonPath || probe?.python?.path || "python";
    const result = await spawnCapture(python, [docxScript, inputFile, target], { timeoutMs: 12e4 });
    if (result.code !== 0) {
      const detail = String(result.stderr || result.stdout || "").trim().slice(-500);
      throw new Error(detail || `Python \u9000\u51FA\u7801 ${result.code}`);
    }
    return { html: htmlTarget, docx: target };
  }
  ctx.tools.register(
    defineTool({
      name: "zcmu_vod_save",
      description: "\u628A\u5199\u597D\u7684\u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0\u5B58\u8FDB\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u5BF9\u5E94\u7684\u8BB0\u5F55\uFF0C\u5E76\u5199\u51FA Markdown \u6587\u4EF6\u3002\u6587\u4EF6\u6309\u8BFE\u7A0B\u5F52\u6863\uFF1AMarkdown \u7EDF\u4E00\u5199\u5230 <\u8BFE\u7A0B\u540D>/md/<\u65E5\u671F-\u65F6\u95F4>-\u8BE6\u7EC6\u7248.md \u6216 <\u65E5\u671F-\u65F6\u95F4>-\u7CBE\u7B80\u7248.md\uFF0C\u5BFC\u51FA\u6587\u4EF6\u653E\u5728 <\u8BFE\u7A0B\u540D>/\u8BE6\u7EC6\u7248/ \u6216 <\u8BFE\u7A0B\u540D>/\u7CBE\u7B80\u7248/\u3002summary \u662F\u8BE6\u7EC6\u7248\uFF08\u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0\uFF09\uFF0CconciseSummary \u662F\u7CBE\u7B80\u7248\uFF08\u5373\u5206\u7EA7\u7CBE\u7B80\u7248\uFF0C\u552F\u4E00\u7CBE\u7B80\u7248\u672C\uFF09\uFF1B\u4E24\u8005\u81F3\u5C11\u63D0\u4F9B\u4E00\u4E2A\u3002\u53EA\u4F20\u5176\u4E2D\u4E00\u4E2A\u65F6\u4E0D\u4F1A\u8986\u76D6\u5DF2\u6709\u7684\u53E6\u4E00\u4E2A\u7248\u672C\u3002\u5199\u5B8C\u603B\u7ED3\u540E\u5FC5\u987B\u8C03\u7528\u4E00\u6B21\uFF0C\u5426\u5219\u9762\u677F\u53EA\u6709\u6750\u6599\u3001\u6CA1\u6709\u603B\u7ED3\u3002",
      parameters: {
        id: { type: "string", required: true, description: "zcmu_vod_prepare \u8FD4\u56DE\u7684\u8BB0\u5F55 id\uFF08= courseId\uFF09" },
        summary: { type: "string", description: "\u8BE6\u7EC6\u7248 Markdown\uFF08\u53EF\u9009\uFF1B\u4E0E conciseSummary \u81F3\u5C11\u63D0\u4F9B\u4E00\u4E2A\uFF09" },
        conciseSummary: { type: "string", description: "\u7CBE\u7B80\u7248 Markdown\uFF08\u53EF\u9009\uFF1B\u4E0E summary \u81F3\u5C11\u63D0\u4F9B\u4E00\u4E2A\uFF09" },
        takeaways: { type: "array", description: "\u53EF\u9009\uFF1A3\u20138 \u6761\u4E00\u53E5\u8BDD\u8981\u70B9", items: { type: "string" } },
        title: { type: "string", description: "\u53EF\u9009\uFF1A\u7B14\u8BB0\u77ED\u6807\u9898\uFF08\u7528\u4E8E\u5217\u8868\u548C\u6587\u4EF6\u540D\uFF09" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            ok: { type: "boolean", required: true },
            id: { type: "string", required: true },
            title: { type: "string", required: true },
            status: { type: "string", required: true },
            filePath: { type: "string", required: true },
            summaryChars: { type: "integer", required: true },
            conciseChars: { type: "integer", required: true }
          }
        },
        render: (_a, v) => {
          const parts = [];
          if (v.summaryChars) parts.push(`\u8BE6\u7EC6\u7248 ${v.summaryChars} \u5B57`);
          if (v.conciseChars) parts.push(`\u7CBE\u7B80\u7248 ${v.conciseChars} \u5B57`);
          return textResult(`\u5DF2\u4FDD\u5B58\uFF1A\u300A${v.title || v.id}\u300B${parts.join(" / ") || "0 \u5B57"} \u2192 ${v.filePath || "\u9762\u677F\u300C\u8BFE\u5802\u603B\u7ED3\u300D"}`);
        }
      },
      async execute(args) {
        const id = idOf(args.id);
        await store.ensureLoaded();
        const existing = store.get(id);
        if (!existing) throw new Error(`\u6CA1\u6709\u8FD9\u6761\u8BB0\u5F55\uFF1A${id}\uFF08\u5148\u8C03\u7528 zcmu_vod_prepare \u62FF id\uFF09`);
        const summary = String(args.summary ?? "").trim();
        const conciseSummary = String(args.conciseSummary ?? "").trim();
        if (!summary && !conciseSummary) throw new Error("summary \u548C conciseSummary \u81F3\u5C11\u63D0\u4F9B\u4E00\u4E2A");
        if (summary && summary.length < 20) throw new Error("\u8BE6\u7EC6\u7248 summary \u592A\u77ED\u4E86\uFF0C\u81F3\u5C11\u5199 20 \u4E2A\u5B57");
        if (conciseSummary && conciseSummary.length < 20) throw new Error("\u7CBE\u7B80\u7248 conciseSummary \u592A\u77ED\u4E86\uFF0C\u81F3\u5C11\u5199 20 \u4E2A\u5B57");
        const takeaways = Array.isArray(args.takeaways) ? args.takeaways.map((x) => String(x).trim()).filter(Boolean).slice(0, 12) : existing.takeaways ?? [];
        const title = String(args.title ?? "").trim() || existing.title || `${existing.courseName || "\u4E91\u8BFE\u5802"} ${existing.beginText || ""}`;
        const paths = notePaths(notesDir, existing);
        const existingPath = resolveNoteFile(notesDir, existing);
        const fullPath = paths.fullMd;
        const concisePath = paths.briefMd;
        const patch = { id, title, status: "summarized", stage: "", error: "" };
        if (summary) {
          const content = summary.startsWith("#") ? summary : `# ${title}

${summary}`;
          await atomicWrite(fullPath, content + "\n");
          patch.summary = summary;
          patch.takeaways = takeaways;
          patch.filePath = fullPath;
        }
        if (conciseSummary) {
          const content = conciseSummary.startsWith("#") ? conciseSummary : `# ${title}\uFF08\u7CBE\u7B80\u7248\uFF09

${conciseSummary}`;
          await atomicWrite(concisePath, content + "\n");
          patch.conciseSummary = conciseSummary;
          if (!summary && !existingPath) patch.filePath = concisePath;
        }
        const record = await store.upsert(patch);
        const artifactErrors = [];
        if (summary) {
          try {
            await writeNoteArtifacts(record, "full", summary);
          } catch (error) {
            artifactErrors.push(`\u8BE6\u7EC6\u7248 Word/HTML\uFF1A${String(error?.message ?? error)}`);
          }
        }
        if (conciseSummary) {
          try {
            await writeNoteArtifacts(record, "brief", conciseSummary);
          } catch (error) {
            artifactErrors.push(`\u7CBE\u7B80\u7248 Word/HTML\uFF1A${String(error?.message ?? error)}`);
          }
        }
        if (artifactErrors.length) {
          log.warn?.(`zcmu-vod-summary: \u7B14\u8BB0\u5DF2\u4FDD\u5B58\uFF0C\u4F46\u5BFC\u51FA\u6587\u4EF6\u751F\u6210\u5931\u8D25\uFF1A${artifactErrors.join("\uFF1B")}`);
        }
        return {
          ok: true,
          id,
          title: record.title ?? "",
          status: record.status,
          filePath: resolveNoteFile(notesDir, record) || (summary ? fullPath : concisePath),
          summaryChars: summary ? summary.length : Number(existing.summary?.length) || 0,
          conciseChars: conciseSummary ? conciseSummary.length : Number(existing.conciseSummary?.length) || 0
        };
      }
    })
  );
  ctx.tools.register(
    defineTool({
      name: "zcmu_vod_list",
      description: "\u5217\u51FA\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u91CC\u5DF2\u6709\u7684\u8BB0\u5F55\uFF08\u6309\u65F6\u95F4\u5012\u5E8F\uFF09\uFF0C\u53EF\u6309\u8BFE\u7A0B/\u6807\u9898/\u6458\u8981\u5173\u952E\u8BCD\u8FC7\u6EE4\u3002\u60F3\u77E5\u9053\u67D0\u5802\u8BFE\u662F\u5426\u603B\u7ED3\u8FC7\u3001\u62FF\u4E86\u54EA\u4E9B id \u65F6\u7528\u3002",
      parameters: {
        query: { type: "string", description: "\u8BFE\u7A0B\u540D/\u6807\u9898/\u6458\u8981\u5173\u952E\u8BCD\uFF0C\u53EF\u7A7A" },
        limit: { type: "integer", description: "\u6700\u591A\u8FD4\u56DE\u51E0\u6761\uFF0C\u9ED8\u8BA4 20\uFF0C\u4E0A\u9650 50" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            total: { type: "integer", required: true },
            items: {
              type: "array",
              required: true,
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  id: { type: "string", required: true },
                  title: { type: "string", required: true },
                  courseName: { type: "string", required: true },
                  beginText: { type: "string", required: true },
                  status: { type: "string", required: true },
                  summaryHead: { type: "string", required: true }
                }
              }
            }
          }
        },
        render: (_a, v) => textResult(
          v.items.length ? `${v.total} \u6761\u8BB0\u5F55\uFF1A
` + v.items.map((x) => `- [${STATUS_TEXT[x.status] ?? x.status}] ${x.title || x.courseName} ${x.beginText} \u2014 id=${x.id}`).join("\n") : "\u8FD8\u6CA1\u6709\u4EFB\u4F55\u8BB0\u5F55\u3002"
        )
      },
      async execute(args) {
        await store.ensureLoaded();
        const query = String(args.query ?? "").trim().toLowerCase();
        const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
        const all = store.list();
        const filtered = query ? all.filter(
          (x) => [x.title, x.courseName, x.teacher, x.summary, x.conciseSummary].some((s) => String(s ?? "").toLowerCase().includes(query))
        ) : all;
        return {
          total: filtered.length,
          items: filtered.slice(0, limit).map((x) => ({
            id: x.id,
            title: x.title ?? "",
            courseName: x.courseName ?? "",
            beginText: x.beginText ?? "",
            status: x.status ?? "",
            summaryHead: String(x.summary || x.conciseSummary || "").replace(/\s+/g, " ").slice(0, 120)
          }))
        };
      }
    })
  );
  ctx.tools.register(
    defineTool({
      name: "zcmu_vod_transcript",
      description: "\u6309\u8BB0\u5F55 id \u8BFB\u53D6\u67D0\u5802\u8BFE\u7684\u8F6C\u5F55\u7A3F\uFF0C\u53EF\u5206\u6BB5\u8BFB\u3002zcmu_vod_prepare \u8FD4\u56DE\u7684\u6587\u7A3F\u88AB\u622A\u65AD\uFF0C\u6216\u8981\u56DE\u770B\u7EC6\u8282\u65F6\u7528\u3002",
      parameters: {
        id: { type: "string", required: true, description: "\u8BB0\u5F55 id\uFF08= courseId\uFF09" },
        offset: { type: "integer", description: "\u4ECE\u7B2C\u51E0\u4E2A\u5B57\u5F00\u59CB\u8BFB\uFF0C\u9ED8\u8BA4 0" },
        maxChars: { type: "integer", description: "\u672C\u6B21\u6700\u591A\u8BFB\u591A\u5C11\u5B57\uFF0C\u9ED8\u8BA4 12000" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "string", required: true },
            title: { type: "string", required: true },
            total: { type: "integer", required: true },
            offset: { type: "integer", required: true },
            nextOffset: { type: "integer", required: true },
            text: { type: "string", required: true }
          }
        },
        render: (_a, v) => textResult(v.text)
      },
      async execute(args) {
        const id = idOf(args.id);
        const stored = await readTranscript(id);
        if (!stored) throw new Error(`\u6CA1\u6709 ${id} \u7684\u8F6C\u5F55\u7A3F\uFF08\u5148\u8DD1 zcmu_vod_prepare\uFF09`);
        const limit = Math.min(maxChars, Math.max(1e3, Number(args.maxChars) || 12e3));
        const formatted = formatTranscript(stored.segments ?? [], { maxChars: limit, offset: Number(args.offset) || 0 });
        return {
          id,
          title: store.get(id)?.title ?? "",
          total: formatted.total,
          offset: formatted.offset,
          nextOffset: formatted.nextOffset,
          text: formatted.text
        };
      }
    })
  );
  ctx.tools.register(
    defineTool({
      name: "zcmu_vod_set_token",
      description: "\u4FDD\u5B58\u4E91\u8BFE\u5802\u767B\u5F55 token\uFF08\u515C\u5E95\u8DEF\u5F84\uFF09\u3002\u6B63\u5E38\u60C5\u51B5\u4E0B\u7531\u9762\u677F\u300C\u5728\u6D4F\u89C8\u5668\u4E2D\u767B\u5F55\u300D\u6D41\u7A0B\u5728\u5185\u7F6E\u6D4F\u89C8\u5668\u767B\u5F55\u540E\u81EA\u52A8 POST \u5230\u63D2\u4EF6\u8DEF\u7531\uFF0C\u65E0\u9700\u8C03\u7528\u6B64\u5DE5\u5177\uFF1B\u53EA\u6709\u9875\u9762\u5185\u81EA\u52A8\u4FDD\u5B58\u5931\u8D25\u65F6\u624D\u7531 agent \u4ECE\u5DF2\u767B\u5F55\u9875\u9762\u7684 sessionStorage \u53D6 token \u540E\u8C03\u7528\u3002\u4E0D\u8981\u628A token \u663E\u793A\u6216\u590D\u8FF0\u7ED9\u7528\u6237\u3002",
      parameters: {
        token: { type: "string", required: true, description: "\u4ECE sessionStorage \u7684 jy-mobile-resourcemanage-ui_UserState \u4E2D\u89E3\u6790\u51FA\u7684 token" }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            ok: { type: "boolean", required: true },
            hint: { type: "string", required: true }
          }
        },
        render: (_a, v) => textResult(v.hint)
      },
      async execute(args) {
        const token = String(args.token ?? "").trim();
        if (!token) throw new Error("token \u4E0D\u80FD\u4E3A\u7A7A");
        await fetchCoursesRaw(token);
        await saveToken(token);
        return { ok: true, hint: "\u4E91\u8BFE\u5802\u767B\u5F55 token \u5DF2\u4FDD\u5B58\u5E76\u6821\u9A8C\u901A\u8FC7\uFF1B\u56DE\u5230\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u70B9\u300C\u5237\u65B0\u72B6\u6001\u300D\u3002" };
      }
    })
  );
  function sendJson(res, status, body, headers = {}) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "content-length": Buffer.byteLength(payload),
      ...headers
    });
    res.end(payload);
  }
  function readBody(req, limit = 2 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > limit) {
          reject(new Error("\u8BF7\u6C42\u4F53\u8FC7\u5927"));
          req.destroy();
        }
      });
      req.on("end", () => resolve(body));
      req.on("error", reject);
    });
  }
  const disposers = [];
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/health",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
        try {
          const health = await buildHealth(true);
          await store.ensureLoaded();
          const probe = health.probe;
          return sendJson(res, 200, {
            ok: true,
            ready: health.ready,
            backend: probe.backend,
            model: probe.model,
            transcription: health.transcription,
            ffmpeg: probe.ffmpeg,
            python: probe.python,
            hasModel: probe.hasModel,
            hfHome: probe.hfHome,
            token: { ok: health.token },
            dataDir,
            notesDir,
            counts: {
              total: store.records.length,
              summarized: store.records.filter((x) => x.status === "summarized").length,
              working: store.records.filter((x) => x.status === "working").length
            }
          });
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
        }
      }
    })
  );
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/courses",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
        try {
          const token = await getToken();
          const courses = await listCourses(token);
          return sendJson(res, 200, { ok: true, courses });
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) });
        }
      }
    })
  );
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/lessons",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
        try {
          const url = new URL(req.url ?? "/zcmu-vod/lessons", "http://localhost");
          const teclId = String(url.searchParams.get("teclId") ?? "").trim();
          if (!teclId) return sendJson(res, 400, { ok: false, error: "teclId required" });
          const token = await getToken();
          const lessons = await listLessons(teclId, token);
          return sendJson(res, 200, { ok: true, lessons });
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) });
        }
      }
    })
  );
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/transcription-config",
      handler: async (req, res) => {
        try {
          const rawBody = req.method === "POST" ? await readBody(req) : "";
          const cfg = await loadTranscriptionConfig();
          if (req.method === "GET") return sendJson(res, 200, { ok: true, ...transcriptionConfigView(cfg) });
          if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "method not allowed" });
          const body = JSON.parse(rawBody || "{}");
          const providerId = String(body.provider ?? "").trim();
          const provider = getTranscriptionProvider(providerId);
          if (!provider) return sendJson(res, 400, { ok: false, error: "\u672A\u77E5\u7684\u8F6C\u5199\u5382\u5546" });
          const incoming = body.values && typeof body.values === "object" ? body.values : {};
          const current = cfg.providers[providerId] ?? {};
          const next = { ...current };
          for (const field of provider.fields) {
            if (!Object.prototype.hasOwnProperty.call(incoming, field.key)) continue;
            const value = String(incoming[field.key] ?? "").trim();
            if (field.secret) {
              if (value) next[field.key] = value;
            } else {
              next[field.key] = value || field.default || "";
            }
          }
          const updated = {
            provider: providerId,
            providers: { ...cfg.providers, [providerId]: resolveProviderSettings(providerId, next) }
          };
          await saveTranscriptionConfig(updated);
          return sendJson(res, 200, { ok: true, ...transcriptionConfigView(updated) });
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) });
        }
      }
    })
  );
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/login-nonce",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
        const challenge = issueLoginNonce();
        return sendJson(res, 200, { ok: true, nonce: challenge.nonce, expiresAt: challenge.expiresAt });
      }
    })
  );
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/token",
      handler: async (req, res) => {
        const requestOrigin = String(req.headers?.origin ?? "");
        const cors = requestOrigin === LOGIN_ORIGIN ? {
          "access-control-allow-origin": LOGIN_ORIGIN,
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "content-type",
          "access-control-allow-private-network": "true",
          vary: "Origin"
        } : {};
        if (req.method === "OPTIONS") {
          res.writeHead(204, { ...cors, "access-control-max-age": "600" });
          res.end();
          return;
        }
        if (req.method === "GET") return sendJson(res, 200, { ok: true, hasToken: await hasToken() });
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "method not allowed" }, cors);
        try {
          const body = JSON.parse(await readBody(req) || "{}");
          const token = String(body.token ?? "").trim();
          if (!token) return sendJson(res, 400, { ok: false, error: "token \u4E0D\u80FD\u4E3A\u7A7A" }, cors);
          if (!checkLoginNonce(body.nonce)) {
            return sendJson(
              res,
              403,
              { ok: false, error: "\u767B\u5F55\u8BF7\u6C42\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u56DE\u5230\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u91CD\u65B0\u70B9\u51FB\u300C\u5728\u6D4F\u89C8\u5668\u4E2D\u767B\u5F55\u300D" },
              cors
            );
          }
          await fetchCoursesRaw(token);
          clearLoginNonce();
          await saveToken(token);
          return sendJson(res, 200, { ok: true, hasToken: true }, cors);
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) }, cors);
        }
      }
    })
  );
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/library",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
        try {
          await store.ensureLoaded();
          const url = new URL(req.url ?? "/zcmu-vod/library", "http://localhost");
          const query = String(url.searchParams.get("q") ?? "").trim().toLowerCase();
          const all = store.list();
          const items = query ? all.filter(
            (x) => [x.title, x.courseName, x.teacher, x.summary, x.conciseSummary].some((s) => String(s ?? "").toLowerCase().includes(query))
          ) : all;
          return sendJson(res, 200, {
            ok: true,
            items: items.map((x) => {
              const v = recordView(x);
              return v;
            })
          });
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
        }
      }
    })
  );
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/item",
      handler: async (req, res) => {
        const url = new URL(req.url ?? "/zcmu-vod/item", "http://localhost");
        const id = idOf(url.searchParams.get("id") ?? "");
        if (req.method === "GET") {
          if (!id) return sendJson(res, 400, { ok: false, error: "id required" });
          try {
            await store.ensureLoaded();
            const record = store.get(id);
            if (!record) return sendJson(res, 404, { ok: false, error: "not found" });
            const stored = await readTranscript(id);
            const formatted = stored ? formatTranscript(stored.segments ?? [], { maxChars: 4e4 }) : null;
            return sendJson(res, 200, {
              ok: true,
              item: recordView(record),
              transcript: stored ? { source: stored.source ?? "", segments: (stored.segments ?? []).length, text: formatted?.text ?? "" } : null
            });
          } catch (error) {
            return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
          }
        }
        if (req.method === "DELETE") {
          if (!id) return sendJson(res, 400, { ok: false, error: "id required" });
          await store.ensureLoaded();
          const removed = await store.remove(id);
          await cleanupLesson(id);
          return sendJson(res, 200, { ok: true, removed });
        }
        if (req.method === "POST") {
          try {
            const body = JSON.parse(await readBody(req) || "{}");
            const target = idOf(body.id ?? id);
            if (!target) return sendJson(res, 400, { ok: false, error: "id required" });
            await store.ensureLoaded();
            const existing = store.get(target);
            if (!existing) return sendJson(res, 404, { ok: false, error: "not found" });
            const patch = { id: target };
            if (typeof body.summary === "string") patch.summary = body.summary.slice(0, 3e5);
            if (typeof body.conciseSummary === "string") patch.conciseSummary = body.conciseSummary.slice(0, 3e5);
            if (Array.isArray(body.takeaways)) patch.takeaways = body.takeaways.map((x) => String(x).slice(0, 300)).slice(0, 12);
            if (typeof body.sessionId === "string" && body.sessionId) patch.sessionId = body.sessionId.slice(0, 100);
            if (typeof body.title === "string" && body.title.trim()) patch.title = body.title.trim().slice(0, 120);
            const record = await store.upsert(patch);
            return sendJson(res, 200, { ok: true, item: recordView(record) });
          } catch (error) {
            return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
          }
        }
        return sendJson(res, 405, { ok: false, error: "method not allowed" });
      }
    })
  );
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/export-docx",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
        try {
          await store.ensureLoaded();
          const url = new URL(req.url ?? "/zcmu-vod/export-docx", "http://localhost");
          const id = idOf(url.searchParams.get("id") ?? "");
          if (!id) return sendJson(res, 400, { ok: false, error: "id required" });
          const variant = String(url.searchParams.get("variant") ?? "full").trim() === "brief" ? "brief" : "full";
          const record = store.get(id);
          if (!record) return sendJson(res, 404, { ok: false, error: "not found" });
          const summary = variant === "brief" ? record.conciseSummary ?? "" : record.summary ?? "";
          if (!summary) {
            return sendJson(res, 400, {
              ok: false,
              error: variant === "brief" ? "\u8FD9\u6761\u8BB0\u5F55\u8FD8\u6CA1\u6709\u7CBE\u7B80\u7248\uFF0C\u5148\u751F\u6210\u7CBE\u7B80\u7248" : "\u8FD9\u6761\u8BB0\u5F55\u8FD8\u6CA1\u6709\u603B\u7ED3\uFF0C\u5148\u5199\u590D\u4E60\u7B14\u8BB0"
            });
          }
          const workDir = join3(workRoot, id);
          await mkdir2(workDir, { recursive: true });
          const inputFile = join3(workDir, "docx-export.json");
          await writeFile2(inputFile, JSON.stringify(docxAstFor(record, summary)), "utf8");
          const paths = notePaths(notesDir, record);
          const target = variant === "brief" ? paths.briefDocx : paths.fullDocx;
          await mkdir2(dirname2(target), { recursive: true });
          const probe = await Promise.resolve(getProbe()).catch(() => null);
          const python = pythonPath || probe?.python?.path || "python";
          const result = await spawnCapture(python, [docxScript, inputFile, target], { timeoutMs: 12e4 });
          if (result.code !== 0) {
            const detail = String(result.stderr || result.stdout || "").trim().slice(-700);
            return sendJson(res, 500, { ok: false, error: `\u5BFC\u51FA Word \u5931\u8D25\uFF1A${detail || `Python \u9000\u51FA\u7801 ${result.code}`}` });
          }
          const bytes = await readFile3(target);
          const fileName = basename(target);
          res.writeHead(200, {
            "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "content-disposition": `attachment; filename="note.docx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
            "content-length": bytes.length,
            "cache-control": "no-store"
          });
          res.end(bytes);
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
        }
      }
    })
  );
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/export-docx-group",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
        try {
          await store.ensureLoaded();
          const url = new URL(req.url ?? "/zcmu-vod/export-docx-group", "http://localhost");
          const ids = String(url.searchParams.get("ids") ?? "").split(",").map((id) => idOf(id)).filter(Boolean);
          if (!ids.length) return sendJson(res, 400, { ok: false, error: "ids required" });
          const variant = String(url.searchParams.get("variant") ?? "full").trim() === "brief" ? "brief" : "full";
          const variantLabel = variant === "brief" ? "\u7CBE\u7B80\u7248" : "\u8BE6\u7EC6\u7248";
          const notes = [];
          for (const id of ids) {
            const record = store.get(id);
            if (!record) continue;
            const summary = variant === "brief" ? record.conciseSummary ?? "" : record.summary ?? "";
            if (!String(summary).trim()) continue;
            notes.push({ record, summary });
          }
          if (!notes.length) {
            return sendJson(res, 400, {
              ok: false,
              error: variant === "brief" ? "\u9009\u4E2D\u7684\u8282\u6B21\u90FD\u8FD8\u6CA1\u6709\u7CBE\u7B80\u7248\uFF0C\u5148\u751F\u6210\u7CBE\u7B80\u7248" : "\u9009\u4E2D\u7684\u8282\u6B21\u90FD\u8FD8\u6CA1\u6709\u603B\u7ED3\uFF0C\u5148\u5199\u590D\u4E60\u7B14\u8BB0"
            });
          }
          const courseName = notes[0].record.courseName || "\u8BFE\u7A0B\u5408\u96C6";
          const workDir = join3(workRoot, "group-export");
          await mkdir2(workDir, { recursive: true });
          const inputFile = join3(workDir, `docx-${variant}-${randomBytes(4).toString("hex")}.json`);
          const ast = {
            group: { courseName, variant, variantLabel, count: notes.length },
            notes: notes.map(({ record, summary }) => docxAstFor(record, summary))
          };
          await writeFile2(inputFile, JSON.stringify(ast), "utf8");
          const target = join3(
            notesDir,
            tidy(courseName || "\u672A\u547D\u540D\u8BFE\u7A0B", 60),
            variant === "brief" ? "\u7CBE\u7B80\u7248" : "\u8BE6\u7EC6\u7248",
            `${tidy(courseName || "\u8BFE\u7A0B\u5408\u96C6", 60)}-\u6574\u7EC4-${variantLabel}.docx`
          );
          await mkdir2(dirname2(target), { recursive: true });
          const probe = await Promise.resolve(getProbe()).catch(() => null);
          const python = pythonPath || probe?.python?.path || "python";
          const result = await spawnCapture(python, [docxScript, inputFile, target], { timeoutMs: 18e4 });
          if (result.code !== 0) {
            const detail = String(result.stderr || result.stdout || "").trim().slice(-700);
            return sendJson(res, 500, { ok: false, error: `\u5BFC\u51FA\u6574\u7EC4 Word \u5931\u8D25\uFF1A${detail || `Python \u9000\u51FA\u7801 ${result.code}`}` });
          }
          const bytes = await readFile3(target);
          const fileName = basename(target);
          res.writeHead(200, {
            "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "content-disposition": `attachment; filename="course.docx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
            "content-length": bytes.length,
            "cache-control": "no-store"
          });
          res.end(bytes);
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
        }
      }
    })
  );
  disposers.push(
    ctx.webServer.register({
      kind: "exact",
      path: "/zcmu-vod/save-html",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "method not allowed" });
        try {
          const body = JSON.parse(await readBody(req) || "{}");
          const html = String(body.html ?? "");
          if (!html.trim()) return sendJson(res, 400, { ok: false, error: "html required" });
          const variant = String(body.variant ?? "full").trim() === "brief" ? "brief" : "full";
          const variantLabel = variant === "brief" ? "\u7CBE\u7B80\u7248" : "\u8BE6\u7EC6\u7248";
          await store.ensureLoaded();
          let target = "";
          const id = idOf(body.id ?? "");
          if (id) {
            const record = store.get(id);
            if (!record) return sendJson(res, 404, { ok: false, error: "not found" });
            const paths = notePaths(notesDir, record);
            target = variant === "brief" ? paths.briefHtml : paths.fullHtml;
          } else {
            const courseName = String(body.courseName ?? "").trim();
            if (!courseName) return sendJson(res, 400, { ok: false, error: "id or courseName required" });
            const courseDir = tidy(courseName, 60) || "\u672A\u547D\u540D\u8BFE\u7A0B";
            target = join3(
              notesDir,
              courseDir,
              variant === "brief" ? "\u7CBE\u7B80\u7248" : "\u8BE6\u7EC6\u7248",
              `${tidy(courseName, 60)}-\u6574\u7EC4-${variantLabel}.html`
            );
          }
          await mkdir2(dirname2(target), { recursive: true });
          await atomicWrite(target, html);
          return sendJson(res, 200, { ok: true, filePath: target });
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
        }
      }
    })
  );
  ctx.effect?.(() => () => {
    for (const dispose of disposers.splice(0)) {
      try {
        dispose();
      } catch {
      }
    }
  }, "zcmu-vod-summary: dispose routes");
}
export {
  apply,
  inject,
  name
};

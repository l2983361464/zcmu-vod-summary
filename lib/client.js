window.__ModuleLoader__.load({
	id: "dsh-zcmu-vod-summary",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client/index.jsx
var index_exports = {};
__export(index_exports, {
  PANEL_ID: () => PANEL_ID,
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);

// src/client/Panel.jsx
var import_react2 = require("react");

// src/client/markdown.js
var import_react = require("react");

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
<\/script>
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
function renderGroupStandaloneHtml(notes, meta = {}) {
  const list = (Array.isArray(notes) ? notes : []).filter((note) => String(note?.summary ?? "").trim()).map((note, index) => {
    const grouped = groupNote(parseMarkdown(note.summary));
    const title = grouped.cover.title || note.title || `\u7B2C ${index + 1} \u8BB2`;
    return { note, cover: grouped.cover, sections: grouped.sections, title };
  });
  const versionLabel = String(meta.versionLabel || "\u8BE6\u7EC6\u7248");
  const courseName = String(meta.courseName || "\u8BFE\u7A0B\u5408\u96C6");
  const tocHtml = list.map((entry, index) => {
    const sub = [
      entry.note.beginText,
      Number(entry.note.letiNumber) ? `\u7B2C${entry.note.letiNumber}\u8282` : "",
      entry.note.teacher ? `\u4E3B\u8BB2 ${entry.note.teacher}` : ""
    ].filter(Boolean).join(" \xB7 ");
    return `<li><a href="#lesson-${index + 1}"><span class="group-toc-no">${String(index + 1).padStart(2, "0")}</span><span class="group-toc-text"><strong>${inlineHtml(entry.title)}</strong>${sub ? `<em>${escapeHtml(sub)}</em>` : ""}</span></a></li>`;
  }).join("\n");
  const lessonsHtml = list.map((entry, index) => {
    const metaBits = [
      entry.note.beginText,
      Number(entry.note.letiNumber) ? `\u7B2C${entry.note.letiNumber}\u8282` : "",
      entry.note.teacher ? `\u4E3B\u8BB2 ${entry.note.teacher}` : "",
      entry.note.room ? `\u6559\u5BA4 ${entry.note.room}` : ""
    ].filter(Boolean).join(" \xB7 ");
    const sourceHtml = entry.cover.blocks.length ? `<div class="group-lesson-source">${renderBlocksHtml(entry.cover.blocks)}</div>` : "";
    return `<section class="group-lesson" id="lesson-${index + 1}">
  <header class="group-lesson-head">
    <div class="group-lesson-kicker">\u7B2C ${index + 1} \u8BB2</div>
    <h2 class="group-lesson-title">${inlineHtml(entry.title)}</h2>
    ${metaBits ? `<div class="group-lesson-meta">${escapeHtml(metaBits)}</div>` : ""}
    ${sourceHtml}
  </header>
  <div class="note">
${renderSectionsHtml(entry.sections)}
  </div>
</section>`;
  }).join("\n");
  const coverHtml = `<header class="note-cover group-cover">
  <div class="note-kicker">\u8BFE\u5802\u603B\u7ED3 \xB7 \u8BFE\u7A0B\u5408\u96C6 \xB7 ${escapeHtml(versionLabel)}</div>
  <h1 class="note-title">${escapeHtml(courseName)}</h1>
  <div class="note-meta">
    <p>\u5171 ${list.length} \u8282 \xB7 ${escapeHtml(versionLabel)}</p>
    ${meta.exportedAt ? `<p>\u5BFC\u51FA\u65F6\u95F4\uFF1A${escapeHtml(meta.exportedAt)}</p>` : ""}
  </div>
</header>`;
  const footer = `<footer class="note-foot">${escapeHtml(courseName)} \xB7 ${escapeHtml(versionLabel)} \xB7 \u5171 ${list.length} \u8282 \xB7 \u7531\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u751F\u6210</footer>`;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(courseName)} \xB7 \u6574\u7EC4${escapeHtml(versionLabel)}</title>
<style>${TONE_CSS}</style>
</head>
<body>
<div class="page">
<article id="note" class="note group-note">
${coverHtml}
<nav class="group-toc" aria-label="\u8BFE\u7A0B\u76EE\u5F55">
  <h2 class="group-toc-title">\u8BFE\u7A0B\u76EE\u5F55</h2>
  <ol class="group-toc-list">
${tocHtml}
  </ol>
</nav>
${lessonsHtml}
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
function inlinePlain(text) {
  return String(text ?? "").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}
function listPlain(list, depth = 0) {
  const lines = [];
  list.items.forEach((item, index) => {
    const pad = "  ".repeat(depth);
    const marker = list.ordered ? `${index + 1}. ` : "\u2022 ";
    lines.push(pad + marker + inlinePlain(item.text));
    for (const extra of item.extra ?? []) lines.push(pad + "  " + inlinePlain(extra));
    for (const child of item.children ?? []) lines.push(...listPlain(child, depth + 1));
  });
  return lines;
}
function blockPlain(block) {
  if (block.type === "paragraph") return inlinePlain(block.text);
  if (block.type === "heading") return inlinePlain(block.text);
  if (block.type === "quote") return block.lines.map((line) => inlinePlain(line)).join("\n");
  if (block.type === "list") return listPlain(block).join("\n");
  if (block.type === "table") {
    return [block.header.join(" | "), ...block.rows.map((row) => row.join(" | "))].join("\n");
  }
  if (block.type === "code") return block.text;
  if (block.type === "hr") return "\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500";
  return "";
}
function noteToPlainText(source) {
  const { cover, sections } = groupNote(parseMarkdown(source));
  const out = [];
  if (cover.title) out.push(inlinePlain(cover.title));
  if (cover.blocks.length) out.push(cover.blocks.map(blockPlain).filter(Boolean).join("\n"));
  sections.forEach((section) => {
    out.push("");
    out.push(`\u3010${inlinePlain(section.title)}\u3011`);
    out.push(section.blocks.map(blockPlain).filter(Boolean).join("\n"));
  });
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// src/client/markdown.js
function inline(text, keyPrefix) {
  const nodes = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let index = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    const key = `${keyPrefix}-i${index++}`;
    if (token.startsWith("**")) {
      nodes.push((0, import_react.createElement)("strong", { key }, token.slice(2, -2)));
    } else if (token.startsWith("`")) {
      nodes.push((0, import_react.createElement)("code", { key, className: "zv-code" }, token.slice(1, -1)));
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      nodes.push(
        (0, import_react.createElement)(
          "a",
          { key, href: link?.[2] ?? "#", target: "_blank", rel: "noreferrer noopener", className: "zv-link" },
          link?.[1] ?? token
        )
      );
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes.length > 0 ? nodes : [text];
}
function renderList(list, keyPrefix) {
  const Tag = list.ordered ? "ol" : "ul";
  return (0, import_react.createElement)(
    Tag,
    { key: keyPrefix, className: "zv-md-list" },
    list.items.map((item, i) => {
      const key = `${keyPrefix}-li${i}`;
      const children = [inline(item.text, `${key}-t`)];
      (item.extra ?? []).forEach(
        (line, j) => children.push((0, import_react.createElement)("p", { key: `${key}-e${j}`, className: "zv-list-extra" }, inline(line, `${key}-e${j}`)))
      );
      (item.children ?? []).forEach((child, j) => children.push(renderList(child, `${key}-c${j}`)));
      return (0, import_react.createElement)("li", { key }, children);
    })
  );
}
function renderBlock(block, keyPrefix) {
  if (block.type === "paragraph") {
    return (0, import_react.createElement)("p", { key: keyPrefix, className: "zv-p" }, inline(block.text, keyPrefix));
  }
  if (block.type === "heading") {
    const level = block.level <= 3 ? 4 : 5;
    return (0, import_react.createElement)(
      `h${level}`,
      { key: keyPrefix, className: `zv-subhead ${block.level <= 3 ? "zv-subhead-1" : "zv-subhead-2"}` },
      inline(block.text, keyPrefix)
    );
  }
  if (block.type === "list") return renderList(block, keyPrefix);
  if (block.type === "quote") {
    const children = [];
    block.lines.forEach((line, i) => {
      if (i > 0) children.push((0, import_react.createElement)("br", { key: `${keyPrefix}-br${i}` }));
      children.push(...inline(line, `${keyPrefix}-l${i}`));
    });
    return (0, import_react.createElement)("blockquote", { key: keyPrefix, className: "zv-quote" }, children);
  }
  if (block.type === "table") {
    return (0, import_react.createElement)(
      "div",
      { key: keyPrefix, className: "zv-table-wrap" },
      (0, import_react.createElement)(
        "table",
        { className: "zv-table" },
        (0, import_react.createElement)(
          "thead",
          null,
          (0, import_react.createElement)(
            "tr",
            null,
            block.header.map((cell, i) => (0, import_react.createElement)("th", { key: `h${i}` }, inline(cell, `${keyPrefix}-th${i}`)))
          )
        ),
        (0, import_react.createElement)(
          "tbody",
          null,
          block.rows.map(
            (row, r) => (0, import_react.createElement)(
              "tr",
              { key: `r${r}` },
              row.map((cell, i) => (0, import_react.createElement)("td", { key: `c${i}` }, inline(cell, `${keyPrefix}-r${r}c${i}`)))
            )
          )
        )
      )
    );
  }
  if (block.type === "code") return (0, import_react.createElement)("pre", { key: keyPrefix, className: "zv-pre" }, block.text);
  if (block.type === "hr") return (0, import_react.createElement)("hr", { key: keyPrefix, className: "zv-hr" });
  return null;
}
function renderMarkdown(source) {
  const { cover, sections } = groupNote(parseMarkdown(source));
  const children = [];
  if (cover.title || cover.blocks.length) {
    const coverChildren = [(0, import_react.createElement)("div", { key: "kicker", className: "zv-cover-kicker" }, "\u8BFE\u5802\u603B\u7ED3 \xB7 \u590D\u4E60\u7B14\u8BB0")];
    if (cover.title) {
      coverChildren.push((0, import_react.createElement)("h2", { key: "title", className: "zv-cover-title" }, inline(cover.title, "cover-title")));
    }
    if (cover.blocks.length) {
      coverChildren.push(
        (0, import_react.createElement)(
          "div",
          { key: "meta", className: "zv-cover-meta" },
          cover.blocks.map((block, i) => renderBlock(block, `cover-${i}`))
        )
      );
    }
    children.push((0, import_react.createElement)("header", { key: "cover", className: "zv-note-cover" }, coverChildren));
  }
  if (sections.length) {
    sections.forEach((section, i) => {
      const tone = toneForTitle(section.title, i);
      children.push(
        (0, import_react.createElement)(
          "section",
          { key: `sec-${i}`, className: `zv-sec zv-tone-${tone}` },
          (0, import_react.createElement)(
            "div",
            { className: "zv-sec-head" },
            (0, import_react.createElement)("span", { className: "zv-sec-num", "aria-hidden": "true" }, String(i + 1).padStart(2, "0")),
            (0, import_react.createElement)("h3", { className: "zv-sec-title" }, inline(section.title, `sec-${i}-title`))
          ),
          (0, import_react.createElement)(
            "div",
            { className: "zv-sec-body" },
            section.blocks.map((block, j) => renderBlock(block, `sec-${i}-b${j}`))
          )
        )
      );
    });
  } else if (!cover.title && cover.blocks.length) {
    children.push(
      (0, import_react.createElement)(
        "section",
        { key: "plain", className: "zv-sec zv-tone-slate" },
        (0, import_react.createElement)(
          "div",
          { className: "zv-sec-body" },
          cover.blocks.map((block, i) => renderBlock(block, `plain-${i}`))
        )
      )
    );
  }
  return (0, import_react.createElement)("div", { className: "zv-note" }, children);
}

// src/client/format.js
function formatWhen(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = /* @__PURE__ */ new Date();
  const sameDay = date.toDateString() === now.toDateString();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (sameDay) return `\u4ECA\u5929 ${hh}:${mm}`;
  const yesterday = new Date(now.getTime() - 864e5);
  if (date.toDateString() === yesterday.toDateString()) return `\u6628\u5929 ${hh}:${mm}`;
  const sameYear = date.getFullYear() === now.getFullYear();
  const md = `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return sameYear ? `${md} ${hh}:${mm}` : `${date.getFullYear()}-${md}`;
}
function formatCount(value) {
  const n = Number(value) || 0;
  if (n >= 1e8) return `${(n / 1e8).toFixed(1)}\u4EBF`;
  if (n >= 1e4) return `${(n / 1e4).toFixed(1)}\u4E07`;
  return String(n);
}
var STATUS = {
  working: { text: "\u51C6\u5907\u4E2D", tone: "busy" },
  transcribed: { text: "\u5F85\u603B\u7ED3", tone: "warn" },
  summarized: { text: "\u5DF2\u603B\u7ED3", tone: "done" },
  failed: { text: "\u5931\u8D25", tone: "error" }
};
function statusOf(status, fallback) {
  return STATUS[status] ?? { text: fallback || status || "\u672A\u77E5", tone: "idle" };
}
function stageOf(stage) {
  return {
    meta: "\u53D6\u5143\u6570\u636E",
    parse: "\u89E3\u6790\u6750\u6599",
    transcribe: "\u8BED\u97F3\u8F6C\u5199\u4E2D",
    cloud: "\u4E91\u7AEF\u8F6C\u5199\u4E2D"
  }[stage] ?? "";
}
function dateStamp(beginText) {
  const s = String(beginText || "");
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return { md: "\u5F85\u5B9A", day: "--" };
  return { md: `${m[2]}-${m[3]}`, day: m[3] };
}

// src/client/Panel.jsx
var import_jsx_runtime = require("react/jsx-runtime");
var FILTERS = [
  { key: "all", label: "\u5168\u90E8" },
  { key: "summarized", label: "\u5DF2\u603B\u7ED3" },
  { key: "transcribed", label: "\u5F85\u603B\u7ED3" },
  { key: "failed", label: "\u5931\u8D25" }
];
var GEN_MODES = [
  { key: "full", label: "\u8BE6\u7EC6\u7248" },
  { key: "brief", label: "\u7CBE\u7B80\u7248" },
  { key: "both", label: "\u4E24\u4E2A\u90FD\u751F\u6210" }
];
var GEN_MODE_HINTS = {
  full: "\u53EA\u5199\u8BE6\u7EC6\u7248\uFF08\u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0\uFF09",
  brief: "\u53EA\u5199\u7CBE\u7B80\u7248\uFF08\u5206\u7EA7\u7CBE\u7B80\u7248\uFF09",
  both: "\u540C\u4E00\u5802\u8BFE\u540C\u65F6\u5199\u8BE6\u7EC6\u7248\u548C\u7CBE\u7B80\u7248"
};
async function getJson(path, options) {
  const res = await fetch(path, { cache: "no-store", ...options });
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}
function fallbackCopyText(text) {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
function compareLessonItems(a, b) {
  const la = Number(a.letiNumber) || Number.MAX_SAFE_INTEGER;
  const lb = Number(b.letiNumber) || Number.MAX_SAFE_INTEGER;
  if (la !== lb) return la - lb;
  const ta = String(a.beginText || "");
  const tb = String(b.beginText || "");
  if (ta !== tb) return ta.localeCompare(tb);
  return String(a.title || "").localeCompare(String(b.title || ""));
}
function safeFileStem(value, fallback = "\u8BFE\u7A0B\u5408\u96C6") {
  return String(value ?? "").replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim() || fallback;
}
function courseNameOf(item) {
  return String(item?.courseName || "").trim() || "\u672A\u547D\u540D\u8BFE\u7A0B";
}
function stripPreviewMarkdown(value) {
  return String(value ?? "").replace(/^#{1,6}\s+/gm, "").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\s+/g, " ").trim();
}
function previewTextOf(item) {
  for (const source of [item?.summary, item?.conciseSummary]) {
    const summary = String(source || "");
    if (!summary) continue;
    const lines = summary.replace(/\r/g, "").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (/^##\s+/.test(lines[i]) && /一句话主题|主题|导读|概述|先记这一句/.test(lines[i])) {
        const body = [];
        for (let j = i + 1; j < lines.length; j++) {
          if (/^#{1,6}\s+/.test(lines[j])) break;
          const text = lines[j].trim();
          if (!text) {
            if (body.length) break;
            continue;
          }
          body.push(text);
        }
        const result = stripPreviewMarkdown(body.join(" "));
        if (result) return result;
      }
    }
  }
  return stripPreviewMarkdown(item?.summaryHead || item?.summary || item?.conciseSummary);
}
function hasVersion(item, mode) {
  if (!item) return false;
  const full = Boolean(String(item.summary || "").trim());
  const brief = Boolean(String(item.conciseSummary || "").trim());
  if (mode === "brief") return brief;
  if (mode === "both") return full && brief;
  return full;
}
function lessonTimeKeyOf(record) {
  const text = String(record?.beginText || "").trim();
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/.exec(text);
  if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3]}`;
  const date = (text || "\u672A\u5B9A\u65E5\u671F").slice(0, 10);
  return `${date}-\u7B2C${Number(record?.letiNumber) || 0}\u8282`;
}
function exportFileName(detail, suffix = "") {
  const brief = suffix === "-\u7CBE\u7B80\u7248";
  return `${safeFileStem(lessonTimeKeyOf(detail), "\u672A\u5B9A\u65F6\u95F4")}-${brief ? "\u7CBE\u7B80\u7248" : "\u8BE6\u7EC6\u7248"}.html`;
}
function downloadBlobFile(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 3e4);
}
function downloadTextFile(name, content, type) {
  downloadBlobFile(name, new Blob([content], { type }));
}
function StatusBadge({ status, stage, statusText }) {
  const meta = statusOf(status, statusText);
  const extra = status === "working" ? stageOf(stage) : "";
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: `zv-badge zv-badge-${meta.tone}`, children: [
    meta.text,
    extra ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("em", { children: extra }) : null
  ] });
}
function HealthChip({ health, onRetry }) {
  if (!health) return null;
  const provider = health.transcription?.provider || "local";
  const cloud = provider !== "local";
  const label = health.transcription?.label || (cloud ? "\u4E91\u7AEF\u8F6C\u5199" : "\u672C\u5730 faster-whisper");
  const engineReady = health.transcription?.ready !== false;
  const detail = [
    `\u8F6C\u5199\u65B9\u5F0F\uFF1A${label}${engineReady ? "" : "\uFF08\u672A\u914D\u7F6E\uFF09"}`,
    ...cloud ? ["\u4E91\u7AEF Key \u53EA\u4FDD\u5B58\u5728\u672C\u673A\u63D2\u4EF6\u6570\u636E\u76EE\u5F55"] : [
      `ffmpeg: ${health.ffmpeg?.path ?? "\u672A\u627E\u5230"}${health.ffmpeg?.ok ? "" : "\uFF08\u4E0D\u53EF\u7528\uFF09"}`,
      `Python: ${health.python?.path ?? "\u672A\u627E\u5230"}${health.python?.ok ? "" : `\uFF08${health.python?.detail || "\u4E0D\u53EF\u7528"}\uFF09`}`,
      `\u8F6C\u5199\uFF1A${health.backend} \xB7 \u6A21\u578B ${health.model}${health.hasModel ? "" : "\uFF08\u672A\u7F13\u5B58\uFF0C\u9996\u6B21\u4F1A\u4E0B\u8F7D\uFF09"}`
    ],
    `token: ${health.token?.ok ? "\u5DF2\u914D\u7F6E" : "\u672A\u914D\u7F6E"}`,
    `\u6570\u636E\u76EE\u5F55\uFF1A${health.dataDir ?? ""}`,
    `\u7B14\u8BB0\u76EE\u5F55\uFF1A${health.notesDir ?? ""}`
  ].join("\n");
  if (health.ready) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "zv-health", title: detail, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-dot" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "zv-health-text", children: [
        "\u5C31\u7EEA \xB7 ",
        cloud ? label : `${health.backend} \xB7 ${health.model}`
      ] })
    ] });
  }
  const missing = [];
  if (cloud) {
    if (!engineReady) missing.push("\u4E91\u7AEF\u8F6C\u5199 Key");
  } else {
    if (!health.ffmpeg?.ok) missing.push("ffmpeg");
    if (!health.python?.ok) missing.push("Python/Whisper");
  }
  if (!health.token?.ok) missing.push("\u767B\u5F55 token");
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "zv-health zv-health-bad", title: detail, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-dot zv-dot-bad" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "zv-health-text", children: [
      "\u7F3A\u5C11 ",
      missing.join(" / ") || "\u4F9D\u8D56"
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-link-btn", onClick: onRetry, children: "\u91CD\u65B0\u68C0\u6D4B" })
  ] });
}
function EngineSettings({ onSaved }) {
  const [config, setConfig] = (0, import_react2.useState)(null);
  const [provider, setProvider] = (0, import_react2.useState)("local");
  const [draft, setDraft] = (0, import_react2.useState)({});
  const [loading, setLoading] = (0, import_react2.useState)(true);
  const [saving, setSaving] = (0, import_react2.useState)(false);
  const [error, setError] = (0, import_react2.useState)("");
  const [ok, setOk] = (0, import_react2.useState)("");
  const applyConfig = (data) => {
    setConfig(data);
    setProvider(data.active || "local");
    const nextDraft = {};
    for (const p of data.providers || []) {
      nextDraft[p.id] = {};
      for (const field of p.fields || []) nextDraft[p.id][field.key] = field.value ?? "";
    }
    setDraft(nextDraft);
  };
  const load = (0, import_react2.useCallback)(async () => {
    setLoading(true);
    try {
      const data = await getJson("/zcmu-vod/transcription-config");
      applyConfig(data);
      setError("");
    } catch (err) {
      setError(String(err?.message ?? err));
    } finally {
      setLoading(false);
    }
  }, []);
  (0, import_react2.useEffect)(() => {
    load();
  }, [load]);
  const active = config?.providers?.find((p) => p.id === provider) || null;
  const values = draft[provider] || {};
  const save = async () => {
    if (!active) return;
    setSaving(true);
    setError("");
    setOk("");
    try {
      const data = await getJson("/zcmu-vod/transcription-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider, values })
      });
      applyConfig(data);
      setOk("\u5DF2\u4FDD\u5B58");
      onSaved?.();
    } catch (err) {
      setError(String(err?.message ?? err));
    } finally {
      setSaving(false);
    }
  };
  if (loading && !config) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-card zv-engine-card", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-meta", children: "\u52A0\u8F7D\u8F6C\u5199\u65B9\u5F0F\u2026" }) });
  }
  if (!config) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-card zv-engine-card", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-pick-error", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
        "\u8BFB\u53D6\u8F6C\u5199\u914D\u7F6E\u5931\u8D25\uFF1A",
        error
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-link-btn", onClick: load, children: "\u91CD\u8BD5" })
    ] }) });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-pick-card zv-engine-card", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-head", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-title", children: "\u8F6C\u5199\u65B9\u5F0F" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-sub", children: "\u6CA1\u6709\u5B57\u5E55\u65F6\u7528\u54EA\u4E2A\u5F15\u64CE\u8F6C\u5199\u3002\u9009\u4E91\u7AEF\u5382\u5546\u540E\u4E0D\u9700\u8981\u672C\u673A Python/ffmpeg\uFF1BKey \u53EA\u4FDD\u5B58\u5728\u672C\u673A\u63D2\u4EF6\u6570\u636E\u76EE\u5F55\uFF0C\u4E0D\u5199\u8FDB\u7B14\u8BB0\u3002" })
    ] }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-pick-row", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "select",
        {
          className: "zv-input zv-select",
          value: provider,
          onChange: (event) => {
            setProvider(event.target.value);
            setOk("");
            setError("");
          },
          "aria-label": "\u9009\u62E9\u8F6C\u5199\u65B9\u5F0F",
          children: config.providers.map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("option", { value: p.id, children: [
            p.label,
            p.id === "local" ? "" : p.ready ? " \xB7 \u5DF2\u914D\u7F6E" : " \xB7 \u672A\u914D\u7F6E"
          ] }, p.id))
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-btn zv-btn-primary", onClick: save, disabled: saving || !active, children: saving ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u8BBE\u7F6E" }),
      ok ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-token-ok", children: ok }) : null,
      error ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-token-error", children: error }) : null
    ] }),
    active?.description ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-meta", children: active.description }) : null,
    active?.fields?.length ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-engine-fields", children: active.fields.map((field) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "zv-engine-field", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "zv-engine-label", children: [
        field.label,
        field.required ? " *" : "",
        field.secret && field.saved ? "\uFF08\u5DF2\u4FDD\u5B58\uFF09" : ""
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "input",
        {
          className: "zv-input",
          type: field.secret ? "password" : "text",
          autoComplete: "off",
          spellCheck: false,
          placeholder: field.secret && field.saved ? "\u5DF2\u4FDD\u5B58\uFF0C\u7559\u7A7A\u4FDD\u6301\u4E0D\u53D8" : field.placeholder || "",
          value: values[field.key] ?? "",
          onChange: (event) => setDraft((prev) => ({
            ...prev,
            [provider]: { ...prev[provider] || {}, [field.key]: event.target.value }
          }))
        }
      ),
      field.hint ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-engine-hint", children: field.hint }) : null
    ] }, field.key)) }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-meta", children: "\u672C\u5730\u5F15\u64CE\u9700\u8981\u672C\u673A\u7684 Python\uFF08faster-whisper\uFF09\u548C ffmpeg\uFF1B\u624B\u673A\u7AEF\u6CA1\u6709\u8FD9\u4E9B\u4F9D\u8D56\u65F6\u8BF7\u9009\u62E9\u4E0A\u9762\u7684\u4E91\u7AEF\u5382\u5546\u3002" }),
    provider !== "local" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-meta", children: "\u4E91\u7AEF\u8F6C\u5199\u4F1A\u628A\u672C\u8282\u8BFE\u7684\u5F55\u64AD URL \u63D0\u4EA4\u7ED9\u6240\u9009\u5382\u5546\u8FDB\u884C\u8BED\u97F3\u8BC6\u522B\uFF0C\u8BF7\u786E\u8BA4\u8BFE\u7A0B\u5185\u5BB9\u7684\u4F7F\u7528\u8BB8\u53EF\u3002" }) : null
  ] });
}
function TokenBox({ onSaved }) {
  const [value, setValue] = (0, import_react2.useState)("");
  const [saving, setSaving] = (0, import_react2.useState)(false);
  const [error, setError] = (0, import_react2.useState)("");
  const [ok, setOk] = (0, import_react2.useState)("");
  const submit = async (event) => {
    event.preventDefault();
    const token = value.trim();
    if (!token) {
      setError("\u8BF7\u5148\u7C98\u8D34 token");
      return;
    }
    setSaving(true);
    setError("");
    setOk("");
    try {
      const challenge = await getJson("/zcmu-vod/login-nonce");
      await getJson("/zcmu-vod/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, nonce: challenge.nonce })
      });
      setValue("");
      setOk("token \u5DF2\u4FDD\u5B58\u5E76\u6821\u9A8C\u901A\u8FC7");
      onSaved?.();
    } catch (err) {
      setError(String(err?.message ?? err));
    } finally {
      setSaving(false);
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", { className: "zv-token-form", onSubmit: submit, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "input",
      {
        className: "zv-input zv-token-input",
        type: "password",
        autoComplete: "off",
        placeholder: "\u7C98\u8D34\u767B\u5F55 token\uFF08\u5907\u7528\u65B9\u5F0F\uFF09",
        value,
        onChange: (event) => setValue(event.target.value)
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "submit", className: "zv-btn", disabled: saving, children: saving ? "\u6821\u9A8C\u4E2D\u2026" : "\u4FDD\u5B58 token" }),
    error ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-token-error", children: error }) : null,
    ok ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-token-ok", children: ok }) : null
  ] });
}
function ZcmuPanel({ startSummary, openSession }) {
  const [health, setHealth] = (0, import_react2.useState)(null);
  const [items, setItems] = (0, import_react2.useState)([]);
  const [loading, setLoading] = (0, import_react2.useState)(true);
  const [error, setError] = (0, import_react2.useState)("");
  const [query, setQuery] = (0, import_react2.useState)("");
  const [filter, setFilter] = (0, import_react2.useState)("all");
  const [genMode, setGenMode] = (0, import_react2.useState)("full");
  const [openFolders, setOpenFolders] = (0, import_react2.useState)(() => /* @__PURE__ */ new Set());
  const [expandedCards, setExpandedCards] = (0, import_react2.useState)(() => /* @__PURE__ */ new Set());
  const [exportModes, setExportModes] = (0, import_react2.useState)({});
  const [groupExporting, setGroupExporting] = (0, import_react2.useState)("");
  const [detailId, setDetailId] = (0, import_react2.useState)("");
  const [detail, setDetail] = (0, import_react2.useState)(null);
  const [detailLoading, setDetailLoading] = (0, import_react2.useState)(false);
  const [detailError, setDetailError] = (0, import_react2.useState)("");
  const [transcriptText, setTranscriptText] = (0, import_react2.useState)("");
  const [viewMode, setViewMode] = (0, import_react2.useState)("full");
  const [courses, setCourses] = (0, import_react2.useState)([]);
  const [courseId, setCourseId] = (0, import_react2.useState)("");
  const [courseError, setCourseError] = (0, import_react2.useState)("");
  const [tokenInvalid, setTokenInvalid] = (0, import_react2.useState)(false);
  const [loadingCourses, setLoadingCourses] = (0, import_react2.useState)(false);
  const [lessons, setLessons] = (0, import_react2.useState)([]);
  const [lessonId, setLessonId] = (0, import_react2.useState)("");
  const [lessonsError, setLessonsError] = (0, import_react2.useState)("");
  const [loadingLessons, setLoadingLessons] = (0, import_react2.useState)(false);
  const [lessonTick, setLessonTick] = (0, import_react2.useState)(0);
  const [batchIncludeDone, setBatchIncludeDone] = (0, import_react2.useState)(false);
  const [examPrompt, setExamPrompt] = (0, import_react2.useState)("");
  const [toast, setToast] = (0, import_react2.useState)("");
  const pollRef = (0, import_react2.useRef)(null);
  const toastTimer = (0, import_react2.useRef)(null);
  const showToast = (0, import_react2.useCallback)((message) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 6e3);
  }, []);
  const refreshLibrary = (0, import_react2.useCallback)(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    try {
      const data = await getJson("/zcmu-vod/library");
      setItems(Array.isArray(data.items) ? data.items : []);
      setError("");
    } catch (err) {
      if (!quiet) setError(String(err?.message ?? err));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);
  const loadCourses = (0, import_react2.useCallback)(async () => {
    setLoadingCourses(true);
    try {
      const data = await getJson("/zcmu-vod/courses");
      const list = Array.isArray(data.courses) ? data.courses : [];
      setCourses(list);
      setCourseError("");
      setTokenInvalid(false);
      setCourseId((prev) => list.some((c) => String(c.teclId) === prev) ? prev : list[0] ? String(list[0].teclId) : "");
    } catch (err) {
      const message = String(err?.message ?? err);
      setCourses([]);
      setCourseError(message);
      setTokenInvalid(/token|401|未配置|认证|授权|登录|失效|过期/i.test(message));
    } finally {
      setLoadingCourses(false);
    }
  }, []);
  const refreshHealth = (0, import_react2.useCallback)(async () => {
    try {
      const data = await getJson("/zcmu-vod/health");
      setHealth(data);
      if (data?.token?.ok) await loadCourses();
      else {
        setCourses([]);
        setCourseId("");
      }
    } catch {
      setHealth(null);
    }
  }, [loadCourses]);
  (0, import_react2.useEffect)(() => {
    refreshLibrary();
    refreshHealth();
    return () => {
      clearTimeout(toastTimer.current);
      clearInterval(pollRef.current);
    };
  }, [refreshLibrary, refreshHealth]);
  (0, import_react2.useEffect)(() => {
    setBatchIncludeDone(false);
  }, [courseId]);
  (0, import_react2.useEffect)(() => {
    if (!courseId) {
      setLessons([]);
      setLessonId("");
      return;
    }
    let active = true;
    setLoadingLessons(true);
    setLessonsError("");
    getJson(`/zcmu-vod/lessons?teclId=${encodeURIComponent(courseId)}`).then((data) => {
      if (!active) return;
      const list = Array.isArray(data.lessons) ? data.lessons : [];
      setLessons(list);
      setLessonId((prev) => list.some((l) => l.courseId === prev) ? prev : "");
    }).catch((err) => {
      if (!active) return;
      setLessons([]);
      setLessonsError(String(err?.message ?? err));
    }).finally(() => {
      if (active) setLoadingLessons(false);
    });
    return () => {
      active = false;
    };
  }, [courseId, lessonTick]);
  (0, import_react2.useEffect)(() => {
    clearInterval(pollRef.current);
    const busy = items.some((item) => item.status === "working");
    pollRef.current = setInterval(
      () => {
        if (document.visibilityState === "hidden") return;
        refreshLibrary({ quiet: true });
      },
      busy ? 4e3 : 2e4
    );
    return () => clearInterval(pollRef.current);
  }, [items, refreshLibrary]);
  const selectedLesson = (0, import_react2.useMemo)(() => lessons.find((l) => l.courseId === lessonId) || null, [lessons, lessonId]);
  const itemById = (0, import_react2.useMemo)(() => new Map(items.map((x) => [String(x.id), x])), [items]);
  const selectedCourse = (0, import_react2.useMemo)(
    () => courses.find((c) => String(c.teclId) === courseId) || null,
    [courses, courseId]
  );
  const courseSummaryCount = (0, import_react2.useMemo)(
    () => selectedCourse ? items.filter((x) => x.courseName === selectedCourse.name && (x.summary || x.conciseSummary)).length : 0,
    [selectedCourse, items]
  );
  const batchTargets = (0, import_react2.useMemo)(
    () => selectedCourse ? lessons.filter((l) => batchIncludeDone || !hasVersion(itemById.get(String(l.courseId)), genMode)) : [],
    [selectedCourse, lessons, batchIncludeDone, itemById, genMode]
  );
  const batchSkipped = Math.max(0, lessons.length - batchTargets.length);
  const filtered = (0, import_react2.useMemo)(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== "all" && item.status !== filter) return false;
      if (!q) return true;
      return [item.title, item.courseName, item.teacher, item.summary, item.conciseSummary].some((s) => String(s ?? "").toLowerCase().includes(q));
    });
  }, [items, query, filter]);
  const filteredByCourse = (0, import_react2.useMemo)(() => {
    const map = /* @__PURE__ */ new Map();
    for (const item of filtered) {
      const name = courseNameOf(item);
      let group = map.get(name);
      if (!group) {
        group = { key: name, name, items: [], latest: "" };
        map.set(name, group);
      }
      group.items.push(item);
    }
    const groups = Array.from(map.values());
    for (const group of groups) {
      group.items.sort(compareLessonItems);
      group.latest = group.items.reduce((latest, item) => {
        const text = String(item.beginText || "");
        return text > latest ? text : latest;
      }, "");
    }
    groups.sort((a, b) => {
      if (a.latest !== b.latest) return b.latest.localeCompare(a.latest);
      return a.name.localeCompare(b.name, "zh-Hans-CN");
    });
    return groups;
  }, [filtered]);
  const toggleFolder = (0, import_react2.useCallback)((key) => {
    setOpenFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const toggleCard = (0, import_react2.useCallback)((id) => {
    setExpandedCards((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const counts = (0, import_react2.useMemo)(
    () => ({
      all: items.length,
      summarized: items.filter((x) => x.status === "summarized").length,
      transcribed: items.filter((x) => x.status === "transcribed").length,
      failed: items.filter((x) => x.status === "failed").length,
      working: items.filter((x) => x.status === "working").length
    }),
    [items]
  );
  const versionRuleText = (mode, idText) => {
    if (mode === "brief") {
      return `\u53EA\u5199\u7CBE\u7B80\u7248\uFF08\u4E0D\u8981\u5199\u8BE6\u7EC6\u7248\uFF09\u3002\u7CBE\u7B80\u7248\u6309\u300C\u5206\u7EA7\u7CBE\u7B80\u7248\u300D\u683C\u5F0F\u5199\uFF1A\u9996\u884C\u6807\u9898\u7528 # \u300A\u8BFE\u7A0B\u540D\u300B\xB7 YYYY-MM-DD \u7B2CN\u8282 \u5206\u7EA7\u7CBE\u7B80\u7248\uFF1B\u5F00\u5934\u5199\u300C## \u5148\u8BB0\u8FD9\u4E00\u53E5\u300D\u4E00\u6BB5\u603B\u62EC\uFF1B\u6B63\u6587\u6309\u300C## \u2605\u2605\u2605 \u975E\u5E38\u91CD\u8981\uFF08\u8001\u5E08\u4EB2\u53E3\u660E\u786E\u8BF4\uFF09\u300D\u300C## \u2605\u2605 \u91CD\u70B9\u300D\u300C## \u2605 \u4E00\u822C\u300D\u300C## \u25CB \u4E86\u89E3\u300D\u5206\u7EA7\u6574\u7406\uFF0C\u6BCF\u6761\u9644\u4F9D\u636E\u65F6\u95F4\u70B9\uFF08\u8001\u5E08\u539F\u8BDD\u3001\u8BFE\u4EF6\u6216\u8F6C\u5199\uFF09\uFF1B\u4E25\u683C\u533A\u5206\u8001\u5E08\u4EB2\u53E3\u660E\u786E\u7684\u91CD\u70B9/\u8003\u8BD5\u63D0\u793A\u4E0E\u6309\u8BFE\u5802\u4EFD\u91CF\u6574\u7406\u7684\u63A8\u65AD\uFF0C\u4E0D\u8981\u628A\u63A8\u65AD\u5199\u6210\u201C\u5FC5\u8003\u201D\u3002\u5199\u5B8C\u540E\u8C03\u7528 zcmu_vod_save({ id: ${idText}, conciseSummary: "<\u7CBE\u7B80\u7248Markdown>", title: "<\u77ED\u6807\u9898>" }) \u4FDD\u5B58\u5230\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\uFF1B\u5982\u5DF2\u6709\u8BE6\u7EC6\u7248\u8BF7\u4FDD\u7559\uFF0C\u4E0D\u8981\u8986\u76D6\u3002`;
    }
    if (mode === "both") {
      return `\u540C\u4E00\u5802\u8BFE\u540C\u65F6\u751F\u6210\u8BE6\u7EC6\u7248\u548C\u7CBE\u7B80\u7248\u3002\u8BE6\u7EC6\u7248\u6309\u300C\u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0\u300D\u7ED3\u6784\u5199\u5B8C\u6574\u4E2D\u6587\u603B\u7ED3\uFF1A\u4E00\u53E5\u8BDD\u4E3B\u9898\u3001\u672C\u8282\u5B66\u4E60\u76EE\u6807\u3001\u6559\u5B66\u6D41\u7A0B\uFF08\u5E26 [mm:ss] \u65F6\u95F4\u70B9\uFF09\u3001\u6838\u5FC3\u77E5\u8BC6\u70B9\u3001\u8BFE\u4E0A\u4F8B\u9898\u4E0E\u7B54\u6848\u3001\u6613\u9519\u70B9\u3001\u8001\u5E08\u53CD\u590D\u5F3A\u8C03/\u8003\u8BD5\u63D0\u793A\u30013\u20136 \u9053\u81EA\u6D4B\u9898\u4E0E\u7B54\u6848\u3001\u6570\u636E\u6765\u6E90\u4E0E\u4E0D\u786E\u5B9A\u9879\u3002\u7CBE\u7B80\u7248\u6309\u300C\u5206\u7EA7\u7CBE\u7B80\u7248\u300D\u683C\u5F0F\u5199\uFF1A\u9996\u884C\u6807\u9898\u7528 # \u300A\u8BFE\u7A0B\u540D\u300B\xB7 YYYY-MM-DD \u7B2CN\u8282 \u5206\u7EA7\u7CBE\u7B80\u7248\uFF1B\u5F00\u5934\u5199\u300C## \u5148\u8BB0\u8FD9\u4E00\u53E5\u300D\uFF1B\u6B63\u6587\u6309\u300C## \u2605\u2605\u2605 \u975E\u5E38\u91CD\u8981\uFF08\u8001\u5E08\u4EB2\u53E3\u660E\u786E\u8BF4\uFF09\u300D\u300C## \u2605\u2605 \u91CD\u70B9\u300D\u300C## \u2605 \u4E00\u822C\u300D\u300C## \u25CB \u4E86\u89E3\u300D\u5206\u7EA7\uFF0C\u6BCF\u6761\u9644\u4F9D\u636E\u65F6\u95F4\u70B9\uFF0C\u4E25\u683C\u533A\u5206\u8001\u5E08\u539F\u8BDD\u4E0E\u63A8\u65AD\u3002\u5199\u5B8C\u540E\u8C03\u7528\u4E00\u6B21 zcmu_vod_save({ id: ${idText}, summary: "<\u8BE6\u7EC6\u7248Markdown>", conciseSummary: "<\u7CBE\u7B80\u7248Markdown>", takeaways: ["..."], title: "<\u77ED\u6807\u9898>" }) \u540C\u65F6\u4FDD\u5B58\u4E24\u7248\u5230\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u3002`;
    }
    return `\u6309\u300C\u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0\u300D\u7ED3\u6784\u5199\u8BE6\u7EC6\u7248\u4E2D\u6587\u603B\u7ED3\uFF1A\u4E00\u53E5\u8BDD\u4E3B\u9898\u3001\u672C\u8282\u5B66\u4E60\u76EE\u6807\u3001\u6559\u5B66\u6D41\u7A0B\uFF08\u5E26 [mm:ss] \u65F6\u95F4\u70B9\uFF09\u3001\u6838\u5FC3\u77E5\u8BC6\u70B9\u3001\u8BFE\u4E0A\u4F8B\u9898\u4E0E\u7B54\u6848\u3001\u6613\u9519\u70B9\u3001\u8001\u5E08\u53CD\u590D\u5F3A\u8C03/\u8003\u8BD5\u63D0\u793A\u30013\u20136 \u9053\u81EA\u6D4B\u9898\u4E0E\u7B54\u6848\u3001\u6570\u636E\u6765\u6E90\u4E0E\u4E0D\u786E\u5B9A\u9879\u3002\u5199\u5B8C\u540E\u8C03\u7528 zcmu_vod_save({ id: ${idText}, summary: "<\u8BE6\u7EC6\u7248Markdown>", takeaways: ["..."] }) \u4FDD\u5B58\u5230\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u3002`;
  };
  const buildPrompt = (record) => {
    const name = record.courseName || "\u4E91\u8BFE\u5802";
    const when = record.beginText || record.begin || "";
    const leti = record.letiNumber ?? record.leti ?? "";
    const id = record.id || record.courseId;
    return `\u8BF7\u7528 zcmu_vod \u63D2\u4EF6\u5DE5\u5177\u603B\u7ED3\u6D59\u6C5F\u4E2D\u533B\u836F\u5927\u5B66\u4E91\u8BFE\u5802\u70B9\u64AD\u7684\u8FD9\u5802\u8BFE\uFF1A${name} ${when} \u7B2C${leti}\u8282\uFF08courseId=${id}\uFF09\u3002\u5148\u8C03\u7528 zcmu_vod_prepare({ courseId: "${id}" }) \u83B7\u53D6/\u8F6C\u5199\u672C\u5802\u8BFE\u5185\u5BB9\u3002\u672C\u6B21\u751F\u6210\uFF1A${GEN_MODE_HINTS[genMode]}\u3002\u53EA\u5199\u672C\u5802\u8BFE\u5B9E\u9645\u51FA\u73B0\u7684\u5185\u5BB9\uFF0C\u4E0D\u8981\u6DF7\u5165\u5176\u4ED6\u8282\u6B21\u3002${versionRuleText(genMode, `"${id}"`)}\u6587\u4EF6\u547D\u540D\u3001md \u96C6\u4E2D\u5B58\u653E\u548C\u8BE6\u7EC6\u7248/\u7CBE\u7B80\u7248\u76EE\u5F55\u5F52\u6863\u7531\u63D2\u4EF6\u7EDF\u4E00\u5904\u7406\uFF0C\u4E0D\u8981\u81EA\u884C\u79FB\u52A8\u3001\u6539\u540D\u6216\u53E6\u5B58\u6587\u4EF6\u3002`;
  };
  const buildCoursePrompt = (course, targets) => {
    const name = course.name || "\u4E91\u8BFE\u5802";
    const lessonLines = targets.map((l) => `- ${l.begin || "\u65F6\u95F4\u672A\u77E5"}\uFF08\u7B2C${l.leti ?? "?"}\u8282\uFF09courseId=${l.courseId}`).join("\n");
    const scope = batchIncludeDone ? "\u5168\u90E8\u8282\u6B21\uFF08\u5305\u62EC\u5DF2\u6709\u5BF9\u5E94\u7248\u672C\u7B14\u8BB0\u7684\u8282\u6B21\uFF0C\u5DF2\u6709\u7248\u672C\u9700\u8981\u91CD\u65B0\u751F\u6210\u5E76\u8986\u76D6\u4FDD\u5B58\uFF09" : "\u4EC5\u5C1A\u672A\u751F\u6210\u6240\u9009\u7248\u672C\u7684\u8282\u6B21\uFF08\u6240\u9009\u7248\u672C\u5DF2\u9F50\u5168\u7684\u8DF3\u8FC7\uFF09";
    return `\u8BF7\u7528 zcmu_vod \u63D2\u4EF6\u5DE5\u5177\u4E3A\u6574\u95E8\u8BFE\u7A0B\u300A${name}\u300B\uFF08teclId=${course.teclId}\uFF09\u6279\u91CF\u751F\u6210\u590D\u4E60\u7B14\u8BB0\u3002
\u672C\u6B21\u751F\u6210\uFF1A${GEN_MODE_HINTS[genMode]}\u3002
\u8303\u56F4\uFF1A${scope}\uFF0C\u672C\u6B21\u5171 ${targets.length} \u8282\uFF1A
${lessonLines}

\u5904\u7406\u89C4\u5219\uFF1A
1. \u6309\u4E0A\u9762\u987A\u5E8F\u9010\u8282\u5904\u7406\uFF0C\u4E0D\u8981\u8DF3\u8FC7\u5217\u8868\u91CC\u7684\u8282\u6B21\uFF0C\u4E5F\u4E0D\u8981\u81EA\u884C\u589E\u5220\u8282\u6B21\u3002
2. \u5BF9\u6BCF\u4E00\u8282\u8C03\u7528 zcmu_vod_prepare({ courseId: "..." }) \u83B7\u53D6\u6750\u6599\uFF1B\u5982\u679C\u67D0\u4E00\u8282\u6CA1\u6709\u5F55\u64AD\u3001\u6CA1\u6709\u5B57\u5E55\u4E14\u8F6C\u5199\u65E0\u7ED3\u679C\uFF0C\u8BB0\u5F55\u5931\u8D25\u539F\u56E0\uFF0C\u7EE7\u7EED\u4E0B\u4E00\u8282\uFF0C\u4E0D\u8981\u4E2D\u65AD\u6574\u4E2A\u4EFB\u52A1\u3002
3. \u6BCF\u4E00\u8282\u90FD\u6309\u4EE5\u4E0B\u8981\u6C42\u5199\uFF1A${versionRuleText(genMode, '"..."')}\u53EA\u5199\u8FD9\u4E00\u8282\u7684\u5185\u5BB9\uFF0C\u4E0D\u8981\u628A\u4E0D\u540C\u8282\u6B21\u6DF7\u5728\u4E00\u8D77\u3002\u6587\u4EF6\u547D\u540D\u3001md \u96C6\u4E2D\u5B58\u653E\u548C\u8BE6\u7EC6\u7248/\u7CBE\u7B80\u7248\u76EE\u5F55\u5F52\u6863\u7531\u63D2\u4EF6\u7EDF\u4E00\u5904\u7406\uFF0C\u4E0D\u8981\u81EA\u884C\u79FB\u52A8\u3001\u6539\u540D\u6216\u53E6\u5B58\u6587\u4EF6\u3002
4. \u5168\u90E8\u5B8C\u6210\u540E\u6C47\u603B\uFF1A\u6210\u529F\u8282\u6B21\u3001\u5931\u8D25\u8282\u6B21\u53CA\u539F\u56E0\u3002`;
  };
  const buildExamPrompt = (course, requirements) => {
    const name = course.name || "\u4E91\u8BFE\u5802";
    const req = String(requirements || "").trim();
    const requirementText = req ? `\u8003\u8BD5\u8981\u6C42\uFF08\u7528\u6237\u81EA\u5DF1\u7C98\u8D34\uFF0C\u662F\u672C\u6B21\u547D\u9898\u7684\u552F\u4E00\u4F9D\u636E\uFF09\uFF1A
${req}` : "\u7528\u6237\u5C1A\u672A\u63D0\u4F9B\u8001\u5E08\u8981\u6C42\u3002\u8BF7\u5148\u5411\u7528\u6237\u8BE2\u95EE\u5E76\u786E\u8BA4\u9898\u578B\u3001\u9898\u91CF\u3001\u5404\u9898\u578B\u5206\u503C\u6216\u603B\u5206\u3001\u8003\u8BD5\u8303\u56F4\u3001\u65F6\u957F\u548C\u96BE\u5EA6\u7B49\uFF0C\u518D\u5F00\u59CB\u51FA\u5377\uFF1B\u4E0D\u8981\u81EA\u884C\u5957\u7528\u56FA\u5B9A\u9898\u578B\u6216\u5206\u503C\u3002";
    return `\u8BF7\u7528 zcmu_vod \u63D2\u4EF6\u7684\u8BFE\u5802\u603B\u7ED3\uFF0C\u4E3A\u300A${name}\u300B\u751F\u6210\u4E00\u5957\u671F\u672B\u8BD5\u5377\u3002
${requirementText}
\u9898\u6E90\uFF1A\u672C\u8BFE\u7A0B\u5DF2\u4FDD\u5B58\u7684\u8BFE\u5802\u603B\u7ED3\uFF0C\u4F4D\u4E8E\u8BFE\u5802\u603B\u7ED3\u76EE\u5F55\u4E0B\u7684\u300A${name}\u300B/md/ \u4E2D\uFF08notesDir \u53EF\u4ECE zcmu_vod_health \u83B7\u53D6\uFF09\uFF1B\u4F18\u5148\u8BFB\u53D6\u5168\u90E8\u300C\u8BE6\u7EC6\u7248.md\u300D\uFF0C\u5FC5\u8981\u65F6\u53C2\u8003\u300C\u7CBE\u7B80\u7248.md\u300D\u3002\u53EA\u4F7F\u7528\u8BFE\u5802\u603B\u7ED3\u91CC\u51FA\u73B0\u8FC7\u7684\u77E5\u8BC6\uFF0C\u4E0D\u8981\u8D85\u7EB2\u3002
\u547D\u9898\u539F\u5219\uFF1A\u5148\u5217\u547D\u9898\u53CC\u5411\u7EC6\u76EE\u8868\uFF08\u8282\u6B21\u6216\u7AE0\u8282\u2014\u9898\u578B\u2014\u5206\u503C\u2014\u96BE\u5EA6\uFF09\uFF0C\u518D\u6309\u7EC6\u76EE\u8868\u51FA\u9898\uFF1B\u8986\u76D6\u8BFE\u7A0B\u91CD\u70B9\uFF0C\u907F\u514D\u91CD\u590D\uFF1B\u9009\u62E9\u9898\u4E3A\u5355\u9879\u9009\u62E9\u4E14\u53EA\u6709\u4E00\u4E2A\u6700\u4F73\u7B54\u6848\uFF1B\u586B\u7A7A\u9898\u505A\u5230\u4E00\u7A7A\u4E00\u7B54\u3001\u7B54\u6848\u552F\u4E00\uFF1B\u540D\u8BCD\u89E3\u91CA\u7528\u89C4\u8303\u672F\u8BED\uFF1B\u7B80\u7B54\u9898\u6309\u91C7\u5206\u70B9\u7ED9\u5206\uFF1B\u75C5\u6848\u5206\u6790\u9898\u7ED9\u51FA\u4E3B\u8BC9\u3001\u67E5\u4F53\u3001\u8F85\u52A9\u68C0\u67E5\u7B49\u8D44\u6599\u5E76\u8BBE\u82E5\u5E72\u5C0F\u95EE\u3002
\u8F93\u51FA\uFF1A\u5148\u7ED9\u8BD5\u5377\u6B63\u6587\uFF0C\u518D\u7ED9\u53C2\u8003\u7B54\u6848\u4E0E\u8BC4\u5206\u6807\u51C6\uFF0C\u6700\u540E\u7ED9\u547D\u9898\u8BF4\u660E/\u53CC\u5411\u7EC6\u76EE\u8868\u3002\u4E25\u683C\u6309\u7528\u6237\u8981\u6C42\u7684\u9898\u578B\u3001\u9898\u91CF\u3001\u5206\u503C\u548C\u603B\u5206\u547D\u9898\uFF0C\u5E76\u5728\u5377\u9996\u6838\u5BF9\u603B\u5206\u3002
\u4FDD\u5B58\uFF1A\u628A\u8BD5\u5377\u6B63\u6587\u3001\u7B54\u6848\u548C\u547D\u9898\u8BF4\u660E\u6574\u7406\u4E3A Markdown \u4E0E Word \u5404\u4E00\u4EFD\uFF0C\u4FDD\u5B58\u5230 <notesDir>/<\u8BFE\u7A0B\u540D>/\u8BD5\u5377/\uFF0C\u6587\u4EF6\u540D\u4F7F\u7528\u300C<\u8BFE\u7A0B\u540D>-\u671F\u672B\u6A21\u62DF\u8BD5\u5377-YYYY-MM-DD.md/.docx\u300D\u3002\u5B8C\u6210\u540E\u544A\u8BC9\u6211\u6587\u4EF6\u8DEF\u5F84\u3001\u9898\u578B\u7ED3\u6784\u548C\u603B\u5206\u3002`;
  };
  const startExam = () => {
    if (!selectedCourse) return;
    const ok = startSummary(buildExamPrompt(selectedCourse, examPrompt));
    showToast(ok ? "\u5DF2\u5728\u65B0\u4F1A\u8BDD\u4E2D\u6253\u5F00\u8BD5\u5377\u751F\u6210\uFF0C\u6309\u56DE\u8F66\u5F00\u59CB\u3002" : "\u65E0\u6CD5\u6253\u5F00\u65B0\u4F1A\u8BDD\uFF0C\u8BF7\u5728\u5BF9\u8BDD\u91CC\u76F4\u63A5\u8BF4\u300C\u7528\u8BFE\u5802\u603B\u7ED3\u51FA\u4E00\u5957\u8BD5\u5377\u300D\u3002");
  };
  const startCourseBatch = () => {
    if (!selectedCourse) return;
    if (!lessons.length) {
      showToast("\u8FD9\u95E8\u8BFE\u8FD8\u6CA1\u6709\u53EF\u5904\u7406\u7684\u8282\u6B21\u3002");
      return;
    }
    if (!batchTargets.length) {
      showToast("\u6240\u9009\u7248\u672C\u90FD\u5DF2\u751F\u6210\u9F50\u5168\uFF1B\u52FE\u9009\u300C\u5DF2\u6709\u5BF9\u5E94\u7248\u672C\u7684\u8282\u6B21\u4E5F\u91CD\u65B0\u751F\u6210\u300D\u540E\u624D\u80FD\u6574\u95E8\u8BFE\u91CD\u505A\u3002");
      return;
    }
    const ok = startSummary(buildCoursePrompt(selectedCourse, batchTargets));
    showToast(
      ok ? `\u5DF2\u5728\u65B0\u4F1A\u8BDD\u4E2D\u6253\u5F00\u6574\u95E8\u8BFE\u6279\u91CF\u751F\u6210\uFF08${batchTargets.length} \u8282\uFF0C${GEN_MODES.find((m) => m.key === genMode)?.label || ""}\uFF09\uFF0C\u6309\u56DE\u8F66\u5F00\u59CB\u3002` : "\u65E0\u6CD5\u6253\u5F00\u65B0\u4F1A\u8BDD\uFF0C\u8BF7\u5728\u5BF9\u8BDD\u91CC\u76F4\u63A5\u8BF4\u300C\u751F\u6210\u6574\u95E8\u8BFE\u6240\u6709\u8282\u6B21\u7B14\u8BB0\u300D\u3002"
    );
  };
  const startLesson = () => {
    if (!selectedLesson) return;
    const ok = startSummary(buildPrompt(selectedLesson));
    showToast(ok ? "\u5DF2\u5728\u65B0\u4F1A\u8BDD\u4E2D\u6253\u5F00\uFF0C\u6309\u4E0B\u56DE\u8F66\u53D1\u9001\u5373\u53EF\u5F00\u59CB\u3002" : "\u65E0\u6CD5\u6253\u5F00\u65B0\u4F1A\u8BDD\uFF0C\u8BF7\u5728\u5BF9\u8BDD\u91CC\u76F4\u63A5\u8BF4\u300C\u603B\u7ED3\u8FD9\u5802\u8BFE\u300D\u3002");
  };
  const startRecord = (record) => {
    const ok = startSummary(buildPrompt(record));
    showToast(ok ? "\u5DF2\u5728\u65B0\u4F1A\u8BDD\u4E2D\u6253\u5F00\uFF0C\u6309\u4E0B\u56DE\u8F66\u53D1\u9001\u5373\u53EF\u5F00\u59CB\u3002" : "\u65E0\u6CD5\u6253\u5F00\u65B0\u4F1A\u8BDD\uFF0C\u8BF7\u5728\u5BF9\u8BDD\u91CC\u76F4\u63A5\u8BF4\u300C\u603B\u7ED3\u8FD9\u5802\u8BFE\u300D\u3002");
  };
  const beginBrowserLogin = () => {
    const prompt = `\u8BF7\u5E2E\u6211\u5B8C\u6210\u6D59\u6C5F\u4E2D\u533B\u836F\u5927\u5B66\u4E91\u8BFE\u5802\u7684\u767B\u5F55\uFF08\u4E0D\u8981\u8BA9\u6211\u590D\u5236\u7C98\u8D34 token\uFF09\uFF1A
1. \u7528\u4F60\u7684\u5185\u7F6E\u6D4F\u89C8\u5668\u6253\u5F00 https://live.zcmu.edu.cn/jy-mobile-resourcemanage-ui/#/liveList \uFF0C\u5E76\u63D0\u793A\u6211\u5728\u6D4F\u89C8\u5668\u7A97\u53E3\u91CC\u5B8C\u6210\u8D26\u53F7\u767B\u5F55\uFF08\u8D26\u53F7\u3001\u5BC6\u7801\u3001\u9A8C\u8BC1\u7801\u7531\u6211\u672C\u4EBA\u8F93\u5165\uFF09\u3002
2. \u7B49\u6211\u767B\u5F55\u6210\u529F\u3001\u9875\u9762\u8FDB\u5165\u70B9\u64AD\u5217\u8868\u540E\uFF0C\u5728\u90A3\u4E2A\u9875\u9762\u4E0A\u4E0B\u6587\uFF08\u4F8B\u5982 ego_js\uFF09\u6267\u884C\uFF1AJSON.parse(sessionStorage.getItem('jy-mobile-resourcemanage-ui_UserState')).token \uFF0C\u53D6\u51FA token\u3002
3. \u8C03\u7528\u5DE5\u5177 zcmu_vod_set_token({ token: "<\u53D6\u5230\u7684 token>" }) \u8BA9\u5B83\u6821\u9A8C\u5E76\u4FDD\u5B58 token\u3002\u8C03\u7528\u5DE5\u5177\u65F6\u4E0D\u8981\u628A token \u663E\u793A\u5728\u56DE\u590D\u91CC\uFF0C\u53EA\u544A\u8BC9\u6211\u6210\u529F\u6216\u5931\u8D25\u3002
4. \u4FDD\u5B58\u6210\u529F\u540E\u544A\u8BC9\u6211\u300C\u767B\u5F55\u5B8C\u6210\u300D\uFF0C\u5E76\u63D0\u9192\u6211\u56DE\u5230\u300C\u8BFE\u5802\u603B\u7ED3\u300D\u9762\u677F\u70B9\u300C\u6211\u5DF2\u767B\u5F55\uFF0C\u5237\u65B0\u72B6\u6001\u300D\u3002`;
    const ok = startSummary(prompt);
    showToast(ok ? "\u5DF2\u5728\u65B0\u4F1A\u8BDD\u4E2D\u6253\u5F00\u767B\u5F55\u6D41\u7A0B\uFF0C\u8BF7\u6309\u63D0\u793A\u5728\u6D4F\u89C8\u5668\u7A97\u53E3\u91CC\u767B\u5F55\u3002" : "\u65E0\u6CD5\u6253\u5F00\u65B0\u4F1A\u8BDD\uFF0C\u8BF7\u5728\u5BF9\u8BDD\u91CC\u76F4\u63A5\u8BF4\u300C\u767B\u5F55\u4E91\u8BFE\u5802\u300D\u3002");
  };
  const openDetail = (0, import_react2.useCallback)(async (id) => {
    setDetailId(id);
    setDetail(null);
    setTranscriptText("");
    setDetailError("");
    setViewMode("full");
    setDetailLoading(true);
    try {
      const data = await getJson(`/zcmu-vod/item?id=${encodeURIComponent(id)}`);
      const item = data.item ?? null;
      setDetail(item);
      setViewMode(item?.summary ? "full" : item?.conciseSummary ? "brief" : "full");
      setTranscriptText(data.transcript?.text ?? "");
    } catch (err) {
      setDetailError(String(err?.message ?? err));
    } finally {
      setDetailLoading(false);
    }
  }, []);
  const removeItem = async (item) => {
    if (!item) return;
    const ok = window.confirm(`\u5220\u9664\u300A${item.title || item.courseName}\u300B\u7684\u603B\u7ED3\u8BB0\u5F55\u548C\u8F6C\u5F55\u7A3F\uFF1F`);
    if (!ok) return;
    try {
      await getJson(`/zcmu-vod/item?id=${encodeURIComponent(item.id)}`, { method: "DELETE" });
      if (detailId === item.id) {
        setDetailId("");
        setDetail(null);
        setTranscriptText("");
      }
      await refreshLibrary({ quiet: true });
    } catch (err) {
      showToast(`\u5220\u9664\u5931\u8D25\uFF1A${String(err?.message ?? err)}`);
    }
  };
  const hasConcise = Boolean(detail?.conciseSummary);
  const showingBrief = viewMode === "brief" && hasConcise;
  const activeSummary = showingBrief ? detail.conciseSummary : detail?.summary || "";
  const copySummary = async () => {
    if (!activeSummary) return;
    const text = noteToPlainText(activeSummary);
    const label = showingBrief ? "\u5DF2\u590D\u5236\u7CBE\u7B80\u7248\u5168\u6587\uFF08\u7EAF\u6587\u672C\uFF09" : "\u5DF2\u590D\u5236\u5168\u6587\uFF08\u7EAF\u6587\u672C\uFF09";
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch {
      const ok = fallbackCopyText(text);
      showToast(ok ? label : "\u590D\u5236\u5931\u8D25\uFF0C\u8BF7\u624B\u52A8\u9009\u4E2D\u6587\u672C\u590D\u5236");
    }
  };
  const saveHtmlCopy = async (payload) => {
    try {
      const res = await fetch("/zcmu-vod/save-html", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) return "";
      const data = await res.json().catch(() => null);
      return data?.filePath ? String(data.filePath) : "";
    } catch {
      return "";
    }
  };
  const exportSummaryHtml = async () => {
    if (!activeSummary) return;
    try {
      const html = renderStandaloneHtml(activeSummary, detail);
      const name = exportFileName(detail, showingBrief ? "-\u7CBE\u7B80\u7248" : "");
      downloadTextFile(name, html, "text/html;charset=utf-8");
      const saved = await saveHtmlCopy({ id: detail.id, variant: showingBrief ? "brief" : "full", html });
      showToast(`\u5DF2\u5BFC\u51FA${showingBrief ? "\u7CBE\u7B80\u7248 " : ""}HTML\uFF1A${name}${saved ? "\uFF08\u5DF2\u5B58\u5165\u5BF9\u5E94\u7248\u672C\u6587\u4EF6\u5939\uFF09" : ""}`);
    } catch (error2) {
      showToast(`\u5BFC\u51FA\u5931\u8D25\uFF1A${String(error2?.message ?? error2)}`);
    }
  };
  const exportSummaryWord = async () => {
    if (!activeSummary) return;
    try {
      const variant = showingBrief ? "brief" : "full";
      const res = await fetch(
        `/zcmu-vod/export-docx?id=${encodeURIComponent(detail.id)}&variant=${variant}`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        let message = `HTTP ${res.status}`;
        try {
          const data = await res.json();
          if (data?.error) message = String(data.error);
        } catch {
        }
        throw new Error(message);
      }
      const name = exportFileName(detail, showingBrief ? "-\u7CBE\u7B80\u7248" : "").replace(/\.html$/i, ".docx");
      downloadBlobFile(name, await res.blob());
      showToast(`\u5DF2\u5BFC\u51FA${showingBrief ? "\u7CBE\u7B80\u7248 " : ""}Word\uFF1A${name}`);
    } catch (error2) {
      showToast(`\u5BFC\u51FA Word \u5931\u8D25\uFF1A${String(error2?.message ?? error2)}`);
    }
  };
  const exportCourseItems = (courseName) => items.filter((item) => courseNameOf(item) === courseName).sort(compareLessonItems);
  const prepareGroupExport = (courseName, mode) => {
    const label = mode === "brief" ? "\u7CBE\u7B80\u7248" : "\u8BE6\u7EC6\u7248";
    const all = exportCourseItems(courseName);
    const usable = all.filter((item) => String((mode === "brief" ? item.conciseSummary : item.summary) || "").trim());
    if (!all.length) {
      showToast(`\u300A${courseName}\u300B\u8FD8\u6CA1\u6709\u53EF\u5BFC\u51FA\u7684\u8BB0\u5F55\u3002`);
      return null;
    }
    if (!usable.length) {
      showToast(mode === "brief" ? `\u300A${courseName}\u300B\u8FD8\u6CA1\u6709\u4EFB\u4F55\u7CBE\u7B80\u7248\uFF0C\u65E0\u6CD5\u5BFC\u51FA\u7CBE\u7B80\u7248\u3002` : `\u300A${courseName}\u300B\u8FD8\u6CA1\u6709\u53EF\u5BFC\u51FA\u7684\u7B14\u8BB0\u3002`);
      return null;
    }
    const missing = all.length - usable.length;
    if (missing > 0) {
      const ok = window.confirm(
        `\u300A${courseName}\u300B\u5171 ${all.length} \u8282\uFF0C\u5176\u4E2D ${missing} \u8282\u6682\u65E0${label}\uFF1B\u5C06\u53EA\u5BFC\u51FA\u5DF2\u6709${label}\u7684 ${usable.length} \u8282\u3002\u7EE7\u7EED\u5BFC\u51FA\u5417\uFF1F`
      );
      if (!ok) return null;
    }
    return { all, usable, mode, label };
  };
  const exportGroupHtml = async (group) => {
    const mode = exportModes[group.key] || "full";
    const prepared = prepareGroupExport(group.name, mode);
    if (!prepared) return;
    try {
      const notes = prepared.usable.map((item) => ({
        ...item,
        summary: prepared.mode === "brief" ? item.conciseSummary : item.summary
      }));
      const html = renderGroupStandaloneHtml(notes, {
        courseName: group.name,
        versionLabel: prepared.label,
        exportedAt: (/* @__PURE__ */ new Date()).toLocaleString("zh-CN", { hour12: false })
      });
      const name = `${safeFileStem(group.name)}-\u6574\u7EC4-${prepared.label}.html`;
      downloadTextFile(name, html, "text/html;charset=utf-8");
      const saved = await saveHtmlCopy({ courseName: group.name, variant: prepared.mode, html });
      showToast(`\u5DF2\u5BFC\u51FA\u6574\u7EC4${prepared.label} HTML\uFF08${prepared.usable.length} \u8282\uFF09\uFF1A${name}${saved ? "\uFF08\u5DF2\u5B58\u5165\u5BF9\u5E94\u7248\u672C\u6587\u4EF6\u5939\uFF09" : ""}`);
    } catch (error2) {
      showToast(`\u5BFC\u51FA\u6574\u7EC4 HTML \u5931\u8D25\uFF1A${String(error2?.message ?? error2)}`);
    }
  };
  const exportGroupWord = async (group) => {
    const mode = exportModes[group.key] || "full";
    if (groupExporting) return;
    const prepared = prepareGroupExport(group.name, mode);
    if (!prepared) return;
    const busyKey = `${group.key}:word`;
    setGroupExporting(busyKey);
    try {
      const params = new URLSearchParams({
        ids: prepared.usable.map((item) => item.id).join(","),
        variant: mode
      });
      const res = await fetch(`/zcmu-vod/export-docx-group?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) {
        let message = `HTTP ${res.status}`;
        try {
          const data = await res.json();
          if (data?.error) message = String(data.error);
        } catch {
        }
        throw new Error(message);
      }
      const name = `${safeFileStem(group.name)}-\u6574\u7EC4-${prepared.label}.docx`;
      downloadBlobFile(name, await res.blob());
      showToast(`\u5DF2\u5BFC\u51FA\u6574\u7EC4${prepared.label} Word\uFF08${prepared.usable.length} \u8282\uFF09\uFF1A${name}`);
    } catch (error2) {
      showToast(`\u5BFC\u51FA\u6574\u7EC4 Word \u5931\u8D25\uFF1A${String(error2?.message ?? error2)}`);
    } finally {
      setGroupExporting("");
    }
  };
  const tokenSaved = () => {
    setTokenInvalid(false);
    setCourses([]);
    setCourseId("");
    setLessons([]);
    setLessonId("");
    refreshHealth();
    refreshLibrary({ quiet: true });
  };
  const needLogin = Boolean(tokenInvalid || health && health.token && !health.token.ok);
  if (detailId) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-root", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("style", { children: STYLES }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", { className: "zv-head zv-detail-head", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-back", onClick: () => {
          setDetailId("");
          setDetail(null);
          setTranscriptText("");
          setViewMode("full");
          refreshLibrary({ quiet: true });
        }, children: "\u2190 \u8FD4\u56DE" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-head-main", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", { className: "zv-title zv-detail-title", children: detail?.title || detail?.courseName || (detailLoading ? "\u52A0\u8F7D\u4E2D\u2026" : "(\u65E0\u6807\u9898)") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "zv-sub", children: [
            "\u6D59\u6C5F\u4E2D\u533B\u836F\u5927\u5B66\u4E91\u8BFE\u5802 \xB7 ",
            showingBrief ? "\u7CBE\u7B80\u7248" : "\u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0"
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-head-actions", children: [
          detail?.summary || hasConcise ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-mode-switch", role: "group", "aria-label": "\u7B14\u8BB0\u7248\u672C", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "button",
              {
                type: "button",
                className: `zv-mode-btn${showingBrief ? "" : " is-active"}`,
                "aria-pressed": !showingBrief,
                disabled: !detail?.summary,
                title: detail?.summary ? "\u8BE6\u7EC6\u7248\uFF1A\u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0" : "\u8FD9\u6761\u8BB0\u5F55\u8FD8\u6CA1\u6709\u8BE6\u7EC6\u7248",
                onClick: () => setViewMode("full"),
                children: "\u8BE6\u7EC6\u7248"
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "button",
              {
                type: "button",
                className: `zv-mode-btn${showingBrief ? " is-active" : ""}`,
                "aria-pressed": showingBrief,
                disabled: !hasConcise,
                title: hasConcise ? "\u7CBE\u7B80\u7248\uFF1A\u975E\u5E38\u91CD\u8981 / \u91CD\u70B9 / \u4E00\u822C / \u4E86\u89E3" : "\u8FD9\u6761\u8BB0\u5F55\u8FD8\u6CA1\u6709\u7CBE\u7B80\u7248",
                onClick: () => setViewMode("brief"),
                children: "\u7CBE\u7B80\u7248"
              }
            )
          ] }) : null,
          activeSummary ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "button",
            {
              type: "button",
              className: "zv-btn",
              title: "\u590D\u5236\u5F53\u524D\u7248\u672C\uFF08\u53BB\u6389 Markdown \u6807\u8BB0\u7684\u7EAF\u6587\u672C\uFF09",
              onClick: copySummary,
              children: "\u590D\u5236\u5168\u6587"
            }
          ) : null,
          activeSummary ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "button",
            {
              type: "button",
              className: "zv-btn zv-btn-primary",
              title: "\u4E0B\u8F7D\u5E26\u5206\u8282\u914D\u8272\u7684 HTML \u9875\u9762\uFF08\u6587\u5B57\u53EF\u9009\u4E2D\u590D\u5236\uFF09",
              onClick: exportSummaryHtml,
              children: "\u5BFC\u51FA HTML"
            }
          ) : null,
          activeSummary ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "button",
            {
              type: "button",
              className: "zv-btn",
              title: "\u4E0B\u8F7D A4 \u6392\u7248\u7684 Word \u6587\u6863\uFF08\u5F69\u8272\u5206\u8282\u5361\u7247\u3001\u9875\u811A\u9875\u7801\uFF09",
              onClick: exportSummaryWord,
              children: "\u5BFC\u51FA Word"
            }
          ) : null,
          detail?.sessionId ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "button",
            {
              type: "button",
              className: "zv-btn",
              onClick: () => {
                if (!openSession(detail.sessionId)) showToast("\u627E\u4E0D\u5230\u539F\u4F1A\u8BDD\uFF08\u53EF\u80FD\u5DF2\u88AB\u5220\u9664\uFF09");
              },
              children: "\u56DE\u5230\u4F1A\u8BDD"
            }
          ) : null,
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-btn zv-danger", onClick: () => detail && removeItem(detail), children: "\u5220\u9664" })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-detail", children: [
        detailError ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-error", children: [
          "\u8BFB\u53D6\u8BE6\u60C5\u5931\u8D25\uFF1A",
          detailError
        ] }) : null,
        detailLoading && !detail ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-empty", children: "\u52A0\u8F7D\u4E2D\u2026" }) : null,
        detail ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
          detail.status === "failed" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-error", children: [
            "\u4E0A\u6B21\u5931\u8D25\uFF1A",
            detail.error || "\u672A\u77E5\u9519\u8BEF"
          ] }) : null,
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-detail-body", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-detail-main", children: [
              activeSummary ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-summary", children: renderMarkdown(activeSummary) }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-empty zv-empty-inline", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-empty-title", children: detail.status === "working" ? "\u8FD9\u5802\u8BFE\u7684\u6750\u6599\u6B63\u5728\u51C6\u5907\u4E2D" : "\u8FD8\u6CA1\u6709\u603B\u7ED3" }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-empty-hint", children: detail.status === "transcribed" ? "\u6750\u6599\u5DF2\u7ECF\u5C31\u7EEA\uFF0C\u70B9\u51FB\u4E0B\u9762\u7684\u6309\u94AE\u8BA9 agent \u5199\u590D\u4E60\u7B14\u8BB0\u5E76\u4FDD\u5B58\u3002" : "\u70B9\u51FB\u4E0B\u9762\u7684\u6309\u94AE\u8BA9 agent \u51C6\u5907\u6750\u6599\u5E76\u5199\u590D\u4E60\u7B14\u8BB0\u3002" }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-btn zv-btn-primary", onClick: () => startRecord(detail), children: "\u751F\u6210\u8FD9\u5802\u8BFE\u7684\u590D\u4E60\u7B14\u8BB0" })
              ] }),
              !showingBrief && detail.takeaways?.length ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "zv-takeaways", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { className: "zv-h", children: "\u8981\u70B9" }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "zv-md-list", children: detail.takeaways.map((t, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: t }, i)) })
              ] }) : null
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("aside", { className: "zv-detail-side", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("dl", { className: "zv-kv", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "\u8BFE\u7A0B" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: detail.courseName || "\u2014" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "\u4E3B\u8BB2" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: detail.teacher || "\u2014" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "\u65F6\u95F4" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: detail.beginText || "\u2014" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "\u6559\u5BA4" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: detail.room || "\u2014" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "\u8282\u6B21" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("dd", { children: [
                "\u7B2C",
                detail.letiNumber || "\u2014",
                "\u8282"
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "\u6750\u6599" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("dd", { children: [
                detail.sourceText || "\u2014",
                " \xB7 ",
                formatCount(detail.chars),
                " \u5B57"
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "\u8BFE\u4EF6" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: detail.slidesCount ? `${detail.slidesCount} \u4E2A\u5207\u7247` : "\u2014" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "\u6587\u4EF6" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { className: "zv-mono", children: detail.filePath || "\u2014" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "id" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { className: "zv-mono", children: detail.id })
            ] }) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "zv-transcript", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("summary", { children: [
              "\u8F6C\u5F55\u7A3F\uFF08",
              detail.segments || 0,
              " \u6BB5 \xB7 ",
              formatCount(detail.chars),
              " \u5B57\uFF09"
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-transcript-body", children: transcriptText ? transcriptText.split("\n").map((line, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-seg", children: line }, i)) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-empty-hint", children: "\u6682\u65E0\u8F6C\u5F55\u7A3F" }) })
          ] })
        ] }) : null
      ] }),
      toast ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-toast", children: toast }) : null
    ] });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-root", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("style", { children: STYLES }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", { className: "zv-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-head-main", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", { className: "zv-title", children: "\u8BFE\u5802\u603B\u7ED3" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-sub", children: "\u6D59\u6C5F\u4E2D\u533B\u836F\u5927\u5B66\u4E91\u8BFE\u5802 \xB7 \u5355\u5802\u8BFE\u590D\u4E60\u7B14\u8BB0" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-head-actions", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "input",
          {
            className: "zv-input zv-search",
            placeholder: "\u641C\u7D22\u8BFE\u7A0B / \u6807\u9898 / \u6458\u8981",
            value: query,
            onChange: (event) => setQuery(event.target.value)
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "zv-btn",
            onClick: () => {
              refreshLibrary();
              refreshHealth();
            },
            children: "\u5237\u65B0"
          }
        )
      ] })
    ] }),
    health && needLogin ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-login-box", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-login-main", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-login-title", children: "\u9700\u8981\u767B\u5F55\u4E91\u8BFE\u5802" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-login-hint", children: "\u767B\u5F55\u6001\u5C1A\u672A\u914D\u7F6E\u6216\u5DF2\u8FC7\u671F\u3002\u70B9\u51FB\u300C\u5728\u6D4F\u89C8\u5668\u4E2D\u767B\u5F55\u300D\uFF0Cagent \u4F1A\u5728\u5185\u7F6E\u6D4F\u89C8\u5668\u6253\u5F00\u4E91\u8BFE\u5802\u767B\u5F55\u9875\uFF1B\u4F60\u53EA\u9700\u8981\u5728\u6D4F\u89C8\u5668\u7A97\u53E3\u91CC\u5B8C\u6210\u767B\u5F55\uFF0Ctoken \u4F1A\u81EA\u52A8\u4FDD\u5B58\u3002" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-login-actions", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-btn zv-btn-primary", onClick: beginBrowserLogin, children: "\u5728\u6D4F\u89C8\u5668\u4E2D\u767B\u5F55" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "zv-btn",
            onClick: () => {
              setTokenInvalid(false);
              refreshHealth();
              refreshLibrary({ quiet: true });
            },
            children: "\u6211\u5DF2\u767B\u5F55\uFF0C\u5237\u65B0\u72B6\u6001"
          }
        )
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "zv-token-details zv-token-fallback", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: "\u624B\u52A8\u7C98\u8D34 token\uFF08\u5907\u7528\uFF0C\u4E00\u822C\u4E0D\u9700\u8981\uFF09" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TokenBox, { onSaved: tokenSaved })
      ] })
    ] }) : health ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "zv-token-details", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: "\u4E91\u8BFE\u5802\uFF1A\u5DF2\u767B\u5F55\uFF08\u70B9\u5F00\u53EF\u91CD\u65B0\u767B\u5F55 / \u624B\u52A8 token\uFF09" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-login-actions zv-login-actions--inline", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-btn", onClick: beginBrowserLogin, children: "\u5728\u6D4F\u89C8\u5668\u4E2D\u91CD\u65B0\u767B\u5F55" }) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TokenBox, { onSaved: tokenSaved })
    ] }) : null,
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "zv-top", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-pick-card", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-head", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-title", children: "\u9009\u62E9\u8BFE\u7A0B\u4E0E\u8282\u6B21" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-sub", children: "\u9009\u8BFE\u7A0B \u2192 \u9009\u8282\u6B21 \u2192 \u751F\u6210\u5355\u8282\u7B14\u8BB0\uFF1B\u53EF\u53EA\u751F\u6210\u8BE6\u7EC6\u7248\u3001\u53EA\u751F\u6210\u7CBE\u7B80\u7248\uFF0C\u6216\u4E24\u7248\u90FD\u751F\u6210\uFF1B\u4E5F\u53EF\u4EE5\u4E00\u6B21\u751F\u6210\u6574\u95E8\u8BFE\u6240\u6709\u8282\u6B21\uFF08\u90FD\u4F1A\u65B0\u5F00\u4E00\u4E2A\u4F1A\u8BDD\uFF0C\u7531 agent \u51C6\u5907\u6750\u6599\u5E76\u5199\u603B\u7ED3\uFF09" })
        ] }) }),
        courseError && !needLogin ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-pick-error", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
            "\u8BFE\u7A0B\u52A0\u8F7D\u5931\u8D25\uFF1A",
            courseError
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-link-btn", onClick: loadCourses, children: "\u91CD\u8BD5" })
        ] }) : null,
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-pick-row", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
            "select",
            {
              className: "zv-input zv-select",
              value: courseId,
              onChange: (event) => setCourseId(event.target.value),
              disabled: !courses.length,
              "aria-label": "\u9009\u62E9\u8BFE\u7A0B",
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: loadingCourses ? "\u8BFE\u7A0B\u52A0\u8F7D\u4E2D\u2026" : "\u9009\u62E9\u8BFE\u7A0B" }),
                courses.map((c) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("option", { value: String(c.teclId), children: [
                  c.name,
                  c.teachers ? ` \xB7 ${c.teachers}` : ""
                ] }, c.teclId))
              ]
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
            "select",
            {
              className: "zv-input zv-select",
              value: lessonId,
              onChange: (event) => setLessonId(event.target.value),
              disabled: !lessons.length,
              "aria-label": "\u9009\u62E9\u8282\u6B21",
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: loadingLessons ? "\u8282\u6B21\u52A0\u8F7D\u4E2D\u2026" : "\u9009\u62E9\u8282\u6B21" }),
                lessons.map((l) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("option", { value: l.courseId, children: [
                  l.begin,
                  " \xB7 \u7B2C",
                  l.leti,
                  "\u8282 \xB7 ",
                  l.room,
                  l.hasPpt ? " \xB7 \u6709PPT\u5207\u7247" : ""
                ] }, l.courseId))
              ]
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-btn zv-btn-primary", onClick: startLesson, disabled: !selectedLesson, children: "\u751F\u6210\u8FD9\u5802\u8BFE\u7684\u590D\u4E60\u7B14\u8BB0" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-gen-row", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-gen-label", children: "\u751F\u6210\u7248\u672C" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-mode-switch", role: "group", "aria-label": "\u751F\u6210\u7248\u672C", children: GEN_MODES.map((mode) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "button",
            {
              type: "button",
              className: `zv-mode-btn${genMode === mode.key ? " is-active" : ""}`,
              "aria-pressed": genMode === mode.key,
              title: GEN_MODE_HINTS[mode.key],
              onClick: () => setGenMode(mode.key),
              children: mode.label
            },
            mode.key
          )) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-gen-hint", children: GEN_MODE_HINTS[genMode] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-batch-row", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "button",
            {
              type: "button",
              className: "zv-btn",
              onClick: startCourseBatch,
              disabled: !selectedCourse || !lessons.length || loadingLessons || !batchTargets.length,
              title: "\u4E3A\u5F53\u524D\u8BFE\u7A0B\u4E00\u6B21\u751F\u6210\u6240\u9009\u7248\u672C\u7684\u6240\u6709\u8282\u6B21\u7B14\u8BB0\uFF08\u9ED8\u8BA4\u8DF3\u8FC7\u5DF2\u6709\u5BF9\u5E94\u7248\u672C\u7684\u8282\u6B21\uFF1B\u65B0\u5F00\u4E00\u4E2A\u4F1A\u8BDD\uFF09",
              children: "\u751F\u6210\u6574\u95E8\u8BFE\u6240\u6709\u8282\u6B21"
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
            "label",
            {
              className: "zv-check",
              title: "\u4E0D\u52FE\u9009\uFF1A\u53EA\u5904\u7406\u8FD8\u6CA1\u6709\u6240\u9009\u7248\u672C\u7684\u8282\u6B21\uFF1B\u52FE\u9009\uFF1A\u5DF2\u6709\u5BF9\u5E94\u7248\u672C\u7684\u8282\u6B21\u4E5F\u91CD\u65B0\u751F\u6210\u5E76\u8986\u76D6\u4FDD\u5B58",
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  "input",
                  {
                    type: "checkbox",
                    checked: batchIncludeDone,
                    onChange: (event) => setBatchIncludeDone(event.target.checked),
                    disabled: !selectedCourse || !lessons.length
                  }
                ),
                "\u5DF2\u6709\u5BF9\u5E94\u7248\u672C\u7684\u8282\u6B21\u4E5F\u91CD\u65B0\u751F\u6210"
              ]
            }
          ),
          selectedCourse && lessons.length ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-batch-hint", children: batchTargets.length ? `\u5C06\u5904\u7406 ${batchTargets.length} \u8282${batchSkipped ? `\uFF0C\u8DF3\u8FC7\u5DF2\u5B8C\u6210 ${batchSkipped} \u8282` : ""}` : `\u5168\u90E8 ${lessons.length} \u8282\u90FD\u5DF2\u6709\u6240\u9009\u7248\u672C\uFF1B\u52FE\u9009\u300C\u5DF2\u6709\u5BF9\u5E94\u7248\u672C\u7684\u8282\u6B21\u4E5F\u91CD\u65B0\u751F\u6210\u300D\u540E\u53EF\u5168\u90E8\u91CD\u505A` }) : null
        ] }),
        lessonsError ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-pick-error", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
            "\u8282\u6B21\u52A0\u8F7D\u5931\u8D25\uFF1A",
            lessonsError
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-link-btn", onClick: () => setLessonTick((x) => x + 1), children: "\u91CD\u8BD5" })
        ] }) : null,
        selectedLesson ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-pick-meta", children: [
          selectedLesson.courseName,
          " \xB7 ",
          selectedLesson.begin,
          "\uFF08\u7B2C",
          selectedLesson.leti,
          "\u8282\uFF09\xB7 ",
          selectedLesson.room,
          hasVersion(itemById.get(String(selectedLesson.courseId)), genMode) ? ` \xB7 \u5DF2\u751F\u6210${GEN_MODES.find((m) => m.key === genMode)?.label || ""}` : ""
        ] }) : null
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(EngineSettings, { onSaved: refreshHealth })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("section", { className: "zv-top", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-pick-card", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-head", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-title", children: "\u751F\u6210\u8BD5\u5377" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-pick-sub", children: "\u7528\u5F53\u524D\u8BFE\u7A0B\u5DF2\u603B\u7ED3\u7684\u8BFE\u5802\u77E5\u8BC6\u51FA\u9898\u3002\u8001\u5E08\u7ED9\u7684\u9898\u578B\u3001\u9898\u91CF\u3001\u5206\u503C\u3001\u8303\u56F4\u7B49\u8981\u6C42\u53EF\u76F4\u63A5\u7C98\u8D34\u5230\u4E0B\u9762\uFF1B\u6BCF\u5957\u5377\u5B50\u6309\u4F60\u7C98\u8D34\u7684\u8981\u6C42\u6765\uFF0C\u4E0D\u9884\u8BBE\u56FA\u5B9A\u9898\u578B\u548C\u5206\u503C\u3002\u751F\u6210\u65F6\u4F1A\u53E6\u5F00\u4F1A\u8BDD\uFF0C\u7531 agent \u8BFB\u8BFE\u5802\u603B\u7ED3\u3001\u51FA\u9898\u5E76\u751F\u6210\u8BD5\u5377\u6587\u4EF6\u3002" })
      ] }) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "textarea",
        {
          className: "zv-exam-input",
          rows: 3,
          value: examPrompt,
          onChange: (event) => setExamPrompt(event.target.value),
          placeholder: "\u628A\u8001\u5E08\u8BF4\u7684\u8003\u8BD5\u8981\u6C42\u7C98\u8D34\u5230\u8FD9\u91CC\uFF0C\u4F8B\u5982\u9898\u578B\u3001\u9898\u91CF\u3001\u5206\u503C\u3001\u8003\u8BD5\u8303\u56F4\u2026\u2026\uFF08\u4E0D\u586B\u5219\u5148\u8BE2\u95EE\u4F60\uFF0C\u4E0D\u5957\u56FA\u5B9A\u6A21\u677F\uFF09",
          "aria-label": "\u8BD5\u5377\u8981\u6C42"
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-pick-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "zv-btn zv-btn-primary",
            onClick: startExam,
            disabled: !selectedCourse,
            children: "\u751F\u6210\u8BD5\u5377"
          }
        ),
        selectedCourse ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-exam-hint", children: courseSummaryCount > 0 ? `\u5F53\u524D\u8BFE\u7A0B\u5DF2\u6709 ${courseSummaryCount} \u8282\u8BFE\u5802\u603B\u7ED3\u53EF\u4F5C\u4E3A\u9898\u6E90` : "\u5F53\u524D\u8BFE\u7A0B\u8FD8\u6CA1\u6709\u8BFE\u5802\u603B\u7ED3\uFF0C\u5148\u5728\u4E0A\u65B9\u751F\u6210\u8BFE\u5802\u7B14\u8BB0" }) : null
      ] })
    ] }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-tabs", children: [
      FILTERS.map((tab) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
        "button",
        {
          type: "button",
          className: `zv-tab ${filter === tab.key ? "is-active" : ""}`,
          onClick: () => setFilter(tab.key),
          children: [
            tab.label,
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("em", { children: counts[tab.key] ?? 0 })
          ]
        },
        tab.key
      )),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(HealthChip, { health, onRetry: refreshHealth })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-list", children: [
      loading && items.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-empty", children: "\u52A0\u8F7D\u4E2D\u2026" }) : null,
      error ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-error", children: [
        "\u8BFB\u53D6\u8BB0\u5F55\u5931\u8D25\uFF1A",
        error,
        " ",
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-link-btn", onClick: () => refreshLibrary(), children: "\u91CD\u8BD5" })
      ] }) : null,
      !loading && items.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-empty", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-empty-title", children: "\u8FD8\u6CA1\u6709\u603B\u7ED3\u8FC7\u8BFE\u5802" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-empty-hint", children: "\u5728\u4E0A\u65B9\u9009\u4E00\u8282\u8BFE\uFF0C\u70B9\u51FB\u300C\u751F\u6210\u8FD9\u5802\u8BFE\u7684\u590D\u4E60\u7B14\u8BB0\u300D\u3002\u6BCF\u5802\u8BFE\u4F1A\u751F\u6210\u4E00\u4EFD\u7B14\u8BB0\u4FDD\u5B58\u5728\u8FD9\u91CC\uFF0C\u4E5F\u4F1A\u5199\u5230\u7B14\u8BB0\u76EE\u5F55\u3002" })
      ] }) : null,
      items.length > 0 && filtered.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-empty", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-empty-title", children: "\u6CA1\u6709\u5339\u914D\u7684\u8BB0\u5F55" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-empty-hint", children: "\u6362\u4E2A\u5173\u952E\u8BCD\uFF0C\u6216\u5207\u6362\u5230\u300C\u5168\u90E8\u300D\u3002" })
      ] }) : null,
      filteredByCourse.map((group) => {
        const open = openFolders.has(group.key);
        const done = group.items.filter((x) => x.status === "summarized").length;
        const allCourseItems = exportCourseItems(group.name);
        const fullCount = allCourseItems.filter((x) => String(x.summary || "").trim()).length;
        const briefCount = allCourseItems.filter((x) => String(x.conciseSummary || "").trim()).length;
        const exportMode = exportModes[group.key] || "full";
        const wordBusy = groupExporting === `${group.key}:word`;
        return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "zv-folder", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-folder-head", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
              "button",
              {
                type: "button",
                className: "zv-folder-toggle",
                onClick: () => toggleFolder(group.key),
                "aria-expanded": open,
                children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `zv-folder-chev ${open ? "is-open" : ""}`, "aria-hidden": "true", children: "\u25B8" }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-folder-icon", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                    "svg",
                    {
                      width: "18",
                      height: "18",
                      viewBox: "0 0 24 24",
                      fill: "none",
                      stroke: "currentColor",
                      strokeWidth: "1.8",
                      strokeLinecap: "round",
                      strokeLinejoin: "round",
                      children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" })
                    }
                  ) }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-folder-name", children: group.name }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "zv-folder-meta", children: [
                    group.items.length,
                    " \u8282",
                    group.items.length ? ` \xB7 \u5DF2\u603B\u7ED3 ${done}` : ""
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-folder-count", children: open ? "\u6536\u8D77" : "\u5C55\u5F00" })
                ]
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-folder-tools", onClick: (event) => event.stopPropagation(), children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                "select",
                {
                  className: "zv-input zv-folder-version",
                  value: exportMode,
                  onChange: (event) => setExportModes((prev) => ({ ...prev, [group.key]: event.target.value })),
                  "aria-label": `${group.name} \u6574\u7EC4\u5BFC\u51FA\u5185\u5BB9\u7248\u672C`,
                  title: "\u9009\u62E9\u6574\u7EC4\u5BFC\u51FA\u4F7F\u7528\u7684\u7248\u672C",
                  children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("option", { value: "full", children: [
                      "\u8BE6\u7EC6\u7248\uFF08",
                      fullCount,
                      " \u8282\uFF09"
                    ] }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("option", { value: "brief", disabled: !briefCount, children: [
                      "\u7CBE\u7B80\u7248\uFF08",
                      briefCount,
                      " \u8282",
                      fullCount === 0 && briefCount === 0 ? "\uFF0C\u6682\u65E0" : "",
                      "\uFF09"
                    ] })
                  ]
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "button",
                {
                  type: "button",
                  className: "zv-btn zv-folder-export",
                  onClick: () => exportGroupHtml(group),
                  title: "\u628A\u672C\u8BFE\u7A0B\u7684\u6240\u6709\u7B14\u8BB0\u5408\u5E76\u5BFC\u51FA\u4E3A\u4E00\u4E2A HTML \u9875\u9762",
                  children: "\u5BFC\u51FA HTML"
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "button",
                {
                  type: "button",
                  className: "zv-btn zv-folder-export",
                  onClick: () => exportGroupWord(group),
                  disabled: wordBusy,
                  title: "\u628A\u672C\u8BFE\u7A0B\u7684\u6240\u6709\u7B14\u8BB0\u5408\u5E76\u5BFC\u51FA\u4E3A\u4E00\u4E2A Word \u6587\u6863",
                  children: wordBusy ? "\u5BFC\u51FA\u4E2D\u2026" : "\u5BFC\u51FA Word"
                }
              )
            ] })
          ] }),
          open ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-folder-body", children: group.items.map((item) => {
            const ds = dateStamp(item.beginText);
            const preview = previewTextOf(item);
            const cardExpanded = expandedCards.has(item.id);
            return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("article", { className: "zv-card", onClick: () => openDetail(item.id), children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-cover zv-cover-date", "aria-hidden": "true", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "zv-cover-md", children: ds.md }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "zv-cover-leti", children: [
                  "\u7B2C",
                  Number(item.letiNumber) || "?",
                  "\u8282"
                ] })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-card-main", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-card-top", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { className: "zv-card-title", children: item.title || item.courseName || "(\u65E0\u6807\u9898)" }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StatusBadge, { status: item.status, stage: item.stage, statusText: item.statusText })
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-card-sub", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: item.courseName }),
                  item.teacher ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                    "\xB7 ",
                    item.teacher
                  ] }) : null,
                  item.room ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                    "\xB7 ",
                    item.room
                  ] }) : null,
                  item.beginText ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                    "\xB7 ",
                    item.beginText
                  ] }) : null
                ] }),
                preview ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-card-summary-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: `zv-card-summary ${cardExpanded ? "is-expanded" : ""}`, children: preview }),
                  preview.length > 42 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                    "button",
                    {
                      type: "button",
                      className: "zv-link-btn zv-card-expand",
                      "aria-expanded": cardExpanded,
                      onClick: (event) => {
                        event.stopPropagation();
                        toggleCard(item.id);
                      },
                      children: cardExpanded ? "\u6536\u8D77" : "\u5C55\u5F00"
                    }
                  ) : null
                ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "zv-card-summary zv-card-summary-empty", children: item.error || (item.status === "working" ? "\u6B63\u5728\u51C6\u5907\u6750\u6599\u2026" : item.status === "transcribed" ? "\u6750\u6599\u5DF2\u5C31\u7EEA\uFF0C\u7B49\u5F85\u5199\u603B\u7ED3" : "\u8FD8\u6CA1\u6709\u603B\u7ED3") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "zv-card-foot", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "zv-card-stat", children: [
                    item.sourceText || "\u2014",
                    " \xB7 ",
                    formatCount(item.chars),
                    " \u5B57 \xB7 \u66F4\u65B0 ",
                    formatWhen(item.updatedAt)
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "zv-card-actions", onClick: (event) => event.stopPropagation(), children: [
                    item.sessionId ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-link-btn", onClick: () => openSession(item.sessionId), children: "\u56DE\u5230\u4F1A\u8BDD" }) : null,
                    item.filePath ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "button",
                      {
                        type: "button",
                        className: "zv-link-btn",
                        title: item.filePath,
                        onClick: () => {
                          try {
                            navigator.clipboard?.writeText(item.filePath);
                            showToast("\u5DF2\u590D\u5236\u7B14\u8BB0\u8DEF\u5F84");
                          } catch {
                            showToast(item.filePath);
                          }
                        },
                        children: "\u590D\u5236\u8DEF\u5F84"
                      }
                    ) : null,
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "zv-link-btn zv-danger", onClick: () => removeItem(item), children: "\u5220\u9664" })
                  ] })
                ] })
              ] })
            ] }, item.id);
          }) }) : null
        ] }, group.key);
      })
    ] }),
    toast ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "zv-toast", children: toast }) : null
  ] });
}
function ZcmuIcon({ size = 18, active = false }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
    "span",
    {
      style: {
        color: active ? "var(--dsw-alias-brand-primary)" : "inherit",
        display: "inline-flex",
        alignItems: "center"
      },
      children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
        "svg",
        {
          width: size,
          height: size,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: "1.8",
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": "true",
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "3.5", y: "4.5", width: "17", height: "15", rx: "2" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M8 9h8M8 12.5h5M8 16h7" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M16.5 15.2l1.8 1.1-1.8 1.1z", fill: "currentColor", stroke: "none" })
          ]
        }
      )
    }
  );
}
var STYLES = `
.zv-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);
  color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55;position:relative}
.zv-head{flex:none;display:flex;align-items:center;gap:12px;
  padding:14px max(24px,calc((100% - 1040px)/2)) 8px}
.zv-head-main{min-width:0;flex:1;display:flex;align-items:baseline;gap:10px}
.zv-title{margin:0;font-size:16px;font-weight:600;letter-spacing:.2px}
.zv-detail-title{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.zv-sub{font-size:11.5px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.zv-head-actions{display:flex;align-items:center;gap:8px;flex:none}
.zv-input{height:30px;padding:0 10px;border-radius:var(--dsw-radius-sm);
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-primary);font-size:12.5px;outline:none;transition:border-color .15s}
.zv-input:focus{border-color:var(--dsw-alias-brand-primary)}
.zv-input::placeholder{color:var(--dsw-alias-label-caption)}
.zv-search{width:190px}
.zv-select{min-width:0;flex:1;height:34px;font-size:12.5px}
.zv-btn{height:30px;padding:0 12px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12.5px;
  cursor:pointer;transition:background .15s,color .15s,border-color .15s;white-space:nowrap}
.zv-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.zv-btn:disabled{opacity:.45;cursor:not-allowed}
.zv-btn-primary{background:var(--dsw-alias-brand-primary);border-color:transparent;
  color:var(--dsw-alias-bg-base);font-weight:500}
.zv-btn-primary:hover{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);opacity:.88}
.zv-btn.zv-btn-primary:disabled{opacity:1;background:var(--dsw-alias-bg-layer-1);
  border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-tertiary);cursor:not-allowed}
.zv-danger{color:var(--dsw-alias-state-error-primary)}
.zv-btn.zv-danger{border-color:var(--dsw-alias-border-l1)}
.zv-top{flex:none;padding:4px max(24px,calc((100% - 1040px)/2)) 10px}
.zv-pick-card{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);
  background:var(--dsw-alias-bg-layer-1);padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.zv-engine-card{margin-top:8px}
.zv-engine-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-top:2px}
.zv-engine-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.zv-engine-label{font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.zv-engine-hint{font-size:10.5px;color:var(--dsw-alias-label-caption);line-height:1.5}
.zv-pick-title{font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-primary)}
.zv-pick-sub{font-size:11.5px;color:var(--dsw-alias-label-tertiary);margin-top:2px}
.zv-pick-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.zv-pick-row .zv-select{flex:1 1 220px}
.zv-gen-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.zv-gen-label{font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.zv-gen-hint{font-size:11px;color:var(--dsw-alias-label-caption)}
.zv-batch-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px;padding-top:10px;border-top:1px dashed var(--dsw-alias-border-l1)}
.zv-check{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.zv-check input{width:15px;height:15px;margin:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.zv-check input:disabled{cursor:not-allowed;opacity:.5}
.zv-batch-hint{flex-basis:100%;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.zv-exam-input{width:100%;box-sizing:border-box;min-height:72px;resize:vertical;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;line-height:1.5}
.zv-exam-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.zv-exam-input::placeholder{color:var(--dsw-alias-label-caption)}
.zv-exam-hint{font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.zv-pick-meta{font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.zv-pick-error{font-size:11.5px;color:var(--dsw-alias-state-error-primary);display:flex;gap:8px;align-items:center}
.zv-token-box{margin:2px max(24px,calc((100% - 1040px)/2)) 8px;padding:10px 14px;border:1px solid var(--dsw-alias-border-l2);
  border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.zv-token-title{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.zv-token-hint{font-size:11.5px;color:var(--dsw-alias-label-tertiary);line-height:1.7;margin:3px 0 6px;word-break:break-all}
.zv-token-hint code{background:var(--dsw-alias-bg-base);padding:1px 4px;border-radius:4px;font-size:11px}
.zv-token-form{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.zv-token-input{flex:1 1 260px;min-width:0}
.zv-token-error{font-size:11.5px;color:var(--dsw-alias-state-error-primary)}
.zv-token-ok{font-size:11.5px;color:var(--dsw-alias-state-business-primary)}
.zv-token-details{flex:none;margin:0 max(24px,calc((100% - 1040px)/2)) 6px;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.zv-token-details summary{cursor:pointer;list-style:none;user-select:none}
.zv-token-details summary::-webkit-details-marker{display:none}
.zv-token-details summary:before{content:"\u25B8 ";color:var(--dsw-alias-label-caption)}
.zv-token-details[open] summary:before{content:"\u25BE "}
.zv-token-details .zv-token-form{margin-top:6px}
.zv-login-box{flex:none;margin:2px max(24px,calc((100% - 1040px)/2)) 8px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);
  border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;gap:8px}
.zv-login-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.zv-login-hint{font-size:11.5px;color:var(--dsw-alias-label-tertiary);line-height:1.7;margin-top:3px}
.zv-login-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.zv-login-actions--inline{margin-top:6px}
.zv-token-details.zv-token-fallback{margin:2px 0 0;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1)}
.zv-tabs{flex:none;display:flex;align-items:center;gap:2px;padding:0 max(24px,calc((100% - 1040px)/2));
  border-bottom:1px solid var(--dsw-alias-border-l1)}
.zv-tab{flex:none;height:32px;padding:0 10px;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);
  font-size:12.5px;cursor:pointer;border-bottom:2px solid transparent;display:inline-flex;align-items:center;gap:5px}
.zv-tab em{font-style:normal;font-size:11px;color:var(--dsw-alias-label-caption)}
.zv-tab:hover{color:var(--dsw-alias-label-primary)}
.zv-tab.is-active{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary)}
.zv-health{margin-left:auto;flex:0 1 auto;min-width:0;display:inline-flex;align-items:center;gap:6px;
  font-size:11px;color:var(--dsw-alias-label-caption);padding-left:14px;white-space:nowrap}
.zv-health-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.zv-health-bad{color:var(--dsw-alias-state-error-primary)}
.zv-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent)}
.zv-dot-bad{background:var(--dsw-alias-state-error-primary);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-error-primary) 18%,transparent)}
.zv-list{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:8px;
  padding:12px max(24px,calc((100% - 1040px)/2)) 24px}
.zv-folder{display:flex;flex-direction:column;gap:8px}
.zv-folder-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;width:100%;padding:8px 10px;
  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);
  background:var(--dsw-alias-bg-layer-1);transition:border-color .15s}
.zv-folder-toggle{flex:1 1 210px;min-width:0;display:flex;align-items:center;gap:9px;padding:2px 0;
  border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.zv-folder-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:6px}
.zv-folder-tools{flex:0 1 auto;display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:auto}
.zv-folder-version{height:28px;width:auto;min-width:116px;padding:0 6px;font-size:11.5px}
.zv-folder-export{height:28px;padding:0 9px;font-size:11.5px;flex:none}
.zv-folder-chev{flex:none;display:inline-block;font-size:11px;color:var(--dsw-alias-label-caption);transition:transform .15s}
.zv-folder-chev.is-open{transform:rotate(90deg)}
.zv-folder-icon{flex:none;display:inline-flex;color:var(--dsw-alias-label-secondary)}
.zv-folder-name{min-width:0;font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zv-folder-meta{flex:none;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.zv-folder-count{margin-left:auto;flex:none;font-size:11px;color:var(--dsw-alias-label-caption)}
.zv-folder-body{display:flex;flex-direction:column;gap:8px;margin-left:12px;padding-left:12px;
  border-left:2px solid var(--dsw-alias-border-l1)}
.zv-card{display:flex;gap:10px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);
  border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);cursor:pointer;
  transition:border-color .15s,background .15s}
.zv-card:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base)}
.zv-cover{flex:none;width:84px;min-height:54px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);
  border:1px dashed var(--dsw-alias-border-l1)}
.zv-cover-date{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px}
.zv-cover-md{font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.zv-cover-leti{font-size:11px;line-height:1.35;color:var(--dsw-alias-label-caption)}
.zv-card-main{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.zv-card-top{display:flex;align-items:flex-start;gap:8px}
.zv-card-title{margin:0;font-size:13.5px;font-weight:600;line-height:1.35;color:var(--dsw-alias-label-primary);
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;flex:1}
.zv-card-sub{font-size:11px;line-height:1.4;color:var(--dsw-alias-label-tertiary);display:flex;gap:5px;flex-wrap:wrap}
.zv-card-summary-row{display:flex;align-items:flex-start;gap:8px;min-width:0}
.zv-card-summary{margin:0;font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.4;
  display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.zv-card-summary-row .zv-card-summary{flex:1;min-width:0}
.zv-card-summary.is-expanded{display:block;overflow:visible}
.zv-card-expand{flex:none;font-size:11px;line-height:1.4;white-space:nowrap}
.zv-card-summary-empty{color:var(--dsw-alias-label-caption)}
.zv-card-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:0}
.zv-card-stat{font-size:11px;color:var(--dsw-alias-label-caption)}
.zv-card-actions{display:flex;gap:10px}
.zv-badge{flex:none;height:20px;padding:0 7px;border-radius:999px;font-size:11px;line-height:20px;
  border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);
  background:var(--dsw-alias-bg-base);white-space:nowrap}
.zv-badge em{font-style:normal;margin-left:4px;color:var(--dsw-alias-label-caption)}
.zv-badge-done{color:var(--dsw-alias-state-business-primary);border-color:currentColor}
.zv-badge-warn{color:var(--dsw-alias-label-secondary)}
.zv-badge-busy{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.zv-badge-error{color:var(--dsw-alias-state-error-primary);border-color:currentColor}
.zv-link-btn{padding:0;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font-size:11.5px;cursor:pointer}
.zv-link-btn:hover{opacity:.8}
.zv-link-btn.zv-danger{color:var(--dsw-alias-state-error-primary)}
.zv-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;
  padding:56px 24px;color:var(--dsw-alias-label-tertiary);text-align:center}
.zv-empty-inline{padding:32px 0;align-items:flex-start;text-align:left}
.zv-empty-title{font-size:13px;color:var(--dsw-alias-label-secondary)}
.zv-empty-hint{font-size:12px;line-height:1.7;max-width:560px}
.zv-error{color:var(--dsw-alias-state-error-primary);font-size:12px;padding:10px max(24px,calc((100% - 1040px)/2))}
.zv-back{height:28px;padding:0 8px 0 4px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;
  color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer;flex:none}
.zv-back:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.zv-detail-head{border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:10px}
.zv-detail{flex:1;min-height:0;overflow-y:auto;padding:14px max(24px,calc((100% - 1040px)/2)) 40px}
.zv-detail-body{display:flex;gap:20px;align-items:flex-start}
.zv-detail-main{flex:1;min-width:0}
.zv-detail-side{flex:none;width:208px}
.zv-kv{display:grid;grid-template-columns:44px 1fr;gap:4px 8px;margin:0;font-size:11.5px}
.zv-kv dt{color:var(--dsw-alias-label-caption)}
.zv-kv dd{margin:0;color:var(--dsw-alias-label-secondary);word-break:break-all}
.zv-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px}
.zv-summary{font-size:14px;line-height:1.8;color:var(--dsw-alias-label-primary);user-select:text}
.zv-note{display:flex;flex-direction:column;gap:14px}
.zv-detail-head .zv-sub{display:none}
.zv-head-actions{flex-wrap:wrap}
.zv-mode-switch{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);flex:none}
.zv-mode-btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:11.5px;font-weight:600;line-height:1;padding:5px 9px;border-radius:6px;cursor:pointer;white-space:nowrap}
.zv-mode-btn:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.zv-mode-btn.is-active{background:var(--dsw-alias-brand-primary);color:#fff}
.zv-mode-btn:disabled{opacity:.45;cursor:not-allowed}
.zv-note-cover{--zv-accent:var(--dsw-alias-brand-primary);position:relative;overflow:hidden;border-radius:16px;padding:20px 22px 16px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);background:linear-gradient(135deg,color-mix(in srgb,#2563eb 14%,var(--dsw-alias-bg-base)),color-mix(in srgb,#0f766e 8%,var(--dsw-alias-bg-base)) 62%,var(--dsw-alias-bg-base))}
.zv-note-cover::after{content:"";position:absolute;right:-48px;top:-64px;width:180px;height:180px;border-radius:50%;background:rgba(255,255,255,.07);pointer-events:none}
.zv-cover-kicker{position:relative;font-size:10.5px;font-weight:700;letter-spacing:.18em;color:var(--dsw-alias-brand-primary);text-transform:uppercase;opacity:.9}
.zv-cover-title{position:relative;margin:6px 0 8px;font-family:"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;font-size:20px;line-height:1.45;font-weight:700;color:var(--dsw-alias-label-primary);letter-spacing:.01em}
.zv-cover-meta{position:relative;font-size:12px;line-height:1.75;color:var(--dsw-alias-label-secondary)}
.zv-cover-meta .zv-quote{margin:0;padding:0;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.75;border-radius:0}
.zv-cover-meta .zv-p{margin:0 0 4px}
.zv-sec{position:relative;padding:16px 18px 14px;border:1px solid var(--dsw-alias-border-l1);border-left:4px solid var(--zv-accent);border-radius:12px;background:var(--dsw-alias-bg-layer-1);background:linear-gradient(135deg,color-mix(in srgb,var(--zv-accent) 8%,var(--dsw-alias-bg-base)),var(--dsw-alias-bg-base) 58%);scroll-margin-top:12px}
.zv-tone-red{--zv-accent:#b91c1c}
.zv-tone-blue{--zv-accent:#2563eb}
.zv-tone-sky{--zv-accent:#0369a1}
.zv-tone-indigo{--zv-accent:#5457c9}
.zv-tone-teal{--zv-accent:#0f766e}
.zv-tone-amber{--zv-accent:#b45309}
.zv-tone-rose{--zv-accent:#c2415d}
.zv-tone-violet{--zv-accent:#7c3aed}
.zv-tone-green{--zv-accent:#287a53}
.zv-tone-slate{--zv-accent:#64748b}
.zv-sec-head{display:flex;align-items:center;gap:10px;margin-bottom:8px}
.zv-sec-num{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:30px;height:24px;padding:0 7px;border-radius:7px;background:var(--zv-accent);color:#fff;font-size:10.5px;font-weight:700;letter-spacing:.06em;box-shadow:0 2px 6px color-mix(in srgb,var(--zv-accent) 30%,transparent);user-select:none}
.zv-sec-title{margin:0;font-size:15.5px;line-height:1.5;font-weight:700;color:var(--dsw-alias-label-primary);letter-spacing:.01em}
.zv-sec-body{font-size:13.5px;line-height:1.8}
.zv-sec-body>:last-child{margin-bottom:0}
.zv-p{margin:0 0 10px}
.zv-sec-body strong{font-weight:700;background:linear-gradient(transparent 64%,color-mix(in srgb,var(--zv-accent) 26%,transparent) 64%);padding:0 1px}
.zv-sec-body .zv-md-list>li::marker{color:var(--zv-accent)}
.zv-subhead{display:flex;align-items:center;gap:8px;margin:15px 0 7px;font-size:14px;font-weight:700;color:var(--dsw-alias-label-primary)}
.zv-subhead-2{font-size:13px;color:var(--dsw-alias-label-secondary);margin-top:11px}
.zv-subhead::before{content:"";flex:none;background:var(--zv-accent);transform:rotate(45deg);border-radius:2px}
.zv-subhead-1::before{width:7px;height:7px}
.zv-subhead-2::before{width:5px;height:5px}
.zv-h{margin:0 0 8px;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
.zv-md-list{margin:4px 0 10px;padding-left:20px}
.zv-md-list li{margin:3px 0}
.zv-md-list .zv-md-list{margin:3px 0 2px;padding-left:18px}
.zv-list-extra{margin:2px 0 6px;color:var(--dsw-alias-label-secondary)}
.zv-quote{margin:8px 0 11px;padding:8px 12px;border-left:3px solid var(--zv-accent,var(--dsw-alias-border-l2));border-radius:0 9px 9px 0;color:var(--dsw-alias-label-secondary);background:color-mix(in srgb,var(--zv-accent,#2563eb) 7%,var(--dsw-alias-bg-base));font-size:12.5px;line-height:1.8}
.zv-table-wrap{margin:9px 0 13px;overflow-x:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:10px}
.zv-table{width:100%;border-collapse:collapse;font-size:12.5px;line-height:1.65}
.zv-table th{text-align:left;padding:8px 11px;font-weight:600;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--zv-accent,#2563eb) 10%,var(--dsw-alias-bg-base));border-bottom:1px solid var(--dsw-alias-border-l1);white-space:nowrap}
.zv-table td{padding:7px 11px;color:var(--dsw-alias-label-secondary);border-bottom:1px solid var(--dsw-alias-border-l1);vertical-align:top}
.zv-table tr:last-child td{border-bottom:0}
.zv-table tbody tr:nth-child(even) td{background:color-mix(in srgb,var(--zv-accent,#2563eb) 3%,transparent)}
.zv-pre{margin:8px 0 12px;padding:10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);overflow-x:auto;font-size:12px}
.zv-code{padding:1px 4px;border-radius:4px;background:color-mix(in srgb,var(--zv-accent,#2563eb) 10%,var(--dsw-alias-bg-base));font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.zv-link{color:var(--dsw-alias-brand-primary);text-decoration:none}
.zv-link:hover{text-decoration:underline}
.zv-hr{border:0;border-top:1px solid var(--dsw-alias-border-l1);margin:14px 0}
.zv-takeaways{--zv-accent:#b45309;margin-top:16px;padding:14px 16px 12px;border:1px solid var(--dsw-alias-border-l1);border-left:4px solid var(--zv-accent);border-radius:12px;background:var(--dsw-alias-bg-layer-1);background:linear-gradient(135deg,color-mix(in srgb,var(--zv-accent) 8%,var(--dsw-alias-bg-base)),var(--dsw-alias-bg-base) 60%)}
.zv-transcript{margin-top:18px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px}
.zv-transcript summary{display:flex;align-items:center;gap:10px;cursor:pointer;font-size:12.5px;
  color:var(--dsw-alias-label-secondary);list-style:none}
.zv-transcript summary::-webkit-details-marker{display:none}
.zv-transcript summary:before{content:"\u25B8";color:var(--dsw-alias-label-caption);transition:transform .15s}
.zv-transcript[open] summary:before{transform:rotate(90deg)}
.zv-transcript-body{margin-top:10px;max-height:420px;overflow-y:auto;font-size:12px;
  display:flex;flex-direction:column;gap:4px}
.zv-seg{color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-word}
.zv-toast{position:absolute;left:50%;bottom:18px;transform:translateX(-50%);padding:7px 14px;border-radius:999px;
  background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-size:12px;opacity:.94;z-index:5;max-width:80%}
@media (max-width: 720px){
  .zv-head{padding:12px 14px 8px;flex-wrap:wrap}
  .zv-head-actions{width:100%}
  .zv-search{flex:1;width:auto}
  .zv-top,.zv-detail,.zv-list,.zv-token-box,.zv-token-details,.zv-login-box,.zv-error,.zv-tabs{padding-left:14px;padding-right:14px}
  .zv-token-box,.zv-token-details,.zv-login-box{margin-left:14px;margin-right:14px}
  .zv-detail-body{flex-direction:column}
  .zv-detail-side{width:100%}
  .zv-cover{width:64px}
  .zv-card-foot{flex-wrap:wrap}
}
`;

// src/client/index.jsx
var PANEL_ID = "zcmu-vod-summary";
var inject = ["slots"];
function apply(ctx) {
  let workspace;
  ctx.inject(["uiWorkspace"], (child) => {
    workspace = child.uiWorkspace;
    return () => {
      workspace = void 0;
    };
  });
  const openSession = (sessionId) => {
    if (!sessionId || !workspace || typeof workspace.openSession !== "function") return false;
    try {
      workspace.openSession(sessionId);
      return true;
    } catch (error) {
      ctx.logger?.error?.("zcmu-vod-summary: openSession failed: %o", error);
      return false;
    }
  };
  const startSummary = (prompt) => {
    const text = String(prompt ?? "").trim();
    if (!text) return false;
    if (!workspace || typeof workspace.startSession !== "function") return false;
    try {
      workspace.startSession(void 0, { prompt: text, clearPreviousDraft: true });
      return true;
    } catch (error) {
      ctx.logger?.error?.("zcmu-vod-summary: startSession failed: %o", error);
      return false;
    }
  };
  ctx.slots.inject(
    "sidebar.panellist",
    () => ctx.slots.register(
      {
        name: "sidebar.panellist",
        id: PANEL_ID,
        order: 18,
        label: "\u8BFE\u5802\u603B\u7ED3"
      },
      ZcmuIcon
    )
  );
  ctx.slots.inject(
    "main",
    () => ctx.slots.register(
      {
        name: "main",
        key: PANEL_ID,
        inject: () => ({ startSummary, openSession })
      },
      ZcmuPanel
    )
  );
}

		return module.exports;
	}
});


// 复习笔记的解析与导出（不依赖 React）：面板渲染和独立 HTML 导出共用同一套区块/配色规则。

const TONE_ORDER = ['blue', 'sky', 'indigo', 'teal', 'amber', 'rose', 'violet', 'green', 'slate']

export function toneForTitle(title, index = 0) {
  const text = String(title ?? '')
  const rules = [
    [/先记这一句/, 'blue'],
    [/非常重要/, 'red'],
    [/★★\s*重点|重点（老师反复讲解/, 'amber'],
    [/★\s*一般/, 'teal'],
    [/○\s*了解|了解（/, 'slate'],
    [/分级边界|边界说明/, 'slate'],
    [/一句话主题|主题|导读|概述/, 'blue'],
    [/学习目标|目标/, 'amber'],
    [/教学流程|时间轴|流程/, 'indigo'],
    [/核心知识|知识点|正文|课程|诊法|望诊/, 'teal'],
    [/案例|例题|问答|讨论/, 'amber'],
    [/易错|易混|注意|陷阱/, 'rose'],
    [/反复强调|考试|考核|提示|成绩/, 'violet'],
    [/自测|练习|习题|测验/, 'green'],
    [/数据来源|不确定|参考|说明/, 'slate'],
  ]
  for (const [pattern, tone] of rules) if (pattern.test(text)) return tone
  return TONE_ORDER[index % TONE_ORDER.length]
}

function splitTableRow(line) {
  let value = String(line ?? '').trim()
  if (value.startsWith('|')) value = value.slice(1)
  if (value.endsWith('|')) value = value.slice(0, -1)
  return value.split('|').map((cell) => cell.trim())
}

function isTableSeparator(line) {
  const value = String(line ?? '').trim()
  return value.includes('-') && /^\|?[\s:|-]+\|?$/.test(value)
}

function isListLine(line) {
  return /^\s*([-*+]|\d+[.)])\s+/.test(line)
}

function isBlockStart(line) {
  return (
    /^(#{1,6})\s+/.test(line) ||
    /^(-{3,}|\*{3,})\s*$/.test(line.trim()) ||
    /^>\s?/.test(line) ||
    /^\s*```/.test(line) ||
    line.trim().startsWith('|')
  )
}

function parseList(lines, start) {
  let root = null
  const stack = []
  let i = start
  while (i < lines.length) {
    const raw = lines[i]
    if (!raw.trim()) break
    const match = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(raw)
    if (!match) {
      const top = stack[stack.length - 1]
      const currentItem = top?.list.items[top.list.items.length - 1]
      if (currentItem && !isBlockStart(raw)) {
        currentItem.extra.push(raw.trim())
        i++
        continue
      }
      break
    }
    const indent = match[1].replace(/\t/g, '  ').length
    const ordered = /\d/.test(match[2])
    const text = match[3].trim()
    if (!root) {
      root = { ordered, items: [] }
      stack.push({ indent, list: root })
    } else {
      while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop()
      const top = stack[stack.length - 1]
      if (indent > top.indent) {
        const parentItem = top.list.items[top.list.items.length - 1]
        if (parentItem) {
          const child = { ordered, items: [] }
          parentItem.children.push(child)
          stack.push({ indent, list: child })
        }
      } else if (indent < top.indent) {
        stack.length = 0
        root = { ordered, items: [] }
        stack.push({ indent, list: root })
      }
    }
    const target = stack[stack.length - 1]?.list
    if (!target) break
    target.items.push({ text, children: [], extra: [] })
    i++
  }
  return { block: root ? { type: 'list', ordered: root.ordered, items: root.items } : null, next: i }
}

export function parseMarkdown(source) {
  const lines = String(source ?? '').replace(/\r/g, '').split('\n')
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const raw = lines[i]
    const line = raw.replace(/\s+$/, '')

    if (!line.trim()) {
      i++
      continue
    }

    if (/^\s*```/.test(line)) {
      const code = []
      i++
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      blocks.push({ type: 'code', text: code.join('\n') })
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() })
      i++
      continue
    }

    if (/^(-{3,}|\*{3,})\s*$/.test(line.trim())) {
      blocks.push({ type: 'hr' })
      i++
      continue
    }

    if (line.trim().startsWith('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitTableRow(lines[i]))
        i++
      }
      blocks.push({ type: 'table', header, rows })
      continue
    }

    if (/^>\s?/.test(line)) {
      const quoteLines = []
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, '').trimEnd())
        i++
      }
      blocks.push({ type: 'quote', lines: quoteLines })
      continue
    }

    if (isListLine(line)) {
      const parsed = parseList(lines, i)
      if (parsed.block) blocks.push(parsed.block)
      i = parsed.next
      continue
    }

    const paragraph = [line.trim()]
    i++
    while (i < lines.length) {
      const next = lines[i]
      if (
        !next.trim() ||
        /^\s*```/.test(next) ||
        /^(#{1,6})\s+/.test(next) ||
        /^(-{3,}|\*{3,})\s*$/.test(next.trim()) ||
        /^>\s?/.test(next) ||
        isListLine(next) ||
        next.trim().startsWith('|')
      ) {
        break
      }
      paragraph.push(next.trim())
      i++
    }
    blocks.push({ type: 'paragraph', text: paragraph.join(' ') })
  }
  return blocks
}

export function groupNote(blocks) {
  const cover = { title: '', blocks: [] }
  const sections = []
  let current = null
  for (const block of blocks) {
    if (block.type === 'heading' && block.level === 1 && !cover.title) {
      cover.title = block.text
      continue
    }
    if (block.type === 'heading' && block.level === 2) {
      current = { title: block.text, blocks: [] }
      sections.push(current)
      continue
    }
    if (current) current.blocks.push(block)
    else cover.blocks.push(block)
  }
  return { cover, sections }
}

// ---------------------------------------------------------------- HTML ---

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function inlineHtml(text) {
  const source = String(text ?? '')
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g
  let out = ''
  let last = 0
  let match
  while ((match = pattern.exec(source)) !== null) {
    out += escapeHtml(source.slice(last, match.index))
    const token = match[0]
    if (token.startsWith('**')) {
      out += `<strong>${escapeHtml(token.slice(2, -2))}</strong>`
    } else if (token.startsWith('`')) {
      out += `<code class="code-inline">${escapeHtml(token.slice(1, -1))}</code>`
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      const href = String(link?.[2] ?? '').trim()
      const safe = /^(https?:|mailto:)/i.test(href)
      if (safe) {
        out += `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer noopener">${escapeHtml(link?.[1] ?? href)}</a>`
      } else {
        out += escapeHtml(link?.[1] ?? token)
      }
    }
    last = match.index + token.length
  }
  out += escapeHtml(source.slice(last))
  return out
}

function renderListHtml(list) {
  const tag = list.ordered ? 'ol' : 'ul'
  const items = list.items
    .map((item) => {
      const extra = (item.extra ?? []).map((line) => `<p class="note-list-extra">${inlineHtml(line)}</p>`).join('')
      const children = (item.children ?? []).map((child) => renderListHtml(child)).join('')
      return `<li>${inlineHtml(item.text)}${extra}${children}</li>`
    })
    .join('')
  return `<${tag} class="note-list">${items}</${tag}>`
}

function renderBlockHtml(block) {
  if (block.type === 'paragraph') return `<p>${inlineHtml(block.text)}</p>`
  if (block.type === 'heading') {
    const tag = block.level <= 3 ? 'h4' : 'h5'
    return `<${tag} class="note-sub">${inlineHtml(block.text)}</${tag}>`
  }
  if (block.type === 'list') return renderListHtml(block)
  if (block.type === 'quote') {
    return `<blockquote class="note-quote">${block.lines.map((line) => inlineHtml(line)).join('<br>')}</blockquote>`
  }
  if (block.type === 'table') {
    const head = block.header.map((cell) => `<th>${inlineHtml(cell)}</th>`).join('')
    const rows = block.rows
      .map((row) => `<tr>${row.map((cell) => `<td>${inlineHtml(cell)}</td>`).join('')}</tr>`)
      .join('')
    return `<div class="note-table-wrap"><table class="note-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`
  }
  if (block.type === 'code') return `<pre class="note-pre"><code>${escapeHtml(block.text)}</code></pre>`
  if (block.type === 'hr') return '<hr class="note-hr">'
  return ''
}

function renderBlocksHtml(blocks) {
  return (blocks ?? []).map((block) => renderBlockHtml(block)).join('\n')
}

function renderSectionsHtml(sections) {
  return sections
    .map((section, index) => {
      const tone = toneForTitle(section.title, index)
      const number = String(index + 1).padStart(2, '0')
      return `<section class="note-sec tone-${tone}">
  <div class="note-sec-head"><span class="note-sec-num">${number}</span><h2 class="note-sec-title">${inlineHtml(section.title)}</h2></div>
  <div class="note-sec-body">
${renderBlocksHtml(section.blocks)}
  </div>
</section>`
    })
    .join('\n')
}

const TONE_CSS = `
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
`

const EXPORT_SCRIPT = `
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
    try{await navigator.clipboard.writeText(text);toast('已复制全文');}
    catch(e){var ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');toast('已复制全文');}catch(_){toast('复制失败，请手动选择文本');}ta.remove();}
  };
})();
</script>
`

export function renderStandaloneHtml(source, meta = {}) {
  const { cover, sections } = groupNote(parseMarkdown(source))
  const title = cover.title || meta.title || '复习笔记'
  const coverHtml =
    cover.title || cover.blocks.length
      ? `<header class="note-cover">
  <div class="note-kicker">课堂总结 · 复习笔记</div>
  ${cover.title ? `<h1 class="note-title">${inlineHtml(cover.title)}</h1>` : ''}
  ${cover.blocks.length ? `<div class="note-meta">${renderBlocksHtml(cover.blocks)}</div>` : ''}
</header>`
      : ''

  const sectionsHtml = renderSectionsHtml(sections)

  const footParts = [meta.courseName, meta.beginText ? `${meta.beginText} 第${meta.letiNumber ?? ''}节` : '', meta.teacher ? `主讲 ${meta.teacher}` : '', meta.id ? `记录 id ${meta.id}` : ''].filter(Boolean)
  const footer = `<footer class="note-foot">${escapeHtml(footParts.join(' · '))}${footParts.length ? ' · ' : ''}由「课堂总结」生成</footer>`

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
  <button type="button" onclick="copyNote()">复制全文</button>
  <button type="button" onclick="window.print()">打印 / 存为 PDF</button>
</div>
<div id="note-toast" class="note-toast" role="status" aria-live="polite"></div>
${EXPORT_SCRIPT}
</body>
</html>
`
}

export function renderGroupStandaloneHtml(notes, meta = {}) {
  const list = (Array.isArray(notes) ? notes : [])
    .filter((note) => String(note?.summary ?? '').trim())
    .map((note, index) => {
      const grouped = groupNote(parseMarkdown(note.summary))
      const title = grouped.cover.title || note.title || `第 ${index + 1} 讲`
      return { note, cover: grouped.cover, sections: grouped.sections, title }
    })
  const versionLabel = String(meta.versionLabel || '详细版')
  const courseName = String(meta.courseName || '课程合集')

  const tocHtml = list
    .map((entry, index) => {
      const sub = [
        entry.note.beginText,
        Number(entry.note.letiNumber) ? `第${entry.note.letiNumber}节` : '',
        entry.note.teacher ? `主讲 ${entry.note.teacher}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
      return `<li><a href="#lesson-${index + 1}"><span class="group-toc-no">${String(index + 1).padStart(2, '0')}</span><span class="group-toc-text"><strong>${inlineHtml(entry.title)}</strong>${sub ? `<em>${escapeHtml(sub)}</em>` : ''}</span></a></li>`
    })
    .join('\n')

  const lessonsHtml = list
    .map((entry, index) => {
      const metaBits = [
        entry.note.beginText,
        Number(entry.note.letiNumber) ? `第${entry.note.letiNumber}节` : '',
        entry.note.teacher ? `主讲 ${entry.note.teacher}` : '',
        entry.note.room ? `教室 ${entry.note.room}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
      const sourceHtml = entry.cover.blocks.length
        ? `<div class="group-lesson-source">${renderBlocksHtml(entry.cover.blocks)}</div>`
        : ''
      return `<section class="group-lesson" id="lesson-${index + 1}">
  <header class="group-lesson-head">
    <div class="group-lesson-kicker">第 ${index + 1} 讲</div>
    <h2 class="group-lesson-title">${inlineHtml(entry.title)}</h2>
    ${metaBits ? `<div class="group-lesson-meta">${escapeHtml(metaBits)}</div>` : ''}
    ${sourceHtml}
  </header>
  <div class="note">
${renderSectionsHtml(entry.sections)}
  </div>
</section>`
    })
    .join('\n')

  const coverHtml = `<header class="note-cover group-cover">
  <div class="note-kicker">课堂总结 · 课程合集 · ${escapeHtml(versionLabel)}</div>
  <h1 class="note-title">${escapeHtml(courseName)}</h1>
  <div class="note-meta">
    <p>共 ${list.length} 节 · ${escapeHtml(versionLabel)}</p>
    ${meta.exportedAt ? `<p>导出时间：${escapeHtml(meta.exportedAt)}</p>` : ''}
  </div>
</header>`

  const footer = `<footer class="note-foot">${escapeHtml(courseName)} · ${escapeHtml(versionLabel)} · 共 ${list.length} 节 · 由「课堂总结」生成</footer>`

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(courseName)} · 整组${escapeHtml(versionLabel)}</title>
<style>${TONE_CSS}</style>
</head>
<body>
<div class="page">
<article id="note" class="note group-note">
${coverHtml}
<nav class="group-toc" aria-label="课程目录">
  <h2 class="group-toc-title">课程目录</h2>
  <ol class="group-toc-list">
${tocHtml}
  </ol>
</nav>
${lessonsHtml}
</article>
${footer}
</div>
<div class="note-toolbar">
  <button type="button" onclick="copyNote()">复制全文</button>
  <button type="button" onclick="window.print()">打印 / 存为 PDF</button>
</div>
<div id="note-toast" class="note-toast" role="status" aria-live="polite"></div>
${EXPORT_SCRIPT}
</body>
</html>
`
}

// ----------------------------------------------------------- plain text ---

function inlinePlain(text) {
  return String(text ?? '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
}

function listPlain(list, depth = 0) {
  const lines = []
  list.items.forEach((item, index) => {
    const pad = '  '.repeat(depth)
    const marker = list.ordered ? `${index + 1}. ` : '• '
    lines.push(pad + marker + inlinePlain(item.text))
    for (const extra of item.extra ?? []) lines.push(pad + '  ' + inlinePlain(extra))
    for (const child of item.children ?? []) lines.push(...listPlain(child, depth + 1))
  })
  return lines
}

function blockPlain(block) {
  if (block.type === 'paragraph') return inlinePlain(block.text)
  if (block.type === 'heading') return inlinePlain(block.text)
  if (block.type === 'quote') return block.lines.map((line) => inlinePlain(line)).join('\n')
  if (block.type === 'list') return listPlain(block).join('\n')
  if (block.type === 'table') {
    return [block.header.join(' | '), ...block.rows.map((row) => row.join(' | '))].join('\n')
  }
  if (block.type === 'code') return block.text
  if (block.type === 'hr') return '────────'
  return ''
}

export function noteToPlainText(source) {
  const { cover, sections } = groupNote(parseMarkdown(source))
  const out = []
  if (cover.title) out.push(inlinePlain(cover.title))
  if (cover.blocks.length) out.push(cover.blocks.map(blockPlain).filter(Boolean).join('\n'))
  sections.forEach((section) => {
    out.push('')
    out.push(`【${inlinePlain(section.title)}】`)
    out.push(section.blocks.map(blockPlain).filter(Boolean).join('\n'))
  })
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

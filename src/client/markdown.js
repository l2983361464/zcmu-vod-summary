// Markdown → React 渲染：解析交给 note.js，这里负责把区块画成分节卡片。
import { createElement as h } from 'react'
import { parseMarkdown, groupNote, toneForTitle } from './note.js'

function inline(text, keyPrefix) {
  const nodes = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g
  let last = 0
  let index = 0
  let match
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index))
    const token = match[0]
    const key = `${keyPrefix}-i${index++}`
    if (token.startsWith('**')) {
      nodes.push(h('strong', { key }, token.slice(2, -2)))
    } else if (token.startsWith('`')) {
      nodes.push(h('code', { key, className: 'zv-code' }, token.slice(1, -1)))
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      nodes.push(
        h(
          'a',
          { key, href: link?.[2] ?? '#', target: '_blank', rel: 'noreferrer noopener', className: 'zv-link' },
          link?.[1] ?? token,
        ),
      )
    }
    last = match.index + token.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes.length > 0 ? nodes : [text]
}

function renderList(list, keyPrefix) {
  const Tag = list.ordered ? 'ol' : 'ul'
  return h(
    Tag,
    { key: keyPrefix, className: 'zv-md-list' },
    list.items.map((item, i) => {
      const key = `${keyPrefix}-li${i}`
      const children = [inline(item.text, `${key}-t`)]
      ;(item.extra ?? []).forEach((line, j) =>
        children.push(h('p', { key: `${key}-e${j}`, className: 'zv-list-extra' }, inline(line, `${key}-e${j}`))),
      )
      ;(item.children ?? []).forEach((child, j) => children.push(renderList(child, `${key}-c${j}`)))
      return h('li', { key }, children)
    }),
  )
}

function renderBlock(block, keyPrefix) {
  if (block.type === 'paragraph') {
    return h('p', { key: keyPrefix, className: 'zv-p' }, inline(block.text, keyPrefix))
  }
  if (block.type === 'heading') {
    const level = block.level <= 3 ? 4 : 5
    return h(
      `h${level}`,
      { key: keyPrefix, className: `zv-subhead ${block.level <= 3 ? 'zv-subhead-1' : 'zv-subhead-2'}` },
      inline(block.text, keyPrefix),
    )
  }
  if (block.type === 'list') return renderList(block, keyPrefix)
  if (block.type === 'quote') {
    const children = []
    block.lines.forEach((line, i) => {
      if (i > 0) children.push(h('br', { key: `${keyPrefix}-br${i}` }))
      children.push(...inline(line, `${keyPrefix}-l${i}`))
    })
    return h('blockquote', { key: keyPrefix, className: 'zv-quote' }, children)
  }
  if (block.type === 'table') {
    return h(
      'div',
      { key: keyPrefix, className: 'zv-table-wrap' },
      h(
        'table',
        { className: 'zv-table' },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            block.header.map((cell, i) => h('th', { key: `h${i}` }, inline(cell, `${keyPrefix}-th${i}`))),
          ),
        ),
        h(
          'tbody',
          null,
          block.rows.map((row, r) =>
            h(
              'tr',
              { key: `r${r}` },
              row.map((cell, i) => h('td', { key: `c${i}` }, inline(cell, `${keyPrefix}-r${r}c${i}`))),
            ),
          ),
        ),
      ),
    )
  }
  if (block.type === 'code') return h('pre', { key: keyPrefix, className: 'zv-pre' }, block.text)
  if (block.type === 'hr') return h('hr', { key: keyPrefix, className: 'zv-hr' })
  return null
}

export function renderMarkdown(source) {
  const { cover, sections } = groupNote(parseMarkdown(source))
  const children = []
  if (cover.title || cover.blocks.length) {
    const coverChildren = [h('div', { key: 'kicker', className: 'zv-cover-kicker' }, '课堂总结 · 复习笔记')]
    if (cover.title) {
      coverChildren.push(h('h2', { key: 'title', className: 'zv-cover-title' }, inline(cover.title, 'cover-title')))
    }
    if (cover.blocks.length) {
      coverChildren.push(
        h(
          'div',
          { key: 'meta', className: 'zv-cover-meta' },
          cover.blocks.map((block, i) => renderBlock(block, `cover-${i}`)),
        ),
      )
    }
    children.push(h('header', { key: 'cover', className: 'zv-note-cover' }, coverChildren))
  }
  if (sections.length) {
    sections.forEach((section, i) => {
      const tone = toneForTitle(section.title, i)
      children.push(
        h(
          'section',
          { key: `sec-${i}`, className: `zv-sec zv-tone-${tone}` },
          h(
            'div',
            { className: 'zv-sec-head' },
            h('span', { className: 'zv-sec-num', 'aria-hidden': 'true' }, String(i + 1).padStart(2, '0')),
            h('h3', { className: 'zv-sec-title' }, inline(section.title, `sec-${i}-title`)),
          ),
          h(
            'div',
            { className: 'zv-sec-body' },
            section.blocks.map((block, j) => renderBlock(block, `sec-${i}-b${j}`)),
          ),
        ),
      )
    })
  } else if (!cover.title && cover.blocks.length) {
    children.push(
      h(
        'section',
        { key: 'plain', className: 'zv-sec zv-tone-slate' },
        h(
          'div',
          { className: 'zv-sec-body' },
          cover.blocks.map((block, i) => renderBlock(block, `plain-${i}`)),
        ),
      ),
    )
  }
  return h('div', { className: 'zv-note' }, children)
}

// Converts the WordPress export (parse_blocks trees) into a content graph: one JSON doc per entry, every block a typed node with a readable stable ID, inline text as spans + marks instead of HTML.
// Usage: node convert.mjs <wp-content.json> <out-dir>
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../payload/package.json', import.meta.url))
const { JSDOM } = require('jsdom')

const [, , input, outDir] = process.argv
const items = JSON.parse(fs.readFileSync(input, 'utf8'))
fs.mkdirSync(outDir, { recursive: true })

const window = new JSDOM('').window
const parseFragment = (html) => {
  const template = window.document.createElement('template')
  template.innerHTML = html
  return template.content
}

function blockHtml(b) {
  let i = 0
  return b.innerContent.map((part) => (part === null ? blockHtml(b.innerBlocks[i++]) : part)).join('')
}

const slugify = (s) =>
  s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().split(/\s+/).slice(0, 4).join('-').replace(/_/g, '-').slice(0, 40) || 'node'

const addMark = (marks, mark) => (marks.includes(mark) ? marks : [...marks, mark])
const MARK_TAGS = { STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', CODE: 'code', SUB: 'sub', S: 's', DEL: 's', U: 'underline', KBD: 'kbd' }

function convertEntry(item) {
  const nodes = {}
  const assets = {}
  const usedIds = new Set()
  const report = { raw: [], unknownInline: {}, droppedAttrs: {} }

  const newId = (type, hint) => {
    const base = `${type}-${slugify(hint || '')}`.replace(/-$/, '')
    let id = base
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`
    usedIds.add(id)
    return id
  }

  const asset = (src, alt = '', extra = {}) => {
    if (!src) return null
    const file = path.basename(new URL(src, 'http://x').pathname)
    const existing = Object.values(assets).find((a) => a.src === src)
    if (existing) return existing.id
    const id = `asset-${slugify(file.replace(/\.\w+$/, ''))}`
    let unique = id
    for (let n = 2; assets[unique]; n++) unique = `${id}-${n}`
    assets[unique] = { id: unique, src, alt, ...extra }
    return unique
  }

  // DOM inline content → spans. Each span: { text, marks?: string[], href? } or { type: 'footnoteRef', note, label }.
  function inline(html) {
    const spans = []
    const walk = (node, marks, href) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          if (!child.textContent) continue
          const span = { text: child.textContent }
          if (marks.length) span.marks = [...marks]
          if (href) span.href = href
          const prev = spans.at(-1)
          if (prev && !prev.type && JSON.stringify(prev.marks) === JSON.stringify(span.marks) && prev.href === span.href) prev.text += span.text
          else spans.push(span)
          continue
        }
        if (child.nodeType !== 1) continue
        const tag = child.tagName
        if (tag === 'BR') spans.push({ text: '\n' })
        else if (tag === 'SUP' && child.hasAttribute('data-fn')) spans.push({ type: 'footnoteRef', note: child.getAttribute('data-fn'), label: child.textContent.trim() })
        else if (tag === 'SUP') walk(child, addMark(marks, 'sup'), href)
        else if (MARK_TAGS[tag]) walk(child, addMark(marks, MARK_TAGS[tag]), href)
        else if (tag === 'A') walk(child, marks, child.getAttribute('href'))
        else if (tag === 'MARK') walk(child, addMark(marks, `highlight${child.className ? ':' + child.className : ''}`), href)
        else if (tag === 'IMG') {
          const id = asset(child.getAttribute('src'), child.getAttribute('alt') ?? '')
          spans.push({ type: 'inlineImage', asset: id })
        } else {
          report.unknownInline[tag] = (report.unknownInline[tag] ?? 0) + 1
          walk(child, marks, href)
        }
      }
    }
    walk(parseFragment(html), [], undefined)
    return spans
  }

  const plain = (spans) => spans.map((s) => s.text ?? s.label ?? '').join('')
  const first = (html, selector) => parseFragment(html).querySelector(selector)
  const style = (attrs, omit = []) => {
    const out = {}
    for (const [k, v] of Object.entries(attrs)) if (!omit.includes(k)) out[k] = v
    return Object.keys(out).length ? out : undefined
  }

  function node(b, parent) {
    const html = blockHtml(b)
    const attrs = b.attrs ?? {}
    const kids = () => b.innerBlocks.filter((c) => c.blockName).map((c) => node(c, null))
    let n
    switch (b.blockName) {
      case 'core/paragraph': {
        const el = first(html, 'p')
        const spans = inline(el?.innerHTML ?? '')
        n = { type: 'paragraph', inline: spans, style: style(attrs), hint: plain(spans) }
        break
      }
      case 'core/heading': {
        const el = first(html, 'h1,h2,h3,h4,h5,h6')
        const spans = inline(el?.innerHTML ?? '')
        n = { type: 'heading', level: attrs.level ?? Number(el?.tagName[1] ?? 2), inline: spans, anchor: el?.id || undefined, style: style(attrs, ['level']), hint: plain(spans) }
        break
      }
      case 'core/list':
        n = { type: 'list', ordered: !!attrs.ordered, style: style(attrs, ['ordered']), children: kids() }
        break
      case 'core/list-item': {
        const el = first(html, 'li')
        el?.querySelectorAll(':scope > ul, :scope > ol').forEach((x) => x.remove())
        const spans = inline(el?.innerHTML ?? '')
        n = { type: 'listItem', inline: spans, children: kids(), hint: plain(spans) }
        break
      }
      case 'core/image': {
        const img = first(html, 'img')
        const a = first(html, 'figure > a')
        const cap = first(html, 'figcaption')
        const src = img?.getAttribute('src')
        const id = asset(src, img?.getAttribute('alt') ?? '', { wpId: attrs.id, width: Number(img?.getAttribute('width')) || undefined, height: Number(img?.getAttribute('height')) || undefined })
        n = { type: 'image', asset: id, caption: cap ? inline(cap.innerHTML) : undefined, href: a?.getAttribute('href') || undefined, style: style(attrs, ['id', 'url', 'alt', 'caption']), hint: assets[id]?.alt || path.basename(src ?? '') }
        break
      }
      case 'core/gallery':
      case 'my-website/mega-gallery': {
        const cap = parseFragment(b.innerHTML).querySelector(':scope > figure > figcaption, :scope > figcaption')
        n = { type: b.blockName === 'core/gallery' ? 'gallery' : 'megaGallery', caption: cap ? inline(cap.innerHTML) : undefined, style: style(attrs), children: kids(), hint: 'gallery' }
        break
      }
      case 'core/group':
        n = { type: 'group', style: style(attrs), children: kids(), hint: attrs.className ?? 'group' }
        break
      case 'core/columns':
        n = { type: 'columns', style: style(attrs), children: kids(), hint: 'columns' }
        break
      case 'core/column':
        n = { type: 'column', style: style(attrs), children: kids(), hint: 'column' }
        break
      case 'core/code': {
        const code = first(html, 'code')
        const language = (attrs.className ?? '').match(/language-([\w-]+)/)?.[1] ?? attrs.language
        n = { type: 'code', language, text: code?.textContent ?? '', style: style(attrs, ['content']), hint: `${language ?? ''} code` }
        break
      }
      case 'core/quote': {
        const cite = parseFragment(b.innerHTML).querySelector('cite')
        n = { type: 'quote', citation: cite ? inline(cite.innerHTML) : undefined, style: style(attrs), children: kids(), hint: 'quote' }
        break
      }
      case 'core/pullquote': {
        const p = first(html, 'blockquote p')
        const cite = first(html, 'cite')
        const spans = inline(p?.innerHTML ?? '')
        n = { type: 'pullquote', inline: spans, citation: cite ? inline(cite.innerHTML) : undefined, style: style(attrs), hint: plain(spans) }
        break
      }
      case 'core/embed':
        n = { type: 'embed', url: attrs.url, provider: attrs.providerNameSlug, kind: attrs.type, style: style(attrs, ['url', 'providerNameSlug', 'type']), hint: attrs.providerNameSlug ?? 'embed' }
        break
      case 'core/video': {
        const v = first(html, 'video')
        n = { type: 'video', asset: asset(v?.getAttribute('src'), '', { kind: 'video', wpId: attrs.id }), style: style(attrs, ['id']), hint: 'video' }
        break
      }
      case 'core/media-text': {
        const img = first(html, '.wp-block-media-text__media img')
        n = { type: 'mediaText', asset: asset(img?.getAttribute('src'), img?.getAttribute('alt') ?? '', { wpId: attrs.mediaId }), style: style(attrs, ['mediaId', 'mediaLink', 'mediaType']), children: kids(), hint: 'media text' }
        break
      }
      case 'core/separator':
        n = { type: 'separator', style: style(attrs), hint: 'separator' }
        break
      case 'core/footnotes':
        n = { type: 'footnotes', notes: item.footnotes.map((f) => ({ id: f.id, inline: inline(f.content) })), hint: 'footnotes' }
        break
      default:
        report.raw.push(b.blockName)
        n = { type: 'raw', blockName: b.blockName, attrs, html, hint: b.blockName }
    }
    // Containers are named after their style and the first heading or text inside them, so IDs read like content.
    if (['group', 'columns', 'column', 'list', 'quote', 'gallery', 'megaGallery', 'mediaText'].includes(n.type)) {
      const lead = parseFragment(html).querySelector('h1,h2,h3,h4,h5,h6,p,li,figcaption')?.textContent?.trim() ?? ''
      const style = (attrs.className ?? '').split(/\s+/).filter(Boolean).map((c) => c.replace(/^is-style-/, '')).join(' ').split(' ').slice(0, 2).join(' ')
      n.hint = `${style} ${lead}`.trim() || n.type
    }
    const { hint, children, ...rest } = n
    const id = newId(n.type === 'paragraph' ? 'p' : n.type, hint)
    const out = { id, ...rest }
    if (parent) out.parent = parent
    nodes[id] = out
    if (children) {
      out.children = children
      for (const c of children) nodes[c].parent = id
    }
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k]
    return id
  }

  const children = item.blocks.filter((b) => b.blockName).map((b) => node(b, null))
  const featured = item.featured ? asset(item.featured.url, item.featured.alt) : undefined
  const doc = { schema: 'content-graph/0.1', id: `${item.type === 'post' ? 'post' : 'case-study'}-${item.slug}`, kind: item.type === 'post' ? 'post' : 'caseStudy', slug: item.slug, title: item.title, excerpt: item.excerpt, date: item.date, featured, children }
  return { doc, nodes, assets, report }
}

const summary = []
for (const item of items) {
  const graph = convertEntry(item)
  fs.writeFileSync(path.join(outDir, `${item.slug}.json`), JSON.stringify(graph, null, 1))
  summary.push({ slug: item.slug, nodes: Object.keys(graph.nodes).length, assets: Object.keys(graph.assets).length, raw: graph.report.raw, unknownInline: graph.report.unknownInline })
}
console.table(summary.map((s) => ({ ...s, slug: s.slug.slice(0, 36), raw: s.raw.join(','), unknownInline: JSON.stringify(s.unknownInline) })))

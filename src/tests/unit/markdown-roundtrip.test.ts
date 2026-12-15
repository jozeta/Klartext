import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  convertHtmlToMarkdown,
  extractFrontmatter,
  extractHeadings,
  extractLocalAssetReferences,
  formatMarkdownDocument,
  renderMarkdownDocument,
  updateFrontmatterInMarkdown
} from '../../shared/markdown/pipeline'
import {
  extractHeadingSectionFromMarkdown,
  findUnlinkedMentions,
  linkUnlinkedMentionInContent,
  manipulateMarkdownTable,
  refactorWikiLinksOnRename,
  toggleTaskAtLineInMarkdown
} from '../../shared/markdown/knowledge-features'
import {
  completeOrAppendTagInInput,
  mergeTagInput
} from '../../shared/markdown/dynamic-workspace'
import {
  evaluateTemplateVariables,
  extractPowerTemplateExpressions
} from '../../shared/templates/template-engine'
import { FrontmatterPropertiesPanel } from '../../renderer/features/frontmatter/FrontmatterPropertiesPanel'
import type { AppSettings } from '../../shared/types'

function timed(fn: () => unknown): number {
  const start = performance.now()
  fn()
  return performance.now() - start
}

describe('frontmatter: invalid YAML is never overwritten', () => {
  const bad = '---\ntitle: A\nauthor: [unclosed\nsummary: x\n---\nbody\n'

  it('reports the parse error', () => {
    const res = extractFrontmatter(bad)
    expect(res.frontmatter).toBeNull()
    expect(res.frontmatterError).toBeTruthy()
  })

  it('leaves the document unchanged when a property is edited', () => {
    expect(updateFrontmatterInMarkdown(bad, { status: 'done' })).toBe(bad)
  })

  it('panel shows the error and disables the fields instead of offering to create', () => {
    const html = renderToStaticMarkup(
      React.createElement(FrontmatterPropertiesPanel, {
        activeTabKey: 'r::a.md',
        frontmatter: null,
        frontmatterError: 'Missing closing ]',
        allDocumentContents: [],
        settings: {} as AppSettings,
        onUpdateSettings: () => {},
        onUpdateFrontmatterField: () => {},
        onClose: () => {}
      })
    )
    expect(html.replace(/<!-- -->/g, '')).toContain(
      'The frontmatter isn&#x27;t valid YAML (Missing closing ])'
    )
    expect(html).toContain('Fix it in the source to edit properties here.')
    expect(html).not.toContain('No YAML frontmatter')
    expect(html).toMatch(/<fieldset[^>]*disabled/)
  })
})

describe('frontmatter: editing one key leaves the others untouched', () => {
  const longValue = 'word '.repeat(30).trim()
  const fields = [
    '# my comment',
    'title: A',
    'version: 1.10',
    'zip: 01234',
    'hex: 0x1F',
    'flag: yes',
    'time: 12:30',
    'empty:',
    'list: [a, "b c"]',
    `long: ${longValue}`,
    'note: x # trailing comment'
  ]
  const doc = `---\n${fields.join('\n')}\n---\nbody\n`

  it('changes only the edited line', () => {
    const { frontmatter } = extractFrontmatter(doc)
    const out = updateFrontmatterInMarkdown(doc, { ...frontmatter, title: 'B' })
    expect(out).toBe(doc.replace('title: A', 'title: B'))
  })

  it('adds a new key at the end and removes a deleted key', () => {
    const { frontmatter } = extractFrontmatter(doc)
    const added = updateFrontmatterInMarkdown(doc, { ...frontmatter, status: 'done' })
    expect(added).toBe(doc.replace('note: x # trailing comment\n', 'note: x # trailing comment\nstatus: done\n'))
    const withoutZip = { ...frontmatter }
    delete withoutZip.zip
    expect(updateFrontmatterInMarkdown(doc, withoutZip)).toBe(doc.replace('zip: 01234\n', ''))
    const withoutNote = { ...frontmatter }
    delete withoutNote.note
    expect(updateFrontmatterInMarkdown(doc, withoutNote)).toBe(doc.replace('\nnote: x # trailing comment', ''))
  })

  it('keeps CRLF line endings', () => {
    const crlf = '---\r\ntitle: A\r\nversion: 1.10\r\n---\r\nl1\r\nl2\r\n'
    const out = updateFrontmatterInMarkdown(crlf, { title: 'B', version: 1.1, tags: ['x'] })
    expect(out).toBe('---\r\ntitle: B\r\nversion: 1.10\r\ntags:\r\n  - x\r\n---\r\nl1\r\nl2\r\n')
  })

  it('still creates frontmatter when there is none', () => {
    const out = updateFrontmatterInMarkdown('# Hi\n', { title: 'Hi' })
    expect(out).toBe('---\ntitle: Hi\n---\n# Hi\n')
  })
})

describe('wikilink refactoring on rename', () => {
  const documents = [
    { rootId: 'r1', rootName: 'Notes', relativePath: 'Old.md' },
    { rootId: 'r1', rootName: 'Notes', relativePath: 'archive/Old.md' },
    { rootId: 'r2', rootName: 'Other', relativePath: 'Old.md' },
    { rootId: 'r1', rootName: 'Notes', relativePath: 'source.md' }
  ]

  it('does not rewrite links inside fenced or inline code', () => {
    const content = '```\n[[Old]]\n```\n~~~\n[[Old]]\n~~~\n`[[Old]]` and [[Old]]'
    const res = refactorWikiLinksOnRename(content, 'Old.md', 'New.md', {
      sourceRootId: 'r1',
      renamedRootId: 'r1',
      documents
    })
    expect(res.nextContent).toBe('```\n[[Old]]\n```\n~~~\n[[Old]]\n~~~\n`[[Old]]` and [[New]]')
  })

  it('only rewrites links that resolve to the renamed file (root prefix respected)', () => {
    const content = '[[Old]] [[Other:Old]] [[Notes:Old|alias]] [[archive/Old]]'
    const res = refactorWikiLinksOnRename(content, 'Old.md', 'New.md', {
      sourceRootId: 'r1',
      renamedRootId: 'r1',
      documents
    })
    expect(res.nextContent).toBe('[[New]] [[Other:Old]] [[Notes:New|alias]] [[archive/Old]]')
  })

  it('does not rewrite a same-named note in another folder', () => {
    const res = refactorWikiLinksOnRename('[[Old]] and [[archive/Old#H]]', 'archive/Old.md', 'archive/Older.md', {
      sourceRootId: 'r1',
      renamedRootId: 'r1',
      documents
    })
    expect(res.nextContent).toBe('[[Old]] and [[archive/Older#H]]')
  })

  it('rewrites a link from another root only with that root prefix', () => {
    const res = refactorWikiLinksOnRename('[[Old]] [[Other:Old]]', 'Old.md', 'New.md', {
      sourceRootId: 'r1',
      renamedRootId: 'r2',
      documents
    })
    expect(res.nextContent).toBe('[[Old]] [[Other:New]]')
  })
})

describe('format document and table tools keep content', () => {
  it('keeps two-space hard line breaks', () => {
    expect(formatMarkdownDocument('hard break  \nnext\n')).toBe('hard break  \nnext\n')
  })

  it('keeps escaped pipes and code spans with pipes inside one cell', () => {
    const table = '| a | b |\n|---|---|\n| `x|y` | a \\| b |\n'
    expect(formatMarkdownDocument(table)).toBe(
      '| a     | b      |\n| ----- | ------ |\n| `x|y` | a \\| b |\n'
    )
  })

  it('does not edit inside ~~~ fences or indented code blocks', () => {
    const md = 'Text\n\n~~~\n* keep  \n\n\n\nx\n~~~\n\n    * indented code  \n'
    expect(formatMarkdownDocument(md)).toBe(md)
  })

  it('keeps thematic breaks (and an indented code block after one)', () => {
    expect(formatMarkdownDocument('a\n\n* * *\n\nb\n')).toBe('a\n\n* * *\n\nb\n')
    expect(formatMarkdownDocument('* * *\n\n    * code  \n')).toBe('* * *\n\n    * code  \n')
  })

  it('still normalizes ordinary list markers and headings', () => {
    expect(formatMarkdownDocument('#   Title  \n* item\n+ other\n')).toBe('# Title\n- item\n- other\n')
  })

  it('table sort keeps a cell that contains an escaped pipe', () => {
    const table = '| a | b |\n|---|---|\n| z | 2 |\n| `x\\|y` | 1 |\n'
    const out = manipulateMarkdownTable(table, 2, 'sort-asc')
    expect(out).toContain('`x\\|y`')
    expect(out.split('\n')[2]).toMatch(/^\| `x\\\|y` \| 1 +\|$/)
  })
})

describe('unlinked mentions', () => {
  it('links the detected mention, not an earlier occurrence inside a link', () => {
    const line = 'See [Project Plan](plan.md) and Project Plan here'
    expect(linkUnlinkedMentionInContent(line, 1, 'Project Plan')).toBe(
      'See [Project Plan](plan.md) and [[Project Plan]] here'
    )
  })

  it('skips mentions inside inline code and keeps CRLF', () => {
    const content = 'x\r\n`Project Plan` then Project Plan\r\n'
    expect(linkUnlinkedMentionInContent(content, 2, 'Project Plan')).toBe(
      'x\r\n`Project Plan` then [[Project Plan]]\r\n'
    )
    const found = findUnlinkedMentions({
      activeDocTitle: 'Project Plan',
      activeRootId: 'r',
      activeRelativePath: 'Project Plan.md',
      documents: [
        { rootId: 'r', rootName: 'r', relativePath: 'o.md', name: 'o.md', title: 'o', content: '`Project Plan` only' }
      ]
    })
    expect(found).toHaveLength(0)
  })
})

describe('tags', () => {
  it('keeps existing array items verbatim when a tag is added', () => {
    expect(mergeTagInput(['machine learning', 'c#'], 'machine learning, c#, #new')).toEqual([
      'machine learning',
      'c#',
      '#new'
    ])
  })

  it('keeps existing items verbatim when a suggestion is picked', () => {
    const res = completeOrAppendTagInInput({
      currentTags: ['machine learning', 'c#'],
      rawInput: 'machine learning, c#',
      isActivelyTyping: false,
      selectedTag: 'rust'
    })
    expect(res.tags).toEqual(['machine learning', 'c#', '#rust'])
    const typing = completeOrAppendTagInInput({
      currentTags: ['machine learning', 'c#'],
      rawInput: 'machine learning, c#, #ru',
      isActivelyTyping: true,
      selectedTag: 'rust'
    })
    expect(typing.tags).toEqual(['machine learning', 'c#', '#rust'])
  })
})

describe('~~~ fences and frontmatter in rendering and headings', () => {
  it('does not extract mermaid or transform syntax inside a ~~~ fence', async () => {
    const res = await renderMarkdownDocument('~~~\n```mermaid\ngraph TD\n~~~\n\nafter\n')
    expect(res.mermaidBlocks).toHaveLength(0)
    expect(res.html).toContain('<p>after</p>')
    const res2 = await renderMarkdownDocument('~~~\n[[Wiki]] ==hl==\n~~~\n')
    expect(res2.html).not.toContain('klartext-wikilink')
    expect(res2.html).not.toContain('klartext-highlight')
  })

  it('ignores YAML comments and ~~~ fenced lines when extracting headings', () => {
    expect(extractHeadings('---\n# comment\ntitle: x\n---\n# Real\n')).toEqual([
      { depth: 1, text: 'Real', line: 5, id: 'real-5' }
    ])
    expect(extractHeadings('~~~\n# not heading\n~~~\n````\n```\n````\n# after\n').map((h) => h.text)).toEqual([
      'after'
    ])
  })
})

describe('task toggle keeps line endings', () => {
  it('keeps CRLF', () => {
    expect(toggleTaskAtLineInMarkdown('a\r\n- [ ] t\r\nb\r\n', 2)).toBe('a\r\n- [x] t\r\nb\r\n')
  })
})

describe('linear time on adversarial input', () => {
  const n = 50000
  it('template expressions', () => {
    expect(timed(() => extractPowerTemplateExpressions('<% ' + ' '.repeat(4000)))).toBeLessThan(200)
    expect(timed(() => evaluateTemplateVariables('<%'.repeat(n / 2)))).toBeLessThan(200)
    expect(extractPowerTemplateExpressions('a <%  git_sha  %> b <% env: HOME %>')).toEqual([
      'git_sha',
      'env: HOME'
    ])
  })

  it('html to markdown images', () => {
    expect(timed(() => convertHtmlToMarkdown('<img src="x"'.repeat(8000 / 12)))).toBeLessThan(200)
    expect(convertHtmlToMarkdown('<p><img src="a.png" alt="A"> <img alt="B" src="b.png"></p>')).toBe(
      '![A](a.png) ![](b.png)'
    )
  })

  it('headings, formatting, assets and sections on one long line', () => {
    const line = '# a' + ' '.repeat(n) + 'b'
    expect(timed(() => extractHeadings(line))).toBeLessThan(200)
    expect(timed(() => formatMarkdownDocument(line))).toBeLessThan(200)
    expect(timed(() => formatMarkdownDocument('# a' + ' #'.repeat(n / 2) + 'b'))).toBeLessThan(200)
    expect(timed(() => formatMarkdownDocument('* a' + ' '.repeat(n) + 'b'))).toBeLessThan(200)
    expect(timed(() => extractLocalAssetReferences('['.repeat(n)))).toBeLessThan(200)
    expect(timed(() => extractLocalAssetReferences('[]('.repeat(n / 3)))).toBeLessThan(200)
    expect(timed(() => extractHeadingSectionFromMarkdown(line, 'zz'))).toBeLessThan(200)
  })

  it('keeps behaviour on normal input', () => {
    expect(extractLocalAssetReferences('![a](img/x.png) [b](./doc.md "t") [c](https://x)')).toEqual([
      { rawUrl: 'img/x.png', normalizedPath: 'img/x.png', isExcalidrawSvg: false },
      { rawUrl: './doc.md', normalizedPath: 'doc.md', isExcalidrawSvg: false }
    ])
    expect(extractHeadings('## Hello *World*  \n#nope\n####### seven')).toEqual([
      { depth: 2, text: 'Hello World', line: 1, id: 'hello-world-1' }
    ])
    expect(formatMarkdownDocument('# Title ##\n')).toBe('# Title\n')
  })
})

// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView, type WidgetType } from '@codemirror/view'
import {
  buildLiveDecorations,
  createLivePreviewExtension,
  shouldRebuildLiveDecorations
} from '../../renderer/features/editor/live-preview-extension'

const opts = {
  inlineRichMode: true,
  rootId: 'r',
  onResolveConflict: () => {},
  onNavigateLink: () => {},
  onOpenExcalidraw: () => {},
  onOpenMermaidBuilder: () => {}
}

const sample = [
  '# Title',
  '',
  'Inline $x^2$ math, a task and an icon :icon[Home01]:',
  '',
  '- [ ] task',
  '',
  '$$',
  'E = mc^2',
  '$$',
  '',
  '```js',
  'const a = 1',
  '```',
  '',
  '```mermaid',
  'flowchart LR',
  '  A --> B',
  '```',
  '',
  '| a | b |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '![img](assets/x.png)',
  '',
  '> [!NOTE] Callout',
  '',
  '---',
  '',
  '[[_TOC_]]',
  ''
].join('\n')

function widgets(state: EditorState, ranges?: Array<{ from: number; to: number }>) {
  const out: WidgetType[] = []
  buildLiveDecorations(state, opts, false, ranges).between(0, state.doc.length, (_f, _t, v) => {
    const w = (v.spec as { widget?: WidgetType }).widget
    if (w) out.push(w)
  })
  return out
}

describe('live preview: widgets survive edits above them', () => {
  it('every widget below an edit is equal to its previous version (no re-render)', () => {
    const before = EditorState.create({ doc: sample })
    const after = before.update({ changes: { from: 8, insert: 'Typed text' } }).state
    const a = widgets(before)
    const b = widgets(after)
    expect(a.length).toBeGreaterThanOrEqual(10)
    expect(b.length).toBe(a.length)
    for (let i = 0; i < a.length; i++) {
      expect(a[i].constructor).toBe(b[i].constructor)
      expect(a[i].eq(b[i])).toBe(true)
    }
  })

  it('keeps the rendered widget DOM when typing above it', () => {
    const parent = document.createElement('div')
    document.body.appendChild(parent)
    const view = new EditorView({
      state: EditorState.create({ doc: sample, extensions: [createLivePreviewExtension(opts)] }),
      parent
    })
    const table = view.dom.querySelector('table')
    expect(table).not.toBeNull()
    view.dispatch({ changes: { from: 8, insert: 'Typed text' } })
    expect(view.dom.querySelector('table')).toBe(table)
    view.destroy()
  })
})

describe('live preview: work limited to what is visible', () => {
  it('builds decorations only for the visible ranges of a large document', () => {
    let doc = ''
    while (doc.length < 1_000_000) doc += sample + '\n'
    const state = EditorState.create({ doc })
    const all = buildLiveDecorations(state, opts).size
    const visible = buildLiveDecorations(state, opts, false, [{ from: 0, to: 3000 }])
    expect(visible.size).toBeGreaterThan(0)
    expect(visible.size * 100).toBeLessThan(all)
    // Nothing is decorated far past the visible range.
    let last = 0
    visible.between(0, state.doc.length, (from) => void (last = Math.max(last, from)))
    expect(last).toBeLessThan(3000 + sample.length)
  })

  it('rebuilds on a cursor move only when the active lines change', () => {
    const base = {
      docChanged: false,
      viewportChanged: false,
      firstInteraction: false,
      prevActive: [3, 3] as [number, number]
    }
    expect(shouldRebuildLiveDecorations({ ...base, nextActive: [3, 3] })).toBe(false)
    expect(shouldRebuildLiveDecorations({ ...base, nextActive: [4, 4] })).toBe(true)
    expect(shouldRebuildLiveDecorations({ ...base, nextActive: [3, 5] })).toBe(true)
    expect(shouldRebuildLiveDecorations({ ...base, docChanged: true, nextActive: [3, 3] })).toBe(true)
    expect(
      shouldRebuildLiveDecorations({ ...base, viewportChanged: true, nextActive: [3, 3] })
    ).toBe(true)
  })
})

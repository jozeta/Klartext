import { describe, it, expect } from 'vitest'
import { applyExternalChange, decideExternalChange } from '../../renderer/features/editor/external-change'

describe('decideExternalChange', () => {
  const tab = { content: 'mine', savedContent: 'base', dirty: false }

  it('reloads a tab without unsaved edits', () => {
    expect(decideExternalChange(tab, 'theirs')).toBe('reload')
  })

  it('flags a conflict instead of ignoring the change when the tab has unsaved edits', () => {
    expect(decideExternalChange({ ...tab, dirty: true }, 'theirs')).toBe('conflict')
  })

  it('ignores a change that matches what the editor already shows or last saved', () => {
    expect(decideExternalChange(tab, 'mine')).toBe('ignore')
    expect(decideExternalChange({ ...tab, dirty: true }, 'mine')).toBe('ignore')
    expect(decideExternalChange({ ...tab, dirty: true }, 'base')).toBe('ignore')
  })
})

describe('applyExternalChange', () => {
  const base: { key: string; content: string; savedContent: string; dirty: boolean; externalConflictContent?: string } =
    { key: 'r::a.md', content: 'mine', savedContent: 'base', dirty: true }

  it('marks a conflict only when the tab still has unsaved edits when the change is applied', () => {
    const r = applyExternalChange(base, 'theirs')
    expect(r.action).toBe('conflict')
    expect(r.tab.externalConflictContent).toBe('theirs')
    expect(r.tab.content).toBe('mine')
  })

  it('reloads (no conflict) when the tab was saved between the read and the apply', () => {
    const saved = { ...base, savedContent: 'mine', dirty: false }
    const r = applyExternalChange(saved, 'theirs')
    expect(r.action).toBe('reload')
    expect(r.tab).toMatchObject({ content: 'theirs', savedContent: 'theirs', dirty: false })
    expect(r.tab.externalConflictContent).toBeUndefined()
  })

  it('clears an open conflict once the disk matches the editor again', () => {
    const conflicted = { ...base, externalConflictContent: 'theirs' }
    const r = applyExternalChange(conflicted, 'mine')
    expect(r.action).toBe('ignore')
    expect(r.tab).toMatchObject({ savedContent: 'mine', dirty: false })
    expect(r.tab.externalConflictContent).toBeUndefined()
  })

  it('leaves the tab alone when the change is already known', () => {
    const r = applyExternalChange(base, 'base')
    expect(r.action).toBe('ignore')
    expect(r.tab).toBe(base)
  })
})

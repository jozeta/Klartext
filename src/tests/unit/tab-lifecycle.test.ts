import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AutosaveScheduler } from '../../renderer/features/editor/autosave-scheduler'
import {
  activeKeyAfterRemoval,
  moveTabToRoot,
  removeTabsUnder,
  renameTabs,
  renamedTabKey,
  replaceTemplateContent,
  tabKeysUnder
} from '../../renderer/features/editor/open-tabs'

const tab = (rootId: string, relativePath: string, content = 'x', savedContent = content) => ({
  key: `${rootId}::${relativePath}`,
  rootId,
  rootName: rootId,
  relativePath,
  content,
  savedContent,
  dirty: content !== savedContent
})

describe('tabs affected by sidebar operations', () => {
  const primary = [tab('r', 'notes/a.md'), tab('r', 'notes/sub/b.md'), tab('r', 'notes-old.md')]
  const secondary = [tab('r', 'notes/a.md'), tab('q', 'notes/a.md')]

  it('finds the file or everything inside the folder, in both panes, once each', () => {
    expect(tabKeysUnder([...primary, ...secondary], 'r', 'notes')).toEqual([
      'r::notes/a.md',
      'r::notes/sub/b.md'
    ])
    expect(tabKeysUnder([...primary, ...secondary], 'r', 'notes/a.md')).toEqual(['r::notes/a.md'])
  })

  it('removes deleted tabs and picks a new active tab', () => {
    const remaining = removeTabsUnder(primary, 'r', 'notes')
    expect(remaining.map((t) => t.key)).toEqual(['r::notes-old.md'])
    expect(activeKeyAfterRemoval('r::notes/a.md', remaining)).toBe('r::notes-old.md')
    expect(activeKeyAfterRemoval('r::notes-old.md', remaining)).toBe('r::notes-old.md')
    expect(activeKeyAfterRemoval('r::notes/a.md', [])).toBeNull()
  })

  it('renames a folder’s tabs and gives a clean renamed document its rewritten links', () => {
    const renamedFolder = renameTabs(primary, 'r', 'notes', 'archive')
    expect(renamedFolder.map((t) => t.key)).toEqual([
      'r::archive/a.md',
      'r::archive/sub/b.md',
      'r::notes-old.md'
    ])
    const moved = renameTabs([tab('r', 'a.md', '![i](img.png)')], 'r', 'a.md', 'sub/a.md', '![i](../img.png)')
    expect(moved[0]).toMatchObject({
      key: 'r::sub/a.md',
      content: '![i](../img.png)',
      savedContent: '![i](../img.png)',
      dirty: false
    })
  })

  it('maps active tab keys through a file or folder rename', () => {
    expect(renamedTabKey('r::notes/sub/b.md', 'r', 'notes', 'archive')).toBe('r::archive/sub/b.md')
    expect(renamedTabKey('r::a.md', 'r', 'a.md', 'b.md')).toBe('r::b.md')
    expect(renamedTabKey('r::notes-old.md', 'r', 'notes', 'archive')).toBe('r::notes-old.md')
    expect(renamedTabKey('q::notes/a.md', 'r', 'notes', 'archive')).toBe('q::notes/a.md')
  })

  it('moves a tab to another root', () => {
    const moved = moveTabToRoot([tab('r', 'a.md', 'old')], 'r::a.md', {
      rootId: 'q',
      rootName: 'Q',
      relativePath: 'a.md',
      content: 'new'
    })
    expect(moved[0]).toMatchObject({ key: 'q::a.md', rootId: 'q', rootName: 'Q', content: 'new', dirty: false })
  })
})

describe('pending autosave around rename and delete', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  // A tiny disk: rename moves the content, a write to a missing path recreates the file.
  const makeDisk = () => {
    const files = new Map<string, string>([['a.md', 'saved']])
    return {
      files,
      write: async (p: string, c: string) => void files.set(p, c),
      rename: async (from: string, to: string) => {
        files.set(to, files.get(from)!)
        files.delete(from)
      }
    }
  }

  it('flushing before the rename writes the edits to the old file, which then moves with them', async () => {
    const disk = makeDisk()
    const s = new AutosaveScheduler()
    s.schedule('r::a.md', 900, () => disk.write('a.md', 'edited'))
    await s.flush('r::a.md')
    await disk.rename('a.md', 'b.md')
    await vi.advanceTimersByTimeAsync(2000)
    expect(Object.fromEntries(disk.files)).toEqual({ 'b.md': 'edited' })
  })

  it('cancelling before a delete keeps the save from recreating the file', async () => {
    const disk = makeDisk()
    const s = new AutosaveScheduler()
    s.schedule('r::a.md', 900, () => disk.write('a.md', 'edited'))
    s.cancel('r::a.md')
    disk.files.delete('a.md')
    await vi.advanceTimersByTimeAsync(2000)
    expect(disk.files.size).toBe(0)
  })
})

describe('replaceTemplateContent', () => {
  it('updates only the named template and starts from the built-ins when none are custom', () => {
    const tpls = [
      { id: '1', name: 'A.md', content: 'a', updatedAt: 1 },
      { id: '2', name: 'B.md', content: 'b', updatedAt: 1 }
    ]
    expect(replaceTemplateContent(tpls, 'B.md', 'b2', 5)).toEqual([
      tpls[0],
      { id: '2', name: 'B.md', content: 'b2', updatedAt: 5 }
    ])
    expect(replaceTemplateContent(undefined, 'nope', 'x').length).toBeGreaterThan(0)
  })
})

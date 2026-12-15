import { describe, it, expect, vi } from 'vitest'
import type { FileTreeNode, GitRepoStatus, WorkspaceRoot } from '../../shared/types'
import {
  abortMergeConfirmation,
  applySyncResults,
  countFilesInFolder,
  createLatestRequestGuard,
  deleteConfirmation,
  errorMessageOf,
  moveTargetRoots,
  pickFreeCopyName,
  runReportingErrors
} from '../../renderer/features/workspace/sidebar-file-ops'

const file = (relativePath: string): FileTreeNode => ({
  name: relativePath.split('/').pop() as string,
  relativePath,
  rootId: 'R',
  isDirectory: false
})
const dir = (relativePath: string, children: FileTreeNode[]): FileTreeNode => ({
  name: relativePath.split('/').pop() as string,
  relativePath,
  rootId: 'R',
  isDirectory: true,
  children
})

describe('pickFreeCopyName (paste)', () => {
  it('uses name-copy.ext when it is free', () => {
    expect(pickFreeCopyName('note.md', ['note.md'])).toBe('note-copy.md')
  })
  it('never reuses an existing copy name; counts up instead (case-insensitive)', () => {
    expect(pickFreeCopyName('note.md', ['note.md', 'Note-Copy.md'])).toBe('note-copy-2.md')
    expect(pickFreeCopyName('note.md', ['note-copy.md', 'note-copy-2.md'])).toBe('note-copy-3.md')
  })
  it('handles names without an extension and dotfiles', () => {
    expect(pickFreeCopyName('README', [])).toBe('README-copy')
    expect(pickFreeCopyName('.gitignore', [])).toBe('.gitignore-copy')
  })
})

describe('countFilesInFolder', () => {
  it('counts every file below the folder, at any depth', () => {
    const tree = [
      dir('A', [file('A/1.md'), dir('A/B', [file('A/B/2.md'), file('A/B/3.png')]), dir('A/E', [])]),
      file('top.md')
    ]
    expect(countFilesInFolder(tree, 'A')).toBe(3)
    expect(countFilesInFolder(tree, 'A/B')).toBe(2)
    expect(countFilesInFolder(tree, 'A/E')).toBe(0)
  })
})

describe('confirmations', () => {
  it('names the file being deleted and says it goes to the trash', () => {
    const c = deleteConfirmation({ name: 'plan.md', isDirectory: false, fileCount: 0 })
    expect(c.title).toBe('Delete "plan.md"?')
    expect(c.message).toMatch(/moved to the trash/i)
    expect(c.confirmLabel).toBe('Move to Trash')
  })
  it('names the folder and how many files it holds', () => {
    expect(deleteConfirmation({ name: 'Notes', isDirectory: true, fileCount: 12 }).message).toContain(
      'the 12 files inside it'
    )
    expect(deleteConfirmation({ name: 'Notes', isDirectory: true, fileCount: 1 }).message).toContain(
      'the 1 file inside it'
    )
    expect(deleteConfirmation({ name: 'Notes', isDirectory: true, fileCount: 0 }).message).toContain(
      'empty'
    )
  })
  it('abort merge says what is discarded', () => {
    const c = abortMergeConfirmation('Docs')
    expect(c.title).toBe('Abort the merge?')
    expect(c.message).toBe('Your conflict resolutions in Docs will be discarded.')
  })
})

describe('moveTargetRoots', () => {
  const roots = ['a', 'b', 'c', 'd'].map(
    (id) => ({ id, name: id.toUpperCase(), path: `/${id}` }) as WorkspaceRoot
  )
  it('lists every other root in the sidebar display order', () => {
    expect(moveTargetRoots(roots, ['c', 'a', 'd', 'b'], 'a').map((r) => r.id)).toEqual([
      'c',
      'd',
      'b'
    ])
  })
  it('keeps roots without a saved position after ordered ones, in mount order', () => {
    expect(moveTargetRoots(roots, ['d'], 'b').map((r) => r.id)).toEqual(['d', 'a', 'c'])
  })
})

describe('createLatestRequestGuard (search)', () => {
  it('only the newest request may apply its results', () => {
    const guard = createLatestRequestGuard()
    const slow = guard.next()
    const fast = guard.next()
    expect(guard.isCurrent(fast)).toBe(true)
    expect(guard.isCurrent(slow)).toBe(false)
  })
})

const status = (rootId: string, extra: Partial<GitRepoStatus>): GitRepoStatus => ({
  rootId,
  rootName: rootId,
  isGitRepo: true,
  state: 'Synced',
  branch: 'main',
  ahead: 0,
  behind: 0,
  files: [],
  conflictedFiles: [],
  ...extra
})

describe('applySyncResults (git sync)', () => {
  it('keeps an error per repo until that repo syncs cleanly', () => {
    const first = applySyncResults({}, [
      status('a', { state: 'Error', errorMessage: 'rejected: non-fast-forward' }),
      status('b', {})
    ])
    expect(first).toEqual({ a: 'rejected: non-fast-forward' })
    const second = applySyncResults(first, [status('a', {}), status('b', { state: 'Offline', errorMessage: 'Could not resolve host' })])
    expect(second).toEqual({ b: 'Could not resolve host' })
  })
  it('shows an Error state even without a message', () => {
    expect(applySyncResults({}, [status('a', { state: 'Error' })])).toEqual({ a: 'Sync failed.' })
  })
})

describe('errorMessageOf', () => {
  it('strips the Electron IPC prefix', () => {
    expect(
      errorMessageOf(new Error("Error invoking remote method 'doc:create': Error: \"a.md\" already exists"))
    ).toBe('"a.md" already exists')
    expect(errorMessageOf('plain')).toBe('plain')
  })
})

describe('runReportingErrors', () => {
  it('reports what happened and what to do, and returns false on failure', async () => {
    const report = vi.fn()
    const ok = await runReportingErrors(
      async () => {
        throw new Error('EACCES: permission denied')
      },
      { what: 'Could not rename "a.md"', hint: 'Check that the file is not open elsewhere.' },
      report
    )
    expect(ok).toBe(false)
    expect(report).toHaveBeenCalledWith(
      'Could not rename "a.md": EACCES: permission denied. Check that the file is not open elsewhere.'
    )
  })
  it('returns true and reports nothing on success', async () => {
    const report = vi.fn()
    expect(await runReportingErrors(async () => {}, { what: 'x', hint: 'y' }, report)).toBe(true)
    expect(report).not.toHaveBeenCalled()
  })
})

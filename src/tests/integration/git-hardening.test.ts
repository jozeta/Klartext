import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { GitRepoInstance } from '../../main/git/repo-instance'
import { RecoveryService } from '../../main/recovery/recovery-service'

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8' })
}

function makeRepo(dir: string): void {
  fs.mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '--initial-branch=main')
  git(dir, 'config', 'user.name', 'Klartext Test')
  git(dir, 'config', 'user.email', 'test@klartext.local')
}

describe('Git: a root that is a subfolder of a repository', () => {
  let tmp: string
  let repo: string
  let sub: string

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-gitsub-')))
    repo = path.join(tmp, 'repo')
    sub = path.join(repo, 'sub')
    makeRepo(repo)
    fs.mkdirSync(sub)
    fs.writeFileSync(path.join(sub, 'a.md'), 'line\n')
    fs.writeFileSync(path.join(repo, 'outside.md'), 'line\n')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'init')
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('reports status paths relative to the root and hides files outside it', async () => {
    fs.writeFileSync(path.join(sub, 'a.md'), 'changed\n')
    fs.writeFileSync(path.join(repo, 'outside.md'), 'changed\n')
    const instance = new GitRepoInstance('r1', 'Sub', sub)
    const status = await instance.getStatus()
    expect(status.isGitRepo).toBe(true)
    expect(status.files.map((f) => f.relativePath)).toEqual(['a.md'])
    expect(status.state).toBe('Modified')
  })

  it('detects and aborts a merge for a subfolder root', async () => {
    git(repo, 'checkout', '-q', '-b', 'other')
    fs.writeFileSync(path.join(sub, 'a.md'), 'other\n')
    git(repo, 'commit', '-q', '-am', 'other')
    git(repo, 'checkout', '-q', 'main')
    fs.writeFileSync(path.join(sub, 'a.md'), 'main\n')
    git(repo, 'commit', '-q', '-am', 'main')
    try {
      git(repo, 'merge', 'other')
    } catch {
      // expected conflict
    }
    expect(fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD'))).toBe(true)

    const instance = new GitRepoInstance('r1', 'Sub', sub)
    const conflicted = await instance.getStatus()
    expect(conflicted.conflictedFiles).toEqual(['a.md'])
    const after = await instance.abortMergeOrRebase()
    expect(fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD'))).toBe(false)
    expect(after.conflictedFiles).toEqual([])
  })

  it('shares one command queue between two roots in the same repository', async () => {
    const other = path.join(repo, 'other')
    fs.mkdirSync(other)
    const a = new GitRepoInstance('r1', 'Sub', sub)
    const b = new GitRepoInstance('r2', 'Other', other)
    expect(await a.getQueueKey()).toBe(await b.getQueueKey())

    // Interleaved index writes from both roots must not collide on index.lock.
    const ops: Promise<unknown>[] = []
    for (let i = 0; i < 8; i++) {
      fs.writeFileSync(path.join(sub, `s${i}.md`), `${i}\n`)
      fs.writeFileSync(path.join(other, `o${i}.md`), `${i}\n`)
      ops.push(a.stageFiles([`s${i}.md`]), b.stageFiles([`o${i}.md`]))
    }
    await expect(Promise.all(ops)).resolves.toBeDefined()
  })

  it('snapshots pre-merge files under root-relative paths', async () => {
    const recovery = new RecoveryService(path.join(tmp, 'userdata'))
    const spy = vi.spyOn(recovery, 'saveSnapshot')
    fs.writeFileSync(path.join(sub, 'a.md'), 'local edit\n')
    const instance = new GitRepoInstance('r1', 'Sub', sub, recovery)
    await instance.pull()
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ relativePath: 'a.md', content: 'local edit\n', reason: 'pre-merge' })
    )
  })
})

describe('Git: checkout never treats a branch name as a file', () => {
  let tmp: string

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-gitco-')))
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('refuses a "branch" that is really a file name and keeps local edits', async () => {
    makeRepo(tmp)
    fs.writeFileSync(path.join(tmp, 'notes.md'), 'committed\n')
    git(tmp, 'add', '-A')
    git(tmp, 'commit', '-q', '-m', 'init')
    fs.writeFileSync(path.join(tmp, 'notes.md'), 'unsaved work\n')

    const instance = new GitRepoInstance('r1', 'Repo', tmp)
    await expect(instance.checkoutBranch('notes.md')).rejects.toThrow()
    expect(fs.readFileSync(path.join(tmp, 'notes.md'), 'utf-8')).toBe('unsaved work\n')
  })

  it('still switches to a real branch', async () => {
    makeRepo(tmp)
    fs.writeFileSync(path.join(tmp, 'notes.md'), 'committed\n')
    git(tmp, 'add', '-A')
    git(tmp, 'commit', '-q', '-m', 'init')
    git(tmp, 'branch', 'feature')
    const instance = new GitRepoInstance('r1', 'Repo', tmp)
    const status = await instance.checkoutBranch('feature')
    expect(status.branch).toBe('feature')
  })
})

describe('Recovery: pre-merge snapshots are kept apart from crash-recovery snapshots', () => {
  let tmp: string
  let recovery: RecoveryService

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-recov-'))
    recovery = new RecoveryService(tmp)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('a pre-merge snapshot does not overwrite a pending autosave snapshot', async () => {
    await recovery.saveSnapshot({ rootId: 'r', relativePath: 'a.md', content: 'unsaved buffer' })
    await recovery.saveSnapshot({
      rootId: 'r',
      relativePath: 'a.md',
      content: 'file before merge',
      reason: 'pre-merge'
    })
    const listed = await recovery.listSnapshots()
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({ content: 'unsaved buffer', reason: 'autosave-buffer' })
    const preMerge = await recovery.listPreMergeSnapshots()
    expect(preMerge).toHaveLength(1)
    expect(preMerge[0].content).toBe('file before merge')
  })

  it('never offers pre-merge snapshots as crash recovery', async () => {
    await recovery.saveSnapshot({ rootId: 'r', relativePath: 'b.md', content: 'x', reason: 'pre-merge' })
    expect(await recovery.listSnapshots()).toEqual([])
  })

  it('expires pre-merge snapshots after seven days', async () => {
    const now = Date.now()
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now - 8 * 24 * 3600 * 1000)
    await recovery.saveSnapshot({ rootId: 'r', relativePath: 'old.md', content: 'x', reason: 'pre-merge' })
    spy.mockReturnValue(now)
    await recovery.saveSnapshot({ rootId: 'r', relativePath: 'new.md', content: 'y', reason: 'pre-merge' })
    const kept = await recovery.listPreMergeSnapshots()
    expect(kept.map((s) => s.relativePath)).toEqual(['new.md'])
  })
})

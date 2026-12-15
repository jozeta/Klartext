import fs from 'fs'
import path from 'path'
import { simpleGit, type SimpleGit } from 'simple-git'
import type {
  GitCommitLogEntry,
  GitFileStatus,
  GitPullStrategy,
  GitRepoStateType,
  GitRepoStatus
} from '../../shared/types'
import { hasConflictMarkers, resolveAllConflictHunksInText, resolveConflictHunkInText } from './conflict-resolver'
import { atomicWriteFile } from '../workspace/multi-root-registry'
import { RecoveryService } from '../recovery/recovery-service'
import { MultiRootPathGuard } from '../security/path-guard'
import {
  GITHUB_AUTH_ENV_KEYS,
  SAFE_DIFF_FLAGS,
  SAFE_GIT_CONFIG,
  SAFE_GIT_UNSAFE_OPTIONS,
  findDangerousConfigKey,
  networkEnv,
  runWithAuthFallback,
  gitDisabledMessage,
  redactCredentials
} from './git-safety'

/** Thrown when a repository's own config names programs git would run. */
export class GitDisabledError extends Error {}

/** Where a root sits inside its repository (a root can be a subfolder of a repo). */
interface RepoLayout {
  /** Absolute, canonical path of the repository's work tree. */
  topLevel: string
  /** Absolute path of the git directory (`.git`, or the worktree's git dir). */
  gitDir: string
  /** The root's path inside the work tree, with a trailing `/`, or `''` at the top. */
  prefix: string
}

/**
 * Command queues keyed by repository work tree, so two roots inside the same repository never run
 * git at the same time (both would fight over `.git/index.lock`).
 */
const repoQueues = new Map<string, Promise<unknown>>()

const GUARDED_ENV_KEYS = new Set(['EDITOR', 'VISUAL', 'PAGER', 'PREFIX', 'SSH_ASKPASS'])

/**
 * Creates a simple-git client with Klartext's safe overrides. `extraEnv` carries one-off
 * `GIT_CONFIG_*` entries (the GitHub auth header) that must never be written to `.git/config`.
 */
export function createSafeGit(baseDir: string | undefined, extraEnv: Record<string, string> = {}): SimpleGit {
  const useEnv = Object.keys(extraEnv).length > 0
  const git = simpleGit({
    ...(baseDir ? { baseDir } : {}),
    binary: 'git',
    maxConcurrentProcesses: 1,
    config: SAFE_GIT_CONFIG,
    unsafe: { ...SAFE_GIT_UNSAFE_OPTIONS, ...(useEnv ? { allowUnsafeConfigEnvCount: true } : {}) },
    ...(useEnv ? { allowEnvironment: GITHUB_AUTH_ENV_KEYS } : {})
  })
  if (useEnv) {
    // simple-git drops these from the ambient environment anyway (and refuses them when passed
    // explicitly), so leave them out the same way.
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) {
      const upper = k.toUpperCase()
      if (v === undefined || upper.startsWith('GIT_') || GUARDED_ENV_KEYS.has(upper)) continue
      env[k] = v
    }
    git.env({ ...env, ...extraEnv })
  }
  return git
}

export class GitRepoInstance {
  private git: SimpleGit
  private isSyncing = false
  private lastSyncAt?: number
  private lastError?: string
  private pathGuard?: MultiRootPathGuard
  private layout?: RepoLayout

  constructor(
    public readonly rootId: string,
    public rootName: string,
    public readonly rootPath: string,
    private recoveryService?: RecoveryService,
    private getGithubToken?: () => string | null | undefined
  ) {
    this.git = createSafeGit(this.rootPath)
  }

  setGithubTokenProvider(provider?: () => string | null | undefined): void {
    this.getGithubToken = provider
  }

  /**
   * A GitHub token for this root alone, held in memory only (a clone whose token the user chose
   * not to save). It is used before the saved token.
   */
  private sessionToken?: string

  setSessionToken(token: string | undefined): void {
    this.sessionToken = token?.trim() || undefined
  }

  /**
   * Runs a network command with the user's own git credentials, and retries once with the GitHub
   * token Klartext holds (this root's session token, else the saved one) only after an
   * authentication error. Git never waits on a terminal prompt.
   */
  private runNetwork<T>(op: (git: SimpleGit) => Promise<T>): Promise<T> {
    let token: string | null | undefined = this.sessionToken
    if (!token) {
      try {
        token = this.getGithubToken?.()
      } catch {
        token = undefined
      }
    }
    return runWithAuthFallback(op, (t) => createSafeGit(this.rootPath, networkEnv(t)), token)
  }

  /** Finds the repository containing the root; cached once found. */
  private async resolveLayout(): Promise<RepoLayout | null> {
    if (this.layout) return this.layout
    try {
      const out = await this.git.raw(['rev-parse', '--show-toplevel', '--absolute-git-dir', '--show-prefix'])
      const [topLevel, gitDir, prefix = ''] = out.split(/\r?\n/)
      if (!topLevel || !gitDir) return null
      this.layout = { topLevel: topLevel.trim(), gitDir: gitDir.trim(), prefix: prefix.trim() }
      return this.layout
    } catch {
      return null
    }
  }

  /** The key of the command queue this root uses: its repository's work tree. */
  async getQueueKey(): Promise<string> {
    const layout = await this.resolveLayout()
    if (layout) return layout.topLevel
    try {
      return fs.realpathSync(this.rootPath)
    } catch {
      return this.rootPath
    }
  }

  /** Maps a path from git (relative to the work tree) to the root, or null if outside it. */
  private toRootRelative(repoPath: string): string | null {
    const prefix = this.layout?.prefix ?? ''
    if (!prefix) return repoPath
    return repoPath.startsWith(prefix) ? repoPath.slice(prefix.length) : null
  }

  private filterToRoot(paths: string[]): string[] {
    return paths.map((p) => this.toRootRelative(p)).filter((p): p is string => p !== null)
  }

  /**
   * Refuses to run git when the repository's own config names programs git would run
   * (core.fsmonitor, filters, diff drivers, sshCommand, credential helpers, includes, …).
   */
  private async assertSafeRepoConfig(): Promise<void> {
    let listing: string
    try {
      listing = await this.git.raw(['config', '--list', '--show-scope', '--no-includes'])
    } catch {
      // Fail closed: if this is a repository whose settings we can't read with scopes (for
      // example an old git without --show-scope), fall back to the local file alone, and refuse
      // git when even that can't be read. Only a folder that isn't a repository is skipped.
      try {
        const prefix = (scope: string, text: string) =>
          text
            .split('\n')
            .filter((line) => line.length > 0)
            .map((line) => `${scope}\t${line}`)
        const local = await this.git.raw(['config', '--local', '--list', '--no-includes'])
        let worktree = ''
        try {
          // Without extensions.worktreeConfig this repeats the local file, which is harmless.
          worktree = await this.git.raw(['config', '--worktree', '--list', '--no-includes'])
        } catch {
          if (/^extensions\.worktreeconfig=(true|yes|on|1)$/im.test(local)) throw new Error('worktree config unreadable')
        }
        listing = [...prefix('local', local), ...prefix('worktree', worktree)].join('\n')
      } catch {
        const isRepo = await this.git
          .raw(['rev-parse', '--git-dir'])
          .then(() => true)
          .catch(() => false)
        if (!isRepo) return
        throw new GitDisabledError(
          "Git disabled for this folder: Klartext couldn't read its .git/config to check it is safe. Update Git or check the file."
        )
      }
    }
    const worktreeIsRoot = /^(local|worktree)\tcore\.worktree=/im.test(listing)
      ? await this.worktreeContainsRoot()
      : false
    const key = findDangerousConfigKey(listing, { worktreeIsRoot })
    if (key) throw new GitDisabledError(gitDisabledMessage(key))
  }

  /**
   * True when git's work tree (which `core.worktree` sets) is exactly this root, as git itself sets
   * up for a submodule. A `core.worktree` pointing anywhere else is refused.
   */
  private async worktreeContainsRoot(): Promise<boolean> {
    try {
      // .native expands Windows 8.3 short names the way git reports paths; compare without case there.
      const canon = (p: string) => {
        const real = fs.realpathSync.native(p)
        return process.platform === 'win32' ? real.toLowerCase() : real
      }
      const top = canon((await this.git.raw(['rev-parse', '--show-toplevel'])).trim())
      const root = canon(this.rootPath)
      // Exact match only: a work tree above the root would let a crafted repository make git
      // read folders outside it (a subfolder inside a submodule therefore has no git).
      return path.relative(top, root) === ''
    } catch {
      return false
    }
  }

  /**
   * Resolves a repository-relative path from the renderer through the same confinement rules as
   * every other file operation (no `..` escapes, no symlinks pointing outside the root).
   */
  private resolveInRepo(relativePath: string): string {
    if (!this.pathGuard) {
      const guard = new MultiRootPathGuard()
      guard.registerRoot({ id: this.rootId, name: this.rootName, path: this.rootPath })
      this.pathGuard = guard
    }
    return this.pathGuard.resolveScopedEntryPath(this.rootId, relativePath)
  }

  /**
   * Validates every path in a Git file list before it reaches the file system or git. Paths are
   * always passed to git after `--`, so a file named like an option (`--force`) stays a file name.
   */
  private assertPathsInRepo(files?: string[]): void {
    for (const rel of files ?? []) {
      if (rel === '.') continue
      this.resolveInRepo(rel)
    }
  }

  /**
   * Serializes all Git operations per repository so concurrent clicks or background fetches
   * never collide on `.git/index.lock`.
   */
  private async enqueue<T>(task: () => Promise<T>): Promise<T> {
    const key = await this.getQueueKey()
    const run = async (): Promise<T> => {
      await this.assertSafeRepoConfig()
      return task()
    }
    const previous = repoQueues.get(key) ?? Promise.resolve()
    const next = previous.then(run, run)
    const tail = next.then(
      () => undefined,
      () => undefined
    )
    repoQueues.set(key, tail)
    void tail.then(() => {
      if (repoQueues.get(key) === tail) repoQueues.delete(key)
    })
    return next
  }

  async isGitRepository(): Promise<boolean> {
    const gitMarker = path.join(this.rootPath, '.git')
    if (fs.existsSync(gitMarker)) return true
    try {
      return await this.git.checkIsRepo()
    } catch {
      return false
    }
  }

  async initRepo(): Promise<GitRepoStatus> {
    await this.enqueue(async () => {
      await this.git.init()
    })
    this.layout = undefined
    return this.getStatus()
  }

  async getStatus(): Promise<GitRepoStatus> {
    try {
      return await this.readStatus()
    } catch (err) {
      if (!(err instanceof GitDisabledError)) throw err
      return {
        rootId: this.rootId,
        rootName: this.rootName,
        isGitRepo: true,
        state: 'Error',
        branch: 'unknown',
        ahead: 0,
        behind: 0,
        files: [],
        conflictedFiles: [],
        errorMessage: err.message
      }
    }
  }

  private async readStatus(): Promise<GitRepoStatus> {
    return this.enqueue(async () => {
      const isRepo = await this.isGitRepository()
      if (!isRepo) {
        return {
          rootId: this.rootId,
          rootName: this.rootName,
          isGitRepo: false,
          state: 'Not a Git Repo',
          branch: 'local',
          ahead: 0,
          behind: 0,
          files: [],
          conflictedFiles: []
        }
      }

      try {
        await this.resolveLayout()
        const status = await this.git.status()
        // Porcelain paths are relative to the work tree; a root may be a subfolder of it.
        const conflicted = this.filterToRoot(status.conflicted)
        const files: GitFileStatus[] = []
        for (const f of status.files) {
          const relativePath = this.toRootRelative(f.path)
          if (relativePath === null) continue
          files.push({
            relativePath,
            index: f.index,
            workingDir: f.working_dir,
            isConflicted:
              conflicted.includes(relativePath) ||
              f.index === 'U' ||
              f.working_dir === 'U' ||
              (f.index === 'A' && f.working_dir === 'A')
          })
        }
        const staged = this.filterToRoot(status.staged)
        const modified = this.filterToRoot(status.modified)
        const deleted = this.filterToRoot(status.deleted)
        const notAdded = this.filterToRoot(status.not_added)

        // Also inspect modified markdown files for raw conflict markers
        const conflictedSet = new Set<string>(conflicted)
        for (const f of files) {
          if (f.isConflicted) conflictedSet.add(f.relativePath)
          const abs = path.join(this.rootPath, f.relativePath)
          if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
            try {
              const content = await fs.promises.readFile(abs, 'utf-8')
              if (hasConflictMarkers(content)) {
                conflictedSet.add(f.relativePath)
                f.isConflicted = true
              }
            } catch {
              // Binary file or unreadable
            }
          }
        }

        const conflictedFiles = Array.from(conflictedSet)
        let state: GitRepoStateType = 'Synced'

        if (this.isSyncing) {
          state = 'Syncing'
        } else if (conflictedFiles.length > 0) {
          state = 'Merge Conflict'
        } else if (this.lastError) {
          if (/auth|permission|403|401|credential/i.test(this.lastError)) {
            state = 'Auth Required'
          } else if (/could not resolve host|offline|network/i.test(this.lastError)) {
            state = 'Offline'
          } else {
            state = 'Error'
          }
        } else if (status.ahead > 0 && status.behind > 0) {
          state = 'Diverged'
        } else if (staged.length > 0) {
          state = 'Staged'
        } else if (modified.length > 0 || deleted.length > 0) {
          state = 'Modified'
        } else if (notAdded.length > 0) {
          state = 'Untracked'
        } else if (status.ahead > 0) {
          state = 'Ahead'
        } else if (status.behind > 0) {
          state = 'Behind'
        }

        return {
          rootId: this.rootId,
          rootName: this.rootName,
          isGitRepo: true,
          state,
          branch: status.current || 'HEAD',
          tracking: status.tracking || undefined,
          ahead: status.ahead,
          behind: status.behind,
          files,
          conflictedFiles,
          lastSyncAt: this.lastSyncAt,
          errorMessage: this.lastError ? redactCredentials(this.lastError) : undefined
        }
      } catch (err: any) {
        return {
          rootId: this.rootId,
          rootName: this.rootName,
          isGitRepo: true,
          state: 'Error',
          branch: 'unknown',
          ahead: 0,
          behind: 0,
          files: [],
          conflictedFiles: [],
          errorMessage: redactCredentials(err?.message || String(err))
        }
      }
    })
  }

  async stageFiles(files?: string[]): Promise<GitRepoStatus> {
    await this.enqueue(async () => {
      const targetFiles = files && files.length > 0 ? files : ['.']
      this.assertPathsInRepo(targetFiles)
      // Prevent staging files that still contain unresolved <<<<<<< conflict markers
      for (const rel of targetFiles) {
        if (rel === '.') continue
        const abs = this.resolveInRepo(rel)
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          const text = await fs.promises.readFile(abs, 'utf-8')
          if (hasConflictMarkers(text)) {
            throw new Error(
              `Cannot stage "${rel}" while it still contains unresolved conflict markers (<<<<<<<)`
            )
          }
        }
      }
      await this.git.raw(['add', '--', ...targetFiles])
      this.lastError = undefined
    })
    return this.getStatus()
  }

  async unstageFiles(files?: string[]): Promise<GitRepoStatus> {
    await this.enqueue(async () => {
      const targetFiles = files && files.length > 0 ? files : ['.']
      this.assertPathsInRepo(targetFiles)
      await this.git.reset(['HEAD', '--', ...targetFiles])
    })
    return this.getStatus()
  }

  async getDiff(relativePath?: string): Promise<string> {
    return this.enqueue(async () => {
      if (relativePath) {
        this.assertPathsInRepo([relativePath])
        return await this.git.diff([...SAFE_DIFF_FLAGS, '--', relativePath])
      }
      return await this.git.diff([...SAFE_DIFF_FLAGS, '--', '.'])
    })
  }

  async commit(message: string, files?: string[]): Promise<GitRepoStatus> {
    await this.enqueue(async () => {
      if (files && files.length > 0) {
        this.assertPathsInRepo(files)
        await this.git.raw(['add', '--', ...files])
      }
      await this.git.commit(message)
      this.lastError = undefined
    })
    return this.getStatus()
  }

  private async snapshotModifiedFilesBeforeMerge(): Promise<void> {
    if (!this.recoveryService) return
    try {
      await this.resolveLayout()
      const status = await this.git.status()
      for (const f of status.files) {
        const relativePath = this.toRootRelative(f.path)
        if (relativePath === null) continue
        const abs = path.join(this.rootPath, relativePath)
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          const content = await fs.promises.readFile(abs, 'utf-8')
          await this.recoveryService.saveSnapshot({
            rootId: this.rootId,
            relativePath,
            content,
            reason: 'pre-merge'
          })
        }
      }
    } catch {
      // Non-fatal
    }
  }

  async fetch(): Promise<GitRepoStatus> {
    await this.enqueue(async () => {
      try {
        await this.runNetwork((git) => git.fetch())
        this.lastError = undefined
      } catch (err: any) {
        this.lastError = err?.message || String(err)
      }
    })
    return this.getStatus()
  }

  async pull(strategy: GitPullStrategy = 'merge'): Promise<GitRepoStatus> {
    await this.enqueue(async () => {
      this.isSyncing = true
      await this.snapshotModifiedFilesBeforeMerge()
      try {
        const options = strategy === 'rebase' ? { '--rebase': 'true' } : { '--no-rebase': null }
        await this.runNetwork((git) => git.pull(undefined, undefined, options as any))
        this.lastError = undefined
        this.lastSyncAt = Date.now()
      } catch (err: any) {
        const msg = err?.message || String(err)
        if (!/CONFLICT|Merge conflict/i.test(msg)) {
          this.lastError = msg
        } else {
          this.lastError = undefined
        }
      } finally {
        this.isSyncing = false
      }
    })
    return this.getStatus()
  }

  async push(): Promise<GitRepoStatus> {
    await this.enqueue(async () => {
      this.isSyncing = true
      try {
        const status = await this.git.status()
        if (status.conflicted.length > 0) {
          throw new Error('Cannot push while repository has unresolved merge conflicts')
        }
        await this.runNetwork((git) => git.push())
        this.lastError = undefined
        this.lastSyncAt = Date.now()
      } catch (err: any) {
        this.lastError = err?.message || String(err)
      } finally {
        this.isSyncing = false
      }
    })
    return this.getStatus()
  }

  async sync(strategy: GitPullStrategy = 'merge'): Promise<GitRepoStatus> {
    await this.fetch()
    const afterPull = await this.pull(strategy)
    if (afterPull.state === 'Merge Conflict' || afterPull.state === 'Error') {
      return afterPull
    }
    if (afterPull.ahead > 0) {
      return await this.push()
    }
    return afterPull
  }

  async resolveConflictInFile(params: {
    relativePath: string
    hunkIndex?: number
    resolution: 'current' | 'incoming' | 'both' | 'custom'
    customContent?: string
  }): Promise<{ updatedContent: string; remainingConflicts: number; status: GitRepoStatus }> {
    const absPath = this.resolveInRepo(params.relativePath)
    const raw = await fs.promises.readFile(absPath, 'utf-8')

    let updated: string
    if (params.hunkIndex !== undefined || params.resolution === 'custom') {
      updated = resolveConflictHunkInText(
        raw,
        params.resolution,
        params.hunkIndex ?? 0,
        params.customContent
      )
    } else {
      updated = resolveAllConflictHunksInText(raw, params.resolution)
    }

    await atomicWriteFile(absPath, updated)

    if (!hasConflictMarkers(updated)) {
      await this.enqueue(async () => {
        await this.git.raw(['add', '--', params.relativePath])
      })
    }

    const status = await this.getStatus()
    return {
      updatedContent: updated,
      remainingConflicts: status.conflictedFiles.length,
      status
    }
  }

  async abortMergeOrRebase(): Promise<GitRepoStatus> {
    await this.enqueue(async () => {
      const layout = await this.resolveLayout()
      if (!layout) return
      const gitDir = layout.gitDir
      if (fs.existsSync(path.join(gitDir, 'MERGE_HEAD'))) {
        await this.git.raw(['merge', '--abort'])
      } else if (
        fs.existsSync(path.join(gitDir, 'rebase-merge')) ||
        fs.existsSync(path.join(gitDir, 'rebase-apply'))
      ) {
        await this.git.raw(['rebase', '--abort'])
      }
      this.lastError = undefined
    })
    return this.getStatus()
  }

  async listBranches(): Promise<{ current: string; all: string[] }> {
    return this.enqueue(async () => {
      const isRepo = await this.isGitRepository()
      if (!isRepo) return { current: 'local', all: [] }
      const summary = await this.git.branchLocal()
      return { current: summary.current, all: summary.all }
    })
  }

  async checkoutBranch(branch: string, createNew = false): Promise<GitRepoStatus> {
    await this.enqueue(async () => {
      if (createNew) {
        await this.git.checkoutLocalBranch(branch)
      } else {
        // `--` ends the revision list, so a name that is really a file never restores that file.
        await this.git.raw(['checkout', branch, '--'])
      }
    })
    return this.getStatus()
  }

  async getLog(maxCount = 30): Promise<GitCommitLogEntry[]> {
    return this.enqueue(async () => {
      const isRepo = await this.isGitRepository()
      if (!isRepo) return []
      try {
        const log = await this.git.log({ maxCount })
        return log.all.map((entry) => ({
          hash: entry.hash,
          date: entry.date,
          message: entry.message,
          authorName: entry.author_name,
          authorEmail: entry.author_email,
          rootId: this.rootId,
          rootName: this.rootName
        }))
      } catch {
        return []
      }
    })
  }
}

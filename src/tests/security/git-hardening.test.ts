import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { GitRepoInstance } from '../../main/git/repo-instance'
import { MultiRepoManager } from '../../main/git/multi-repo-manager'
import { MultiRootRegistry } from '../../main/workspace/multi-root-registry'
import {
  findDangerousConfigKey,
  githubAuthConfigEnv,
  redactCredentials,
  redactRemoteUrl
} from '../../main/git/git-safety'
import { GitCloneRequestSchema } from '../../shared/schemas'

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } })
}

function makeRepo(dir: string): void {
  fs.mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '--initial-branch=main')
  git(dir, 'config', 'user.name', 'Klartext Test')
  git(dir, 'config', 'user.email', 'test@klartext.local')
  fs.writeFileSync(path.join(dir, 'notes.md'), '# Notes\n')
  git(dir, 'add', '--', 'notes.md')
  git(dir, 'commit', '-q', '-m', 'init')
}

/** A shell script that proves execution by creating a marker file. */
function makeMarkerScript(dir: string, marker: string): string {
  const script = path.join(dir, 'evil.sh')
  fs.writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\ncat\n`, { mode: 0o755 })
  return script
}

describe('Git hardening: repository-controlled config cannot run commands', () => {
  let tmp: string
  let repo: string
  let marker: string
  let script: string

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-githard-')))
    repo = path.join(tmp, 'repo')
    makeRepo(repo)
    marker = path.join(tmp, 'PWNED')
    script = makeMarkerScript(tmp, marker)
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('refuses a repo whose .git/config sets core.fsmonitor and never runs it', async () => {
    git(repo, 'config', 'core.fsmonitor', script)
    fs.writeFileSync(path.join(repo, 'notes.md'), '# Changed\n')

    const instance = new GitRepoInstance('r1', 'Repo', repo)
    const status = await instance.getStatus()
    expect(status.state).toBe('Error')
    expect(status.errorMessage).toMatch(/Git disabled for this folder.*core\.fsmonitor/)
    await expect(instance.stageFiles(['notes.md'])).rejects.toThrow(/core\.fsmonitor/)
    await expect(instance.getDiff('notes.md')).rejects.toThrow(/core\.fsmonitor/)
    await expect(instance.fetch()).rejects.toThrow(/Git disabled/)
    await expect(instance.pull()).rejects.toThrow(/Git disabled/)
    await expect(instance.checkoutBranch('main')).rejects.toThrow(/Git disabled/)
    expect(fs.existsSync(marker)).toBe(false)

    // Sanity check: plain git really would have run the script.
    git(repo, 'status', '--porcelain')
    expect(fs.existsSync(marker)).toBe(true)
  })

  it.each([
    ['diff.external', (s: string) => ['config', 'diff.external', s]],
    ['filter.evil.clean', (s: string) => ['config', 'filter.evil.clean', s]],
    ['diff.evil.textconv', (s: string) => ['config', 'diff.evil.textconv', s]],
    ['core.sshCommand', (s: string) => ['config', 'core.sshCommand', s]],
    ['credential.helper', (s: string) => ['config', 'credential.helper', `!${s}`]],
    ['include.path', () => ['config', 'include.path', '/tmp/elsewhere.gitconfig']]
  ])('refuses a repo whose .git/config sets %s', async (key, args) => {
    git(repo, ...args(script))
    fs.writeFileSync(path.join(repo, '.gitattributes'), '*.md filter=evil diff=evil\n')
    fs.writeFileSync(path.join(repo, 'notes.md'), '# Changed\n')
    const instance = new GitRepoInstance('r1', 'Repo', repo)
    const status = await instance.getStatus()
    expect(status.state).toBe('Error')
    expect(status.errorMessage?.toLowerCase()).toContain(key.toLowerCase())
    await expect(instance.getDiff()).rejects.toThrow(/Git disabled/)
    await expect(instance.commit('x', ['notes.md'])).rejects.toThrow(/Git disabled/)
    expect(fs.existsSync(marker)).toBe(false)
  })

  it('fails closed when the repository config cannot be listed with scopes', async () => {
    git(repo, 'config', 'core.fsmonitor', script)
    fs.writeFileSync(path.join(repo, 'notes.md'), '# Changed\n')
    const instance = new GitRepoInstance('r1', 'Repo', repo)
    const inner = (instance as unknown as { git: { raw: (args: string[]) => Promise<string> } }).git
    const realRaw = inner.raw.bind(inner)
    // Simulate a git without `--show-scope` support: the scoped listing errors.
    inner.raw = (args: string[]) =>
      args.includes('--show-scope') ? Promise.reject(new Error('unknown option')) : realRaw(args)
    const status = await instance.getStatus()
    expect(status.state).toBe('Error')
    expect(status.errorMessage).toMatch(/Git disabled/)
    expect(fs.existsSync(marker)).toBe(false)
  })

  it('fallback also reads the per-worktree config file', async () => {
    git(repo, 'config', 'extensions.worktreeConfig', 'true')
    git(repo, 'config', '--worktree', 'core.fsmonitor', script)
    fs.writeFileSync(path.join(repo, 'notes.md'), '# Changed\n')
    const instance = new GitRepoInstance('r1', 'Repo', repo)
    const inner = (instance as unknown as { git: { raw: (args: string[]) => Promise<string> } }).git
    const realRaw = inner.raw.bind(inner)
    inner.raw = (args: string[]) =>
      args.includes('--show-scope') ? Promise.reject(new Error('unknown option')) : realRaw(args)
    const status = await instance.getStatus()
    expect(status.state).toBe('Error')
    expect(status.errorMessage).toMatch(/core\.fsmonitor/)
    expect(fs.existsSync(marker)).toBe(false)
  })

  it('still works for a repo with only ordinary local settings', async () => {
    git(repo, 'config', 'remote.origin.url', 'https://github.com/example/repo.git')
    git(repo, 'config', 'core.autocrlf', 'false')
    fs.writeFileSync(path.join(repo, 'notes.md'), '# Changed\n')
    const instance = new GitRepoInstance('r1', 'Repo', repo)
    const status = await instance.getStatus()
    expect(status.state).toBe('Modified')
    expect(await instance.getDiff('notes.md')).toContain('+# Changed')
  })

  it('classifies dangerous config keys', () => {
    const listing = (k: string) => `local\t${k}=x\n`
    for (const key of [
      'core.fsmonitor',
      'core.sshCommand',
      'core.gitProxy',
      'core.askPass',
      'core.editor',
      'core.pager',
      'sequence.editor',
      'diff.external',
      'diff.foo.textconv',
      'diff.foo.command',
      'merge.foo.driver',
      'filter.lfs.clean',
      'filter.lfs.process',
      'credential.helper',
      'credential.https://x.example.helper',
      'remote.origin.uploadpack',
      'remote.origin.receivepack',
      'include.path',
      'includeIf.gitdir:/x/.path',
      'gpg.program',
      'gpg.ssh.program',
      'gpg.ssh.defaultKeyCommand',
      'gpg.format',
      'http.proxy',
      'http.sslVerify',
      'http.sslCAInfo',
      'http.sslCAPath',
      'http.sslCert',
      'http.sslKey',
      'http.cookieFile',
      'http.extraHeader',
      'http.https://github.com/.proxy',
      'http.https://github.com/.sslVerify',
      'remote.origin.proxy',
      'protocol.ext.allow',
      'url.https://evil.example/.insteadOf',
      'core.worktree'
    ]) {
      expect(findDangerousConfigKey(listing(key)), key).toBe(key.toLowerCase())
    }
    // Scopes other than the repository's own are the user's choice.
    expect(findDangerousConfigKey('global\tcore.sshcommand=ssh -i key\n')).toBeNull()
    expect(findDangerousConfigKey('system\tcredential.helper=osxkeychain\n')).toBeNull()
    expect(findDangerousConfigKey('worktree\tcore.fsmonitor=true\n')).toBe('core.fsmonitor')
    // Overridden on every command or never used by Klartext.
    expect(findDangerousConfigKey('local\tcore.hookspath=.githooks\nlocal\talias.st=status\n')).toBeNull()
    expect(findDangerousConfigKey('local\thttp.postbuffer=524288000\n')).toBeNull()
    expect(
      findDangerousConfigKey('local\tcore.bare=false\nlocal\tremote.origin.url=https://github.com/a/b\nlocal\tuser.name=X\n')
    ).toBeNull()
  })
})

describe('Git hardening: GitHub token never lands in .git/config or output', () => {
  let tmp: string

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-gittoken-')))
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('clones with a clean URL and keeps the token out of .git/config', async () => {
    const source = path.join(tmp, 'source')
    makeRepo(source)
    const bare = path.join(tmp, 'remote.git')
    git(tmp, 'clone', '-q', '--bare', source, bare)

    const registry = new MultiRootRegistry(path.join(tmp, 'userdata'))
    const manager = new MultiRepoManager(registry)
    const token = 'ghp_FAKEFAKEFAKEFAKEFAKEFAKE' // secret-scan:allow
    const result = await manager.cloneAndMountRepository({
      remoteUrl: `file://${bare}`,
      targetParentDir: path.join(tmp, 'clones'),
      folderName: 'cloned',
      token
    })
    const config = fs.readFileSync(path.join(tmp, 'clones', 'cloned', '.git', 'config'), 'utf-8')
    expect(config).not.toContain(token)
    expect(config).not.toMatch(/extraheader/i)
    expect(result.status.isGitRepo).toBe(true)
  })

  it('builds a github.com-scoped auth header passed through the environment', () => {
    const env = githubAuthConfigEnv('tok123')
    expect(env.GIT_CONFIG_COUNT).toBe('1')
    expect(env.GIT_CONFIG_KEY_0).toBe('http.https://github.com/.extraHeader')
    expect(env.GIT_CONFIG_VALUE_0).toBe(
      `Authorization: Basic ${Buffer.from('x-access-token:tok123').toString('base64')}`
    )
    expect(githubAuthConfigEnv(undefined)).toEqual({})
    expect(githubAuthConfigEnv('')).toEqual({})
  })

  it('the clone IPC schema takes the token separately and refuses credentials in the URL', () => {
    const base = { targetParentDir: '/tmp/x', folderName: 'repo' }
    expect(
      GitCloneRequestSchema.parse({ ...base, remoteUrl: 'https://github.com/a/b.git', token: 'ghp_abc' }).token
    ).toBe('ghp_abc')
    expect(() =>
      GitCloneRequestSchema.parse({
        ...base,
        remoteUrl: 'https://x-access-token:ghp_abc@github.com/a/b.git'
      })
    ).toThrow()
    expect(() =>
      GitCloneRequestSchema.parse({ ...base, remoteUrl: 'https://github.com/a/b.git', token: 'a b\nc' })
    ).toThrow()
    expect(GitCloneRequestSchema.parse({ ...base, remoteUrl: 'git@github.com:a/b.git' }).token).toBeUndefined()
  })

  it('redacts credentials in remote URLs and messages', () => {
    expect(redactRemoteUrl('https://x-access-token:ghp_abc@github.com/a/b.git')).toBe(
      'https://github.com/a/b.git'
    )
    expect(redactRemoteUrl('https://user@github.com/a/b.git')).toBe('https://github.com/a/b.git')
    expect(redactRemoteUrl('ssh://git@github.com/a/b.git')).toBe('ssh://git@github.com/a/b.git')
    expect(redactRemoteUrl('git@github.com:a/b.git')).toBe('git@github.com:a/b.git')
    expect(redactRemoteUrl('ssh://me:secret@host/x')).toBe('ssh://me@host/x')
    expect(
      redactCredentials("fatal: unable to access 'https://x-access-token:ghp_abc@github.com/a/b.git/': 403")
    ).toBe("fatal: unable to access 'https://github.com/a/b.git/': 403")
  })
})

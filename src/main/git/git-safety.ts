/**
 * Hardening for running git in folders that may come from someone else (cloned or downloaded
 * repositories). A repository's own `.git/config` can name programs that git runs on ordinary
 * commands (`core.fsmonitor` on `status`, `filter.*.clean` on `add`, `diff.external` on `diff`,
 * `core.sshCommand` on `fetch`, …). Klartext never runs git in a repository whose local config sets
 * any such key, and adds safe overrides on every command as a second layer.
 */

/** `-c` overrides added to every git command Klartext runs. */
export const SAFE_GIT_CONFIG = ['core.hooksPath=/dev/null', 'core.fsmonitor=false']

/** simple-git refuses these `-c` keys unless allowed; we only allow the ones we set ourselves. */
export const SAFE_GIT_UNSAFE_OPTIONS = {
  allowUnsafeHooksPath: true,
  allowUnsafeFsMonitor: true
} as const

/** Environment keys simple-git must let through for network commands and the GitHub auth header. */
export const GITHUB_AUTH_ENV_KEYS = [
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_KEY_0',
  'GIT_CONFIG_VALUE_0',
  'GIT_TERMINAL_PROMPT'
]

/** Flags for `git diff` so no external diff program or textconv filter runs. */
export const SAFE_DIFF_FLAGS = ['--no-ext-diff', '--no-textconv']

const DANGEROUS_EXACT = new Set([
  'core.fsmonitor',
  'core.sshcommand',
  'core.gitproxy',
  'core.askpass',
  'core.editor',
  'core.pager',
  'core.worktree',
  'core.alternaterefscommand',
  'sequence.editor',
  'diff.external',
  'credential.helper',
  'include.path'
])

const DANGEROUS_PATTERNS: RegExp[] = [
  /^diff\..+\.(textconv|command)$/,
  /^merge\..+\.driver$/,
  /^filter\..+\.(clean|smudge|process)$/,
  /^credential\..+\.helper$/,
  /^remote\..+\.(uploadpack|receivepack)$/,
  // Every gpg.* key: gpg.program, gpg.<format>.program, gpg.ssh.defaultKeyCommand, …
  /^gpg\./,
  // Transport settings that could send a token through a proxy or past TLS checks.
  /^http\.(.+\.)?(proxy|proxyauthmethod|proxysslcert|proxysslkey|proxysslcainfo|sslverify|sslcainfo|sslcapath|sslcert|sslkey|sslbackend|sslcertpasswordprotected|cookiefile|savecookies|extraheader|curloptresolve|emptyauth|followredirects)$/,
  /^remote\..+\.proxy$/,
  // git-lfs reads these from the repository config and runs the program they name.
  /^lfs\.customtransfer\..+\.(path|args)$/,
  /^lfs\.(.+\.)?standalonetransferagent$/,
  /^lfs\.extension\..+\.(clean|smudge)$/,
  /^includeif\..+\.path$/,
  /^protocol\./,
  /^url\..+\.(insteadof|pushinsteadof)$/
]

function isDangerousKey(key: string): boolean {
  return DANGEROUS_EXACT.has(key) || DANGEROUS_PATTERNS.some((re) => re.test(key))
}

/**
 * Parses `git config --list --show-scope --no-includes` output and returns the first key from the
 * repository's own config (scopes `local` and `worktree`) that can make git run a program, rewrite
 * where it connects, or read config from elsewhere. Global and system config are the user's own.
 */
export function findDangerousConfigKey(
  listing: string,
  options: { worktreeIsRoot?: boolean } = {}
): string | null {
  for (const line of listing.split('\n')) {
    const tab = line.indexOf('\t')
    if (tab < 0) continue
    const scope = line.slice(0, tab)
    if (scope !== 'local' && scope !== 'worktree') continue
    const entry = line.slice(tab + 1)
    const eq = entry.indexOf('=')
    const key = (eq < 0 ? entry : entry.slice(0, eq)).trim().toLowerCase()
    // Git writes core.worktree itself for submodules; it is only a risk when it points elsewhere.
    if (key === 'core.worktree' && options.worktreeIsRoot) continue
    if (isDangerousKey(key)) return key
  }
  return null
}

export function gitDisabledMessage(key: string): string {
  return `Git disabled for this folder: its .git/config sets ${key}, which can run programs. Remove that setting to use Git in Klartext.`
}

/**
 * Environment that gives one git command a GitHub token as an HTTP header for github.com only.
 * Passed through `GIT_CONFIG_*` so the token never appears in process arguments or `.git/config`.
 */
export function githubAuthConfigEnv(token: string | null | undefined): Record<string, string> {
  if (!token) return {}
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`
  }
}

/** Removes credentials from a URL's userinfo (`https://user:token@host` → `https://host`). */
export function redactRemoteUrl(url: string): string {
  return url.replace(
    /\b([a-z][a-z0-9+.-]*):\/\/([^/@\s'"]+)@/gi,
    (_m, scheme: string, userinfo: string) => {
      if (/^https?$/i.test(scheme)) return `${scheme}://`
      const user = userinfo.split(':')[0]
      return `${scheme}://${user}@`
    }
  )
}

/** Redacts every credential-bearing URL inside free text such as a git error message. */
export function redactCredentials(text: string): string {
  return redactRemoteUrl(text)
}

/** Environment for a network command: never prompt on a terminal; add the token header if given. */
export function networkEnv(token: string | null | undefined): Record<string, string> {
  return { GIT_TERMINAL_PROMPT: '0', ...githubAuthConfigEnv(token) }
}

/** True for git errors that mean the remote wants (other) credentials. */
export function isGitAuthError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /authentication failed|could not read (username|password)|terminal prompts disabled|repository not found|invalid username or password|returned error: 40[13]|permission denied \(publickey/i.test(
    message
  )
}

/**
 * Runs a network command with the user's own git credentials first, and only after an
 * authentication error retries once with the GitHub token Klartext holds. A stale or narrowly
 * scoped token then never breaks a repository the user's own credentials can reach.
 */
export async function runWithAuthFallback<C, T>(
  op: (client: C) => Promise<T>,
  makeClient: (token: string | undefined) => C,
  token: string | null | undefined
): Promise<T> {
  try {
    return await op(makeClient(undefined))
  } catch (err) {
    if (!token || !isGitAuthError(err)) throw err
    return op(makeClient(token))
  }
}

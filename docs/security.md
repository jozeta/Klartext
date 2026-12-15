# Klartext Security Model & Threat Mitigation

## 1. Electron Hardening
- All `BrowserWindow` instances run with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`.
- Content Security Policy (CSP) in `src/renderer/index.html`:
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: klartext-asset:; font-src 'self' data:; connect-src 'self'`.
- Arbitrary navigation (`will-navigate`) and `setWindowOpenHandler` are intercepted; only verified `https:` and `mailto:` URLs are opened in the system browser via `shell.openExternal`.

## 2. Multi-Root Path Confinement (`path-guard.ts`)
- Every root directory mounted by the user is canonicalized via `fs.realpathSync`.
- Sensitive system paths (`/etc`, `/System`, `C:\Windows`, `~/.ssh`, `~/.gnupg`, `~/.aws`) are explicitly blocked from being mounted—even via symlinks or `.klartext-workspace` manifests.
- Every file read, write, delete, rename, or `klartext-asset://` request must pass `MultiRootPathGuard.resolveScopedPath(rootId, relativePath)`, which blocks `..` traversal, NUL bytes, cross-root escape, and symlink escape outside the owning root's `realPath`.
- Operations on a single entry (write, create, delete, rename, cross-root move) use `resolveScopedEntryPath()`, which also refuses a path that resolves to the root folder itself (`.`, `sub/..`), so a bad path can never delete or overwrite a whole root.
- Git file lists (stage, unstage, diff, commit) and merge-conflict resolution go through the same guard (`GitRepoInstance.resolveInRepo`), and paths are passed to git after `--`.
- The renderer never chooses an output file: exports and workspace manifests are saved and opened through native dialogs shown by the main process, and loading a manifest always asks before its folders are mounted. Missing root folders are never created when a saved workspace or a manifest is restored.
- Symlinks inside a root are listed only when their target stays inside the root; each symlinked folder is expanded at most once per listing.
- Tests: `src/tests/security/path-confinement.test.ts`, `src/tests/integration/file-operations-safety.test.ts`.

## 3. Markdown, HTML, and SVG Sanitization
Documents, SVG files and Mermaid sources come from the workspace, which can contain files from others
(cloned repos, downloads), so their content is untrusted.

- Markdown is parsed via `unified`/`remark` and sanitized with `rehype-sanitize` (an allow-list on the
  syntax tree) plus defense-in-depth stripping of `<script>`, `<iframe>`, `<object>`, `<embed>`, inline
  `on*` event attributes, and dangerous URL schemes (`javascript:`, `vbscript:`, `file:`, `data:text/html`).
  The allow-list names hast properties (`className`, `ariaHidden`, `strokeLineCap`, `dataWikilink`), not
  HTML attribute names; a hyphenated entry never matches (test: `src/tests/unit/render-regressions.test.ts`).
  The defense-in-depth pass (`stripUnsafeAttributes()` in `src/shared/markdown/pipeline.ts`) only edits
  attributes inside start tags, never text, so code that shows `onerror=` is displayed as written. It
  matters for the HTML export, which the main process writes from the pipeline output without DOMPurify.
- Mermaid runs in `securityLevel: 'strict'`.
- **Every HTML sink in the renderer is sanitized last, right before insertion, with DOMPurify**
  (`src/renderer/security/sanitize-markup.ts`; bundled from npm, no network loads). A regex block-list is
  never the last line of defense. Profiles:
  - `sanitizeMermaidSvg`: Mermaid output (SVG + HTML labels in `<foreignObject>`, Mermaid's `<style>`).
    The Mermaid cache only stores this output.
  - `sanitizeSvgDocument`: SVG files in the visual asset viewer (SVG only, no `<foreignObject>`, no SMIL
    animation).
  - `sanitizePreviewHtml`: the Markdown preview, slides (including their Mermaid SVG) and inline KaTeX
    widgets (HTML + SVG + MathML, `klartext-asset:` URLs). Forms are removed.
  - In all profiles `<use>` may only reference `#ids` inside the same SVG.
- `sanitizeSvgContent()` (regex, in `src/shared`) is only used by the main process for SVG it writes or
  serves through `klartext-asset://`, which the renderer loads as `<img>` (no scripting); it must not be
  used for markup that is inserted into the DOM.
- Sinks whose value is escaped text plus fixed markup (code highlighting, live-preview tables, bundled
  icons) are marked `reviewed: <why>` in the code. ESLint's `no-unsanitized` rule fails on any new
  unreviewed `innerHTML`/`outerHTML`/`insertAdjacentHTML`; `dangerouslySetInnerHTML` sinks carry a plain
  `// reviewed: <why>` comment. Tests: `src/tests/security/dom-sinks.test.ts`.
- If a renderer XSS ever got through, the injected script would have the whole `window.klartext` bridge:
  read, write and delete documents in every mounted root, commit and push with Git, change settings, and
  send data out via the Web Clipper/URL metadata fetch or `openExternalUrl`. It would not get Node, `fs`
  or a shell (`contextIsolation`, `sandbox`, no `nodeIntegration`; template commands still need the
  native confirmation dialog). The CSP (`script-src 'self'`, no `'unsafe-inline'`) blocks inline event
  handlers and `javascript:` URLs as a second layer.

## 4. Subprocess & AI Loopback Security
- Credentials are stored only through Electron `safeStorage` (Keychain / Credential Manager / Secret Service). If OS encryption isn't available, storing a credential fails instead of falling back to a readable encoding.
- Closing the window or quitting first asks the renderer to write pending autosaves (`EVENT_FLUSH_PENDING_SAVES` → `APP_FLUSH_DONE`, Zod-validated request id, 3 s timeout so a hung renderer can't block quitting; `src/main/ipc/flush-before-close.ts`).
- Git operations execute via `simple-git` with argument arrays (`shell: false`) and `-c core.hooksPath=/dev/null -c core.fsmonitor=false` so untrusted repositories cannot execute malicious `.git/hooks` or an fsmonitor program (`src/main/git/git-safety.ts`).
- A repository's own config is untrusted too. Before every git command Klartext reads `git config --list --show-scope --no-includes`; if the repository's `local` or `worktree` config sets a key that can run a program, redirect where git connects or reads config, or move the work tree (`core.fsmonitor`, `core.sshCommand`, `core.gitProxy`, `core.askPass`, `core.editor`, `core.pager`, `core.worktree`, `sequence.editor`, `diff.external`, `diff.*.textconv`, `diff.*.command`, `merge.*.driver`, `filter.*.clean/smudge/process`, `credential.helper`, `credential.*.helper`, `remote.*.uploadpack/receivepack`, every `gpg.*` key, the HTTP transport keys that could send a token through a proxy or past TLS checks (`http.[<url>.]proxy`, `sslVerify`, `sslCAInfo`, `sslCAPath`, `sslCert`, `sslKey`, `cookieFile`, `extraHeader`, …) and `remote.*.proxy`, the git-lfs keys that name a program (`lfs.customtransfer.*.path/args`, `lfs.[<url>.]standalonetransferagent`, `lfs.extension.*.clean/smudge`), `include.path`, `includeIf.*.path`, `protocol.*`, `url.*.insteadOf/pushInsteadOf`), git is disabled for that folder and the Git panel shows "Git disabled for this folder: its .git/config sets <key>". `core.worktree` is allowed only when git's work tree is the root or contains it (git writes it itself for submodules). Global and system config are the user's own and are not checked. If the scoped listing fails, Klartext falls back to `git config --local --list`, and refuses git for the folder when even that can't be read (fail closed). `git diff` also runs with `--no-ext-diff --no-textconv`. Tests: `src/tests/security/git-hardening.test.ts`.
- All git commands for one repository share one serialized queue, keyed by the repository's work tree, so two roots inside the same repository never collide on `.git/index.lock`. A root can be a subfolder of a repository: status paths are mapped to the root and files outside it are left out.
- GitHub tokens are never put in a remote URL (git would store it in `.git/config` as `remote.origin.url`). The clone wizard sends the token separately (the clone IPC schema refuses an http(s) URL with credentials in it); main passes it as a `http.https://github.com/.extraHeader` through `GIT_CONFIG_*` environment variables for that one command only, so it is sent only to github.com and appears neither in process arguments nor in any config file. Fetch, pull, push and a clone without a typed token first run with the user's own git credentials (and `GIT_TERMINAL_PROMPT=0`), and retry once with a token only after an authentication error: the token typed into the clone wizard (kept in memory for that repository until quit, whether or not it is saved), else the saved `github.pat`. A stale or narrowly scoped token therefore never breaks a repository the user's own credentials reach. Remote URLs and git error messages shown to the renderer or printed by `<% git_remote %>` have credentials in their userinfo removed.
- `MultiRootPathGuard.validateLoopbackUrl()` verifies that Local AI requests target `127.0.0.1`, `localhost`, or `[::1]` unless the user explicitly enables non-loopback servers, preventing SSRF.
- AI outputs pass through `sanitizeAndCleanAIOutput()` and require explicit user approval in the inline diff review flow.
- Template commands: power-template variables that run programs (`<% exec: %>`, `<% sh: %>`, `<% bash: %>`, `<% applescript: %>`, …), fetch URLs (`<% url: %>`, `<% json_url: %>`, …) or read environment variables (`<% env:NAME %>`) are **off by default** (Settings → General → Template Commands), because a Markdown file from someone else can contain them. When enabled, the main process still shows a native dialog listing exactly what will run before anything executes; the renderer cannot skip either check. Blocked variables are replaced with a `[blocked: …]` note. The working folder must be inside a mounted root (`resolveTemplateCwd`). Policy: `src/main/security/template-command-policy.ts`, tests: `src/tests/security/template-commands.test.ts`.

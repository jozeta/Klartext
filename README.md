# Klartext

Version: **1.6.1**

**Klartext** is a fast, local-first, cross-platform Markdown editor for macOS, Windows, and Linux. It combines a single-buffer **CodeMirror 6** editing engine (**Source**, **Live Inline Rich / Preview**, and **Split View** modes), interactive **Mermaid** diagrams with a built-in **Visual Diagram Builder**, **Multi-Root Workspaces** with strict per-root asset portability, **Concurrent Multi-Repository Git synchronization**, and an optional **Local AI Assistant** (`127.0.0.1` via Ollama or LM Studio) with a built-in **Hardware & Model Advisor** for English and Swedish.

![Klartext Inline Rich Overview & Frontmatter Inspector](docs/screenshots/01-inline-rich-overview.png)

---

## Screenshots
<table>
<tr>
<td align="center"><img src="docs/screenshots/01-inline-rich-overview.png" alt="Live Inline Rich mode with the Frontmatter Inspector" width="100%"><br><sub>Live Inline Rich mode with the Frontmatter Inspector</sub></td>
<td align="center"><img src="docs/screenshots/02-split-view-katex-math.png" alt="Split View with KaTeX math" width="100%"><br><sub>Split View with KaTeX math</sub></td>
<td align="center"><img src="docs/screenshots/03-syntax-highlighted-code.png" alt="Syntax-highlighted code blocks" width="100%"><br><sub>Syntax-highlighted code blocks</sub></td>
</tr>
<tr>
<td align="center"><img src="docs/screenshots/04-mermaid-diagrams.png" alt="Interactive Mermaid diagrams" width="100%"><br><sub>Interactive Mermaid diagrams</sub></td>
<td align="center"><img src="docs/screenshots/05-dark-mode-white-paper.png" alt="Dark mode with white paper canvas" width="100%"><br><sub>Dark mode with white paper canvas</sub></td>
<td align="center"><img src="docs/screenshots/06-local-ai-hardware-advisor.png" alt="Local AI assistant and Hardware Advisor" width="100%"><br><sub>Local AI assistant and Hardware Advisor</sub></td>
</tr>
</table>

## What's new in 1.6.1

- Klartext has its own icon, in the app, the installer and when run from source.

### 1.6.0

A safety release from a full bug check:

- Security: a repository's own Git settings can no longer make Klartext run programs, and a GitHub
  token is never written into a cloned repository.
- Files keep their Windows (CRLF) line endings, and renaming, moving or deleting a file while it is
  still saving never puts your edits in the wrong place.
- **Delete** asks first and moves items to the Trash.
- Editing properties, tags, tables or diagrams changes only what you edit; the visual diagram
  builder never rewrites a diagram it can't fully show.
- Errors from Git sync, commits, renames and settings are shown instead of silently ignored.
- Much faster typing in long documents with formulas, diagrams and tables.
- Opening Klartext a second time brings the running window to the front.

Older versions: see [CHANGELOG.md](CHANGELOG.md).

---

## Feature Tour

### 1. Live Inline Rich Mode, Multi-Root Explorer & Frontmatter Inspector
Edit Markdown directly in a live preview buffer where syntax tokens automatically hide on inactive lines and reveal on the active cursor line. Inspect and edit YAML metadata in the resizable right-hand **Frontmatter Properties** panel.
- Hover over any root folder's `Local` or Git branch badge in the left sidebar to inspect its full filesystem path, or **double-click** the badge to open that root folder directly in Finder.


### 2. Split View Mode & KaTeX Scientific Mathematics
Work side-by-side with synchronized scrolling and a draggable, persistent split divider between your raw CodeMirror 6 source buffer and a sanitized live preview featuring inline and display **KaTeX** equations ($E = mc^2$, Gaussian distributions, Maxwell's equations, and matrices).


### 3. Syntax-Highlighted Code Blocks with Line Numbers
Fenced code blocks render with compact row numbers, language badges, and Technical Nordic syntax highlighting across TypeScript, Rust, Python, SQL, Bash, and JSON.


### 4. Interactive Mermaid Diagrams & Visual Diagram Builder
Render Flowcharts, Sequence Diagrams, and State Diagrams inline. Click **Visual Builder** on any Mermaid block—or open the **Visual Diagram Builder** from the floating formatting bar—to start from a clean, auto-expanding 2D canvas where you can draw shapes and connectors that generate standard Mermaid syntax automatically.


### 5. Dark Mode with Optional White Paper Canvas & Callout Blocks
Switch seamlessly between Light and Dark themes, and optionally enable **White Paper Background in Dark Mode** (`View → White Paper Background in Dark Mode`) to keep the surrounding UI chrome dark while writing on a crisp light sheet across the full scrollable document height.


### 6. Bilingual Local AI Assistant & Hardware Model Advisor (English & Svenska)
Connect strictly over loopback (`127.0.0.1`) to **Ollama** or **LM Studio** with zero cloud dependencies. The built-in **Hardware & Model Advisor** inspects system RAM and recommends vetted English & Swedish models (`gemma4:12b`, `qwen3:8b`, `mistral-small:24b`, `gemma4:26b`, `bge-m3`), paired with bilingual spellcheck (`en-US`, `sv-SE`, `de-DE`, `es-ES`, `fr-FR`) offering word explanations and synonyms.


---

## Showcase Markdown File Structure (`showcase/`)

Klartext launches with a **clean slate** on first run (no pre-mounted folders or default files). If you want to explore a pre-built example workspace, open the repository's [`showcase/`](showcase/) folder via `File → Open Folder…`:

```text
showcase/
├── Welcome.md
├── 01-Editing-and-Typography/
│   ├── 01-Typography-and-Callouts.md            # Headings, formatting, GitHub Callouts & Wiki-links
│   ├── 02-Tables-and-Checklists.md              # Interactive GFM tables & clickable task checkboxes
│   └── 03-Frontmatter-Properties.md             # Two-way synced YAML Frontmatter metadata
├── 02-Code-and-Mathematics/
│   ├── 01-Syntax-Highlighted-Code.md            # TypeScript, Rust, and Python code blocks with line numbers
│   └── 02-KaTeX-Scientific-Math.md              # Inline & block KaTeX mathematical equations
├── 03-Diagrams-and-Visuals/
│   ├── 01-Mermaid-Diagrams.md                   # Flowcharts, Sequence, and State diagrams + Visual Builder
│   └── 02-Vector-Drawings-and-Assets.md         # Per-root SVG & image assets with interactive resize handles
├── 04-Local-AI-and-Spellcheck/
│   └── 01-Bilingual-AI-and-Spellcheck-SV-EN.md  # English & Svenska AI actions & spellcheck playground
├── 05-Multi-Root-and-Git/
│   └── 01-Multi-Root-and-Git-Sync.md            # Multi-root manifests, asset migration & Git conflict lenses
└── assets/
    └── images/
        └── nordic-workspace-preview.svg         # Vector preview asset scoped to the root folder
```

---

## Key Architectural Highlights

1. **Technical Nordic UI & Persistent Layout State:**
   - Clean-slate first launch with frameless native window chrome, draggable titlebar regions (including the `Klartext` title and empty space to the right of page tabs), configurable page tab placement (above the editor or inline on the top menu row), and horizontal tab overflow scroll controls (`<` `>`).
   - Automatically remembers window position, size, maximized/fullscreen state, open tabs, active tab, sidebar widths, Split View divider ratio, and all view/typography settings across restarts.
2. **Multi-Root Workspaces & Per-Root Asset Scoping:**
   - Mount multiple folders into a unified workspace and save portable `.klartext-workspace` manifests.
   - Hover over a root's `Local` / Git badge to view its full filesystem path, or double-click the badge to open the folder in Finder.
   - Pasted or dropped images and vector assets are saved strictly inside the active document's owning root (`<ActiveRoot>/assets/`).
   - Moving a Markdown file across roots automatically detects referenced local assets and offers to migrate them and rewrite relative links.
3. **Concurrent Multi-Repository Git & Isolated Conflict Resolution:**
   - Independent `GitRepoInstance` controllers per root folder with per-repo mutexes and `core.hooksPath=/dev/null` hardening.
   - **Sync All Repositories** runs `fetch -> pull -> push` concurrently across all mounted Git repositories (`Promise.allSettled`), with inline conflict resolution lenses (`Accept Current`, `Accept Incoming`, `Accept Both`).

---

## Development & Packaging Commands

```bash
# Install dependencies
npm install

# Start Electron development mode with hot reload
npm run dev

# Run TypeScript typechecking & ESLint
npm run typecheck
npm run lint

# Run Vitest unit, security, and integration test suites
npm test

# Build production Main, Preload, and Renderer bundles
npm run build

# Run Playwright Electron End-to-End tests
npm run test:e2e

# Package & code-sign standalone desktop application bundle (dist/mac-arm64/Klartext.app)
npm run package
```

---

## Documentation Index

- [Architecture Overview](docs/architecture.md)
- [Security & Threat Model](docs/security.md)
- [Markdown Compatibility Matrix](docs/markdown-compatibility.md)
- [Local AI Setup & Swedish/English Model Guide](docs/local-ai-guide.md)
- [Testing & Verification Guide](docs/testing.md)
- [Release & Packaging Process](docs/release-process.md)
- [Changelog](CHANGELOG.md)

---

## License

Released under the [MIT License](LICENSE).

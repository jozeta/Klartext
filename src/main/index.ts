import fs from 'fs'
import path from 'path'
import { app, BrowserWindow, Menu, nativeImage, protocol, safeStorage, shell } from 'electron'
import { IPC_CHANNELS } from '../shared/constants'
import { MultiRootRegistry } from './workspace/multi-root-registry'
import { AssetAndDocumentService } from './assets/asset-service'
import { RecoveryService } from './recovery/recovery-service'
import { MultiRootWatcher } from './watcher/multi-root-watcher'
import { MultiRootSearchService } from './search/search-service'
import { MultiRepoManager } from './git/multi-repo-manager'
import { LocalAIOrchestrator } from './ai/orchestrator'
import { SettingsAndCredentialService } from './settings/settings-service'
import { ExportService } from './export/export-service'
import { registerAllIpcHandlers } from './ipc/handlers'
import { requestRendererFlush } from './ipc/flush-before-close'
import { seedShowcaseDirectory } from '../shared/showcase/seed-showcase'
import { claimSingleInstance } from './single-instance'

// Register custom scheme privileges before app ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'klartext-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
])

let mainWindow: BrowserWindow | null = null
// Set when the user quits (Cmd+Q, menu, app.quit()); window close handlers then finish the quit.
let quitRequested = false

// The single-instance lock is tied to Electron's userData folder. A custom data folder (used by the
// E2E tests and for portable setups) gets its own Electron folder, and so its own lock, so it can run
// next to a normal Klartext without either one quitting.
if (process.env.KLARTEXT_USER_DATA_DIR) {
  app.setPath('userData', path.join(path.resolve(process.env.KLARTEXT_USER_DATA_DIR), 'electron'))
}
const hasSingleInstanceLock = claimSingleInstance(app, () => mainWindow)

function createDefaultStarterWorkspace(registry: MultiRootRegistry, userDataDir: string): void {
  const starterDir = path.join(userDataDir, 'Starter-Workspace')
  seedShowcaseDirectory(starterDir, false)

  if (registry.getState().roots.length > 0) return

  registry.addRoot({
    id: 'root-starter',
    name: 'Starter Notes',
    path: starterDir,
    assetDir: 'assets'
  })
}

/** The icon for runs from source; undefined in the packaged app, or when the file can't be read. */
function devIcon(): Electron.NativeImage | undefined {
  if (app.isPackaged) return undefined
  // From the bundle (out/main), not app.getAppPath(): that is out/main itself when started as a file.
  const image = nativeImage.createFromPath(path.join(__dirname, '../../build/icon.png'))
  return image.isEmpty() ? undefined : image
}

function createWindow(
  preloadPath: string,
  settingsService: SettingsAndCredentialService
): BrowserWindow {
  const isMac = process.platform === 'darwin'
  const savedBounds = settingsService.getSettings().windowBounds

  const win = new BrowserWindow({
    ...(typeof savedBounds?.x === 'number' && typeof savedBounds?.y === 'number'
      ? { x: savedBounds.x, y: savedBounds.y }
      : {}),
    width: savedBounds?.width && savedBounds.width >= 760 ? savedBounds.width : 1360,
    height: savedBounds?.height && savedBounds.height >= 500 ? savedBounds.height : 860,
    minWidth: 760,
    minHeight: 500,
    title: 'Klartext',
    // The packaged app has the icon in its program file; run from source it has to be named.
    icon: devIcon(),
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 12, y: 10 } }
      : {
          titleBarOverlay: {
            color: '#00000000',
            symbolColor: '#687580',
            height: 36
          }
        }),
    backgroundColor: '#F5F6F7',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  })

  if (savedBounds?.isMaximized) {
    win.maximize()
  }
  if (savedBounds?.isFullScreen) {
    win.setFullScreen(true)
  }

  let saveBoundsTimer: ReturnType<typeof setTimeout> | null = null
  const persistWindowBoundsNow = () => {
    if (win.isDestroyed()) return
    try {
      const isMaximized = win.isMaximized()
      const isFullScreen = win.isFullScreen()
      const normalBounds =
        isMaximized || isFullScreen ? win.getNormalBounds() : win.getBounds()
      settingsService.updateSettings({
        windowBounds: {
          x: normalBounds.x,
          y: normalBounds.y,
          width: Math.max(760, normalBounds.width),
          height: Math.max(500, normalBounds.height),
          isMaximized,
          isFullScreen
        }
      }).catch((err) => {
        console.warn('Could not save the window position:', err?.message ?? err)
      })
    } catch {
      // Ignore if window state is unavailable during shutdown
    }
  }

  const schedulePersistWindowBounds = () => {
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer)
    saveBoundsTimer = setTimeout(persistWindowBoundsNow, 120)
  }

  win.on('resize', schedulePersistWindowBounds)
  win.on('move', schedulePersistWindowBounds)
  win.on('maximize', schedulePersistWindowBounds)
  win.on('unmaximize', schedulePersistWindowBounds)
  win.on('enter-full-screen', schedulePersistWindowBounds)
  win.on('leave-full-screen', schedulePersistWindowBounds)
  // Let the renderer write autosaves that are still waiting for their debounce timer before the
  // window closes (or the app quits), so the last edits aren't lost.
  let flushedBeforeClose = false
  let flushInProgress = false
  win.on('close', (event) => {
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer)
    persistWindowBoundsNow()
    if (flushedBeforeClose || win.webContents.isDestroyed() || win.webContents.isCrashed()) return
    event.preventDefault()
    if (flushInProgress) return
    flushInProgress = true
    void requestRendererFlush((payload) =>
      win.webContents.send(IPC_CHANNELS.EVENT_FLUSH_PENDING_SAVES, payload)
    ).finally(() => {
      flushInProgress = false
      flushedBeforeClose = true
      if (quitRequested) app.quit()
      else if (!win.isDestroyed()) win.close()
    })
  })

  // Block arbitrary navigation and open validated external links in system browser
  win.webContents.on('will-navigate', (event, navigationUrl) => {
    const currentUrl = win.webContents.getURL()
    if (navigationUrl !== currentUrl) {
      event.preventDefault()
      try {
        const parsed = new URL(navigationUrl)
        if (parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
          shell.openExternal(navigationUrl)
        }
      } catch {
        // Ignore invalid URL
      }
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
        shell.openExternal(url)
      }
    } catch {
      // Ignore
    }
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return win
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return
  const icon = devIcon()
  if (icon) app.dock?.setIcon(icon)
  const userDataDir = process.env.KLARTEXT_USER_DATA_DIR || app.getPath('userData')
  const registry = new MultiRootRegistry(userDataDir)
  if (process.env.KLARTEXT_SEED_STARTER === '1') {
    createDefaultStarterWorkspace(registry, userDataDir)
  }

  const assetService = new AssetAndDocumentService(registry)
  const recoveryService = new RecoveryService(userDataDir)
  const watcher = new MultiRootWatcher()
  const searchService = new MultiRootSearchService(registry)
  const gitManager = new MultiRepoManager(registry, recoveryService)
  const settingsService = new SettingsAndCredentialService(userDataDir, safeStorage)
  const aiOrchestrator = new LocalAIOrchestrator(() => settingsService.getSettings(), searchService)
  const exportService = new ExportService(registry)

  // Register secure klartext-asset://<rootId>/<relativePath> protocol handler
  protocol.handle('klartext-asset', async (request) => {
    try {
      const parsed = new URL(request.url)
      const rawRootId = decodeURIComponent(parsed.hostname)
      const matchedRoot = registry
        .getState()
        .roots.find((r) => r.id.toLowerCase() === rawRootId.toLowerCase())
      const rootId = matchedRoot ? matchedRoot.id : rawRootId
      const relPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, '')
      const absPath = registry.pathGuard.resolveScopedPath(rootId, relPath)
      const data = await fs.promises.readFile(absPath)
      const ext = path.extname(absPath).toLowerCase()
      const mime =
        ext === '.svg'
          ? 'image/svg+xml'
          : ext === '.png'
            ? 'image/png'
            : ext === '.jpg' || ext === '.jpeg'
              ? 'image/jpeg'
              : ext === '.gif'
                ? 'image/gif'
                : ext === '.webp'
                  ? 'image/webp'
                  : ext === '.pdf'
                    ? 'application/pdf'
                    : 'application/octet-stream'

      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Cache-Control': 'no-cache'
        }
      })
    } catch {
      return new Response('Forbidden or Not Found', { status: 403 })
    }
  })

  registerAllIpcHandlers(
    {
      registry,
      assetService,
      recoveryService,
      watcher,
      searchService,
      gitManager,
      aiOrchestrator,
      settingsService,
      exportService
    },
    () => mainWindow
  )

  const preloadPath = path.join(__dirname, '../preload/index.js')
  mainWindow = createWindow(preloadPath, settingsService)

  const sendMenuAction = (action: string) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.EVENT_MENU_ACTION, action)
    }
  }

  const menuTemplate: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Open new workspace...',
          accelerator: 'CmdOrCtrl+O',
          click: () => sendMenuAction('open-folder')
        },
        {
          label: 'Add Git Workspace...',
          click: () => sendMenuAction('open-git-workspace-wizard')
        },
        {
          label: 'Create a New Dynamic Workspace...',
          click: () => sendMenuAction('open-dynamic-workspace-wizard')
        },
        { type: 'separator' },
        {
          label: 'Export to Standalone HTML...',
          accelerator: 'CmdOrCtrl+Shift+E',
          click: () => sendMenuAction('export-html')
        },
        {
          label: 'Export to PDF...',
          accelerator: 'CmdOrCtrl+Alt+E',
          click: () => sendMenuAction('export-pdf')
        },
        { type: 'separator' },
        { role: 'close' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: () => sendMenuAction('undo')
        },
        {
          label: 'Redo',
          accelerator: 'CmdOrCtrl+Shift+Z',
          click: () => sendMenuAction('redo')
        },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        {
          label: 'Insert',
          submenu: [
            { label: 'Table (2 × 2)', click: () => sendMenuAction('editor:table-2x2') },
            { label: 'Table (3 × 3)', click: () => sendMenuAction('editor:table-3x3') },
            { label: 'Table (4 × 4)', click: () => sendMenuAction('editor:table-4x4') },
            { type: 'separator' },
            { label: 'Note Callout (> [!NOTE])', click: () => sendMenuAction('editor:callout-note') },
            { label: 'Tip Callout (> [!TIP])', click: () => sendMenuAction('editor:callout-tip') },
            {
              label: 'Important Callout (> [!IMPORTANT])',
              click: () => sendMenuAction('editor:callout-important')
            },
            {
              label: 'Warning Alert (> [!WARNING])',
              click: () => sendMenuAction('editor:callout-warning')
            },
            {
              label: 'Caution Alert (> [!CAUTION])',
              click: () => sendMenuAction('editor:callout-caution')
            },
            { type: 'separator' },
            { label: 'Code Block', click: () => sendMenuAction('editor:codeblock') },
            { label: 'Inline Math ($...$)', click: () => sendMenuAction('editor:math-inline') },
            { label: 'Display Math Block ($$...$$)', click: () => sendMenuAction('editor:math-block') },
            {
              label: 'Collapsible Accordion (<details>)',
              click: () => sendMenuAction('editor:details')
            },
            { label: 'Horizontal Rule (---)', click: () => sendMenuAction('editor:hr') },
            { type: 'separator' },
            {
              label: 'Hyperlink',
              accelerator: 'CmdOrCtrl+K',
              click: () => sendMenuAction('editor:link')
            },
            { label: 'Wiki-Link ([[Doc]])', click: () => sendMenuAction('editor:wikilink') },
            { label: 'Image Reference', click: () => sendMenuAction('editor:image') },
            { label: 'Footnote ([^1])', click: () => sendMenuAction('editor:footnote') },
            { label: 'Table of Contents ([[_TOC_]])', click: () => sendMenuAction('editor:toc') },
            { label: 'YAML Frontmatter', click: () => sendMenuAction('editor:frontmatter') },
            { label: 'Current Date (YYYY-MM-DD)', click: () => sendMenuAction('editor:date') }
          ]
        },
        { type: 'separator' },
        {
          label: 'Format & Prettify Document',
          accelerator: 'CmdOrCtrl+Shift+I',
          click: () => sendMenuAction('editor:format-doc')
        },
        {
          label: 'Align All GFM Tables',
          click: () => sendMenuAction('editor:format-tables')
        },
        {
          label: 'Clear Formatting',
          click: () => sendMenuAction('editor:clear-format')
        },
        { type: 'separator' },
        {
          label: 'Open Visual Diagram Builder...',
          click: () => sendMenuAction('editor:open-mermaid-builder')
        },
        { label: 'Mermaid Flowchart', click: () => sendMenuAction('editor:mermaid') },
        { label: 'Mermaid Sequence Diagram', click: () => sendMenuAction('editor:mermaid-sequence') },
        { label: 'Mermaid State Diagram', click: () => sendMenuAction('editor:mermaid-state') },
        { label: 'Mermaid Class Diagram', click: () => sendMenuAction('editor:mermaid-class') },
        { label: 'Mermaid ER Diagram', click: () => sendMenuAction('editor:mermaid-er') },
        { label: 'Mermaid Gantt Chart', click: () => sendMenuAction('editor:mermaid-gantt') },
        { label: 'Mermaid Pie Chart', click: () => sendMenuAction('editor:mermaid-pie') },
        { label: 'Mermaid Mindmap', click: () => sendMenuAction('editor:mermaid-mindmap') }
      ]
    },
    {
      label: 'Format',
      submenu: [
        {
          label: 'Bold',
          accelerator: 'CmdOrCtrl+B',
          click: () => sendMenuAction('editor:bold')
        },
        {
          label: 'Italic',
          accelerator: 'CmdOrCtrl+I',
          click: () => sendMenuAction('editor:italic')
        },
        {
          label: 'Bold & Italic',
          click: () => sendMenuAction('editor:bold-italic')
        },
        {
          label: 'Strikethrough',
          accelerator: 'CmdOrCtrl+Shift+X',
          click: () => sendMenuAction('editor:strikethrough')
        },
        {
          label: 'Highlight (==text==)',
          accelerator: 'CmdOrCtrl+Shift+H',
          click: () => sendMenuAction('editor:highlight')
        },
        {
          label: 'Underline',
          click: () => sendMenuAction('editor:underline')
        },
        {
          label: 'Superscript',
          click: () => sendMenuAction('editor:superscript')
        },
        {
          label: 'Subscript',
          click: () => sendMenuAction('editor:subscript')
        },
        {
          label: 'Inline Code',
          click: () => sendMenuAction('editor:code')
        },
        {
          label: 'Keyboard Key (<kbd>)',
          click: () => sendMenuAction('editor:kbd')
        },
        {
          label: 'Spoiler (>!text!<)',
          click: () => sendMenuAction('editor:spoiler')
        },
        { type: 'separator' },
        { label: 'Heading 1', click: () => sendMenuAction('editor:h1') },
        { label: 'Heading 2', click: () => sendMenuAction('editor:h2') },
        { label: 'Heading 3', click: () => sendMenuAction('editor:h3') },
        { label: 'Heading 4', click: () => sendMenuAction('editor:h4') },
        { label: 'Heading 5', click: () => sendMenuAction('editor:h5') },
        { label: 'Heading 6', click: () => sendMenuAction('editor:h6') },
        { type: 'separator' },
        { label: 'Bulleted List', click: () => sendMenuAction('editor:bullet') },
        { label: 'Numbered List', click: () => sendMenuAction('editor:numbered') },
        { label: 'Task Checklist', click: () => sendMenuAction('editor:task') },
        { label: 'Definition List', click: () => sendMenuAction('editor:def-list') },
        { label: 'Blockquote', click: () => sendMenuAction('editor:quote') }
      ]
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Switch Light / Dark Mode',
          click: () => sendMenuAction('toggle-theme')
        },
        {
          label: 'Toggle Formatting Toolbar Row',
          click: () => sendMenuAction('toggle-toolbar')
        },
        {
          label: 'Toggle Bottom Status Row',
          click: () => sendMenuAction('toggle-status-bar')
        },
        { type: 'separator' },
        {
          label: 'Show Right Frontmatter Window',
          click: () => sendMenuAction('toggle-frontmatter')
        },
        {
          label: 'Show Right Templates Panel (<% %>)',
          click: () => sendMenuAction('toggle-templates')
        },
        {
          label: 'Show Right Local AI Panel',
          click: () => sendMenuAction('toggle-ai-panel')
        },
        {
          label: 'Show Right Help & Reference Panel',
          click: () => sendMenuAction('toggle-help-panel')
        },
        { type: 'separator' },
        {
          label: 'Toggle Spellcheck Underlines',
          click: () => sendMenuAction('toggle-spellcheck')
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Markdown Formatting Guide...',
          click: () => sendMenuAction('help:formatting')
        },
        {
          label: 'Dynamic Variables (<% %>) Reference...',
          click: () => sendMenuAction('help:variables')
        },
        {
          label: 'Local AI & Workspace Q&A Guide...',
          click: () => sendMenuAction('help:ai')
        },
        {
          label: 'Smart Editing & Shortcuts...',
          click: () => sendMenuAction('help:shortcuts')
        },
        { type: 'separator' },
        {
          label: 'Check for Updates...',
          click: () => sendMenuAction('help:check-updates')
        },
        {
          label: 'About Klartext...',
          click: () => sendMenuAction('help:about')
        }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow(preloadPath, settingsService)
    }
  })
})

app.on('before-quit', () => {
  quitRequested = true
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

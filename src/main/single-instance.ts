/** The parts of Electron's `app` used here (kept small so the logic can be unit-tested). */
export interface SingleInstanceApp {
  requestSingleInstanceLock(): boolean
  quit(): void
  on(event: 'second-instance', listener: () => void): unknown
}

/** The parts of a BrowserWindow needed to bring it to the front. */
export interface FocusableWindow {
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
}

/**
 * Makes sure only one Klartext runs per user data folder: two instances would write the same
 * settings, workspace state and recovery snapshots and run Git on the same repositories.
 *
 * Returns false (after asking the app to quit) when another instance already runs; that instance
 * then brings its window to the front. Opening files passed on the command line is not handled here.
 */
export function claimSingleInstance(
  app: SingleInstanceApp,
  getWindow: () => FocusableWindow | null
): boolean {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return false
  }
  app.on('second-instance', () => {
    const win = getWindow()
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  return true
}

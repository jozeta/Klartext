import { describe, it, expect, vi } from 'vitest'
import { claimSingleInstance, type SingleInstanceApp } from '../../main/single-instance'

function fakeApp(gotLock: boolean) {
  const listeners: Record<string, () => void> = {}
  const app: SingleInstanceApp = {
    requestSingleInstanceLock: vi.fn(() => gotLock),
    quit: vi.fn(),
    on: vi.fn((event: string, listener: () => void) => {
      listeners[event] = listener
    })
  }
  return { app, listeners }
}

function fakeWindow(opts: { minimized?: boolean; destroyed?: boolean } = {}) {
  return {
    isDestroyed: vi.fn(() => !!opts.destroyed),
    isMinimized: vi.fn(() => !!opts.minimized),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn()
  }
}

describe('claimSingleInstance', () => {
  it('quits at once when another instance holds the lock', () => {
    const { app } = fakeApp(false)
    expect(claimSingleInstance(app, () => null)).toBe(false)
    expect(app.quit).toHaveBeenCalledTimes(1)
    expect(app.on).not.toHaveBeenCalled()
  })

  it('keeps running and brings the window forward when a second instance starts', () => {
    const { app, listeners } = fakeApp(true)
    const win = fakeWindow({ minimized: true })
    expect(claimSingleInstance(app, () => win)).toBe(true)
    expect(app.quit).not.toHaveBeenCalled()
    listeners['second-instance']()
    expect(win.restore).toHaveBeenCalled()
    expect(win.show).toHaveBeenCalled()
    expect(win.focus).toHaveBeenCalled()
  })

  it('ignores a second instance when there is no live window', () => {
    const { app, listeners } = fakeApp(true)
    const win = fakeWindow({ destroyed: true })
    claimSingleInstance(app, () => win)
    expect(() => listeners['second-instance']()).not.toThrow()
    expect(win.focus).not.toHaveBeenCalled()
    claimSingleInstance(app, () => null)
    expect(() => listeners['second-instance']()).not.toThrow()
  })
})

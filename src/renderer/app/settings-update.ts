// Optimistic settings updates that can be undone.
//
// The UI applies a settings change at once and then asks main to store it. Main validates the
// change and may reject it (an AI endpoint without a scheme, a font size out of range). The
// rejected keys then go back to their previous values, so the UI never shows a setting that
// wasn't saved.

import type { AppSettings } from '../../shared/types'

/** `current` with the keys of `attempted` put back to their values in `previous`. */
export function rollbackSettings(
  current: AppSettings,
  previous: AppSettings,
  attempted: Partial<AppSettings>
): AppSettings {
  const next: Record<string, unknown> = { ...current }
  for (const key of Object.keys(attempted)) {
    next[key] = (previous as unknown as Record<string, unknown>)[key]
  }
  return next as unknown as AppSettings
}

/** A short, readable reason for a rejected settings update. */
export function describeSettingsError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  // Electron prefixes IPC errors with "Error invoking remote method '…': Error: ".
  const message = raw.replace(/^Error invoking remote method '[^']*':\s*(?:\w*Error:\s*)?/, '').trim()
  return message || 'The settings could not be saved.'
}

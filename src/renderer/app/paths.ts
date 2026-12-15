// Path helpers for absolute paths shown in the UI (macOS, Linux and Windows).

/**
 * The folder that contains `absPath`, keeping its own separators ("/" or "\\"), or '' when there
 * is none (a bare drive or root). Never guesses a location such as /tmp.
 */
export function parentDirectory(absPath: string): string {
  const trimmed = absPath.replace(/[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (cut < 0) return ''
  const parent = trimmed.slice(0, cut)
  if (parent === '') return trimmed[0] // "/x" -> "/"
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}${trimmed[cut]}` // "C:\\x" -> "C:\\"
  return parent
}

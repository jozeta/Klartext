// Line endings of open documents.
//
// CodeMirror always works with "\n". A file saved with Windows line endings ("\r\n") used to be
// rewritten as "\n" the moment it was opened: the editor's text differed from the file's, so the
// tab looked edited and autosave wrote it back. Tabs now keep the file's own text; the editor gets
// it with "\n", and what the user types is converted back to the file's line ending.

export type LineEnding = 'lf' | 'crlf'

/** A file is CRLF when it contains at least one "\r\n". */
export function detectLineEnding(text: string): LineEnding {
  return text.includes('\r\n') ? 'crlf' : 'lf'
}

/** The text with every "\r\n" (and stray "\r") as "\n", as CodeMirror sees it. */
export function toLf(text: string): string {
  return text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text
}

export function withLineEnding(text: string, ending: LineEnding): string {
  const lf = toLf(text)
  return ending === 'crlf' ? lf.replace(/\n/g, '\r\n') : lf
}

/** Text from the editor (always "\n"), converted to the line ending of the file on disk. */
export function editorTextToFileText(editorText: string, savedContent: string): string {
  return withLineEnding(editorText, detectLineEnding(savedContent))
}

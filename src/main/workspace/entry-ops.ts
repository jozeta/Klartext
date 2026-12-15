import fs from 'fs'
import path from 'path'

// File operations behind DOC_CREATE and DOC_DELETE. Callers resolve `absPath` through the path
// guard (resolveScopedEntryPath) first; these helpers only make the operation itself safe.

/**
 * Creates a new file and fails if anything already exists at that path. Pasting a copy or creating
 * a note must never overwrite an existing file. The 'wx' flag makes the existence check and the
 * creation one atomic step, also on case-insensitive file systems.
 */
export async function createFileExclusive(absPath: string, content: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(absPath), { recursive: true })
  let handle: fs.promises.FileHandle
  try {
    handle = await fs.promises.open(absPath, 'wx')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'EEXIST' || code === 'EISDIR') {
      throw new Error(`"${path.basename(absPath)}" already exists`)
    }
    throw err
  }
  try {
    await handle.writeFile(content, 'utf-8')
  } catch (err) {
    await handle.close().catch(() => undefined)
    // Remove only the empty file this call created, so a failed create leaves nothing behind.
    await fs.promises.unlink(absPath).catch(() => undefined)
    throw err
  }
  await handle.close()
}

/**
 * Moves a file or folder to the OS trash (Electron's shell.trashItem in production). If the trash
 * fails, the item is left alone and the error is reported: there is no fallback to a permanent
 * delete.
 */
export async function moveEntryToTrash(
  absPath: string,
  trashItem: (absPath: string) => Promise<void>
): Promise<void> {
  try {
    await fs.promises.lstat(absPath)
  } catch {
    return // Already gone.
  }
  try {
    await trashItem(absPath)
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    throw new Error(
      `Could not move "${path.basename(absPath)}" to the trash: ${reason.replace(/\.$/, '')}. Nothing was deleted.`
    )
  }
}

// Decision logic for the sidebar's file and Git actions, kept out of MultiRootSidebar.tsx so it can
// be unit-tested: free names for pasted copies, confirmation texts, error reporting, move targets,
// search request ordering and per-repo sync errors.

import type { FileTreeNode, GitRepoStatus, WorkspaceRoot } from '../../../shared/types'

/** `note.md` -> `note-copy.md`, or `note-copy-2.md`, `-3`, … if that is taken (case-insensitive). */
export function pickFreeCopyName(fileName: string, existingNames: Iterable<string>): string {
  const taken = new Set(Array.from(existingNames, (n) => n.toLowerCase()))
  const dotIdx = fileName.lastIndexOf('.')
  const base = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName
  const ext = dotIdx > 0 ? fileName.slice(dotIdx) : ''
  let candidate = `${base}-copy${ext}`
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    candidate = `${base}-copy-${n}${ext}`
  }
  return candidate
}

function findNode(nodes: FileTreeNode[], relPath: string): FileTreeNode | undefined {
  for (const n of nodes) {
    if (n.relativePath === relPath) return n
    if (n.isDirectory && n.children && relPath.startsWith(`${n.relativePath}/`)) {
      return findNode(n.children, relPath)
    }
  }
  return undefined
}

/** Number of files anywhere below a folder, as listed in the sidebar tree. */
export function countFilesInFolder(nodes: FileTreeNode[], folderRelPath: string): number {
  const count = (list: FileTreeNode[]): number =>
    list.reduce((sum, n) => sum + (n.isDirectory ? count(n.children || []) : 1), 0)
  return count(findNode(nodes, folderRelPath)?.children || [])
}

export interface ConfirmationText {
  title: string
  message: string
  confirmLabel: string
}

export function deleteConfirmation(item: {
  name: string
  isDirectory: boolean
  fileCount: number
}): ConfirmationText {
  if (!item.isDirectory) {
    return {
      title: `Delete "${item.name}"?`,
      message: 'The file will be moved to the trash.',
      confirmLabel: 'Move to Trash'
    }
  }
  const contents =
    item.fileCount === 0
      ? 'The folder is empty. It will be moved to the trash.'
      : `The folder and the ${item.fileCount} ${item.fileCount === 1 ? 'file' : 'files'} inside it will be moved to the trash.`
  return { title: `Delete folder "${item.name}"?`, message: contents, confirmLabel: 'Move to Trash' }
}

export function abortMergeConfirmation(repoName: string): ConfirmationText {
  return {
    title: 'Abort the merge?',
    message: `Your conflict resolutions in ${repoName} will be discarded.`,
    confirmLabel: 'Abort Merge'
  }
}

/** The roots a document can be moved to, in the order the sidebar shows them. */
export function moveTargetRoots(
  roots: WorkspaceRoot[],
  workspaceOrder: string[],
  sourceRootId: string
): WorkspaceRoot[] {
  const pos = (id: string) => {
    const idx = workspaceOrder.indexOf(id)
    return idx === -1 ? Number.MAX_SAFE_INTEGER : idx
  }
  return roots
    .map((root, mountIdx) => ({ root, mountIdx }))
    .filter(({ root }) => root.id !== sourceRootId)
    .sort((a, b) => pos(a.root.id) - pos(b.root.id) || a.mountIdx - b.mountIdx)
    .map(({ root }) => root)
}

/** Lets only the newest of several overlapping async requests apply its result. */
export function createLatestRequestGuard(): { next: () => number; isCurrent: (id: number) => boolean } {
  let latest = 0
  return {
    next: () => ++latest,
    isCurrent: (id) => id === latest
  }
}

/** Per-repo sync errors: set from a failed result, cleared by that repo's next clean sync. */
export function applySyncResults(
  previous: Record<string, string>,
  results: GitRepoStatus[]
): Record<string, string> {
  const next = { ...previous }
  for (const r of results) {
    if (r.errorMessage || r.state === 'Error') {
      next[r.rootId] = r.errorMessage || 'Sync failed.'
    } else {
      delete next[r.rootId]
    }
  }
  return next
}

/** The readable part of an error, without Electron's "Error invoking remote method" prefix. */
export function errorMessageOf(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
}

/**
 * Runs a sidebar action; on failure reports "<what>: <reason>. <hint>" and returns false, so the
 * caller can skip follow-up steps that assume success.
 */
export async function runReportingErrors(
  task: () => Promise<unknown> | unknown,
  text: { what: string; hint: string },
  report: (message: string) => void
): Promise<boolean> {
  try {
    await task()
    return true
  } catch (err) {
    report(`${text.what}: ${errorMessageOf(err).replace(/\.$/, '')}. ${text.hint}`)
    return false
  }
}

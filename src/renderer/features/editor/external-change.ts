// What to do when an open document changed on disk outside Klartext (git pull, sync tool, another
// editor). A tab without unsaved edits simply reloads. A tab with unsaved edits used to ignore the
// change, and its next autosave then overwrote it without a word; now the user is asked.

export type ExternalChangeAction = 'ignore' | 'reload' | 'conflict'

export function decideExternalChange(
  tab: { content: string; savedContent: string; dirty: boolean },
  diskContent: string
): ExternalChangeAction {
  if (diskContent === tab.content || diskContent === tab.savedContent) return 'ignore'
  return tab.dirty ? 'conflict' : 'reload'
}

interface ExternalChangeTab {
  content: string
  savedContent: string
  dirty: boolean
  externalConflictContent?: string
}

/**
 * Applies a change on disk to a tab as it is *now* (it may have been saved or edited since the
 * file was read). The returned action is what the caller records: only 'conflict' holds back the
 * tab's autosave; 'reload' and 'ignore' release it.
 */
export function applyExternalChange<T extends ExternalChangeTab>(
  tab: T,
  diskContent: string
): { tab: T; action: ExternalChangeAction } {
  const action = decideExternalChange(tab, diskContent)
  if (action === 'reload') {
    return {
      action,
      tab: {
        ...tab,
        content: diskContent,
        savedContent: diskContent,
        dirty: false,
        externalConflictContent: undefined
      }
    }
  }
  if (action === 'conflict') return { action, tab: { ...tab, externalConflictContent: diskContent } }
  if (tab.externalConflictContent !== undefined && diskContent === tab.content) {
    // The other version now matches the editor: nothing left to choose between.
    return {
      action,
      tab: { ...tab, savedContent: diskContent, dirty: false, externalConflictContent: undefined }
    }
  }
  return { action, tab }
}

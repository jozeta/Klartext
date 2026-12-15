// Pure helpers for the open document tabs of both editor panes: which tabs a rename, move or
// delete in the sidebar affects, and how the tab lists change. App.tsx flushes or cancels the
// affected tabs' pending autosaves before it touches the files (see AutosaveScheduler): a save
// scheduled before a rename captured the old path and would otherwise recreate the old file.

import type { NoteTemplateItem } from '../../../shared/templates/template-engine'
import { DEFAULT_BUILT_IN_TEMPLATES } from '../../../shared/templates/template-engine'

export interface TabLike {
  key: string
  rootId: string
  relativePath: string
  content: string
  savedContent: string
  dirty: boolean
}

/** Whether `tab` is the entry at `relativePath` or lies inside it (when it is a folder). */
export function isTabUnder(tab: Pick<TabLike, 'rootId' | 'relativePath'>, rootId: string, relativePath: string): boolean {
  return (
    tab.rootId === rootId &&
    (tab.relativePath === relativePath || tab.relativePath.startsWith(`${relativePath}/`))
  )
}

/** Keys (without duplicates) of the tabs, in any pane, affected by an operation on the entry. */
export function tabKeysUnder(
  tabs: ReadonlyArray<Pick<TabLike, 'key' | 'rootId' | 'relativePath'>>,
  rootId: string,
  relativePath: string
): string[] {
  return Array.from(new Set(tabs.filter((t) => isTabUnder(t, rootId, relativePath)).map((t) => t.key)))
}

export function removeTabsUnder<T extends TabLike>(tabs: T[], rootId: string, relativePath: string): T[] {
  return tabs.filter((t) => !isTabUnder(t, rootId, relativePath))
}

/** The active key after tabs were removed: unchanged if it survived, else the first remaining. */
export function activeKeyAfterRemoval(
  activeKey: string | null,
  remaining: ReadonlyArray<{ key: string }>
): string | null {
  if (activeKey && remaining.some((t) => t.key === activeKey)) return activeKey
  return remaining[0]?.key ?? null
}

/** The key of an open tab after the entry `oldPath` became `newPath` (unchanged if unaffected). */
export function renamedTabKey(key: string, rootId: string, oldPath: string, newPath: string): string {
  const prefix = `${rootId}::`
  if (!key.startsWith(prefix)) return key
  const rel = key.slice(prefix.length)
  if (rel === oldPath) return `${prefix}${newPath}`
  if (rel.startsWith(`${oldPath}/`)) return `${prefix}${newPath}${rel.slice(oldPath.length)}`
  return key
}

/**
 * Renames tabs after the entry `oldPath` became `newPath` (a file, or a folder and everything in
 * it). `renamedContent`, when given, is the renamed document's text as it is now on disk (e.g.
 * with image links rewritten for its new folder); a tab that was clean takes it over.
 */
export function renameTabs<T extends TabLike>(
  tabs: T[],
  rootId: string,
  oldPath: string,
  newPath: string,
  renamedContent?: string
): T[] {
  return tabs.map((t) => {
    if (!isTabUnder(t, rootId, oldPath)) return t
    const relativePath = t.relativePath === oldPath ? newPath : `${newPath}${t.relativePath.slice(oldPath.length)}`
    const renamed = { ...t, key: `${rootId}::${relativePath}`, relativePath }
    if (t.relativePath === oldPath && renamedContent !== undefined && t.content === t.savedContent) {
      return { ...renamed, content: renamedContent, savedContent: renamedContent, dirty: false }
    }
    return renamed
  })
}

/**
 * Moves the tab of a document that moved to another root: same tab, new key and path. A tab with
 * unsaved edits keeps them (they were flushed to the old file before the move and moved with it).
 */
export function moveTabToRoot<T extends TabLike & { rootName: string }>(
  tabs: T[],
  oldKey: string,
  target: { rootId: string; rootName: string; relativePath: string; content: string }
): T[] {
  return tabs.map((t) =>
    t.key === oldKey
      ? {
          ...t,
          key: `${target.rootId}::${target.relativePath}`,
          rootId: target.rootId,
          rootName: target.rootName,
          relativePath: target.relativePath,
          content: t.content === t.savedContent ? target.content : t.content,
          savedContent: target.content,
          dirty: t.content === t.savedContent ? false : t.content !== target.content
        }
      : t
  )
}

/** The custom templates with `name`'s content replaced (built-ins when none are customised). */
export function replaceTemplateContent(
  templates: NoteTemplateItem[] | undefined,
  name: string,
  content: string,
  now: number = Date.now()
): NoteTemplateItem[] {
  const current = templates && templates.length > 0 ? templates : DEFAULT_BUILT_IN_TEMPLATES
  return current.map((t) => (t.name === name ? { ...t, content, updatedAt: now } : t))
}

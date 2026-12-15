import React, { useEffect, useRef, useState } from 'react'
import {
  Folder,
  FolderOpen,
  FolderPlus,
  FilePlus,
  FileCode2,
  Trash2,
  GitBranch,
  RefreshCw,
  AlertTriangle,
  Search as SearchIcon,
  ArrowRightLeft,
  ChevronRight,
  ChevronDown,
  FileText,
  Edit3,
  Copy,
  ClipboardPaste,
  Check,
  Code2,
  Eye,
  Columns,
  Command,
  List,
  Link2,
  Star,
  Bookmark,
  Terminal,
  BookOpen,
  Archive,
  Layers,
  Cpu,
  Globe,
  Lock,
  Shield,
  Calendar,
  Sparkles,
  Compass,
  Zap,
  Feather,
  Box,
  Database,
  Briefcase,
  Tag,
  Pin,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  CheckSquare,
  ChevronLeft,
  type LucideIcon
} from '../../components/icons/untitled-icons'
import type {
  BacklinkItem,
  DynamicFolderDef,
  DynamicWorkspaceDef,
  EditMode,
  FileTreeNode,
  GitRepoStatus,
  SearchFileResult,
  WorkspaceRoot,
  WorkspaceSortOrder
} from '../../../shared/types'
import { extractFrontmatter, type HeadingItem } from '../../../shared/markdown/pipeline'
import {
  formatDynamicRuleSummary,
  matchesDynamicFilterRule,
  normalizeFrontmatterDate,
  type DynamicCandidateDocument
} from '../../../shared/markdown/dynamic-workspace'
import type {
  GlobalTaskItem,
  UnlinkedMentionItem
} from '../../../shared/markdown/knowledge-features'
import {
  abortMergeConfirmation,
  applySyncResults,
  countFilesInFolder,
  createLatestRequestGuard,
  deleteConfirmation,
  errorMessageOf,
  moveTargetRoots,
  pickFreeCopyName,
  runReportingErrors,
  type ConfirmationText
} from './sidebar-file-ops'
import { SidebarConfirmDialog } from './SidebarConfirmDialog'

export type LeftSidebarTab =
  | 'explorer'
  | 'search'
  | 'outline'
  | 'git'

export interface WorkspaceTreeSortOptions {
  sortOrder: WorkspaceSortOrder
  foldersOnTop: boolean
  customOrder?: Record<string, string[]>
  stickyItems?: Record<string, boolean>
}

export function isWorkspaceItemSticky(
  rootId: string,
  relativePath: string,
  stickyItems: Record<string, boolean> = {}
): boolean {
  return Boolean(
    stickyItems[`${rootId}/${relativePath}`] || stickyItems[`${rootId}::${relativePath}`]
  )
}

export function sortWorkspaceTreeNodes(
  rootId: string,
  parentRelPath: string,
  nodes: FileTreeNode[],
  options: WorkspaceTreeSortOptions
): FileTreeNode[] {
  const {
    sortOrder = 'name-asc',
    foldersOnTop = true,
    customOrder = {},
    stickyItems = {}
  } = options
  const dirOrderKey = `${rootId}/${parentRelPath}`
  const customList =
    customOrder[dirOrderKey] || (parentRelPath === '' ? customOrder[rootId] : undefined) || []

  return [...nodes].sort((a, b) => {
    const aSticky = isWorkspaceItemSticky(rootId, a.relativePath, stickyItems)
    const bSticky = isWorkspaceItemSticky(rootId, b.relativePath, stickyItems)

    // 1. Sticky items always appear first in their folder
    if (aSticky !== bSticky) {
      return aSticky ? -1 : 1
    }

    // 2. Among sticky items: folders first, then files, sorted A-Z
    if (aSticky && bSticky) {
      if (a.isDirectory !== b.isDirectory) {
        return a.isDirectory ? -1 : 1
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    }

    // 3. Among non-sticky items: respect "Folders on top" checkbox
    if (foldersOnTop && a.isDirectory !== b.isDirectory) {
      return a.isDirectory ? -1 : 1
    }

    // 4. Sort non-sticky items by selected sort order (name-asc, name-desc, custom)
    if (sortOrder === 'custom') {
      const idxA = customList.findIndex((item) => item === a.relativePath || item === a.name)
      const idxB = customList.findIndex((item) => item === b.relativePath || item === b.name)
      if (idxA !== -1 && idxB !== -1 && idxA !== idxB) {
        return idxA - idxB
      }
      if (idxA !== -1 && idxB === -1) return -1
      if (idxA === -1 && idxB !== -1) return 1
    } else if (sortOrder === 'name-desc') {
      return b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: 'base' })
    }

    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  })
}

export interface NordicFolderIconOption {
  id: string
  label: string
  Icon: LucideIcon
  legacyAliases?: string[]
}

export const NORDIC_FOLDER_ICONS: NordicFolderIconOption[] = [
  { id: 'folder', label: 'Standard Folder', Icon: Folder, legacyAliases: ['📁', 'default'] },
  { id: 'folder-open', label: 'Open Folder', Icon: FolderOpen, legacyAliases: ['📂'] },
  { id: 'star', label: 'Star', Icon: Star, legacyAliases: ['⭐'] },
  { id: 'bookmark', label: 'Bookmark', Icon: Bookmark, legacyAliases: ['📌'] },
  { id: 'file-text', label: 'Notes', Icon: FileText, legacyAliases: ['📝'] },
  { id: 'book', label: 'Knowledge Base', Icon: BookOpen, legacyAliases: ['📚'] },
  { id: 'code', label: 'Code & Specs', Icon: Code2, legacyAliases: ['🔧'] },
  { id: 'terminal', label: 'Terminal & Scripts', Icon: Terminal, legacyAliases: ['🧪'] },
  { id: 'layers', label: 'Architecture', Icon: Layers, legacyAliases: ['🗂️'] },
  { id: 'archive', label: 'Archive', Icon: Archive, legacyAliases: ['📦'] },
  { id: 'calendar', label: 'Journal & Calendar', Icon: Calendar, legacyAliases: ['📅'] },
  { id: 'sparkles', label: 'Ideas & AI', Icon: Sparkles, legacyAliases: ['💡', '🧠'] },
  { id: 'zap', label: 'Sprint & Fast', Icon: Zap, legacyAliases: ['🚀', '🔥'] },
  { id: 'shield', label: 'Security', Icon: Shield, legacyAliases: ['🛡️'] },
  { id: 'lock', label: 'Private Vault', Icon: Lock },
  { id: 'globe', label: 'Web & Public', Icon: Globe, legacyAliases: ['🌐'] },
  { id: 'database', label: 'Data & Storage', Icon: Database, legacyAliases: ['📊'] },
  { id: 'cpu', label: 'Systems & Hardware', Icon: Cpu },
  { id: 'compass', label: 'Roadmap & Strategy', Icon: Compass },
  { id: 'feather', label: 'Writing & Drafts', Icon: Feather, legacyAliases: ['🎨'] },
  { id: 'briefcase', label: 'Projects & Work', Icon: Briefcase },
  { id: 'box', label: 'Packages & Assets', Icon: Box },
  { id: 'tag', label: 'Tags & Taxonomy', Icon: Tag },
  { id: 'check', label: 'Completed', Icon: Check, legacyAliases: ['✅'] }
]

function resolveNordicFolderIcon(iconKey?: string): NordicFolderIconOption {
  if (!iconKey) return NORDIC_FOLDER_ICONS[0]
  const found = NORDIC_FOLDER_ICONS.find(
    (item) => item.id === iconKey || item.legacyAliases?.includes(iconKey)
  )
  return found || NORDIC_FOLDER_ICONS[0]
}

const FOLDER_COLOR_PALETTE: Array<{ label: string; value: string }> = [
  { label: 'Default', value: '' },
  { label: 'Nordic Slate', value: 'rgba(66, 107, 121, 0.22)' },
  { label: 'Sage Green', value: 'rgba(59, 122, 87, 0.22)' },
  { label: 'Amber Gold', value: 'rgba(217, 119, 6, 0.22)' },
  { label: 'Soft Coral', value: 'rgba(225, 77, 77, 0.20)' },
  { label: 'Lavender', value: 'rgba(139, 92, 246, 0.22)' },
  { label: 'Sky Blue', value: 'rgba(2, 132, 199, 0.22)' },
  { label: 'Teal Mint', value: 'rgba(13, 148, 136, 0.22)' },
  { label: 'Rose Pink', value: 'rgba(219, 39, 119, 0.20)' }
]

function findNodesInDir(nodes: FileTreeNode[], dirRelPath: string): FileTreeNode[] {
  if (!dirRelPath) return nodes
  for (const n of nodes) {
    if (n.isDirectory) {
      if (n.relativePath === dirRelPath) return n.children || []
      if (dirRelPath.startsWith(`${n.relativePath}/`) && n.children) {
        return findNodesInDir(n.children, dirRelPath)
      }
    }
  }
  return []
}

export const MultiRootSidebar: React.FC<{
  activeTab: LeftSidebarTab
  onSelectTab: (tab: LeftSidebarTab) => void
  onCollapseSidebar?: () => void
  showOutlineTab?: boolean
  showBacklinksTab?: boolean
  sidebarControlBarVisible?: boolean
  editMode?: EditMode
  onChangeEditMode?: (mode: EditMode) => void
  onOpenCommandPalette?: () => void
  onOpenQuickSwitcher?: () => void
  roots: WorkspaceRoot[]
  treesByRoot: Record<string, FileTreeNode[]>
  gitStatuses: Record<string, GitRepoStatus>
  activeDoc: { rootId: string; relativePath: string } | null
  selectedFolder?: { rootId: string; relativePath: string } | null
  onSelectFolder?: (folder: { rootId: string; relativePath: string } | null) => void
  collapsedRoots?: Record<string, boolean>
  collapsedDirs?: Record<string, boolean>
  onUpdateCollapsedRoots?: (next: Record<string, boolean>) => void
  onUpdateCollapsedDirs?: (next: Record<string, boolean>) => void
  workspaceOrder?: string[]
  onUpdateWorkspaceOrder?: (next: string[]) => void
  workspaceSortOrder?: WorkspaceSortOrder
  workspaceFoldersOnTop?: boolean
  workspaceCustomOrder?: Record<string, string[]>
  stickyItems?: Record<string, boolean>
  onUpdateWorkspaceSortOrder?: (next: WorkspaceSortOrder) => void
  onUpdateWorkspaceFoldersOnTop?: (next: boolean) => void
  onUpdateWorkspaceCustomOrder?: (
    next: Record<string, string[]>,
    switchToCustom?: boolean
  ) => void
  onUpdateStickyItems?: (next: Record<string, boolean>) => void
  folderIcons?: Record<string, string>
  folderColors?: Record<string, string>
  onUpdateFolderIcon?: (folderKey: string, icon: string) => void
  onUpdateFolderColor?: (folderKey: string, color: string) => void
  availableTemplates?: Array<{ id: string; name: string; content: string }>
  onCreateNoteFromTemplateInFolder?: (
    rootId: string,
    folderRelativePath: string,
    templateName: string,
    templateContent: string
  ) => Promise<void> | void
  headings: HeadingItem[]
  backlinks?: BacklinkItem[]
  unlinkedMentions?: UnlinkedMentionItem[]
  onLinkUnlinkedMention?: (mention: UnlinkedMentionItem) => void
  onOpenGraphView?: () => void
  onOpenDailyNote?: (dateYmd?: string) => void
  globalTasks?: GlobalTaskItem[]
  onToggleGlobalTask?: (task: GlobalTaskItem) => void
  onOpenDocument: (rootId: string, relativePath: string) => void
  onNavigateToLine: (rootId: string, relativePath: string, lineNumber: number) => void
  onAddRootDialog: () => void
  onAddRootByPath: (folderPath: string, name?: string) => void
  onRemoveRoot: (rootId: string) => void
  onCreateFileInRoot: (rootId: string, relativePath: string) => Promise<void> | void
  onCreateFolderInRoot?: (rootId: string, relativePath: string) => Promise<void> | void
  onDeleteFileInRoot?: (rootId: string, relativePath: string) => Promise<void> | void
  onRenameFileInRoot?: (
    rootId: string,
    oldRelativePath: string,
    newRelativePath: string
  ) => Promise<void> | void
  onMoveFileCrossRoot: (
    sourceRootId: string,
    sourceRelativePath: string,
    targetRootId: string
  ) => Promise<void> | void
  /** Unused: the sidebar runs the sync itself so it can show each repository's result. */
  onSyncAllRepos?: () => Promise<void> | void
  onRefreshGit: () => Promise<void> | void
  onCommitRepo: (rootId: string, message: string) => Promise<void> | void
  onResolveConflictFromGitPanel: (
    rootId: string,
    relativePath: string,
    resolution: 'current' | 'incoming' | 'both'
  ) => Promise<void> | void
  onAbortMergeRepo: (rootId: string) => Promise<void> | void
  dynamicWorkspaces?: DynamicWorkspaceDef[]
  dynamicCandidateDocuments?: DynamicCandidateDocument[]
  onOpenAddDynamicFolder?: (workspace: DynamicWorkspaceDef) => void
  onOpenEditDynamicFolder?: (workspace: DynamicWorkspaceDef, folder: DynamicFolderDef) => void
  onOpenEditDynamicRootRules?: (workspace: DynamicWorkspaceDef) => void
  onDeleteDynamicFolder?: (workspaceId: string, folderId: string) => void
  onRemoveDynamicWorkspace?: (workspaceId: string) => void
}> = ({
  activeTab,
  onSelectTab,
  showOutlineTab = true,
  sidebarControlBarVisible = true,
  editMode = 'inline',
  onChangeEditMode,
  onOpenCommandPalette,
  onOpenQuickSwitcher,
  roots,
  treesByRoot,
  gitStatuses,
  activeDoc,
  selectedFolder: externalSelectedFolder,
  onSelectFolder,
  collapsedRoots: externalCollapsedRoots,
  collapsedDirs: externalCollapsedDirs,
  onUpdateCollapsedRoots,
  onUpdateCollapsedDirs,
  workspaceOrder: externalWorkspaceOrder,
  onUpdateWorkspaceOrder,
  workspaceSortOrder: externalSortOrder,
  workspaceFoldersOnTop: externalFoldersOnTop,
  workspaceCustomOrder: externalCustomOrder,
  stickyItems: externalStickyItems,
  onUpdateWorkspaceSortOrder,
  onUpdateWorkspaceFoldersOnTop,
  onUpdateWorkspaceCustomOrder,
  onUpdateStickyItems,
  folderIcons = {},
  folderColors = {},
  onUpdateFolderIcon,
  onUpdateFolderColor,
  availableTemplates = [],
  onCreateNoteFromTemplateInFolder,
  headings,
  onOpenDailyNote,
  onOpenDocument,
  onNavigateToLine,
  onAddRootDialog: _onAddRootDialog,
  onRemoveRoot,
  onCreateFileInRoot,
  onCreateFolderInRoot,
  onDeleteFileInRoot,
  onRenameFileInRoot,
  onMoveFileCrossRoot,
  onSyncAllRepos: _onSyncAllRepos,
  onRefreshGit,
  onCommitRepo,
  onResolveConflictFromGitPanel,
  onAbortMergeRepo,
  dynamicWorkspaces = [],
  dynamicCandidateDocuments = [],
  onOpenAddDynamicFolder,
  onOpenEditDynamicFolder,
  onOpenEditDynamicRootRules,
  onDeleteDynamicFolder,
  onRemoveDynamicWorkspace
}) => {
  const [internalCollapsedRoots, setInternalCollapsedRoots] = useState<Record<string, boolean>>({})
  const [internalCollapsedDirs, setInternalCollapsedDirs] = useState<Record<string, boolean>>({})
  const [internalSelectedFolder, setInternalSelectedFolder] = useState<{
    rootId: string
    relativePath: string
  } | null>(null)
  const [internalWorkspaceOrder, setInternalWorkspaceOrder] = useState<string[]>([])
  const [internalSortOrder, setInternalSortOrder] = useState<WorkspaceSortOrder>('name-asc')
  const [internalFoldersOnTop, setInternalFoldersOnTop] = useState<boolean>(true)
  const [internalCustomOrder, setInternalCustomOrder] = useState<Record<string, string[]>>({})
  const [internalStickyItems, setInternalStickyItems] = useState<Record<string, boolean>>({})

  const workspaceOrder =
    externalWorkspaceOrder !== undefined ? externalWorkspaceOrder : internalWorkspaceOrder
  const setWorkspaceOrder = (next: string[]) => {
    setInternalWorkspaceOrder(next)
    onUpdateWorkspaceOrder?.(next)
  }

  const sortOrder = externalSortOrder !== undefined ? externalSortOrder : internalSortOrder
  const setSortOrder = (next: WorkspaceSortOrder) => {
    setInternalSortOrder(next)
    onUpdateWorkspaceSortOrder?.(next)
  }

  const foldersOnTop =
    externalFoldersOnTop !== undefined ? externalFoldersOnTop : internalFoldersOnTop
  const setFoldersOnTop = (next: boolean) => {
    setInternalFoldersOnTop(next)
    onUpdateWorkspaceFoldersOnTop?.(next)
  }

  const customOrder = externalCustomOrder !== undefined ? externalCustomOrder : internalCustomOrder
  const setCustomOrder = (next: Record<string, string[]>, switchToCustom = true) => {
    setInternalCustomOrder(next)
    if (switchToCustom) {
      setInternalSortOrder('custom')
    }
    onUpdateWorkspaceCustomOrder?.(next, switchToCustom)
  }

  const stickyItems = externalStickyItems !== undefined ? externalStickyItems : internalStickyItems
  const setStickyItems = (next: Record<string, boolean>) => {
    setInternalStickyItems(next)
    onUpdateStickyItems?.(next)
  }

  const toggleStickyItem = (rootId: string, relativePath: string) => {
    const keySlash = `${rootId}/${relativePath}`
    const keyColon = `${rootId}::${relativePath}`
    const currentlySticky = isWorkspaceItemSticky(rootId, relativePath, stickyItems)
    const next = { ...stickyItems }
    if (currentlySticky) {
      delete next[keySlash]
      delete next[keyColon]
    } else {
      next[keySlash] = true
    }
    setStickyItems(next)
  }

  const collapsedRoots =
    externalCollapsedRoots !== undefined ? externalCollapsedRoots : internalCollapsedRoots
  const setCollapsedRoots = (
    updater:
      | Record<string, boolean>
      | ((prev: Record<string, boolean>) => Record<string, boolean>)
  ) => {
    const next = typeof updater === 'function' ? updater(collapsedRoots) : updater
    setInternalCollapsedRoots(next)
    onUpdateCollapsedRoots?.(next)
  }

  const collapsedDirs =
    externalCollapsedDirs !== undefined ? externalCollapsedDirs : internalCollapsedDirs
  const setCollapsedDirs = (
    updater:
      | Record<string, boolean>
      | ((prev: Record<string, boolean>) => Record<string, boolean>)
  ) => {
    const next = typeof updater === 'function' ? updater(collapsedDirs) : updater
    setInternalCollapsedDirs(next)
    onUpdateCollapsedDirs?.(next)
  }

  const selectedFolder =
    externalSelectedFolder !== undefined ? externalSelectedFolder : internalSelectedFolder
  const setSelectedFolder = (next: { rootId: string; relativePath: string } | null) => {
    setInternalSelectedFolder(next)
    onSelectFolder?.(next)
  }

  const [hoveredRootBadge, setHoveredRootBadge] = useState<{
    rootId: string
    path: string
    x: number
    y: number
  } | null>(null)

  // Inline file or folder rename state (triggered immediately when creating Untitled.md / New-Folder or double-clicking / right-click Rename)
  const [renamingItem, setRenamingItem] = useState<{
    rootId: string
    relativePath: string
    draftName: string
    isDirectory?: boolean
  } | null>(null)
  const renameInputRef = useRef<HTMLInputElement | null>(null)

  // File Explorer Right-Click Context Menu & Copy/Paste Clipboard
  const [fileContextMenu, setFileContextMenu] = useState<{
    x: number
    y: number
    rootId: string
    relativePath: string
    name: string
    isDirectory: boolean
  } | null>(null)
  const [showContextTemplatesSubmenu, setShowContextTemplatesSubmenu] = useState(false)
  const [showContextFolderIconsSubmenu, setShowContextFolderIconsSubmenu] = useState(false)

  // Drag-and-drop state for moving folders and their contents (and files) within workspace
  const [draggedTreeItem, setDraggedTreeItem] = useState<{
    rootId: string
    relativePath: string
    name: string
    isDirectory: boolean
  } | null>(null)
  const [dragOverTargetKey, setDragOverTargetKey] = useState<string | null>(null)

  // Drag-and-drop state for reordering top-level workspaces (both regular roots and dynamic workspaces)
  const [draggedWorkspaceId, setDraggedWorkspaceId] = useState<string | null>(null)
  const [dragOverWorkspaceId, setDragOverWorkspaceId] = useState<string | null>(null)

  const [copiedFileClipboard, setCopiedFileClipboard] = useState<{
    rootId: string
    relativePath: string
    name: string
  } | null>(null)

  // Search state (Instant search-as-you-type)
  const [searchQuery, setSearchQuery] = useState('')
  const [replaceText, setReplaceText] = useState('')
  const [selectedSearchRoot, setSelectedSearchRoot] = useState<string>('ALL')
  const [searchResults, setSearchResults] = useState<SearchFileResult[]>([])
  const [checkedReplaceFiles, setCheckedReplaceFiles] = useState<Record<string, boolean>>({})
  const [replaceSummary, setReplaceSummary] = useState<string>('')
  const [replaceError, setReplaceError] = useState<string>('')
  const [replaceBusy, setReplaceBusy] = useState(false)
  // A ref as well as state: a double-click fires twice before React re-renders.
  const replaceBusyRef = useRef(false)
  const [searchStatus, setSearchStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [searchError, setSearchError] = useState('')
  // Only the newest search may show its results: an older, slower one must not overwrite them.
  const searchRequestGuardRef = useRef(createLatestRequestGuard())

  // Git commit messages per root
  const [commitMessages, setCommitMessages] = useState<Record<string, string>>({})
  const [commitBusy, setCommitBusy] = useState<Record<string, boolean>>({})
  // Errors from the last sync, per repository, shown on its card until it syncs cleanly.
  const [syncErrors, setSyncErrors] = useState<Record<string, string>>({})
  // Errors from commit / abort merge / resolve conflict, per repository.
  const [repoActionErrors, setRepoActionErrors] = useState<Record<string, string>>({})
  const [syncBusy, setSyncBusy] = useState(false)
  // Git actions in progress ('sync', 'commit:<rootId>'). A ref, not state: a double-click fires
  // twice before React re-renders the disabled button.
  const gitBusyRef = useRef(new Set<string>())

  // A failed file action (rename, move, create, paste, delete), shown at the top of the sidebar.
  const [sidebarError, setSidebarError] = useState('')
  const [confirmRequest, setConfirmRequest] = useState<
    (ConfirmationText & { run: () => Promise<void> }) | null
  >(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  // "Move to another root" picker for a document.
  const [moveMenu, setMoveMenu] = useState<{
    rootId: string
    relativePath: string
    name: string
    x: number
    y: number
  } | null>(null)

  const setRepoActionError = (rootId: string, message: string) =>
    setRepoActionErrors((p) => {
      const next = { ...p }
      if (message) next[rootId] = message
      else delete next[rootId]
      return next
    })

  // Runs the sync here (not through App) so each repository's result, including its error, can be
  // shown on its card.
  const handleSyncAllRepos = async () => {
    if (gitBusyRef.current.has('sync')) return
    gitBusyRef.current.add('sync')
    setSyncBusy(true)
    try {
      const results = await window.klartext.gitSyncAll()
      setSyncErrors((prev) => applySyncResults(prev, results))
    } catch (err) {
      setSidebarError(
        `Sync failed: ${errorMessageOf(err)}. Check your network connection and try again.`
      )
    } finally {
      try {
        await onRefreshGit()
      } catch {
        // The statuses refresh again on the next file change.
      }
      gitBusyRef.current.delete('sync')
      setSyncBusy(false)
    }
  }

  const handleCommitRepo = async (rootId: string, repoName: string) => {
    const msg = commitMessages[rootId]?.trim()
    const busyKey = `commit:${rootId}`
    if (!msg || gitBusyRef.current.has(busyKey)) return
    gitBusyRef.current.add(busyKey)
    setCommitBusy((p) => ({ ...p, [rootId]: true }))
    setRepoActionError(rootId, '')
    const committed = await runReportingErrors(
      () => onCommitRepo(rootId, msg),
      {
        what: `Commit in ${repoName} failed`,
        hint: 'Your message is kept; fix the problem and press Commit again.'
      },
      (message) => setRepoActionError(rootId, message)
    )
    // Clear the message only once the commit has really been made.
    if (committed) setCommitMessages((p) => ({ ...p, [rootId]: '' }))
    gitBusyRef.current.delete(busyKey)
    setCommitBusy((p) => ({ ...p, [rootId]: false }))
  }

  const handleResolveConflict = async (
    rootId: string,
    repoName: string,
    relativePath: string,
    resolution: 'current' | 'incoming' | 'both'
  ) => {
    setRepoActionError(rootId, '')
    await runReportingErrors(
      () => onResolveConflictFromGitPanel(rootId, relativePath, resolution),
      {
        what: `Could not resolve the conflict in ${relativePath} (${repoName})`,
        hint: 'Open the file and resolve it in the editor instead.'
      },
      (message) => setRepoActionError(rootId, message)
    )
  }

  const requestAbortMerge = (rootId: string, repoName: string) => {
    setConfirmRequest({
      ...abortMergeConfirmation(repoName),
      run: async () => {
        setRepoActionError(rootId, '')
        await runReportingErrors(
          () => onAbortMergeRepo(rootId),
          {
            what: `Could not abort the merge in ${repoName}`,
            hint: 'Refresh the status and try again.'
          },
          (message) => setRepoActionError(rootId, message)
        )
      }
    })
  }

  const runConfirmedAction = async () => {
    if (!confirmRequest) return
    setConfirmBusy(true)
    try {
      await confirmRequest.run()
    } finally {
      setConfirmBusy(false)
      setConfirmRequest(null)
    }
  }

  useEffect(() => {
    const closeMenu = () => {
      setFileContextMenu(null)
      setShowContextTemplatesSubmenu(false)
      setShowContextFolderIconsSubmenu(false)
      setMoveMenu(null)
    }
    window.addEventListener('click', closeMenu)
    return () => window.removeEventListener('click', closeMenu)
  }, [])

  // Auto-disappear search & replace summary alert after 10 seconds
  useEffect(() => {
    if (!replaceSummary) return
    const timer = setTimeout(() => {
      setReplaceSummary('')
    }, 10000)
    return () => clearTimeout(timer)
  }, [replaceSummary])

  useEffect(() => {
    if (renamingItem && renameInputRef.current) {
      renameInputRef.current.focus()
      if (!renamingItem.isDirectory) {
        const dotIdx = renamingItem.draftName.lastIndexOf('.')
        if (dotIdx > 0) {
          renameInputRef.current.setSelectionRange(0, dotIdx)
          return
        }
      }
      renameInputRef.current.select()
    }
  }, [renamingItem?.rootId, renamingItem?.relativePath, renamingItem?.isDirectory])

  const runSearchQuery = async (q: string, rootScope: string) => {
    const requestId = searchRequestGuardRef.current.next()
    if (!q.trim()) {
      setSearchResults([])
      setSearchStatus('idle')
      setSearchError('')
      return
    }
    setSearchStatus('loading')
    let res: SearchFileResult[]
    try {
      res = await window.klartext.searchWorkspace({
        query: q,
        rootIds: rootScope === 'ALL' ? undefined : [rootScope]
      })
    } catch (err) {
      if (!searchRequestGuardRef.current.isCurrent(requestId)) return
      setSearchResults([])
      setSearchStatus('error')
      setSearchError(`Search failed: ${errorMessageOf(err)}. Try again or change the search text.`)
      return
    }
    if (!searchRequestGuardRef.current.isCurrent(requestId)) return
    setSearchError('')
    setSearchStatus('done')
    setSearchResults(res)
    const initialChecks: Record<string, boolean> = {}
    for (const item of res) {
      initialChecks[`${item.rootId}::${item.relativePath}`] = true
    }
    setCheckedReplaceFiles(initialChecks)
  }

  // Live instant search-as-you-type whenever searchQuery or selectedSearchRoot changes
  useEffect(() => {
    const timer = setTimeout(() => {
      void runSearchQuery(searchQuery, selectedSearchRoot)
    }, 60)
    return () => clearTimeout(timer)
  }, [searchQuery, selectedSearchRoot])

  const handleExecuteReplace = async () => {
    const confirmedFiles = searchResults
      .filter((r) => checkedReplaceFiles[`${r.rootId}::${r.relativePath}`])
      .map((r) => ({ rootId: r.rootId, relativePath: r.relativePath }))
    if (confirmedFiles.length === 0 || replaceBusyRef.current) return

    replaceBusyRef.current = true
    setReplaceBusy(true)
    try {
      const res = await window.klartext.replaceInWorkspace({
        search: {
          query: searchQuery,
          rootIds: selectedSearchRoot === 'ALL' ? undefined : [selectedSearchRoot]
        },
        replacement: replaceText,
        confirmedFiles
      })
      setReplaceError('')
      setReplaceSummary(
        `Replaced ${res.totalReplacements} occurrence(s) across ${res.replacedFilesCount} file(s).`
      )
    } catch (err) {
      // Files before the failing one may already have been replaced, so refresh results either way.
      setReplaceSummary('')
      setReplaceError(
        `Replace failed: ${errorMessageOf(err)}. Some files may already be changed; check the results below.`
      )
    }
    try {
      await runSearchQuery(searchQuery, selectedSearchRoot)
    } finally {
      replaceBusyRef.current = false
      setReplaceBusy(false)
    }
  }

  const commitInlineRename = async () => {
    if (!renamingItem) return
    const { rootId, relativePath, draftName, isDirectory } = renamingItem
    setRenamingItem(null)
    const cleanDraft = draftName.trim()
    if (!cleanDraft) return

    if (isDirectory) {
      const sanitizedFolder = cleanDraft.replace(/[\\/]+/g, '-')
      const dirParts = relativePath.split('/')
      dirParts.pop()
      const newRelPath =
        dirParts.length > 0 ? `${dirParts.join('/')}/${sanitizedFolder}` : sanitizedFolder
      if (newRelPath === relativePath) return
      const renamed = await runReportingErrors(
        () => onRenameFileInRoot?.(rootId, relativePath, newRelPath),
        {
          what: `Could not rename folder "${relativePath.split('/').pop()}" to "${sanitizedFolder}"`,
          hint: 'Choose another name, or check that the folder is not in use.'
        },
        setSidebarError
      )
      if (!renamed) return
      if (selectedFolder?.rootId === rootId && selectedFolder.relativePath === relativePath) {
        setSelectedFolder({ rootId, relativePath: newRelPath })
      }
      return
    }

    const finalFileName = cleanDraft.includes('.') ? cleanDraft : `${cleanDraft}.md`
    const dirParts = relativePath.split('/')
    dirParts.pop()
    const newRelPath = dirParts.length > 0 ? `${dirParts.join('/')}/${finalFileName}` : finalFileName
    if (newRelPath === relativePath) {
      onOpenDocument(rootId, relativePath)
      return
    }
    await runReportingErrors(
      () => onRenameFileInRoot?.(rootId, relativePath, newRelPath),
      {
        what: `Could not rename "${relativePath.split('/').pop()}" to "${finalFileName}"`,
        hint: 'Choose another name, or check that the file is not open in another app.'
      },
      setSidebarError
    )
  }

  const handleCreateUntitledFile = async (rootId: string, explicitParentDir?: string) => {
    const parentDir =
      explicitParentDir !== undefined
        ? explicitParentDir
        : selectedFolder?.rootId === rootId
          ? selectedFolder.relativePath
          : ''
    const rootNodes = treesByRoot[rootId] || []
    const dirNodes = findNodesInDir(rootNodes, parentDir)
    const existingNames = new Set(dirNodes.map((n) => n.name.toLowerCase()))
    let candidateName = 'Untitled.md'
    let counter = 1
    while (existingNames.has(candidateName.toLowerCase())) {
      candidateName = `Untitled-${counter}.md`
      counter++
    }
    const candidateRel = parentDir ? `${parentDir}/${candidateName}` : candidateName
    const created = await runReportingErrors(
      () => onCreateFileInRoot(rootId, candidateRel),
      {
        what: `Could not create "${candidateName}"`,
        hint: 'Check that the folder still exists and is writable, then try again.'
      },
      setSidebarError
    )
    if (!created) return
    setCollapsedRoots((p) => ({ ...p, [rootId]: false }))
    if (parentDir) {
      setCollapsedDirs((p) => ({ ...p, [`${rootId}/${parentDir}`]: false }))
    }
    setRenamingItem({
      rootId,
      relativePath: candidateRel,
      draftName: candidateName,
      isDirectory: false
    })
  }

  const handleCreateNewSubfolder = async (rootId: string, explicitParentDir?: string) => {
    const parentDir =
      explicitParentDir !== undefined
        ? explicitParentDir
        : selectedFolder?.rootId === rootId
          ? selectedFolder.relativePath
          : ''
    const rootNodes = treesByRoot[rootId] || []
    const dirNodes = findNodesInDir(rootNodes, parentDir)
    const existingNames = new Set(dirNodes.map((n) => n.name.toLowerCase()))
    let folderName = 'New-Folder'
    let counter = 1
    while (existingNames.has(folderName.toLowerCase())) {
      folderName = `New-Folder-${counter}`
      counter++
    }
    const newFolderRel = parentDir ? `${parentDir}/${folderName}` : folderName
    const created = await runReportingErrors(
      () =>
        onCreateFolderInRoot
          ? onCreateFolderInRoot(rootId, newFolderRel)
          : window.klartext.createDirectory(rootId, newFolderRel),
      {
        what: `Could not create folder "${folderName}"`,
        hint: 'Check that the parent folder still exists and is writable, then try again.'
      },
      setSidebarError
    )
    if (!created) return
    setCollapsedRoots((p) => ({ ...p, [rootId]: false }))
    if (parentDir) {
      setCollapsedDirs((p) => ({ ...p, [`${rootId}/${parentDir}`]: false }))
    }
    setSelectedFolder({ rootId, relativePath: newFolderRel })
    setRenamingItem({
      rootId,
      relativePath: newFolderRel,
      draftName: folderName,
      isDirectory: true
    })
  }

  const handlePasteCopiedFile = async (targetRootId: string, targetDir = '') => {
    if (!copiedFileClipboard) return
    const source = copiedFileClipboard
    const existingNames = findNodesInDir(treesByRoot[targetRootId] || [], targetDir).map(
      (n) => n.name
    )
    await runReportingErrors(
      async () => {
        const sourceDoc = await window.klartext.readDocument(source.rootId, source.relativePath)
        // Main creates the file exclusively, so a name taken since the tree was listed fails
        // instead of overwriting; then the next free name is tried.
        for (let attempt = 0; ; attempt++) {
          const pastedName = pickFreeCopyName(source.name, existingNames)
          const pastedRelPath = targetDir ? `${targetDir}/${pastedName}` : pastedName
          try {
            await window.klartext.createDocument(targetRootId, pastedRelPath, sourceDoc.content)
          } catch (err) {
            if (attempt < 20 && /already exists/.test(errorMessageOf(err))) {
              existingNames.push(pastedName)
              continue
            }
            throw err
          }
          await onRefreshGit()
          onOpenDocument(targetRootId, pastedRelPath)
          return
        }
      },
      {
        what: `Could not paste "${source.name}"`,
        hint: 'Check that the original still exists and the target folder is writable.'
      },
      setSidebarError
    )
  }

  const deleteTreeEntry = async (rootId: string, relativePath: string) => {
    if (onDeleteFileInRoot) {
      await onDeleteFileInRoot(rootId, relativePath)
    } else {
      await window.klartext.deleteDocument(rootId, relativePath)
    }
    if (
      selectedFolder?.rootId === rootId &&
      (selectedFolder.relativePath === relativePath ||
        selectedFolder.relativePath.startsWith(`${relativePath}/`))
    ) {
      setSelectedFolder({ rootId, relativePath: '' })
    }
  }

  // Asks first (naming the item, and for a folder how many files it holds), then moves it to the
  // OS trash.
  const requestDeleteTreeEntry = (item: {
    rootId: string
    relativePath: string
    name: string
    isDirectory: boolean
  }) => {
    const fileCount = item.isDirectory
      ? countFilesInFolder(treesByRoot[item.rootId] || [], item.relativePath)
      : 0
    setConfirmRequest({
      ...deleteConfirmation({ name: item.name, isDirectory: item.isDirectory, fileCount }),
      run: async () => {
        await runReportingErrors(
          () => deleteTreeEntry(item.rootId, item.relativePath),
          {
            what: `Could not delete "${item.name}"`,
            hint: 'It was not deleted. Check that it is not in use, or delete it in your file manager.'
          },
          setSidebarError
        )
      }
    })
  }

  const resolveDraggedItem = (
    e: React.DragEvent
  ): { rootId: string; relativePath: string; name: string; isDirectory: boolean } | null => {
    if (draggedTreeItem) return draggedTreeItem
    try {
      const raw =
        e.dataTransfer?.getData('application/x-klartext-tree-item') ||
        e.dataTransfer?.getData('text/plain')
      if (raw) {
        return JSON.parse(raw)
      }
    } catch {
      // Ignore parse error
    }
    return null
  }

  const canDropTreeItemIntoFolder = (
    source: { rootId: string; relativePath: string; name: string; isDirectory: boolean } | null,
    targetRootId: string,
    targetFolderRelPath: string
  ): boolean => {
    if (!source) return false
    if (source.rootId !== targetRootId) return false
    if (source.relativePath === targetFolderRelPath) return false
    if (source.isDirectory && targetFolderRelPath.startsWith(`${source.relativePath}/`)) {
      return false
    }
    const nextRelPath = targetFolderRelPath
      ? `${targetFolderRelPath}/${source.name}`
      : source.name
    return nextRelPath !== source.relativePath
  }

  const handleReorderTreeItem = (
    rootId: string,
    parentRelPath: string,
    sourceRelPath: string,
    targetRelPath: string,
    explicitPlacement?: 'before' | 'after'
  ) => {
    if (sourceRelPath === targetRelPath) return
    const rootNodes = treesByRoot[rootId] || []
    const dirNodes = findNodesInDir(rootNodes, parentRelPath)
    const currentlySorted = sortWorkspaceTreeNodes(rootId, parentRelPath, dirNodes, {
      sortOrder,
      foldersOnTop,
      customOrder,
      stickyItems
    })
    const origSourceIdx = currentlySorted.findIndex((n) => n.relativePath === sourceRelPath)
    const origTargetIdx = currentlySorted.findIndex((n) => n.relativePath === targetRelPath)
    const placement: 'before' | 'after' =
      explicitPlacement || (origSourceIdx > origTargetIdx ? 'before' : 'after')

    const orderedRelPaths = currentlySorted
      .map((n) => n.relativePath)
      .filter((rel) => rel !== sourceRelPath)
    if (!orderedRelPaths.includes(targetRelPath)) {
      orderedRelPaths.push(sourceRelPath)
    } else {
      const targetIdx = orderedRelPaths.indexOf(targetRelPath)
      const insertAt = placement === 'before' ? targetIdx : targetIdx + 1
      orderedRelPaths.splice(insertAt, 0, sourceRelPath)
    }

    const dirOrderKey = `${rootId}/${parentRelPath}`
    const nextCustomOrder = {
      ...customOrder,
      [dirOrderKey]: orderedRelPaths
    }
    setCustomOrder(nextCustomOrder, true)
  }

  const handleMoveItemUpOrDown = (
    rootId: string,
    relativePath: string,
    direction: 'up' | 'down'
  ) => {
    const parentRelPath = relativePath.includes('/')
      ? relativePath.slice(0, relativePath.lastIndexOf('/'))
      : ''
    const rootNodes = treesByRoot[rootId] || []
    const dirNodes = findNodesInDir(rootNodes, parentRelPath)
    const currentlySorted = sortWorkspaceTreeNodes(rootId, parentRelPath, dirNodes, {
      sortOrder,
      foldersOnTop,
      customOrder,
      stickyItems
    })
    const orderedRelPaths = currentlySorted.map((n) => n.relativePath)
    const idx = orderedRelPaths.indexOf(relativePath)
    if (idx === -1) return
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1
    if (swapIdx < 0 || swapIdx >= orderedRelPaths.length) return
    const temp = orderedRelPaths[idx]
    orderedRelPaths[idx] = orderedRelPaths[swapIdx]
    orderedRelPaths[swapIdx] = temp

    const dirOrderKey = `${rootId}/${parentRelPath}`
    const nextCustomOrder = {
      ...customOrder,
      [dirOrderKey]: orderedRelPaths
    }
    setCustomOrder(nextCustomOrder, true)
  }

  // Moves a dragged item; the custom order is applied only once the move has succeeded.
  const moveTreeItem = async (
    rootId: string,
    source: { relativePath: string; name: string },
    nextRelPath: string,
    applyOrder: () => void
  ) => {
    const targetFolder = nextRelPath.includes('/')
      ? nextRelPath.slice(0, nextRelPath.lastIndexOf('/'))
      : ''
    const moved = await runReportingErrors(
      () => onRenameFileInRoot?.(rootId, source.relativePath, nextRelPath),
      {
        what: `Could not move "${source.name}" to ${targetFolder ? `"${targetFolder}"` : 'the top folder'}`,
        hint: 'Nothing was moved. Check that no item there has the same name.'
      },
      setSidebarError
    )
    if (moved) applyOrder()
  }

  const handleDropIntoTarget = (
    targetRootId: string,
    targetFolderRelPath: string,
    e: React.DragEvent
  ) => {
    e.preventDefault()
    e.stopPropagation()
    const source = resolveDraggedItem(e)
    setDragOverTargetKey(null)
    setDraggedTreeItem(null)
    if (!canDropTreeItemIntoFolder(source, targetRootId, targetFolderRelPath) || !source) {
      return
    }
    const nextRelPath = targetFolderRelPath
      ? `${targetFolderRelPath}/${source.name}`
      : source.name
    setCollapsedRoots((p) => ({ ...p, [targetRootId]: false }))
    if (targetFolderRelPath) {
      setCollapsedDirs((p) => ({
        ...p,
        [`${targetRootId}/${targetFolderRelPath}`]: false
      }))
    }
    const dirOrderKey = `${targetRootId}/${targetFolderRelPath}`
    const rootNodes = treesByRoot[targetRootId] || []
    const dirNodes = findNodesInDir(rootNodes, targetFolderRelPath)
    const currentlySorted = sortWorkspaceTreeNodes(targetRootId, targetFolderRelPath, dirNodes, {
      sortOrder,
      foldersOnTop,
      customOrder,
      stickyItems
    })
    const existingOrder = currentlySorted
      .map((n) => n.relativePath)
      .filter((rel) => rel !== nextRelPath)
    existingOrder.push(nextRelPath)
    void moveTreeItem(targetRootId, source, nextRelPath, () =>
      setCustomOrder(
        {
          ...customOrder,
          [dirOrderKey]: existingOrder
        },
        true
      )
    )
  }

  const renderTreeNodes = (rootId: string, nodes: FileTreeNode[], parentRelPath = '') => {
    const sortedNodes = sortWorkspaceTreeNodes(rootId, parentRelPath, nodes, {
      sortOrder,
      foldersOnTop,
      customOrder,
      stickyItems
    })

    return sortedNodes.map((node) => {
      const isSticky = isWorkspaceItemSticky(rootId, node.relativePath, stickyItems)

      if (node.isDirectory) {
        const dirKey = `${rootId}/${node.relativePath}`
        const isDirCollapsed = Boolean(collapsedDirs[dirKey])
        const isFolderSelected =
          selectedFolder?.rootId === rootId && selectedFolder?.relativePath === node.relativePath
        const isRenamingFolder =
          renamingItem?.rootId === rootId &&
          renamingItem?.relativePath === node.relativePath &&
          renamingItem?.isDirectory
        const customIconKey =
          folderIcons[dirKey] || folderIcons[`${rootId}::${node.relativePath}`]
        const resolvedIconOption = resolveNordicFolderIcon(customIconKey)
        const FolderIconComponent = resolvedIconOption.Icon
        const customBgColor =
          folderColors[dirKey] || folderColors[`${rootId}::${node.relativePath}`]
        const isDragOverFolder = dragOverTargetKey === dirKey

        return (
          <div key={dirKey} className="pl-2">
            <div
              data-testid={`tree-folder-${rootId}-${node.relativePath}`}
              draggable={!isRenamingFolder}
              onDragStart={(e) => {
                e.stopPropagation()
                const item = {
                  rootId,
                  relativePath: node.relativePath,
                  name: node.name,
                  isDirectory: true
                }
                setDraggedTreeItem(item)
                try {
                  const payload = JSON.stringify(item)
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('application/x-klartext-tree-item', payload)
                  e.dataTransfer.setData('text/plain', payload)
                } catch {
                  // Ignore in synthetic drag events
                }
              }}
              onDragEnd={() => {
                setDraggedTreeItem(null)
                setDragOverTargetKey(null)
              }}
              onDragOver={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const src = resolveDraggedItem(e)
                if (
                  canDropTreeItemIntoFolder(src, rootId, node.relativePath) ||
                  (src && src.rootId === rootId && src.relativePath !== node.relativePath)
                ) {
                  e.dataTransfer.dropEffect = 'move'
                  if (dragOverTargetKey !== dirKey) {
                    setDragOverTargetKey(dirKey)
                  }
                }
              }}
              onDragLeave={(e) => {
                e.stopPropagation()
                if (dragOverTargetKey === dirKey) {
                  setDragOverTargetKey(null)
                }
              }}
              onDrop={(e) => {
                const src = resolveDraggedItem(e)
                const srcParent =
                  src && src.relativePath.includes('/')
                    ? src.relativePath.slice(0, src.relativePath.lastIndexOf('/'))
                    : ''
                if (
                  src &&
                  src.rootId === rootId &&
                  srcParent === parentRelPath &&
                  src.relativePath !== node.relativePath &&
                  e.clientY > 0
                ) {
                  const rect = e.currentTarget.getBoundingClientRect()
                  if (
                    rect.height > 0 &&
                    (e.clientY < rect.top + rect.height * 0.25 ||
                      e.clientY > rect.bottom - rect.height * 0.25)
                  ) {
                    e.preventDefault()
                    e.stopPropagation()
                    setDragOverTargetKey(null)
                    setDraggedTreeItem(null)
                    const placement =
                      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                    handleReorderTreeItem(
                      rootId,
                      parentRelPath,
                      src.relativePath,
                      node.relativePath,
                      placement
                    )
                    return
                  }
                }
                handleDropIntoTarget(rootId, node.relativePath, e)
              }}
              style={
                {
                  ...(customBgColor ? { backgroundColor: customBgColor } : {}),
                  WebkitUserDrag: isRenamingFolder ? 'none' : 'element'
                } as React.CSSProperties
              }
              onClick={(e) => {
                e.stopPropagation()
                setSelectedFolder({ rootId, relativePath: node.relativePath })
                if (!isRenamingFolder) {
                  setCollapsedDirs((p) => ({ ...p, [dirKey]: !p[dirKey] }))
                }
              }}
              onDoubleClick={(e) => {
                e.stopPropagation()
                setRenamingItem({
                  rootId,
                  relativePath: node.relativePath,
                  draftName: node.name,
                  isDirectory: true
                })
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setSelectedFolder({ rootId, relativePath: node.relativePath })
                setShowContextTemplatesSubmenu(false)
                setShowContextFolderIconsSubmenu(false)
                setFileContextMenu({
                  x: e.clientX,
                  y: e.clientY,
                  rootId,
                  relativePath: node.relativePath,
                  name: node.name,
                  isDirectory: true
                })
              }}
              className={`flex items-center gap-1.5 px-1.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                isDragOverFolder
                  ? 'ring-2 ring-accent bg-accent/20 text-primary'
                  : isFolderSelected
                    ? 'ring-1 ring-accent/70 text-primary bg-secondary/80'
                    : 'text-muted hover:text-primary hover:bg-secondary/40'
              }`}
            >
              {isDirCollapsed ? (
                <ChevronRight className="w-3 h-3 shrink-0" />
              ) : (
                <ChevronDown className="w-3 h-3 shrink-0" />
              )}
              <span
                className="inline-flex items-center justify-center shrink-0"
                data-testid={`folder-icon-${dirKey}`}
                data-icon-id={resolvedIconOption.id}
              >
                <FolderIconComponent
                  className="w-3.5 h-3.5 shrink-0 text-white stroke-[1.75]"
                  style={{ filter: 'drop-shadow(0 0 1px rgba(15, 23, 42, 0.75))' }}
                />
              </span>
              {isRenamingFolder ? (
                <input
                  ref={renameInputRef}
                  type="text"
                  data-testid={`inline-rename-folder-input-${rootId}`}
                  value={renamingItem.draftName}
                  onChange={(e) =>
                    setRenamingItem((prev) =>
                      prev ? { ...prev, draftName: e.target.value } : null
                    )
                  }
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitInlineRename()
                    } else if (e.key === 'Escape') {
                      setRenamingItem(null)
                    }
                  }}
                  onBlur={() => commitInlineRename()}
                  className="flex-1 px-1.5 py-0.5 rounded-sm bg-panel border border-accent text-primary text-xs focus:outline-hidden"
                />
              ) : (
                <span className="truncate flex-1">{node.name}</span>
              )}
              {isSticky && (
                <span
                  title="Sticky (Pinned to top of folder)"
                  data-testid={`tree-sticky-badge-${rootId}-${node.relativePath}`}
                  className="inline-flex items-center shrink-0 text-accent"
                >
                  <Pin className="w-3 h-3" />
                </span>
              )}
            </div>
            {!isDirCollapsed &&
              node.children &&
              renderTreeNodes(rootId, node.children, node.relativePath)}
          </div>
        )
      }

      const fileKey = `${rootId}/${node.relativePath}`
      const isActive =
        activeDoc?.rootId === rootId && activeDoc?.relativePath === node.relativePath
      const isRenaming =
        renamingItem?.rootId === rootId &&
        renamingItem?.relativePath === node.relativePath &&
        !renamingItem?.isDirectory
      const isDragOverFile = dragOverTargetKey === fileKey
      const otherRoots = roots.filter((r) => r.id !== rootId)

      return (
        <div
          key={fileKey}
          data-testid={`tree-file-${rootId}-${node.relativePath}`}
          draggable={!isRenaming}
          onDragStart={(e) => {
            e.stopPropagation()
            const item = {
              rootId,
              relativePath: node.relativePath,
              name: node.name,
              isDirectory: false
            }
            setDraggedTreeItem(item)
            try {
              const payload = JSON.stringify(item)
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('application/x-klartext-tree-item', payload)
              e.dataTransfer.setData('text/plain', payload)
            } catch {
              // Ignore synthetic drag events
            }
          }}
          onDragEnd={() => {
            setDraggedTreeItem(null)
            setDragOverTargetKey(null)
          }}
          onDragOver={(e) => {
            e.preventDefault()
            e.stopPropagation()
            const src = resolveDraggedItem(e)
            if (src && src.rootId === rootId && src.relativePath !== node.relativePath) {
              try {
                e.dataTransfer.dropEffect = 'move'
              } catch {
                // Ignore synthetic drag events
              }
              if (dragOverTargetKey !== fileKey) {
                setDragOverTargetKey(fileKey)
              }
            }
          }}
          onDragLeave={(e) => {
            e.stopPropagation()
            if (dragOverTargetKey === fileKey) {
              setDragOverTargetKey(null)
            }
          }}
          onDrop={(e) => {
            e.preventDefault()
            e.stopPropagation()
            const src = resolveDraggedItem(e)
            setDragOverTargetKey(null)
            setDraggedTreeItem(null)
            if (!src || src.rootId !== rootId || src.relativePath === node.relativePath) {
              return
            }
            const srcParent = src.relativePath.includes('/')
              ? src.relativePath.slice(0, src.relativePath.lastIndexOf('/'))
              : ''
            let explicitPlacement: 'before' | 'after' | undefined
            if (e.clientY > 0) {
              const rect = e.currentTarget.getBoundingClientRect()
              if (rect.height > 0) {
                explicitPlacement = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
              }
            }
            if (srcParent === parentRelPath) {
              handleReorderTreeItem(
                rootId,
                parentRelPath,
                src.relativePath,
                node.relativePath,
                explicitPlacement
              )
            } else {
              const nextRelPath = parentRelPath ? `${parentRelPath}/${src.name}` : src.name
              if (nextRelPath !== src.relativePath) {
                void moveTreeItem(rootId, src, nextRelPath, () =>
                  handleReorderTreeItem(
                    rootId,
                    parentRelPath,
                    nextRelPath,
                    node.relativePath,
                    explicitPlacement
                  )
                )
              }
            }
          }}
          className={`group flex items-center justify-between px-2 py-1 rounded text-xs cursor-pointer transition-colors ${
            isDragOverFile
              ? 'ring-2 ring-accent bg-accent/20 text-primary'
              : isActive
                ? 'bg-secondary text-accent font-medium'
                : 'text-primary hover:bg-secondary/60'
          }`}
          onClick={() => {
            const parentFolder = node.relativePath.includes('/')
              ? node.relativePath.slice(0, node.relativePath.lastIndexOf('/'))
              : ''
            setSelectedFolder({ rootId, relativePath: parentFolder })
            if (!isRenaming) onOpenDocument(rootId, node.relativePath)
          }}
          onDoubleClick={(e) => {
            e.stopPropagation()
            setRenamingItem({
              rootId,
              relativePath: node.relativePath,
              draftName: node.name,
              isDirectory: false
            })
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setShowContextTemplatesSubmenu(false)
            setShowContextFolderIconsSubmenu(false)
            setFileContextMenu({
              x: e.clientX,
              y: e.clientY,
              rootId,
              relativePath: node.relativePath,
              name: node.name,
              isDirectory: false
            })
          }}
        >
          <div className="flex items-center gap-1.5 truncate flex-1">
            <FileText className="w-3.5 h-3.5 shrink-0 text-muted" />
            {isRenaming ? (
              <input
                ref={renameInputRef}
                type="text"
                data-testid={`inline-rename-input-${rootId}`}
                value={renamingItem.draftName}
                onChange={(e) =>
                  setRenamingItem((prev) =>
                    prev ? { ...prev, draftName: e.target.value } : null
                  )
                }
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitInlineRename()
                  } else if (e.key === 'Escape') {
                    setRenamingItem(null)
                  }
                }}
                onBlur={() => commitInlineRename()}
                className="flex-1 px-1.5 py-0.5 rounded-sm bg-panel border border-accent text-primary text-xs focus:outline-hidden"
              />
            ) : (
              <span className="truncate">{node.name}</span>
            )}
            {isSticky && (
              <span
                title="Sticky (Pinned to top of folder)"
                data-testid={`tree-sticky-badge-${rootId}-${node.relativePath}`}
                className="inline-flex items-center shrink-0 text-accent"
              >
                <Pin className="w-3 h-3" />
              </span>
            )}
          </div>
          {!isRenaming && otherRoots.length > 0 && (
            <button
              type="button"
              title={`Move ${node.name} to another root (with assets)`}
              aria-haspopup="menu"
              data-testid={`move-cross-root-${rootId}-${node.relativePath}`}
              onClick={(e) => {
                e.stopPropagation()
                setFileContextMenu(null)
                const rect = e.currentTarget.getBoundingClientRect()
                setMoveMenu({
                  rootId,
                  relativePath: node.relativePath,
                  name: node.name,
                  x: rect.left,
                  y: rect.bottom + 2
                })
              }}
              className="opacity-0 group-hover:opacity-100 px-1 py-0.5 rounded-sm bg-panel border border-subtle text-[10px] text-muted hover:text-primary"
            >
              <ArrowRightLeft className="w-3 h-3 inline mr-0.5" />
              Move
            </button>
          )}
        </div>
      )
    })
  }

  const allWorkspaces: Array<
    | { kind: 'root'; id: string; root: WorkspaceRoot }
    | { kind: 'dynamic'; id: string; dynWs: DynamicWorkspaceDef }
  > = [
    ...roots.map((root) => ({ kind: 'root' as const, id: root.id, root })),
    ...dynamicWorkspaces.map((dynWs) => ({ kind: 'dynamic' as const, id: dynWs.id, dynWs }))
  ]

  const orderedWorkspaces = [...allWorkspaces].sort((a, b) => {
    const idxA = workspaceOrder.indexOf(a.id)
    const idxB = workspaceOrder.indexOf(b.id)
    if (idxA !== -1 && idxB !== -1) return idxA - idxB
    if (idxA !== -1) return -1
    if (idxB !== -1) return 1
    return 0
  })

  const resolveDraggedWorkspaceId = (e: React.DragEvent): string | null => {
    if (draggedWorkspaceId) return draggedWorkspaceId
    try {
      const raw = e.dataTransfer?.getData('application/x-klartext-workspace')
      if (raw) return raw
    } catch {
      // Ignore synthetic drag events
    }
    return null
  }

  const handleReorderWorkspace = (
    sourceId: string,
    targetId: string,
    explicitPlacement?: 'before' | 'after'
  ) => {
    if (!sourceId || !targetId || sourceId === targetId) return
    const currentIds = orderedWorkspaces.map((w) => w.id)
    const origSourceIdx = currentIds.indexOf(sourceId)
    const origTargetIdx = currentIds.indexOf(targetId)
    if (origSourceIdx === -1 || origTargetIdx === -1) return
    const placement: 'before' | 'after' =
      explicitPlacement || (origSourceIdx > origTargetIdx ? 'before' : 'after')
    const withoutSource = currentIds.filter((id) => id !== sourceId)
    const targetIdx = withoutSource.indexOf(targetId)
    const insertAt = placement === 'before' ? targetIdx : targetIdx + 1
    withoutSource.splice(insertAt, 0, sourceId)
    setWorkspaceOrder(withoutSource)
  }

  const visibleTabs = (
    [
      {
        id: 'explorer',
        label: 'Files',
        icon: <Folder className="w-3.5 h-3.5" />,
        visible: true
      },
      {
        id: 'search',
        label: 'Search',
        icon: <SearchIcon className="w-3.5 h-3.5" />,
        visible: true
      },
      {
        id: 'outline',
        label: 'Outline',
        icon: <List className="w-3.5 h-3.5" />,
        visible: showOutlineTab
      },
      {
        id: 'git',
        label: 'Git',
        icon: <GitBranch className="w-3.5 h-3.5" />,
        visible: true
      }
    ] as Array<{
      id: LeftSidebarTab
      label: string
      icon: React.ReactNode
      visible: boolean
    }>
  ).filter((t) => t.visible)

  return (
    <aside
      data-testid="left-sidebar"
      className="h-full flex flex-col bg-app border-r border-subtle select-none overflow-hidden relative"
    >
      {sidebarError && (
        <div
          role="alert"
          data-testid="sidebar-action-error"
          className="m-2 mb-0 p-2 rounded-sm bg-secondary border border-danger text-danger text-xs font-medium flex items-start gap-2 shrink-0 select-text"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="flex-1 break-words">{sidebarError}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            data-testid="sidebar-action-error-dismiss"
            onClick={() => setSidebarError('')}
            className="px-1.5 rounded-sm text-muted hover:text-primary"
          >
            ✕
          </button>
        </div>
      )}

      {confirmRequest && (
        <SidebarConfirmDialog
          title={confirmRequest.title}
          message={confirmRequest.message}
          confirmLabel={confirmRequest.confirmLabel}
          busy={confirmBusy}
          onConfirm={() => void runConfirmedAction()}
          onCancel={() => setConfirmRequest(null)}
        />
      )}

      {moveMenu && (
        <div
          role="menu"
          aria-label={`Move ${moveMenu.name} to`}
          data-testid="move-cross-root-menu"
          onClick={(e) => e.stopPropagation()}
          style={{ left: moveMenu.x, top: moveMenu.y }}
          className="fixed z-50 min-w-44 py-1 bg-panel border border-subtle rounded-md shadow-lg text-xs"
        >
          <div className="px-3 py-1 text-[10px] font-semibold uppercase text-muted">
            Move to root
          </div>
          {moveTargetRoots(roots, workspaceOrder, moveMenu.rootId).map((target) => (
            <button
              key={target.id}
              type="button"
              role="menuitem"
              data-testid={`move-cross-root-target-${target.id}`}
              onClick={() => {
                const item = moveMenu
                setMoveMenu(null)
                void runReportingErrors(
                  () => onMoveFileCrossRoot(item.rootId, item.relativePath, target.id),
                  {
                    what: `Could not move "${item.name}" to ${target.name}`,
                    hint: 'Nothing was moved. Check that the root is still available.'
                  },
                  setSidebarError
                )
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-secondary text-primary flex items-center gap-2"
            >
              <ArrowRightLeft className="w-3.5 h-3.5 text-muted" />
              <span className="truncate">{target.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* TAB 1: MULTI-ROOT FILE EXPLORER */}
      {activeTab === 'explorer' && (
        <div
          data-testid="workspace-explorer-scroll-container"
          className="flex-1 min-h-0 flex flex-col overflow-y-auto p-2 space-y-2"
        >
          <div className="shrink-0 flex items-center justify-between px-1 gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted truncate">
              Workspace Roots ({roots.length + dynamicWorkspaces.length})
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                title="Open Today's Daily Note"
                data-testid="open-daily-note-btn"
                onClick={() => onOpenDailyNote?.()}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-panel border border-subtle hover:border-accent text-[10px] font-medium text-primary"
              >
                <Calendar className="w-3 h-3 text-accent" />
                <span>Daily</span>
              </button>
            </div>
          </div>

          {/* Workspace Sort Order Dropdown (Name A-Z, Name Z-A, Custom) + Folders on Top Checkbox */}
          <div
            data-testid="workspace-sort-controls"
            className="shrink-0 flex items-center justify-between gap-2 px-1.5 py-1 rounded-sm bg-panel border border-subtle text-[11px]"
          >
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <ArrowUpDown className="w-3 h-3 text-muted shrink-0" />
              <select
                data-testid="workspace-sort-order-select"
                aria-label="Workspace sort order"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as WorkspaceSortOrder)}
                className="w-full bg-transparent text-primary text-[11px] font-medium focus:outline-hidden cursor-pointer truncate"
              >
                <option value="name-asc">Name A–Z</option>
                <option value="name-desc">Name Z–A</option>
                <option value="custom">Custom</option>
              </select>
            </div>

            <label
              data-testid="workspace-folders-on-top-label"
              className="flex items-center gap-1 text-[11px] text-muted hover:text-primary cursor-pointer select-none shrink-0"
              title="Keep non-sticky folders above files"
            >
              <input
                type="checkbox"
                data-testid="workspace-folders-on-top-checkbox"
                checked={foldersOnTop}
                onChange={(e) => setFoldersOnTop(e.target.checked)}
                className="rounded-sm border-subtle accent-accent cursor-pointer"
              />
              <span>Folders on top</span>
            </label>
          </div>

          {roots.length === 0 && dynamicWorkspaces.length === 0 && (
            <div className="shrink-0 px-3 py-6 text-center text-xs text-muted rounded-md border border-dashed border-subtle bg-panel/50">
              No folders mounted yet. Use <span className="font-medium text-primary">File → Open Folder…</span>, <span className="font-medium text-primary">File → Add Git Workspace…</span>, or <span className="font-medium text-primary">File → Create a New Dynamic Workspace…</span> to get started.
            </div>
          )}

          {orderedWorkspaces.map((wsEntry) => {
            if (wsEntry.kind === 'root') {
              const root = wsEntry.root
              const isCollapsed = Boolean(collapsedRoots[root.id])
              const gitStatus = gitStatuses[root.id]
              const nodes = treesByRoot[root.id] || []
              const activeSubfolderForRoot =
                selectedFolder?.rootId === root.id && selectedFolder.relativePath
                  ? selectedFolder.relativePath
                  : ''
              const rootDropKey = `${root.id}/__root__`
              const isDragOverRoot =
                dragOverTargetKey === rootDropKey || dragOverWorkspaceId === root.id

              return (
                <div
                  key={root.id}
                  data-testid={`workspace-root-section-${root.id}`}
                  data-workspace-id={root.id}
                  draggable
                  onDragStart={(e) => {
                    e.stopPropagation()
                    setDraggedWorkspaceId(root.id)
                    try {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('application/x-klartext-workspace', root.id)
                      e.dataTransfer.setData('text/plain', root.id)
                    } catch {
                      // Ignore synthetic drag events
                    }
                  }}
                  onDragEnd={() => {
                    setDraggedWorkspaceId(null)
                    setDragOverWorkspaceId(null)
                  }}
                  onDragOver={(e) => {
                    const draggedWs = resolveDraggedWorkspaceId(e)
                    if (draggedWs && draggedWs !== root.id) {
                      e.preventDefault()
                      e.stopPropagation()
                      if (dragOverWorkspaceId !== root.id) {
                        setDragOverWorkspaceId(root.id)
                      }
                    }
                  }}
                  onDragLeave={(e) => {
                    e.stopPropagation()
                    if (dragOverWorkspaceId === root.id) {
                      setDragOverWorkspaceId(null)
                    }
                  }}
                  onDrop={(e) => {
                    const draggedWs = resolveDraggedWorkspaceId(e)
                    if (draggedWs && draggedWs !== root.id) {
                      e.preventDefault()
                      e.stopPropagation()
                      setDraggedWorkspaceId(null)
                      setDragOverWorkspaceId(null)
                      let placement: 'before' | 'after' | undefined
                      if (e.clientY > 0) {
                        const rect = e.currentTarget.getBoundingClientRect()
                        if (rect.height > 0) {
                          placement = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                        }
                      }
                      handleReorderWorkspace(draggedWs, root.id, placement)
                    }
                  }}
                  className={`shrink-0 rounded-md border bg-panel overflow-hidden transition-colors ${
                    isDragOverRoot ? 'border-accent ring-1 ring-accent' : 'border-subtle'
                  }`}
                >
                  <div
                    data-testid={`workspace-root-header-${root.id}`}
                    draggable
                    onDragStart={(e) => {
                      e.stopPropagation()
                      setDraggedWorkspaceId(root.id)
                      try {
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData('application/x-klartext-workspace', root.id)
                        e.dataTransfer.setData('text/plain', root.id)
                      } catch {
                        // Ignore synthetic drag events
                      }
                    }}
                    onDragEnd={() => {
                      setDraggedWorkspaceId(null)
                      setDragOverWorkspaceId(null)
                    }}
                    onClick={() => setSelectedFolder({ rootId: root.id, relativePath: '' })}
                    onDragOver={(e) => {
                      const draggedWs = resolveDraggedWorkspaceId(e)
                      if (draggedWs && draggedWs !== root.id) {
                        e.preventDefault()
                        e.stopPropagation()
                        if (dragOverWorkspaceId !== root.id) {
                          setDragOverWorkspaceId(root.id)
                        }
                        return
                      }
                      e.preventDefault()
                      e.stopPropagation()
                      const src = resolveDraggedItem(e)
                      if (canDropTreeItemIntoFolder(src, root.id, '')) {
                        try {
                          e.dataTransfer.dropEffect = 'move'
                        } catch {
                          // Ignore synthetic drag events
                        }
                        if (dragOverTargetKey !== rootDropKey) {
                          setDragOverTargetKey(rootDropKey)
                        }
                      }
                    }}
                    onDragLeave={(e) => {
                      e.stopPropagation()
                      if (dragOverTargetKey === rootDropKey) {
                        setDragOverTargetKey(null)
                      }
                      if (dragOverWorkspaceId === root.id) {
                        setDragOverWorkspaceId(null)
                      }
                    }}
                    onDrop={(e) => {
                      const draggedWs = resolveDraggedWorkspaceId(e)
                      if (draggedWs && draggedWs !== root.id) {
                        e.preventDefault()
                        e.stopPropagation()
                        setDraggedWorkspaceId(null)
                        setDragOverWorkspaceId(null)
                        let placement: 'before' | 'after' | undefined
                        if (e.clientY > 0) {
                          const rect = e.currentTarget.getBoundingClientRect()
                          if (rect.height > 0) {
                            placement = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                          }
                        }
                        handleReorderWorkspace(draggedWs, root.id, placement)
                        return
                      }
                      handleDropIntoTarget(root.id, '', e)
                    }}
                    className="flex items-center justify-between px-2 py-1.5 bg-secondary/60 border-b border-subtle text-xs cursor-grab active:cursor-grabbing"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setSelectedFolder({ rootId: root.id, relativePath: '' })
                        setCollapsedRoots((p) => ({ ...p, [root.id]: !p[root.id] }))
                      }}
                      className="flex items-center gap-1 font-semibold text-primary truncate"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">{root.name}</span>
                    </button>

                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <span
                        data-testid={`root-git-badge-${root.id}`}
                        onDoubleClick={(e) => {
                          e.stopPropagation()
                          void window.klartext?.openRootInFinder?.(root.id)
                        }}
                        onMouseEnter={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect()
                          setHoveredRootBadge({
                            rootId: root.id,
                            path: root.path,
                            x: rect.left,
                            y: rect.bottom + 6
                          })
                        }}
                        onMouseLeave={() =>
                          setHoveredRootBadge((prev) =>
                            prev?.rootId === root.id ? null : prev
                          )
                        }
                        className={`text-[10px] px-1.5 py-0.5 rounded border border-subtle cursor-pointer select-none ${
                          gitStatus?.state === 'Merge Conflict'
                            ? 'text-danger font-semibold'
                            : 'text-muted'
                        }`}
                      >
                        {gitStatus?.isGitRepo
                          ? `${gitStatus.branch} · ${gitStatus.state}`
                          : 'Local'}
                      </span>
                      <button
                        type="button"
                        title={
                          activeSubfolderForRoot
                            ? `Create New Note in "${activeSubfolderForRoot}"`
                            : 'Create New File (Untitled.md)'
                        }
                        data-testid={`new-file-btn-${root.id}`}
                        onClick={() => handleCreateUntitledFile(root.id)}
                        className="p-0.5 rounded-sm hover:bg-panel text-muted hover:text-primary"
                      >
                        <FilePlus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title={
                          activeSubfolderForRoot
                            ? `Create New Subfolder in "${activeSubfolderForRoot}"`
                            : 'Create New Subfolder'
                        }
                        data-testid={`new-folder-btn-${root.id}`}
                        onClick={() => handleCreateNewSubfolder(root.id)}
                        className="p-0.5 rounded-sm hover:bg-panel text-muted hover:text-primary"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Remove Root from Workspace"
                        data-testid={`remove-root-btn-${root.id}`}
                        onClick={() => onRemoveRoot(root.id)}
                        className="p-0.5 rounded-sm hover:bg-panel text-muted hover:text-danger"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="p-1.5 space-y-0.5">
                      {nodes.length === 0 ? (
                        <div className="text-xs text-muted px-2 py-1">Empty folder</div>
                      ) : (
                        renderTreeNodes(root.id, nodes, '')
                      )}
                    </div>
                  )}
                </div>
              )
            }

            const dynWs = wsEntry.dynWs
            const isCollapsed = Boolean(collapsedRoots[dynWs.id])
            const isDragOverDynWs = dragOverWorkspaceId === dynWs.id
            const rootMatchedDocs =
              dynWs.mode === 'root-content'
                ? dynamicCandidateDocuments.filter((doc) =>
                    matchesDynamicFilterRule(doc, dynWs.rootRules)
                  )
                : []

            return (
              <div
                key={dynWs.id}
                data-testid={`dynamic-workspace-section-${dynWs.id}`}
                data-workspace-id={dynWs.id}
                draggable
                onDragStart={(e) => {
                  e.stopPropagation()
                  setDraggedWorkspaceId(dynWs.id)
                  try {
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('application/x-klartext-workspace', dynWs.id)
                    e.dataTransfer.setData('text/plain', dynWs.id)
                  } catch {
                    // Ignore synthetic drag events
                  }
                }}
                onDragEnd={() => {
                  setDraggedWorkspaceId(null)
                  setDragOverWorkspaceId(null)
                }}
                onDragOver={(e) => {
                  const draggedWs = resolveDraggedWorkspaceId(e)
                  if (draggedWs && draggedWs !== dynWs.id) {
                    e.preventDefault()
                    e.stopPropagation()
                    if (dragOverWorkspaceId !== dynWs.id) {
                      setDragOverWorkspaceId(dynWs.id)
                    }
                  }
                }}
                onDragLeave={(e) => {
                  e.stopPropagation()
                  if (dragOverWorkspaceId === dynWs.id) {
                    setDragOverWorkspaceId(null)
                  }
                }}
                onDrop={(e) => {
                  const draggedWs = resolveDraggedWorkspaceId(e)
                  if (draggedWs && draggedWs !== dynWs.id) {
                    e.preventDefault()
                    e.stopPropagation()
                    setDraggedWorkspaceId(null)
                    setDragOverWorkspaceId(null)
                    let placement: 'before' | 'after' | undefined
                    if (e.clientY > 0) {
                      const rect = e.currentTarget.getBoundingClientRect()
                      if (rect.height > 0) {
                        placement = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                      }
                    }
                    handleReorderWorkspace(draggedWs, dynWs.id, placement)
                  }
                }}
                className={`shrink-0 rounded-md border bg-panel overflow-hidden transition-colors ${
                  isDragOverDynWs ? 'border-accent ring-1 ring-accent' : 'border-subtle'
                }`}
              >
                <div
                  data-testid={`dynamic-workspace-header-${dynWs.id}`}
                  draggable
                  onDragStart={(e) => {
                    e.stopPropagation()
                    setDraggedWorkspaceId(dynWs.id)
                    try {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('application/x-klartext-workspace', dynWs.id)
                      e.dataTransfer.setData('text/plain', dynWs.id)
                    } catch {
                      // Ignore synthetic drag events
                    }
                  }}
                  onDragEnd={() => {
                    setDraggedWorkspaceId(null)
                    setDragOverWorkspaceId(null)
                  }}
                  onDragOver={(e) => {
                    const draggedWs = resolveDraggedWorkspaceId(e)
                    if (draggedWs && draggedWs !== dynWs.id) {
                      e.preventDefault()
                      e.stopPropagation()
                      if (dragOverWorkspaceId !== dynWs.id) {
                        setDragOverWorkspaceId(dynWs.id)
                      }
                    }
                  }}
                  onDrop={(e) => {
                    const draggedWs = resolveDraggedWorkspaceId(e)
                    if (draggedWs && draggedWs !== dynWs.id) {
                      e.preventDefault()
                      e.stopPropagation()
                      setDraggedWorkspaceId(null)
                      setDragOverWorkspaceId(null)
                      let placement: 'before' | 'after' | undefined
                      if (e.clientY > 0) {
                        const rect = e.currentTarget.getBoundingClientRect()
                        if (rect.height > 0) {
                          placement = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                        }
                      }
                      handleReorderWorkspace(draggedWs, dynWs.id, placement)
                    }
                  }}
                  onClick={() =>
                    setCollapsedRoots((p) => ({ ...p, [dynWs.id]: !p[dynWs.id] }))
                  }
                  className="flex items-center justify-between px-2 py-1.5 bg-secondary/60 border-b border-subtle text-xs cursor-grab active:cursor-grabbing"
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setCollapsedRoots((p) => ({ ...p, [dynWs.id]: !p[dynWs.id] }))
                    }}
                    className="flex items-center gap-1 font-semibold text-primary truncate"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" />
                    <span className="truncate">{dynWs.name}</span>
                  </button>

                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span
                      data-testid={`dynamic-workspace-badge-${dynWs.id}`}
                      className="text-[10px] px-1.5 py-0.5 rounded-sm border border-accent/40 bg-accent/10 text-accent font-medium select-none"
                    >
                      Dynamic
                    </span>
                    {dynWs.mode === 'root-content' && (
                      <button
                        type="button"
                        title="Edit Root Dynamic Filter Rules"
                        data-testid={`edit-dynamic-root-rules-btn-${dynWs.id}`}
                        onClick={() => onOpenEditDynamicRootRules?.(dynWs)}
                        className="p-0.5 rounded-sm hover:bg-panel text-muted hover:text-primary"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      title="Add Dynamic Folder"
                      data-testid={`add-dynamic-folder-btn-${dynWs.id}`}
                      onClick={() => onOpenAddDynamicFolder?.(dynWs)}
                      className="p-0.5 rounded-sm hover:bg-panel text-muted hover:text-primary"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Remove Dynamic Workspace"
                      data-testid={`remove-dynamic-workspace-btn-${dynWs.id}`}
                      onClick={() => onRemoveDynamicWorkspace?.(dynWs.id)}
                      className="p-0.5 rounded-sm hover:bg-panel text-muted hover:text-danger"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {!isCollapsed && (
                  <div className="p-1.5 space-y-1">
                    {dynWs.mode === 'root-content' ? (
                      <div className="space-y-0.5">
                        <div className="px-2 py-0.5 text-[10px] font-mono text-muted truncate flex items-center justify-between">
                          <span className="truncate">
                            {formatDynamicRuleSummary(dynWs.rootRules)}
                          </span>
                          <span>{rootMatchedDocs.length}</span>
                        </div>
                        {rootMatchedDocs.length === 0 ? (
                          <div className="text-xs text-muted px-2 py-1 italic">
                            No matching files
                          </div>
                        ) : (
                          rootMatchedDocs.map((doc) => {
                            const isSelected =
                              activeDoc?.rootId === doc.rootId &&
                              activeDoc?.relativePath === doc.relativePath
                            return (
                              <button
                                key={`${doc.rootId}::${doc.relativePath}`}
                                type="button"
                                data-testid={`dynamic-root-file-${dynWs.id}-${doc.relativePath}`}
                                onClick={() => onOpenDocument(doc.rootId, doc.relativePath)}
                                className={`w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded text-xs text-left transition-colors ${
                                  isSelected
                                    ? 'bg-accent text-white font-medium'
                                    : 'text-primary hover:bg-secondary'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0 truncate">
                                  <FileText className="w-3.5 h-3.5 shrink-0 opacity-80" />
                                  <span className="truncate">{doc.name}</span>
                                </span>
                                <span
                                  className={`text-[10px] font-mono shrink-0 ${
                                    isSelected ? 'text-white/80' : 'text-muted'
                                  }`}
                                >
                                  {doc.rootName}
                                </span>
                              </button>
                            )
                          })
                        )}
                      </div>
                    ) : dynWs.folders.length === 0 ? (
                      <div className="text-xs text-muted px-2 py-1">
                        No dynamic folders yet. Click + above to add a Dynamic Folder.
                      </div>
                    ) : (
                      dynWs.folders.map((folder) => {
                        const folderCollapseKey = `${dynWs.id}/${folder.id}`
                        const isFolderCollapsed = Boolean(collapsedDirs[folderCollapseKey])
                        const folderMatches = dynamicCandidateDocuments.filter((doc) =>
                          matchesDynamicFilterRule(doc, folder.rules)
                        )

                        return (
                          <div
                            key={folder.id}
                            data-testid={`dynamic-folder-node-${folder.id}`}
                            className="rounded-sm border border-subtle/60 bg-app/40 overflow-hidden"
                          >
                            <div
                              onClick={() =>
                                setCollapsedDirs((p) => ({
                                  ...p,
                                  [folderCollapseKey]: !p[folderCollapseKey]
                                }))
                              }
                              title={formatDynamicRuleSummary(folder.rules)}
                              className="group flex items-center justify-between px-2 py-1 hover:bg-secondary/70 text-xs cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5 min-w-0 truncate font-medium text-primary">
                                {isFolderCollapsed ? (
                                  <ChevronRight className="w-3 h-3 shrink-0 text-muted" />
                                ) : (
                                  <ChevronDown className="w-3 h-3 shrink-0 text-muted" />
                                )}
                                <Folder className="w-3.5 h-3.5 shrink-0 text-accent" />
                                <span className="truncate">{folder.name}</span>
                              </div>
                              <div
                                className="flex items-center gap-1 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <span
                                  data-testid={`dynamic-folder-count-${folder.id}`}
                                  className="text-[10px] font-mono text-muted px-1 rounded-sm bg-secondary"
                                >
                                  {folderMatches.length}
                                </span>
                                <button
                                  type="button"
                                  title="Edit Dynamic Folder Rules"
                                  data-testid={`edit-dynamic-folder-btn-${folder.id}`}
                                  onClick={() => onOpenEditDynamicFolder?.(dynWs, folder)}
                                  className="p-0.5 rounded-sm hover:bg-panel text-muted hover:text-primary"
                                >
                                  <Edit3 className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete Dynamic Folder"
                                  data-testid={`delete-dynamic-folder-btn-${folder.id}`}
                                  onClick={() => onDeleteDynamicFolder?.(dynWs.id, folder.id)}
                                  className="p-0.5 rounded-sm hover:bg-panel text-muted hover:text-danger"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {!isFolderCollapsed && (
                              <div className="pl-4 pr-1 py-1 space-y-0.5 border-t border-subtle/40">
                                <div className="px-1.5 py-0.5 text-[10px] font-mono text-muted truncate">
                                  {formatDynamicRuleSummary(folder.rules)}
                                </div>
                                {folderMatches.length === 0 ? (
                                  <div className="text-[11px] text-muted px-1.5 py-1 italic">
                                    No matching files
                                  </div>
                                ) : (
                                  folderMatches.map((doc) => {
                                    const isSelected =
                                      activeDoc?.rootId === doc.rootId &&
                                      activeDoc?.relativePath === doc.relativePath
                                    return (
                                      <button
                                        key={`${doc.rootId}::${doc.relativePath}`}
                                        type="button"
                                        data-testid={`dynamic-file-item-${folder.id}-${doc.relativePath}`}
                                        onClick={() =>
                                          onOpenDocument(doc.rootId, doc.relativePath)
                                        }
                                        className={`w-full flex items-center justify-between gap-1.5 px-1.5 py-1 rounded text-xs text-left transition-colors ${
                                          isSelected
                                            ? 'bg-accent text-white font-medium'
                                            : 'text-primary hover:bg-secondary'
                                        }`}
                                      >
                                        <span className="flex items-center gap-1.5 min-w-0 truncate">
                                          <FileText className="w-3.5 h-3.5 shrink-0 opacity-80" />
                                          <span className="truncate">{doc.name}</span>
                                        </span>
                                        <span
                                          className={`text-[10px] font-mono shrink-0 ${
                                            isSelected ? 'text-white/80' : 'text-muted'
                                          }`}
                                        >
                                          {doc.rootName}
                                        </span>
                                      </button>
                                    )
                                  })
                                )}
                              </div>
                            )}
                          </div>
                        )
                      })
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {hoveredRootBadge && (
        <div
          data-testid="root-path-tooltip"
          style={{
            position: 'fixed',
            left: `${Math.max(8, Math.min(window.innerWidth - 340, hoveredRootBadge.x))}px`,
            top: `${hoveredRootBadge.y}px`,
            zIndex: 120
          }}
          className="pointer-events-none px-2 py-1 rounded-sm bg-app border border-subtle shadow-lg text-[11px] font-mono text-primary whitespace-nowrap"
        >
          {hoveredRootBadge.path}
        </div>
      )}

      {/* Right-Click File & Folder Context Menu */}
      {fileContextMenu && (
        <div
          data-testid="file-tree-context-menu"
          style={{
            position: 'fixed',
            left: `${Math.max(8, Math.min(window.innerWidth - 240, fileContextMenu.x))}px`,
            top: `${Math.max(8, Math.min(window.innerHeight - 420, fileContextMenu.y))}px`
          }}
          onClick={(e) => e.stopPropagation()}
          className="z-50 w-56 rounded-md bg-panel border border-subtle shadow-xl py-1.5 text-xs"
        >
          <div className="px-3 py-1 border-b border-subtle text-[10px] font-mono text-muted truncate flex items-center justify-between">
            <span className="truncate">{fileContextMenu.name}</span>
            <span className="uppercase text-[9px]">
              {fileContextMenu.isDirectory ? 'Folder' : 'File'}
            </span>
          </div>

          {/* Sticky Toggle Option (for both folders and files: pins first in folder, folders before files, sorted A-Z) */}
          <button
            type="button"
            data-testid="context-menu-toggle-sticky"
            onMouseEnter={() => {
              setShowContextTemplatesSubmenu(false)
              setShowContextFolderIconsSubmenu(false)
            }}
            onClick={() => {
              toggleStickyItem(fileContextMenu.rootId, fileContextMenu.relativePath)
              setFileContextMenu(null)
              setShowContextTemplatesSubmenu(false)
              setShowContextFolderIconsSubmenu(false)
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-secondary text-primary flex items-center justify-between gap-2 font-medium"
          >
            <span className="flex items-center gap-2">
              <Pin
                className={`w-3.5 h-3.5 ${
                  isWorkspaceItemSticky(
                    fileContextMenu.rootId,
                    fileContextMenu.relativePath,
                    stickyItems
                  )
                    ? 'text-accent'
                    : 'text-muted'
                }`}
              />
              <span>Sticky</span>
            </span>
            {isWorkspaceItemSticky(
              fileContextMenu.rootId,
              fileContextMenu.relativePath,
              stickyItems
            ) && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
          </button>

          {/* Move Up / Move Down in Folder (automatically activates Custom Sort Order) */}
          <div className="flex items-center gap-1 px-2 py-1 border-b border-subtle">
            <button
              type="button"
              data-testid="context-menu-move-up"
              onMouseEnter={() => {
                setShowContextTemplatesSubmenu(false)
                setShowContextFolderIconsSubmenu(false)
              }}
              onClick={() => {
                handleMoveItemUpOrDown(
                  fileContextMenu.rootId,
                  fileContextMenu.relativePath,
                  'up'
                )
                setFileContextMenu(null)
              }}
              className="flex-1 px-2 py-1 rounded-sm bg-secondary/60 hover:bg-secondary text-primary flex items-center justify-center gap-1 text-[11px]"
              title="Move item up (switches to Custom sort)"
            >
              <ArrowUp className="w-3 h-3 text-muted" />
              <span>Move Up</span>
            </button>
            <button
              type="button"
              data-testid="context-menu-move-down"
              onMouseEnter={() => {
                setShowContextTemplatesSubmenu(false)
                setShowContextFolderIconsSubmenu(false)
              }}
              onClick={() => {
                handleMoveItemUpOrDown(
                  fileContextMenu.rootId,
                  fileContextMenu.relativePath,
                  'down'
                )
                setFileContextMenu(null)
              }}
              className="flex-1 px-2 py-1 rounded-sm bg-secondary/60 hover:bg-secondary text-primary flex items-center justify-center gap-1 text-[11px]"
              title="Move item down (switches to Custom sort)"
            >
              <ArrowDown className="w-3 h-3 text-muted" />
              <span>Move Down</span>
            </button>
          </div>

          {fileContextMenu.isDirectory && (
            <>
              <button
                type="button"
                data-testid="context-menu-add-note"
                onMouseEnter={() => {
                  setShowContextTemplatesSubmenu(false)
                  setShowContextFolderIconsSubmenu(false)
                }}
                onClick={() => {
                  const { rootId, relativePath } = fileContextMenu
                  setFileContextMenu(null)
                  setShowContextTemplatesSubmenu(false)
                  setShowContextFolderIconsSubmenu(false)
                  void handleCreateUntitledFile(rootId, relativePath)
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-secondary text-primary flex items-center gap-2 font-medium"
              >
                <FilePlus className="w-3.5 h-3.5 text-accent" />
                <span>Add New Note</span>
              </button>
              <button
                type="button"
                data-testid="context-menu-add-subfolder"
                onMouseEnter={() => {
                  setShowContextTemplatesSubmenu(false)
                  setShowContextFolderIconsSubmenu(false)
                }}
                onClick={() => {
                  const { rootId, relativePath } = fileContextMenu
                  setFileContextMenu(null)
                  setShowContextTemplatesSubmenu(false)
                  setShowContextFolderIconsSubmenu(false)
                  void handleCreateNewSubfolder(rootId, relativePath)
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-secondary text-primary flex items-center gap-2"
              >
                <FolderPlus className="w-3.5 h-3.5 text-muted" />
                <span>New Subfolder</span>
              </button>

              {/* Templates Expanding Submenu */}
              <div
                className="relative"
                onMouseEnter={() => {
                  setShowContextTemplatesSubmenu(true)
                  setShowContextFolderIconsSubmenu(false)
                }}
              >
                <button
                  type="button"
                  data-testid="context-menu-templates-item"
                  onClick={(e) => {
                    e.stopPropagation()
                    setShowContextTemplatesSubmenu((v) => !v)
                    setShowContextFolderIconsSubmenu(false)
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-secondary text-primary flex items-center justify-between gap-2 font-medium"
                >
                  <span className="flex items-center gap-2">
                    <FileCode2 className="w-3.5 h-3.5 text-accent" />
                    <span>Templates</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-muted" />
                </button>

                {showContextTemplatesSubmenu && (
                  <div
                    data-testid="context-menu-templates-submenu"
                    className="absolute left-full top-0 ml-0.5 z-50 w-56 max-h-64 overflow-y-auto rounded-md bg-panel border border-subtle shadow-xl py-1 text-xs"
                  >
                    {availableTemplates.length === 0 ? (
                      <div className="px-3 py-1.5 text-muted">No templates available</div>
                    ) : (
                      availableTemplates.map((tpl) => {
                        const cleanTplLabel = tpl.name.replace(/\.md$/i, '')
                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            data-testid={`context-menu-add-template-${tpl.id}`}
                            onClick={() => {
                              const { rootId, relativePath } = fileContextMenu
                              setFileContextMenu(null)
                              setShowContextTemplatesSubmenu(false)
                              setCollapsedRoots((p) => ({ ...p, [rootId]: false }))
                              if (relativePath) {
                                setCollapsedDirs((p) => ({
                                  ...p,
                                  [`${rootId}/${relativePath}`]: false
                                }))
                              }
                              setSelectedFolder({ rootId, relativePath })
                              void onCreateNoteFromTemplateInFolder?.(
                                rootId,
                                relativePath,
                                cleanTplLabel,
                                tpl.content
                              )
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-secondary text-primary flex items-center gap-2 truncate"
                          >
                            <FilePlus className="w-3.5 h-3.5 text-accent shrink-0" />
                            <span className="truncate">Add {cleanTplLabel}</span>
                          </button>
                        )
                      })
                    )}
                  </div>
                )}
              </div>

              <div className="my-1 border-t border-subtle" />
            </>
          )}

          <button
            type="button"
            data-testid="context-menu-rename"
            onMouseEnter={() => {
              setShowContextTemplatesSubmenu(false)
              setShowContextFolderIconsSubmenu(false)
            }}
            onClick={() => {
              setRenamingItem({
                rootId: fileContextMenu.rootId,
                relativePath: fileContextMenu.relativePath,
                draftName: fileContextMenu.name,
                isDirectory: fileContextMenu.isDirectory
              })
              setFileContextMenu(null)
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-secondary text-primary flex items-center gap-2"
          >
            <Edit3 className="w-3.5 h-3.5 text-muted" />
            <span>{fileContextMenu.isDirectory ? 'Rename Folder' : 'Rename'}</span>
          </button>

          {!fileContextMenu.isDirectory && (
            <button
              type="button"
              data-testid="context-menu-copy"
              onClick={() => {
                setCopiedFileClipboard({
                  rootId: fileContextMenu.rootId,
                  relativePath: fileContextMenu.relativePath,
                  name: fileContextMenu.name
                })
                setFileContextMenu(null)
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-secondary text-primary flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-muted" />
              <span>Copy</span>
            </button>
          )}

          <button
            type="button"
            data-testid="context-menu-paste"
            disabled={!copiedFileClipboard}
            onMouseEnter={() => {
              setShowContextTemplatesSubmenu(false)
              setShowContextFolderIconsSubmenu(false)
            }}
            onClick={() => {
              const targetDir = fileContextMenu.isDirectory
                ? fileContextMenu.relativePath
                : fileContextMenu.relativePath.includes('/')
                  ? fileContextMenu.relativePath.slice(
                      0,
                      fileContextMenu.relativePath.lastIndexOf('/')
                    )
                  : ''
              handlePasteCopiedFile(fileContextMenu.rootId, targetDir)
              setFileContextMenu(null)
            }}
            className={`w-full text-left px-3 py-1.5 flex items-center gap-2 ${
              copiedFileClipboard
                ? 'hover:bg-secondary text-primary'
                : 'text-muted/50 cursor-not-allowed'
            }`}
          >
            <ClipboardPaste className="w-3.5 h-3.5 text-muted" />
            <span>
              Paste{copiedFileClipboard ? ` (${copiedFileClipboard.name})` : ''}
            </span>
          </button>

          {fileContextMenu.isDirectory && (
            <>
              <div className="my-1 border-t border-subtle" />

              {/* Folder Icons Expanding Submenu (Nordic Clean Outline White Icons + Standard Folder Icon) */}
              <div
                className="relative"
                onMouseEnter={() => {
                  setShowContextFolderIconsSubmenu(true)
                  setShowContextTemplatesSubmenu(false)
                }}
              >
                <button
                  type="button"
                  data-testid="context-menu-folder-icons-item"
                  onClick={(e) => {
                    e.stopPropagation()
                    setShowContextFolderIconsSubmenu((v) => !v)
                    setShowContextTemplatesSubmenu(false)
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-secondary text-primary flex items-center justify-between gap-2 font-medium"
                >
                  <span className="flex items-center gap-2">
                    <Folder
                      className="w-3.5 h-3.5 text-white stroke-[1.75]"
                      style={{ filter: 'drop-shadow(0 0 1px rgba(15, 23, 42, 0.75))' }}
                    />
                    <span>Folder Icon</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-muted" />
                </button>

                {showContextFolderIconsSubmenu && (
                  <div
                    data-testid="context-menu-folder-icons"
                    className="absolute left-full top-0 ml-0.5 z-50 w-56 max-h-72 overflow-y-auto rounded-md bg-panel border border-subtle shadow-xl p-1.5 text-xs space-y-1"
                  >
                    <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted flex items-center justify-between">
                      <span>Nordic Outline Icons</span>
                      {folderIcons[`${fileContextMenu.rootId}/${fileContextMenu.relativePath}`] && (
                        <button
                          type="button"
                          data-testid="context-menu-clear-folder-icon"
                          onClick={() => {
                            onUpdateFolderIcon?.(
                              `${fileContextMenu.rootId}/${fileContextMenu.relativePath}`,
                              ''
                            )
                            setFileContextMenu(null)
                            setShowContextFolderIconsSubmenu(false)
                          }}
                          className="text-[10px] text-accent hover:underline font-normal normal-case"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                    <div className="space-y-0.5">
                      {NORDIC_FOLDER_ICONS.map((iconOpt) => {
                        const folderKey = `${fileContextMenu.rootId}/${fileContextMenu.relativePath}`
                        const currentKey = folderIcons[folderKey] || 'folder'
                        const isSelected =
                          currentKey === iconOpt.id ||
                          Boolean(iconOpt.legacyAliases?.includes(currentKey))
                        const IconComp = iconOpt.Icon
                        return (
                          <button
                            key={iconOpt.id}
                            type="button"
                            title={iconOpt.label}
                            data-testid={`folder-icon-option-${iconOpt.id}`}
                            onClick={() => {
                              onUpdateFolderIcon?.(
                                folderKey,
                                iconOpt.id === 'folder' ? '' : iconOpt.id
                              )
                              setFileContextMenu(null)
                              setShowContextFolderIconsSubmenu(false)
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded flex items-center justify-between gap-2 hover:bg-secondary ${
                              isSelected ? 'bg-secondary ring-1 ring-accent text-primary' : 'text-primary'
                            }`}
                          >
                            <span className="flex items-center gap-2 truncate">
                              <IconComp
                                className="w-3.5 h-3.5 shrink-0 text-white stroke-[1.75]"
                                style={{ filter: 'drop-shadow(0 0 1px rgba(15, 23, 42, 0.75))' }}
                              />
                              <span className="truncate">{iconOpt.label}</span>
                            </span>
                            {isSelected && <Check className="w-3 h-3 text-accent shrink-0" />}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="my-1 border-t border-subtle" />
              <div
                className="px-3 py-1 space-y-1"
                onMouseEnter={() => {
                  setShowContextTemplatesSubmenu(false)
                  setShowContextFolderIconsSubmenu(false)
                }}
              >
                <div className="text-[10px] font-semibold uppercase text-muted">
                  Folder Background Color
                </div>
                <div
                  data-testid="context-menu-folder-colors"
                  className="flex flex-wrap items-center gap-1.5 pt-0.5"
                >
                  {FOLDER_COLOR_PALETTE.map((swatch) => {
                    const folderKey = `${fileContextMenu.rootId}/${fileContextMenu.relativePath}`
                    const current = folderColors[folderKey] || ''
                    const isSelected = current === swatch.value
                    return (
                      <button
                        key={swatch.label}
                        type="button"
                        title={swatch.label}
                        data-testid={`folder-color-option-${swatch.label}`}
                        onClick={() => {
                          onUpdateFolderColor?.(folderKey, swatch.value)
                          setFileContextMenu(null)
                        }}
                        style={{
                          backgroundColor: swatch.value || 'transparent'
                        }}
                        className={`w-4 h-4 rounded-full border transition-transform hover:scale-110 flex items-center justify-center ${
                          isSelected
                            ? 'border-accent ring-1 ring-accent'
                            : 'border-subtle'
                        }`}
                      >
                        {!swatch.value && <span className="text-[8px] text-muted">✕</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            </>
          )}

          <div className="my-1 border-t border-subtle" />
          <button
            type="button"
            data-testid="context-menu-delete"
            onClick={() => {
              requestDeleteTreeEntry(fileContextMenu)
              setFileContextMenu(null)
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-secondary text-danger flex items-center gap-2"
          >
            <Trash2 className="w-3.5 h-3.5 text-danger" />
            <span>{fileContextMenu.isDirectory ? 'Delete Folder' : 'Delete'}</span>
          </button>
        </div>
      )}

      {/* TAB 2: MULTI-ROOT INSTANT SEARCH & REPLACE (Search-As-You-Type, no manual search button) */}
      {activeTab === 'search' && (
        <div className="flex-1 flex flex-col overflow-y-auto p-3 space-y-2.5 text-xs">
          <div className="space-y-1.5">
            <label className="block font-semibold text-muted uppercase text-[10px]">
              Scope Root Filter
            </label>
            <select
              data-testid="search-root-filter"
              value={selectedSearchRoot}
              onChange={(e) => setSelectedSearchRoot(e.target.value)}
              className="w-full px-2 py-1 rounded-sm bg-panel border border-subtle text-primary"
            >
              <option value="ALL">All Mounted Roots ({roots.length})</option>
              {roots.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="relative flex items-center">
              <SearchIcon className="w-3.5 h-3.5 text-muted absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                data-testid="global-search-input"
                placeholder="Type to search instantly across roots..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-2 py-1.5 rounded-sm bg-panel border border-subtle text-primary focus:outline-hidden focus:border-accent"
              />
            </div>

            <div className="flex gap-1">
              <input
                type="text"
                data-testid="global-replace-input"
                placeholder="Replace with..."
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
                className="flex-1 px-2 py-1 rounded-sm bg-panel border border-subtle text-primary"
              />
              <button
                type="button"
                data-testid="global-replace-confirm-btn"
                onClick={() => void handleExecuteReplace()}
                disabled={replaceBusy}
                aria-busy={replaceBusy}
                className="px-2 py-1 rounded-sm bg-secondary border border-subtle hover:border-accent text-primary font-medium disabled:opacity-50"
              >
                {replaceBusy ? 'Replacing…' : 'Replace Checked'}
              </button>
            </div>
          </div>

          {replaceSummary && (
            <div
              data-testid="search-replace-summary"
              className="p-2 rounded-sm bg-secondary border border-subtle text-success font-medium"
            >
              {replaceSummary}
            </div>
          )}

          {replaceError && (
            <div
              role="alert"
              data-testid="search-replace-error"
              className="p-2 rounded-sm bg-secondary border border-danger text-danger font-medium"
            >
              {replaceError}
            </div>
          )}

          {searchStatus === 'loading' && searchResults.length === 0 && (
            <div data-testid="search-status-loading" role="status" className="p-2 text-muted">
              Searching…
            </div>
          )}
          {searchStatus === 'done' && searchResults.length === 0 && (
            <div data-testid="search-status-empty" role="status" className="p-2 text-muted">
              No matches for “{searchQuery.trim()}”
              {selectedSearchRoot === 'ALL' ? ' in any root.' : ' in this root.'}
            </div>
          )}
          {searchStatus === 'error' && searchError && (
            <div
              role="alert"
              data-testid="search-status-error"
              className="p-2 rounded-sm bg-secondary border border-danger text-danger font-medium"
            >
              {searchError}
            </div>
          )}

          <div className="space-y-2 pt-1" aria-busy={searchStatus === 'loading'}>
            {searchResults.map((fileHit) => {
              const key = `${fileHit.rootId}::${fileHit.relativePath}`
              return (
                <div
                  key={key}
                  data-testid={`search-result-card-${fileHit.rootId}-${fileHit.relativePath}`}
                  className="p-2 rounded-sm bg-panel border border-subtle space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1.5 font-semibold text-primary truncate">
                      <input
                        type="checkbox"
                        checked={Boolean(checkedReplaceFiles[key])}
                        onChange={(e) =>
                          setCheckedReplaceFiles((p) => ({
                            ...p,
                            [key]: e.target.checked
                          }))
                        }
                      />
                      <span className="px-1.5 py-0.5 rounded-sm bg-secondary text-[10px] text-accent">
                        {fileHit.rootName}
                      </span>
                      <span
                        className="truncate cursor-pointer hover:underline"
                        onClick={(e) => {
                          e.preventDefault()
                          onNavigateToLine(
                            fileHit.rootId,
                            fileHit.relativePath,
                            fileHit.matches[0]?.lineNumber || 1
                          )
                        }}
                      >
                        {fileHit.relativePath}
                      </span>
                    </label>
                    <span className="text-[10px] text-muted">{fileHit.matches.length}</span>
                  </div>
                  {fileHit.matches.slice(0, 6).map((m, idx) => (
                    <div
                      key={idx}
                      data-testid={`search-match-line-${fileHit.rootId}-${fileHit.relativePath}-${m.lineNumber}`}
                      onClick={() =>
                        onNavigateToLine(fileHit.rootId, fileHit.relativePath, m.lineNumber)
                      }
                      className="pl-4 py-0.5 rounded-sm text-[11px] font-mono text-muted truncate cursor-pointer hover:bg-secondary hover:text-primary"
                    >
                      L{m.lineNumber}: {m.lineText}
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* TAB 3: OUTLINE PANEL */}
      {activeTab === 'outline' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-1 text-xs" data-testid="outline-panel">
          <div className="text-[10px] font-semibold uppercase text-muted mb-2">
            Document Outline ({headings.length})
          </div>
          {headings.map((h) => (
            <div
              key={`${h.id}-${h.line}`}
              data-testid={`outline-heading-line-${h.line}`}
              onClick={() => {
                if (activeDoc) {
                  onNavigateToLine(activeDoc.rootId, activeDoc.relativePath, h.line)
                }
              }}
              style={{ paddingLeft: `${(h.depth - 1) * 10}px` }}
              className="py-1 px-2 rounded-sm hover:bg-secondary cursor-pointer text-primary truncate flex items-center justify-between"
            >
              <div className="truncate">
                <span className="text-muted mr-1.5 font-mono text-[10px]">H{h.depth}</span>
                <span>{h.text}</span>
              </div>
              <span className="text-[10px] font-mono text-muted ml-2">L{h.line}</span>
            </div>
          ))}
        </div>
      )}

      {/* TAB 4: MULTI-REPOSITORY GIT SOURCE CONTROL */}
      {activeTab === 'git' && (
        <div
          className="flex-1 overflow-y-auto p-3 space-y-3 text-xs"
          data-testid="multi-repo-git-panel"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold uppercase text-[10px] text-muted">
              Multi-Repo Source Control
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Refresh All Statuses"
                onClick={onRefreshGit}
                className="p-1 rounded-sm bg-panel border border-subtle hover:border-accent"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
              <button
                type="button"
                data-testid="sync-all-repos-btn"
                onClick={() => void handleSyncAllRepos()}
                disabled={syncBusy}
                aria-busy={syncBusy}
                className="px-2 py-1 rounded-sm bg-accent text-white font-medium flex items-center gap-1 disabled:opacity-60"
              >
                {syncBusy ? (
                  <RefreshCw className="w-3 h-3 animate-spin" />
                ) : (
                  <GitBranch className="w-3 h-3" />
                )}
                <span>{syncBusy ? 'Syncing…' : 'Sync All Repos'}</span>
              </button>
            </div>
          </div>

          {roots.map((root) => {
            const st = gitStatuses[root.id]
            if (!st) return null

            return (
              <div
                key={root.id}
                data-testid={`git-repo-card-${root.id}`}
                className="p-2.5 rounded-md bg-panel border border-subtle space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-primary">{root.name}</span>
                  <span
                    data-testid={`git-repo-state-${root.id}`}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                      st.state === 'Merge Conflict'
                        ? 'bg-danger/15 text-danger'
                        : st.state === 'Synced'
                          ? 'bg-success/15 text-success'
                          : 'bg-secondary text-primary'
                    }`}
                  >
                    {st.state}
                  </span>
                </div>

                {(syncErrors[root.id] || repoActionErrors[root.id]) && (
                  <div
                    role="alert"
                    data-testid={`git-repo-error-${root.id}`}
                    className="p-2 rounded-sm bg-secondary border border-danger text-danger text-[11px] space-y-1 select-text break-words"
                  >
                    {syncErrors[root.id] && (
                      <div>
                        Sync failed: {syncErrors[root.id].replace(/\.$/, '')}. Fix the problem
                        (network, sign-in or conflicts) and press Sync All Repos again.
                      </div>
                    )}
                    {repoActionErrors[root.id] && <div>{repoActionErrors[root.id]}</div>}
                  </div>
                )}

                {st.isGitRepo && (
                  <>
                    <div className="text-[11px] text-muted flex items-center justify-between">
                      <span>Branch: {st.branch}</span>
                      <span>
                        ↑{st.ahead} ↓{st.behind}
                      </span>
                    </div>

                    {/* Pinned Conflicted Files Group */}
                    {st.conflictedFiles.length > 0 && (
                      <div
                        data-testid={`git-conflicted-group-${root.id}`}
                        className="p-2 rounded-sm bg-secondary border border-danger/40 space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-danger font-semibold">
                          <span>Conflicted Files ({st.conflictedFiles.length})</span>
                          <button
                            type="button"
                            data-testid={`git-abort-merge-${root.id}`}
                            onClick={() => requestAbortMerge(root.id, root.name)}
                            className="px-1.5 py-0.5 rounded-sm bg-panel border border-subtle text-primary text-[10px]"
                          >
                            Abort Merge
                          </button>
                        </div>
                        {st.conflictedFiles.map((cf) => (
                          <div key={cf} className="space-y-1 pt-1 border-t border-subtle">
                            <div
                              onClick={() => onOpenDocument(root.id, cf)}
                              className="font-mono text-[11px] text-primary cursor-pointer hover:underline"
                            >
                              {cf}
                            </div>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                data-testid={`git-resolve-current-${root.id}-${cf}`}
                                onClick={() =>
                                  void handleResolveConflict(root.id, root.name, cf, 'current')
                                }
                                className="px-1.5 py-0.5 rounded-sm bg-panel border border-subtle text-[10px]"
                              >
                                Accept Current
                              </button>
                              <button
                                type="button"
                                data-testid={`git-resolve-incoming-${root.id}-${cf}`}
                                onClick={() =>
                                  void handleResolveConflict(root.id, root.name, cf, 'incoming')
                                }
                                className="px-1.5 py-0.5 rounded-sm bg-panel border border-subtle text-[10px]"
                              >
                                Accept Incoming
                              </button>
                              <button
                                type="button"
                                data-testid={`git-resolve-both-${root.id}-${cf}`}
                                onClick={() =>
                                  void handleResolveConflict(root.id, root.name, cf, 'both')
                                }
                                className="px-1.5 py-0.5 rounded-sm bg-accent text-white text-[10px]"
                              >
                                Accept Both
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Commit Box */}
                    <div className="flex gap-1">
                      <input
                        type="text"
                        data-testid={`git-commit-input-${root.id}`}
                        placeholder={`Commit message (${root.name})...`}
                        value={commitMessages[root.id] || ''}
                        onChange={(e) =>
                          setCommitMessages((p) => ({ ...p, [root.id]: e.target.value }))
                        }
                        className="flex-1 px-2 py-1 rounded-sm bg-app border border-subtle text-primary"
                      />
                      <button
                        type="button"
                        data-testid={`git-commit-btn-${root.id}`}
                        aria-label={`Commit ${root.name}`}
                        disabled={st.conflictedFiles.length > 0 || Boolean(commitBusy[root.id])}
                        aria-busy={Boolean(commitBusy[root.id])}
                        onClick={() => void handleCommitRepo(root.id, root.name)}
                        className="px-2 py-1 rounded-sm bg-accent text-white disabled:opacity-40"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Bottom Left-Window Control Strip (Sidebar Tab Icons on the left + Source, Inline Rich, Split, Command Palette, Quick Open on the right — positioned directly above Root: and Local Workspace) */}
      {sidebarControlBarVisible !== false && (
        <div
          data-testid="left-sidebar-bottom-controls"
          className="px-1.5 py-1.5 bg-panel border-t border-subtle flex items-center justify-between gap-1 shrink-0"
        >
          {/* Left side: Sidebar Tab Icons (Files, Search, Outline, Links, Git) */}
          <div
            className="flex items-center bg-secondary p-0.5 rounded-sm border border-subtle gap-0.5"
            data-testid="sidebar-tab-switcher"
          >
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-tooltip={tab.label}
                data-tooltip-pos="top"
                aria-label={tab.label}
                data-testid={`sidebar-tab-${tab.id}`}
                onClick={() => onSelectTab(tab.id)}
                className={`p-1 rounded transition-colors ${
                  activeTab === tab.id
                    ? 'bg-panel text-accent shadow-xs'
                    : 'text-muted hover:text-primary'
                }`}
              >
                {tab.icon}
              </button>
            ))}
          </div>

          {/* Right side: Edit Mode Switcher (Code, Inline Rich, Split) + Command Palette & Quick Open */}
          <div className="flex items-center gap-1">
            <div
              className="flex items-center bg-secondary p-0.5 rounded-sm border border-subtle gap-0.5"
              data-testid="edit-mode-switcher"
            >
              <button
                type="button"
                data-tooltip="Source Mode (⌘1)"
                data-tooltip-pos="top"
                aria-label="Source Mode"
                data-testid="mode-btn-source"
                onClick={() => onChangeEditMode?.('source')}
                className={`p-1 rounded transition-colors ${
                  editMode === 'source'
                    ? 'bg-panel text-accent shadow-xs'
                    : 'text-muted hover:text-primary'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-tooltip="Inline Rich Mode (⌘2)"
                data-tooltip-pos="top"
                aria-label="Inline Rich Mode"
                data-testid="mode-btn-inline"
                onClick={() => onChangeEditMode?.('inline')}
                className={`p-1 rounded transition-colors ${
                  editMode === 'inline'
                    ? 'bg-panel text-accent shadow-xs'
                    : 'text-muted hover:text-primary'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-tooltip="Split View Mode (⌘3)"
                data-tooltip-pos="top"
                aria-label="Split View Mode"
                data-testid="mode-btn-split"
                onClick={() => onChangeEditMode?.('split')}
                className={`p-1 rounded transition-colors ${
                  editMode === 'split'
                    ? 'bg-panel text-accent shadow-xs'
                    : 'text-muted hover:text-primary'
                }`}
              >
                <Columns className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              data-tooltip="Command Palette (⌘K)"
              data-tooltip-pos="top"
              aria-label="Command Palette"
              data-testid="open-command-palette-btn"
              onClick={() => onOpenCommandPalette?.()}
              className="p-1 rounded-sm bg-app border border-subtle text-muted hover:text-primary hover:border-accent"
            >
              <Command className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              data-tooltip="Quick Open File (⌘P)"
              data-tooltip-pos="top"
              aria-label="Quick Open"
              data-testid="open-quick-switcher-btn"
              onClick={() => onOpenQuickSwitcher?.()}
              className="p-1 rounded-sm bg-app border border-subtle text-muted hover:text-primary hover:border-accent"
            >
              <SearchIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </aside>
  )
}

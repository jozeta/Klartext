import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import type { RecoverySnapshot } from '../../shared/types'
import { atomicWriteFile } from '../workspace/multi-root-registry'

/** Pre-merge snapshots older than this are deleted. */
export const PRE_MERGE_SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Two kinds of snapshot, stored apart so one never overwrites the other:
 * - `autosave-buffer` (top folder): unsaved editor buffers, offered as crash recovery at startup.
 * - `pre-merge` (`pre-merge/` subfolder): file contents saved before a pull, kept for 7 days and
 *   never offered as crash recovery (restoring them would overwrite the merged file).
 */
export class RecoveryService {
  private recoveryDir: string
  private preMergeDir: string

  constructor(userDataDir: string) {
    this.recoveryDir = path.join(userDataDir, 'recovery-snapshots')
    this.preMergeDir = path.join(this.recoveryDir, 'pre-merge')
    fs.mkdirSync(this.preMergeDir, { recursive: true })
  }

  private getSnapshotFileName(rootId: string, relativePath: string): string {
    const normalized = `${rootId}::${relativePath.replace(/\\/g, '/')}`
    const hash = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24)
    return `${hash}.json`
  }

  async saveSnapshot(params: {
    rootId: string
    relativePath: string
    content: string
    reason?: 'autosave-buffer' | 'pre-merge'
  }): Promise<RecoverySnapshot> {
    const key = `${params.rootId}::${params.relativePath.replace(/\\/g, '/')}`
    const snapshot: RecoverySnapshot = {
      key,
      rootId: params.rootId,
      relativePath: params.relativePath.replace(/\\/g, '/'),
      content: params.content,
      savedAt: Date.now(),
      reason: params.reason || 'autosave-buffer'
    }
    const isPreMerge = snapshot.reason === 'pre-merge'
    const filePath = path.join(
      isPreMerge ? this.preMergeDir : this.recoveryDir,
      this.getSnapshotFileName(params.rootId, params.relativePath)
    )
    await atomicWriteFile(filePath, JSON.stringify(snapshot, null, 2))
    if (isPreMerge) await this.prunePreMergeSnapshots()
    return snapshot
  }

  private async readSnapshotsIn(dir: string): Promise<RecoverySnapshot[]> {
    try {
      const files = await fs.promises.readdir(dir)
      const list: RecoverySnapshot[] = []
      for (const file of files) {
        if (!file.endsWith('.json')) continue
        try {
          const raw = await fs.promises.readFile(path.join(dir, file), 'utf-8')
          const parsed = JSON.parse(raw) as RecoverySnapshot
          if (parsed && parsed.rootId && parsed.relativePath) {
            list.push(parsed)
          }
        } catch {
          // Ignore malformed snapshot
        }
      }
      return list.sort((a, b) => b.savedAt - a.savedAt)
    } catch {
      return []
    }
  }

  /** Crash-recovery snapshots (unsaved buffers) only; pre-merge snapshots are listed apart. */
  async listSnapshots(): Promise<RecoverySnapshot[]> {
    const list = await this.readSnapshotsIn(this.recoveryDir)
    // Older versions stored pre-merge snapshots here too; never offer them as crash recovery.
    return list.filter((s) => s.reason !== 'pre-merge')
  }

  async listPreMergeSnapshots(): Promise<RecoverySnapshot[]> {
    return this.readSnapshotsIn(this.preMergeDir)
  }

  /** Deletes pre-merge snapshots older than {@link PRE_MERGE_SNAPSHOT_MAX_AGE_MS}. */
  async prunePreMergeSnapshots(now = Date.now()): Promise<void> {
    let files: string[]
    try {
      files = await fs.promises.readdir(this.preMergeDir)
    } catch {
      return
    }
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      const filePath = path.join(this.preMergeDir, file)
      try {
        const parsed = JSON.parse(await fs.promises.readFile(filePath, 'utf-8')) as RecoverySnapshot
        if (typeof parsed.savedAt === 'number' && now - parsed.savedAt <= PRE_MERGE_SNAPSHOT_MAX_AGE_MS) {
          continue
        }
        await fs.promises.unlink(filePath)
      } catch {
        // Ignore unreadable or already removed files
      }
    }
  }

  async clearSnapshot(rootId: string, relativePath: string): Promise<void> {
    const filePath = path.join(this.recoveryDir, this.getSnapshotFileName(rootId, relativePath))
    try {
      if (fs.existsSync(filePath)) {
        await fs.promises.unlink(filePath)
      }
    } catch {
      // Ignore missing
    }
  }
}

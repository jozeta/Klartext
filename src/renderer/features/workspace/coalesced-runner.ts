// Coalesces bursts of triggers into one run of an async task.
//
// Every file-watcher event used to re-list every root's file tree and run `git status` on every
// repository, so a branch checkout touching 500 files caused 500 full rescans. Now triggers within
// `delayMs` of each other share one run, runs never overlap, and triggers that arrive during a run
// cause exactly one follow-up run. While triggers keep coming (a file rewritten every 100 ms), a run
// still starts at least every `maxWaitMs`, so the trees never stall.

export function createCoalescedRunner(
  task: () => Promise<void>,
  delayMs: number,
  maxWaitMs = 1000
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  // When the first trigger of the current pending burst arrived (null: nothing pending).
  let firstPendingAt: number | null = null
  let running = false
  let rerunRequested = false

  const start = async () => {
    timer = null
    firstPendingAt = null
    if (running) {
      rerunRequested = true
      return
    }
    running = true
    try {
      await task()
    } catch (err) {
      console.error('[Klartext] Refresh failed', err)
    } finally {
      running = false
      if (rerunRequested) {
        rerunRequested = false
        trigger()
      }
    }
  }

  const trigger = () => {
    const now = Date.now()
    if (firstPendingAt === null) firstPendingAt = now
    if (timer) clearTimeout(timer)
    const waitLeft = Math.max(0, firstPendingAt + maxWaitMs - now)
    timer = setTimeout(() => void start(), Math.min(delayMs, waitLeft))
  }

  return trigger
}

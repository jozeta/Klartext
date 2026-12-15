/**
 * Creates `<stem>.md` in a folder, or `<stem>-2.md`, `<stem>-3.md`, … when the name is taken.
 * Main refuses to create over an existing file ('"<name>" already exists'), so trying names in turn
 * never overwrites anything and has no check-then-write race. Returns the relative path created.
 */
export async function createNoteWithFreeName(
  stem: string,
  create: (relPath: string) => Promise<void>,
  folder = '',
  maxTries = 200
): Promise<string> {
  for (let n = 1; n <= maxTries; n++) {
    const fileName = n === 1 ? `${stem}.md` : `${stem}-${n}.md`
    const relPath = folder ? `${folder}/${fileName}` : fileName
    try {
      await create(relPath)
      return relPath
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (!/already exists/i.test(message)) throw err
    }
  }
  throw new Error(`Could not find a free name for "${stem}.md" (tried ${maxTries}).`)
}

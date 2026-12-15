/**
 * Pure Mermaid models behind the visual diagram builders (flowchart, sequence, kanban).
 *
 * The builders regenerate Mermaid source from these models, so a model that cannot represent a
 * construct would silently drop it. Every parser therefore reports the source lines it could not
 * represent, and `analyzeVisualRoundTrip` combines that with a parse -> generate -> parse check.
 * When the round trip is not lossless the builder must stay in code-only mode.
 */

export const VISUAL_EDITOR_UNSUPPORTED_NOTICE =
  "This diagram uses features the visual editor can't show yet; edit it as code."

export interface RoundTripAnalysis {
  lossless: boolean
  problems: string[]
}

interface SourceLine {
  lineNo: number
  text: string
  indent: number
}

/**
 * Splits Mermaid source into meaningful lines: drops blank lines and `%%` comments, reports
 * frontmatter and `%%{init}%%` directives (no visual model keeps them) as problems.
 */
function meaningfulLines(code: string, problems: string[]): SourceLine[] {
  const raw = code.split(/\r?\n/)
  const out: SourceLine[] = []
  let i = 0
  while (i < raw.length && !raw[i].trim()) i++
  if (i < raw.length && raw[i].trim() === '---') {
    let end = i + 1
    while (end < raw.length && raw[end].trim() !== '---') end++
    problems.push(`Line ${i + 1}: frontmatter (---) is not shown in the visual editor`)
    i = end + 1
  }
  for (; i < raw.length; i++) {
    const text = raw[i].trim()
    if (!text) continue
    if (text.startsWith('%%{')) {
      problems.push(`Line ${i + 1}: ${text}`)
      continue
    }
    if (text.startsWith('%%')) {
      // The visual model has no place for comments, so regenerating would drop them.
      problems.push(`Line ${i + 1}: comment (${text}) would be lost`)
      continue
    }
    const indent = (raw[i].match(/^[ \t]*/) || [''])[0].length
    out.push({ lineNo: i + 1, text, indent })
  }
  return out
}

/* ============================================================================
 * DIAGRAM TYPE DETECTION
 * ============================================================================ */

/**
 * Strips YAML frontmatter (`---\n...\n---`) and `%%{init: ...}%%` directives
 * to inspect the first Mermaid diagram keyword.
 */
export function detectMermaidDiagramType(code?: string): string {
  if (!code || !code.trim()) return 'flowchart'
  const withoutFrontmatter = code
    .trim()
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
    .replace(/^%%\{[\s\S]*?\}%%\r?\n?/, '')
    .trim()
  const firstLine =
    withoutFrontmatter
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith('%%')) || ''

  if (/^(?:flowchart|graph)\b/i.test(firstLine)) return 'flowchart'
  if (/^sequenceDiagram\b/i.test(firstLine)) return 'sequence'
  if (/^architecture(?:-beta)?\b/i.test(firstLine)) return 'architecture'
  if (/^block(?:-beta)?\b/i.test(firstLine)) return 'block'
  if (/^kanban\b/i.test(firstLine)) return 'kanban'
  if (/^erDiagram\b/i.test(firstLine)) return 'er'
  if (/^stateDiagram(?:-v2)?\b/i.test(firstLine)) return 'state'
  if (/^classDiagram\b/i.test(firstLine)) return 'class'
  if (/^mindmap\b/i.test(firstLine)) return 'mindmap'
  if (/^timeline\b/i.test(firstLine)) return 'timeline'
  if (/^gitGraph\b/i.test(firstLine)) return 'gitGraph'
  if (/^gantt\b/i.test(firstLine)) return 'gantt'
  if (/^quadrantChart\b/i.test(firstLine)) return 'quadrant'
  if (/^xychart(?:-beta)?\b/i.test(firstLine)) return 'xychart'
  if (/^sankey(?:-beta)?\b/i.test(firstLine)) return 'sankey'
  if (/^journey\b/i.test(firstLine)) return 'journey'
  if (/^pie\b/i.test(firstLine)) return 'pie'
  return 'custom'
}

/* ============================================================================
 * FLOWCHART
 * ============================================================================ */

export type VisualMermaidNodeShape =
  | 'rect'
  | 'round'
  | 'diamond'
  | 'cylinder'
  | 'circle'
  | 'subroutine'
  | 'hexagon'
  | 'asymmetric'
export type VisualMermaidEdgeStyle = '-->' | '-.->' | '==>' | '<-->' | '---'
export type VisualMermaidDirection = 'LR' | 'RL' | 'TD' | 'TB' | 'BT'

export interface VisualMermaidNode {
  id: string
  label: string
  shape: VisualMermaidNodeShape
  x: number
  y: number
}

export interface VisualMermaidEdge {
  id: string
  from: string
  to: string
  style: VisualMermaidEdgeStyle
  label: string
}

export interface VisualMermaidGraph {
  direction: VisualMermaidDirection
  nodes: VisualMermaidNode[]
  edges: VisualMermaidEdge[]
  /** Source lines the model cannot represent (regenerating would drop or change them). */
  unsupported: string[]
}

export const isHorizontalDirection = (d: VisualMermaidDirection): boolean =>
  d === 'LR' || d === 'RL'

export function generateMermaidFromVisualGraph(
  direction: VisualMermaidDirection,
  nodes: VisualMermaidNode[],
  edges: VisualMermaidEdge[]
): string {
  const lines: string[] = [`flowchart ${direction}`]
  for (const n of nodes) {
    const safeLabel = n.label.replace(/"/g, "'")
    let formatted = `${n.id}["${safeLabel}"]`
    if (n.shape === 'round') formatted = `${n.id}("${safeLabel}")`
    else if (n.shape === 'diamond') formatted = `${n.id}{"${safeLabel}"}`
    else if (n.shape === 'cylinder') formatted = `${n.id}[("${safeLabel}")]`
    else if (n.shape === 'circle') formatted = `${n.id}(("${safeLabel}"))`
    else if (n.shape === 'subroutine') formatted = `${n.id}[["${safeLabel}"]]`
    else if (n.shape === 'hexagon') formatted = `${n.id}{{"${safeLabel}"}}`
    else if (n.shape === 'asymmetric') formatted = `${n.id}>"${safeLabel}"]`
    lines.push(`    ${formatted}`)
  }
  for (const e of edges) {
    const cleanLabel = e.label.trim().replace(/"/g, "'")
    if (cleanLabel) {
      lines.push(`    ${e.from} ${e.style}|"${cleanLabel}"| ${e.to}`)
    } else {
      lines.push(`    ${e.from} ${e.style} ${e.to}`)
    }
  }
  return lines.join('\n')
}

const FLOWCHART_UNSUPPORTED_KEYWORDS =
  /^(?:subgraph|end|classDef|class|click|style|linkStyle|direction|accTitle|accDescr)\b/

// Longest openers first so `[[` is not read as `[`.
const NODE_SHAPES: { open: string; close: string; shape: VisualMermaidNodeShape }[] = [
  { open: '[[', close: ']]', shape: 'subroutine' },
  { open: '[(', close: ')]', shape: 'cylinder' },
  { open: '((', close: '))', shape: 'circle' },
  { open: '{{', close: '}}', shape: 'hexagon' },
  { open: '[', close: ']', shape: 'rect' },
  { open: '(', close: ')', shape: 'round' },
  { open: '{', close: '}', shape: 'diamond' },
  { open: '>', close: ']', shape: 'asymmetric' }
]

interface ParsedNodeRef {
  id: string
  label?: string
  shape?: VisualMermaidNodeShape
}

/** Hand-written scanner for one flowchart line; returns null when anything is not understood. */
function scanFlowchartLine(
  line: string
): { nodes: ParsedNodeRef[]; edges: Omit<VisualMermaidEdge, 'id'>[] } | null {
  let pos = 0
  const rest = () => line.slice(pos)
  const skipWs = () => {
    while (pos < line.length && /\s/.test(line[pos])) pos++
  }

  const readNode = (): ParsedNodeRef | null => {
    skipWs()
    const idMatch = rest().match(/^[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*/)
    if (!idMatch) return null
    const id = idMatch[0]
    if (FLOWCHART_UNSUPPORTED_KEYWORDS.test(id)) return null
    pos += id.length
    for (const s of NODE_SHAPES) {
      if (!rest().startsWith(s.open)) continue
      pos += s.open.length
      let label: string
      if (line[pos] === '"') {
        const endQuote = line.indexOf('"', pos + 1)
        if (endQuote < 0) return null
        label = line.slice(pos + 1, endQuote)
        pos = endQuote + 1
        if (!rest().startsWith(s.close)) return null
      } else {
        const endIdx = line.indexOf(s.close, pos)
        if (endIdx < 0) return null
        label = line.slice(pos, endIdx)
        // Brackets, parentheses or quotes inside unquoted text mean another shape
        // (stadium, trapezoid, double circle, ...) that this model cannot hold.
        if (/[[\](){}"|]/.test(label) || /^[/\\]|[/\\]$/.test(label.trim())) return null
        pos = endIdx
      }
      pos += s.close.length
      return { id, label: label.trim(), shape: s.shape }
    }
    return { id }
  }

  const readGroup = (): ParsedNodeRef[] | null => {
    const group: ParsedNodeRef[] = []
    const first = readNode()
    if (!first) return null
    group.push(first)
    for (;;) {
      const save = pos
      skipWs()
      if (line[pos] !== '&') {
        pos = save
        return group
      }
      pos++
      const next = readNode()
      if (!next) return null
      group.push(next)
    }
  }

  const stripQuotes = (s: string) => {
    const t = s.trim()
    return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t
  }

  const readArrow = (): { style: VisualMermaidEdgeStyle; label: string } | null => {
    skipWs()
    const r = rest()
    const fixed: [RegExp, VisualMermaidEdgeStyle][] = [
      [/^<-->(?![-.=>])/, '<-->'],
      [/^-->(?![-.=>])/, '-->'],
      [/^-\.->(?![-.=>])/, '-.->'],
      [/^==>(?![=>])/, '==>'],
      [/^---(?![-.=>])/, '---']
    ]
    for (const [re, style] of fixed) {
      const m = r.match(re)
      if (!m) continue
      pos += m[0].length
      skipWs()
      const pipe = rest().match(/^\|([^|]*)\|/)
      if (pipe) {
        pos += pipe[0].length
        return { style, label: stripQuotes(pipe[1]) }
      }
      return { style, label: '' }
    }
    const textForms: [RegExp, VisualMermaidEdgeStyle | null][] = [
      [/^--\s+(.+?)\s+(-->|---)(?![-.=>])/, null],
      [/^-\.\s+(.+?)\s+\.->(?![-.=>])/, '-.->'],
      [/^==\s+(.+?)\s+==>(?![=>])/, '==>']
    ]
    for (const [re, style] of textForms) {
      const m = r.match(re)
      if (!m) continue
      pos += m[0].length
      return {
        style: style ?? (m[2] as VisualMermaidEdgeStyle),
        label: stripQuotes(m[1])
      }
    }
    return null
  }

  const nodes: ParsedNodeRef[] = []
  const edges: Omit<VisualMermaidEdge, 'id'>[] = []
  for (;;) {
    let left = readGroup()
    if (!left) return null
    nodes.push(...left)
    for (;;) {
      const save = pos
      skipWs()
      if (pos >= line.length || line[pos] === ';') {
        pos = save
        break
      }
      const arrow = readArrow()
      if (!arrow) return null
      const right = readGroup()
      if (!right) return null
      nodes.push(...right)
      for (const l of left) {
        for (const rt of right) {
          edges.push({ from: l.id, to: rt.id, style: arrow.style, label: arrow.label })
        }
      }
      left = right
    }
    skipWs()
    if (line[pos] === ';') {
      pos++
      skipWs()
    }
    if (pos >= line.length) return { nodes, edges }
  }
}

export function parseMermaidToVisualGraph(code?: string): VisualMermaidGraph {
  const emptyGraph: VisualMermaidGraph = {
    direction: 'LR',
    nodes: [],
    edges: [],
    unsupported: []
  }

  if (!code || !code.trim()) return emptyGraph
  if (detectMermaidDiagramType(code) !== 'flowchart') {
    return emptyGraph
  }

  const unsupported: string[] = []
  const lines = meaningfulLines(code, unsupported)
  // Mermaid's default orientation when the header names none.
  let direction: VisualMermaidDirection = 'TB'
  const nodeMap = new Map<string, { id: string; label: string; shape: VisualMermaidNodeShape }>()
  const edges: VisualMermaidEdge[] = []

  const upsertNode = (parsed: ParsedNodeRef) => {
    const existing = nodeMap.get(parsed.id)
    if (!existing) {
      nodeMap.set(parsed.id, {
        id: parsed.id,
        label: parsed.label || parsed.id,
        shape: parsed.shape || 'rect'
      })
    } else {
      if (parsed.label) existing.label = parsed.label
      if (parsed.shape) existing.shape = parsed.shape
    }
  }

  lines.forEach((l, idx) => {
    let body = l.text
    if (idx === 0) {
      const header = body.match(/^(?:flowchart|graph)(?:[ \t]+(LR|RL|TD|TB|BT))?[ \t]*(?:;(.*))?$/i)
      if (!header) {
        unsupported.push(`Line ${l.lineNo}: ${l.text}`)
        return
      }
      if (header[1]) direction = header[1].toUpperCase() as VisualMermaidDirection
      body = (header[2] || '').trim()
      if (!body) return
    }
    if (FLOWCHART_UNSUPPORTED_KEYWORDS.test(body)) {
      unsupported.push(`Line ${l.lineNo}: ${l.text}`)
      return
    }
    const scanned = scanFlowchartLine(body)
    if (!scanned) {
      unsupported.push(`Line ${l.lineNo}: ${l.text}`)
      return
    }
    scanned.nodes.forEach(upsertNode)
    for (const e of scanned.edges) edges.push({ id: `E${edges.length + 1}`, ...e })
  })

  const horizontal = isHorizontalDirection(direction)
  const positionedNodes: VisualMermaidNode[] = Array.from(nodeMap.values()).map((n, idx) => {
    if (horizontal) {
      return { ...n, x: 60 + (idx % 3) * 220, y: 60 + Math.floor(idx / 3) * 115 }
    }
    return { ...n, x: 140 + (idx % 2) * 250, y: 45 + Math.floor(idx / 2) * 95 }
  })

  return { direction, nodes: positionedNodes, edges, unsupported }
}

function flowchartSignature(g: VisualMermaidGraph): string {
  return JSON.stringify({
    direction: g.direction,
    nodes: g.nodes.map((n) => [n.id, n.label, n.shape]),
    edges: g.edges.map((e) => [e.from, e.to, e.style, e.label])
  })
}

export function analyzeFlowchartRoundTrip(code: string): RoundTripAnalysis {
  const first = parseMermaidToVisualGraph(code)
  const problems = [...first.unsupported]
  if (problems.length === 0) {
    const second = parseMermaidToVisualGraph(
      generateMermaidFromVisualGraph(first.direction, first.nodes, first.edges)
    )
    if (second.unsupported.length > 0 || flowchartSignature(second) !== flowchartSignature(first)) {
      problems.push('Regenerating the diagram would change its meaning')
    }
  }
  return { lossless: problems.length === 0, problems }
}

/* ============================================================================
 * SEQUENCE DIAGRAM
 * ============================================================================ */

export const SEQ_BASE_ARROWS = [
  '<<-->>',
  '<<->>',
  '-->>',
  '->>',
  '--x',
  '-x',
  '--)',
  '-)',
  '-->',
  '->'
] as const
export type SeqBaseArrow = (typeof SEQ_BASE_ARROWS)[number]
/** Arrow plus optional activation marker on the target (`->>+`, `-->>-`). */
export type SeqArrow = `${SeqBaseArrow}${'' | '+' | '-'}`
export type SeqNotePlacement = 'over' | 'left of' | 'right of'

export interface SeqParticipant {
  id: string
  kind: 'actor' | 'participant'
  alias: string
  label: string
}
export interface SeqStep {
  id: string
  kind: 'message' | 'note'
  from: string
  to: string
  arrow: SeqArrow
  text: string
  /** Notes only; defaults to `over`. */
  placement?: SeqNotePlacement
}
export interface SequenceModel {
  autonumber: boolean
  participants: SeqParticipant[]
  steps: SeqStep[]
  unsupported: string[]
}

const SEQ_NAME = '[^\\s\\-<>+:,;]+'
const SEQ_ARROW_RE = SEQ_BASE_ARROWS.map((a) => a.replace(/[()]/g, '\\$&')).join('|')
const SEQ_MESSAGE_RE = new RegExp(
  `^(${SEQ_NAME})\\s*(${SEQ_ARROW_RE})\\s*([+-]?)\\s*(${SEQ_NAME})\\s*:(.*)$`
)

export function parseSequenceCode(code: string): SequenceModel {
  const unsupported: string[] = []
  const lines = meaningfulLines(code, unsupported)
  let autonumber = false
  const participants: SeqParticipant[] = []
  const steps: SeqStep[] = []
  const seenAliases = new Set<string>()

  const ensureParticipant = (alias: string) => {
    if (!alias || seenAliases.has(alias)) return
    seenAliases.add(alias)
    participants.push({
      id: `p-${participants.length + 1}`,
      kind: 'participant',
      alias,
      label: alias
    })
  }
  const reject = (l: SourceLine) => unsupported.push(`Line ${l.lineNo}: ${l.text}`)

  lines.forEach((l, idx) => {
    const line = l.text
    if (idx === 0) {
      if (!/^sequenceDiagram$/i.test(line)) reject(l)
      return
    }
    if (/^autonumber$/i.test(line)) {
      autonumber = true
      return
    }
    const partMatch = line.match(/^(actor|participant)\s+(\S+)(?:\s+as\s+(.+))?$/i)
    if (partMatch) {
      const kind = partMatch[1].toLowerCase() === 'actor' ? 'actor' : 'participant'
      const alias = partMatch[2].trim()
      const label = (partMatch[3] || alias).trim()
      if (seenAliases.has(alias) || !new RegExp(`^${SEQ_NAME}$`).test(alias)) {
        reject(l)
        return
      }
      seenAliases.add(alias)
      participants.push({ id: `p-${participants.length + 1}`, kind, alias, label })
      return
    }
    const noteMatch = line.match(/^note\s+(over|right of|left of)\s+([^:]+?)\s*:(.*)$/i)
    if (noteMatch) {
      const targets = noteMatch[2].split(',').map((s) => s.trim())
      if (targets.length > 2 || targets.some((t) => !t)) {
        reject(l)
        return
      }
      steps.push({
        id: `s-${steps.length + 1}`,
        kind: 'note',
        from: targets[0],
        to: targets[1] || targets[0],
        arrow: '->>',
        text: noteMatch[3].trim(),
        placement: noteMatch[1].toLowerCase().replace(/\s+/, ' ') as SeqNotePlacement
      })
      return
    }
    const msgMatch = line.match(SEQ_MESSAGE_RE)
    if (msgMatch) {
      const [, from, base, activation, to, text] = msgMatch
      ensureParticipant(from)
      ensureParticipant(to)
      steps.push({
        id: `s-${steps.length + 1}`,
        kind: 'message',
        from,
        to,
        arrow: `${base}${activation}` as SeqArrow,
        text: text.trim()
      })
      return
    }
    // title, loop/alt/opt/par/critical/break/rect/box blocks, activate/deactivate, links, ...
    reject(l)
  })

  if (participants.length === 0) {
    participants.push(
      { id: 'p-1', kind: 'actor', alias: 'User', label: 'User' },
      { id: 'p-2', kind: 'participant', alias: 'App', label: 'Klartext App' }
    )
  }
  return { autonumber, participants, steps, unsupported }
}

export function buildSequenceCode(
  autonumber: boolean,
  participants: SeqParticipant[],
  steps: SeqStep[]
): string {
  const lines: string[] = ['sequenceDiagram']
  if (autonumber) lines.push('    autonumber')
  for (const p of participants) {
    if (p.label && p.label !== p.alias) {
      lines.push(`    ${p.kind} ${p.alias} as ${p.label}`)
    } else {
      lines.push(`    ${p.kind} ${p.alias}`)
    }
  }
  for (const s of steps) {
    if (s.kind === 'note') {
      const placement = s.placement ?? 'over'
      const span = s.to && s.to !== s.from ? `${s.from},${s.to}` : s.from
      lines.push(`    Note ${placement} ${span}: ${s.text}`)
    } else {
      lines.push(`    ${s.from}${s.arrow}${s.to}: ${s.text}`)
    }
  }
  return lines.join('\n')
}

function sequenceSignature(m: SequenceModel): string {
  return JSON.stringify({
    autonumber: m.autonumber,
    participants: m.participants.map((p) => [p.kind, p.alias, p.label]),
    steps: m.steps.map((s) => [s.kind, s.from, s.to, s.kind === 'message' ? s.arrow : '', s.text, s.placement ?? ''])
  })
}

export function analyzeSequenceRoundTrip(code: string): RoundTripAnalysis {
  const first = parseSequenceCode(code)
  const problems = [...first.unsupported]
  if (problems.length === 0) {
    const second = parseSequenceCode(
      buildSequenceCode(first.autonumber, first.participants, first.steps)
    )
    if (second.unsupported.length > 0 || sequenceSignature(second) !== sequenceSignature(first)) {
      problems.push('Regenerating the diagram would change its meaning')
    }
  }
  return { lossless: problems.length === 0, problems }
}

/* ============================================================================
 * KANBAN BOARD
 * ============================================================================ */

export const KANBAN_PRIORITIES = ['Very High', 'High', 'Low', 'Very Low'] as const

export interface KanbanMetaEntry {
  key: string
  /** Raw value as written in the source (quotes included). */
  value: string
}
export interface KanbanCardItem {
  id: string
  /** Mermaid id written before `[title]`, if any. */
  key?: string
  title: string
  assigned: string
  /** '' means no priority. */
  priority: string
  /** Every `@{ ... }` entry in source order, so unknown keys survive regeneration. */
  meta?: KanbanMetaEntry[]
}
export interface KanbanColItem {
  id: string
  key?: string
  name: string
  cards: KanbanCardItem[]
}
export interface KanbanModel {
  columns: KanbanColItem[]
  unsupported: string[]
}

const unquote = (raw: string) => {
  const t = raw.trim()
  return t.length >= 2 && /^(["']).*\1$/.test(t) ? t.slice(1, -1) : t
}

function parseKanbanMeta(raw: string): KanbanMetaEntry[] | null {
  const parts: string[] = []
  let buf = ''
  let quote: string | null = null
  for (const ch of raw) {
    if (quote) {
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === ',') {
      parts.push(buf)
      buf = ''
      continue
    }
    buf += ch
  }
  if (quote) return null
  if (buf.trim()) parts.push(buf)
  const entries: KanbanMetaEntry[] = []
  for (const p of parts) {
    const m = p.match(/^\s*([A-Za-z_][\w-]*)\s*:\s*(.*?)\s*$/)
    if (!m || !m[2]) return null
    entries.push({ key: m[1], value: m[2] })
  }
  return entries
}

const KANBAN_ITEM_RE = /^([A-Za-z0-9_-]+)?\[([^\]]*)\](?:@\{(.*)\})?$/
const KANBAN_BARE_RE = /^[^[\]{}@]+$/

export function parseKanbanModel(code: string): KanbanModel {
  const unsupported: string[] = []
  const lines = meaningfulLines(code, unsupported)
  const columns: KanbanColItem[] = []
  let currentCol: KanbanColItem | null = null
  let columnIndent = -1
  const reject = (l: SourceLine) => unsupported.push(`Line ${l.lineNo}: ${l.text}`)

  lines.forEach((l, idx) => {
    if (idx === 0) {
      if (!/^kanban$/i.test(l.text)) reject(l)
      return
    }
    if (columnIndent < 0) columnIndent = l.indent
    const isCard = l.indent > columnIndent && currentCol !== null
    const item = l.text.match(KANBAN_ITEM_RE)
    const bare = !item && KANBAN_BARE_RE.test(l.text)
    if (!item && !bare) {
      reject(l)
      return
    }
    const key = item ? item[1] : undefined
    const text = item ? item[2].trim() : l.text
    if (!isCard) {
      if (item && item[3] !== undefined) {
        reject(l)
        return
      }
      currentCol = { id: `col-${columns.length + 1}`, key, name: text, cards: [] }
      columns.push(currentCol)
      return
    }
    const meta = item && item[3] !== undefined ? parseKanbanMeta(item[3]) : []
    if (!meta) {
      reject(l)
      return
    }
    const assigned = meta.find((m) => m.key === 'assigned')
    const priority = meta.find((m) => m.key === 'priority')
    const col = currentCol as KanbanColItem
    col.cards.push({
      id: `card-${col.id}-${col.cards.length + 1}`,
      key,
      title: text,
      assigned: assigned ? unquote(assigned.value) : '',
      priority: priority ? unquote(priority.value) : '',
      meta
    })
  })

  if (columns.length === 0) {
    columns.push({
      id: 'col-1',
      name: 'Backlog',
      cards: [{ id: 'card-1', title: 'New Task', assigned: 'team', priority: '' }]
    })
  }
  return { columns, unsupported }
}

export function parseKanbanCode(code: string): KanbanColItem[] {
  return parseKanbanModel(code).columns
}

function buildKanbanMeta(card: KanbanCardItem): string[] {
  const entries: string[] = []
  const emitted = new Set<string>()
  const field = (key: 'assigned' | 'priority', raw?: string) => {
    const value = card[key].trim()
    emitted.add(key)
    if (!value) return
    const keepRaw = raw !== undefined && unquote(raw) === value
    entries.push(`${key}: ${keepRaw ? raw : `"${value.replace(/"/g, "'")}"`}`)
  }
  for (const m of card.meta ?? []) {
    if (m.key === 'assigned' || m.key === 'priority') field(m.key, m.value)
    else entries.push(`${m.key}: ${m.value}`)
  }
  if (!emitted.has('assigned')) field('assigned')
  if (!emitted.has('priority')) field('priority')
  return entries
}

export function buildKanbanCode(cols: KanbanColItem[]): string {
  const lines: string[] = ['kanban']
  for (const col of cols) {
    const name = col.name.trim() || 'Column'
    lines.push(col.key ? `  ${col.key}[${name.replace(/[[\]]/g, '')}]` : `  ${name}`)
    for (const c of col.cards) {
      const meta = buildKanbanMeta(c)
      const metaSuffix = meta.length > 0 ? `@{ ${meta.join(', ')} }` : ''
      lines.push(`    ${c.key ?? ''}[${c.title.replace(/[[\]]/g, '') || 'Task'}]${metaSuffix}`)
    }
  }
  return lines.join('\n')
}

function kanbanSignature(m: KanbanModel): string {
  return JSON.stringify(
    m.columns.map((c) => [
      c.key ?? '',
      c.name,
      c.cards.map((k) => [
        k.key ?? '',
        k.title,
        k.assigned,
        k.priority,
        (k.meta ?? []).map((e) => [e.key, e.value])
      ])
    ])
  )
}

export function analyzeKanbanRoundTrip(code: string): RoundTripAnalysis {
  const first = parseKanbanModel(code)
  const problems = [...first.unsupported]
  if (problems.length === 0) {
    const second = parseKanbanModel(buildKanbanCode(first.columns))
    if (second.unsupported.length > 0 || kanbanSignature(second) !== kanbanSignature(first)) {
      problems.push('Regenerating the diagram would change its meaning')
    }
  }
  return { lossless: problems.length === 0, problems }
}

/* ============================================================================
 * SHARED GUARDS
 * ============================================================================ */

/**
 * Whether the visual builder for `diagramType` can regenerate `code` without losing anything.
 * Types without a model-based builder here are reported as lossless.
 */
export function analyzeVisualRoundTrip(diagramType: string, code: string): RoundTripAnalysis {
  if (!code.trim()) return { lossless: true, problems: [] }
  if (diagramType === 'flowchart') return analyzeFlowchartRoundTrip(code)
  if (diagramType === 'sequence') return analyzeSequenceRoundTrip(code)
  if (diagramType === 'kanban') return analyzeKanbanRoundTrip(code)
  return { lossless: true, problems: [] }
}

/**
 * What Insert / Update writes back: the original source, byte for byte, unless the user changed
 * something in the builder (or is creating a new diagram).
 */
export function resolveBuilderOutput(args: {
  initialCode?: string
  hasEdits: boolean
  effectiveCode: string
}): string {
  const { initialCode, hasEdits, effectiveCode } = args
  if (!hasEdits && initialCode && initialCode.trim()) return initialCode
  return effectiveCode
}

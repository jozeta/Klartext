import { describe, expect, it } from 'vitest'
import {
  analyzeVisualRoundTrip,
  buildKanbanCode,
  buildSequenceCode,
  generateMermaidFromVisualGraph,
  parseKanbanCode,
  parseMermaidToVisualGraph,
  parseSequenceCode,
  resolveBuilderOutput
} from '../../renderer/features/diagrams/mermaid-model'

const stripPositions = (g: ReturnType<typeof parseMermaidToVisualGraph>) => ({
  direction: g.direction,
  nodes: g.nodes.map(({ id, label, shape }) => ({ id, label, shape })),
  edges: g.edges.map(({ from, to, style, label }) => ({ from, to, style, label }))
})

const flowRoundTrip = (code: string) => {
  const first = parseMermaidToVisualGraph(code)
  const second = parseMermaidToVisualGraph(
    generateMermaidFromVisualGraph(first.direction, first.nodes, first.edges)
  )
  return { first: stripPositions(first), second: stripPositions(second) }
}

describe('flowchart visual builder round trip', () => {
  it('keeps every direction, including RL, BT and TB', () => {
    for (const dir of ['LR', 'RL', 'TD', 'TB', 'BT'] as const) {
      const g = parseMermaidToVisualGraph(`flowchart ${dir}\n  A --> B`)
      expect(g.direction).toBe(dir)
      expect(generateMermaidFromVisualGraph(g.direction, g.nodes, g.edges)).toMatch(
        new RegExp(`^flowchart ${dir}\\n`)
      )
    }
  })

  it('parses a node definition followed by an edge on the same line', () => {
    const g = parseMermaidToVisualGraph('flowchart LR\n  B -->|Yes| C[OK] --> D[Rethink]')
    expect(stripPositions(g).nodes).toEqual([
      { id: 'B', label: 'B', shape: 'rect' },
      { id: 'C', label: 'OK', shape: 'rect' },
      { id: 'D', label: 'Rethink', shape: 'rect' }
    ])
    expect(stripPositions(g).edges).toEqual([
      { from: 'B', to: 'C', style: '-->', label: 'Yes' },
      { from: 'C', to: 'D', style: '-->', label: '' }
    ])
  })

  it('parses text labels written between the dashes, & groups and > shaped nodes', () => {
    const g = stripPositions(
      parseMermaidToVisualGraph(
        'flowchart TD\n  B -- No --> E[End]\n  A & B --> G\n  H -.-> I>Flag]\n  J == Big ==> K'
      )
    )
    expect(g.edges).toEqual([
      { from: 'B', to: 'E', style: '-->', label: 'No' },
      { from: 'A', to: 'G', style: '-->', label: '' },
      { from: 'B', to: 'G', style: '-->', label: '' },
      { from: 'H', to: 'I', style: '-.->', label: '' },
      { from: 'J', to: 'K', style: '==>', label: 'Big' }
    ])
    expect(g.nodes.find((n) => n.id === 'I')).toEqual({ id: 'I', label: 'Flag', shape: 'asymmetric' })
  })

  it('round-trips supported flowcharts to the same model', () => {
    const samples = [
      'flowchart RL\n  A[Start] --> B{Is it?}\n  B -->|Yes| C[OK] --> D[Rethink]\n  B -- No --> E((End))',
      'graph TD;\n  A-->B;\n  B---C\n  C<-->D[(DB)]\n  D-.->E[[Sub]]\n  E==>F{{Hex}}\n  F --> G>Flag]\n  H("Round")',
      'flowchart LR\n    A["Client Request"] --> B{"Authenticated?"}\n    B -->|"Yes"| C("API Gateway")'
    ]
    for (const code of samples) {
      const { first, second } = flowRoundTrip(code)
      expect(second).toEqual(first)
      expect(analyzeVisualRoundTrip('flowchart', code)).toEqual({ lossless: true, problems: [] })
    }
  })

  it('treats subgraph, end, classDef, class, click, style and linkStyle as unsupported, not as nodes', () => {
    const code = `flowchart RL
    A --> B
    subgraph one
      F
    end
    classDef red fill:#f00
    class A red
    click A "https://x"
    style A fill:#f00
    linkStyle 0 stroke:#f00`
    const g = parseMermaidToVisualGraph(code)
    const ids = g.nodes.map((n) => n.id)
    for (const bad of ['end', 'subgraph', 'classDef', 'class', 'click', 'style', 'linkStyle']) {
      expect(ids).not.toContain(bad)
    }
    const analysis = analyzeVisualRoundTrip('flowchart', code)
    expect(analysis.lossless).toBe(false)
    expect(analysis.problems.length).toBeGreaterThanOrEqual(7)
  })

  it('flags lines the parser cannot represent (other arrows, quotes it would rewrite, frontmatter)', () => {
    expect(analyzeVisualRoundTrip('flowchart', 'flowchart LR\n  A --o B').lossless).toBe(false)
    expect(analyzeVisualRoundTrip('flowchart', 'flowchart LR\n  A ---> B').lossless).toBe(false)
    expect(analyzeVisualRoundTrip('flowchart', 'flowchart LR\n  A:::warn --> B').lossless).toBe(false)
    expect(
      analyzeVisualRoundTrip('flowchart', 'flowchart LR\n  H["Say \\"hi\\""] --> I>Flag]').lossless
    ).toBe(false)
    expect(
      analyzeVisualRoundTrip('flowchart', '---\ntitle: T\n---\nflowchart LR\n  A --> B').lossless
    ).toBe(false)
    expect(
      analyzeVisualRoundTrip('flowchart', '%%{init: {"theme":"dark"}}%%\nflowchart LR\n  A --> B')
        .lossless
    ).toBe(false)
  })
})

describe('Insert / Update output', () => {
  const original = 'flowchart RL\n  subgraph one\n    F\n  end\n  A & B --> G\n'

  it('writes the original source byte-for-byte when nothing was edited', () => {
    expect(
      resolveBuilderOutput({ initialCode: original, hasEdits: false, effectiveCode: 'flowchart LR' })
    ).toBe(original)
  })

  it('writes the edited code once something was edited, and the generated code for a new diagram', () => {
    expect(
      resolveBuilderOutput({ initialCode: original, hasEdits: true, effectiveCode: 'flowchart LR' })
    ).toBe('flowchart LR')
    expect(
      resolveBuilderOutput({ initialCode: undefined, hasEdits: false, effectiveCode: 'flowchart LR' })
    ).toBe('flowchart LR')
  })
})

describe('sequence visual builder round trip', () => {
  const plain = `sequenceDiagram
    autonumber
    actor User
    participant A as Alice
    participant B
    Note left of A: thinks
    Note right of B: waits
    Note over A,B: both
    A->>+B: call
    B-->>-A: reply
    A-->B: dotted open
    A->B: solid open
    B--xA: error
    B-xA: lost
    A-)B: async
    A--)B: async dotted`

  it('keeps arrow types, note positions and participant names', () => {
    const p = parseSequenceCode(plain)
    expect(p.participants.map((x) => x.alias)).toEqual(['User', 'A', 'B'])
    const messages = p.steps.filter((s) => s.kind === 'message')
    expect(messages.map((s) => [s.from, s.arrow, s.to])).toEqual([
      ['A', '->>+', 'B'],
      ['B', '-->>-', 'A'],
      ['A', '-->', 'B'],
      ['A', '->', 'B'],
      ['B', '--x', 'A'],
      ['B', '-x', 'A'],
      ['A', '-)', 'B'],
      ['A', '--)', 'B']
    ])
    const built = buildSequenceCode(p.autonumber, p.participants, p.steps)
    expect(built).toContain('Note left of A: thinks')
    expect(built).toContain('Note right of B: waits')
    expect(built).toContain('Note over A,B: both')
    expect(built).toContain('A-->B: dotted open')
    expect(built).toContain('B--xA: error')
    expect(built).toContain('A-)B: async')
    expect(built).not.toContain('B-:')
    const again = parseSequenceCode(built)
    expect(again.participants).toEqual(p.participants)
    expect(again.steps.map(({ id: _id, ...rest }) => rest)).toEqual(
      p.steps.map(({ id: _id, ...rest }) => rest)
    )
    expect(analyzeVisualRoundTrip('sequence', plain)).toEqual({ lossless: true, problems: [] })
  })

  it('flags title, blocks and activations as code-only', () => {
    const code = `sequenceDiagram
    title Login
    participant A
    loop Every minute
        A->>B: ping
    end
    activate B
    deactivate B`
    const analysis = analyzeVisualRoundTrip('sequence', code)
    expect(analysis.lossless).toBe(false)
    expect(analysis.problems.join('\n')).toMatch(/title Login/)
    expect(analysis.problems.join('\n')).toMatch(/loop Every minute/)
    expect(analysis.problems.join('\n')).toMatch(/activate B/)
  })
})

describe('kanban visual builder round trip', () => {
  const code = `kanban
  todo[Todo]
    id1[Write docs]@{ ticket: MC-1, assigned: "jz", priority: "Very Low" }
    [Plain card]
  done
    id2[Ship it]@{ assigned: "anna" }`

  it('keeps id-prefixed cards with metadata as cards', () => {
    const cols = parseKanbanCode(code)
    expect(cols.map((c) => c.name)).toEqual(['Todo', 'done'])
    expect(cols[0].cards.map((c) => c.title)).toEqual(['Write docs', 'Plain card'])
    expect(cols[0].cards[0]).toMatchObject({ key: 'id1', assigned: 'jz', priority: 'Very Low' })
    const built = buildKanbanCode(cols)
    expect(built).toContain('todo[Todo]')
    expect(built).toContain('id1[Write docs]@{ ticket: MC-1, assigned: "jz", priority: "Very Low" }')
    expect(built).toContain('[Plain card]')
    expect(built).not.toMatch(/\[Plain card\]@/)
    expect(analyzeVisualRoundTrip('kanban', code)).toEqual({ lossless: true, problems: [] })
  })

  it('keeps other metadata when the assignee is edited', () => {
    const cols = parseKanbanCode(code)
    cols[0].cards[0] = { ...cols[0].cards[0], assigned: 'erik' }
    expect(buildKanbanCode(cols)).toContain(
      'id1[Write docs]@{ ticket: MC-1, assigned: "erik", priority: "Very Low" }'
    )
  })

  it('flags frontmatter config as code-only', () => {
    expect(
      analyzeVisualRoundTrip('kanban', '---\nconfig:\n  kanban:\n    ticketBaseUrl: x\n---\n' + code)
        .lossless
    ).toBe(false)
  })
})

describe('built-in presets', () => {
  it('open the flowchart, sequence and kanban presets in the visual editor', async () => {
    const { MERMAID_DIAGRAM_PRESETS } = await import(
      '../../renderer/features/diagrams/DiagramWidgets'
    )
    for (const id of ['flowchart', 'sequence', 'kanban']) {
      const preset = MERMAID_DIAGRAM_PRESETS.find((p) => p.id === id)
      expect(preset, id).toBeDefined()
      expect(analyzeVisualRoundTrip(id, preset!.code), id).toEqual({ lossless: true, problems: [] })
    }
  })
})

describe('%% comments are never dropped by a visual edit', () => {
  it.each([
    ['flowchart', 'flowchart LR\n  %% owner: ops team\n  A --> B'],
    ['sequence', 'sequenceDiagram\n  %% note to self\n  A->>B: hi'],
    ['kanban', 'kanban\n  %% backlog notes\n  todo[Todo]\n    t1[Write docs]']
  ])('%s with a comment opens as code', (type, code) => {
    const analysis = analyzeVisualRoundTrip(type, code)
    expect(analysis.lossless).toBe(false)
    expect(analysis.problems.join('\n')).toMatch(/%%/)
  })
})

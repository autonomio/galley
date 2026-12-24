// A figure's caption, and the text that refers to it, say only what the figure as drawn shows: once it is drawn, a
// family other than the author's reads them against the drawing, and the author fixes what the figure does not show.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { figure } from '../../src/engine/behaviors/write.js'
import { Paper } from '../../src/engine/paper.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

describe('a figure as drawn', () => {
  it('has a caption that claims a series its spec does not plot fixed, with the sentence that repeats it, and leaves a matching caption alone', async () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const paper = Paper.create(join(dir, 'p'), 'seed')
    const s = paper.state
    s.outline = { sections: [{ id: 'S1', title: 'Results', purpose: '', claimIds: [], words: 300, figureIds: ['F1', 'F2'] }], style: '', glossary: [] }
    s.passages = { S1: { sectionId: 'S1', text: 'Routing changes which runs win. In Figure 1, the upper panel compares cold routed wins and transitions to the sustained limit.\n\nFigure 2 shows the latency by tier.', revisions: [], checked: 'faithful' } }
    s.figures = [
      { id: 'F1', caption: 'The upper panel compares cold routed wins and transitions to the sustained limit.', spec: 'Plot their reported gain and loss shares.', sectionId: 'S1', status: 'planned' },
      { id: 'F2', caption: 'Latency by tier.', spec: 'Plot latency by tier.', sectionId: 'S1', status: 'planned' },
    ]
    const asked: { seat: string; family: string; target: string; prompt: string }[] = []
    paper.ask = (async (options: { seat: string; family: string; target: string; prompt: string }) => {
      asked.push(options)
      if (options.target === 'F1' || options.target === 'F2') return { typst: `#set page(width: 4cm, height: auto, margin: 6pt)\n#text[${options.target === 'F1' ? 'Win gained, Win lost' : 'Latency by tier'}]`, caption: '' }
      if (options.target === 'as-drawn:F2') return { mismatches: [] }
      if (options.target === 'as-drawn:F1') return { mismatches: [
        { where: 'F1', quote: 'compares cold routed wins and transitions to the sustained limit', problem: 'Only the shares of wins gained and lost are drawn.' },
        { where: '[S1]', quote: 'the upper panel compares cold routed wins and transitions to the sustained limit', problem: 'Only the shares of wins gained and lost are drawn.' },
      ] }
      return { edits: [
        { in: 'F1', old: 'compares cold routed wins and transitions to the sustained limit', new: 'shows the shares of routed wins gained and lost' },
        { in: 'S1', old: 'the upper panel compares cold routed wins and transitions to the sustained limit', new: 'the upper panel shows the shares of routed wins gained and lost' },
      ] }
    }) as Paper['ask']
    for (const target of figure.ready(paper)) await target.run()

    expect(s.figures.map((f) => [f.status, f.caption])).toEqual([['rendered', 'The upper panel shows the shares of routed wins gained and lost.'], ['rendered', 'Latency by tier.']])
    expect(s.passages.S1.text).toBe('Routing changes which runs win. In Figure 1, the upper panel shows the shares of routed wins gained and lost.\n\nFigure 2 shows the latency by tier.')
    // The matching caption goes to no author: only the reading is made.
    expect(asked.map((a) => a.target)).toEqual(['F1', 'as-drawn:F1', 'as-drawn-fix:F1', 'F2', 'as-drawn:F2'])
    // Another family reads the caption and the passage that refers to the figure against its specification and source.
    const check = asked[1]
    expect([check.seat, check.family === paper.config.seats.author]).toEqual(['checker', false])
    for (const part of ['Plot their reported gain and loss shares.', 'Win gained, Win lost', 'In Figure 1, the upper panel compares']) expect(check.prompt).toContain(part)
    expect(check.prompt).not.toContain('Figure 2 shows the latency')
  })
})

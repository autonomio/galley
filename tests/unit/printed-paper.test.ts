// What a reader of the printed paper sees: no edit may write markup the PDF and the
// Word file drop, a chart's run never splits because its label looks like a number,
// and no section heading prints with nothing under it.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyOutline, placeReview } from '../../src/engine/behaviors/front.js'
import { draft } from '../../src/engine/behaviors/write.js'
import { panelLabels, panelRows } from '../../src/engine/charts.js'
import { Paper } from '../../src/engine/paper.js'
import { buildManuscript } from '../../src/engine/render.js'
import { simulate } from '../../src/engine/simulation/index.js'
import { applyExact } from '../../src/engine/text.js'
import type { ChartPanel, Claim } from '../../src/engine/types.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

describe('the printed paper', () => {
  it('makes no edit that adds raw LaTeX or Typst, and still makes one that adds mathematics', () => {
    const cell = '| Minimum | {{data.A4}} |'
    expect(applyExact(cell, { old: '{{data.A4}}', new: '`\\galleyTableCellNumber[{{data.A4}}]`{=latex}' })).toBeNull()
    expect(applyExact(cell, { old: '| Minimum |', new: '```{=typst}\n#v(1em)\n```\n| Minimum |' })).toBeNull()
    expect(applyExact(cell, { old: 'Minimum', new: '\\textbf{Minimum}' })).toBeNull()
    expect(applyExact(cell, { old: 'Minimum', new: 'Minimum $\\rho$' })).toBe('| Minimum $\\rho$ | {{data.A4}} |')
    // A command inside an equation the text already has is mathematics, judged on the whole text.
    expect(applyExact('so $x = \\rho$ holds', { old: '\\rho', new: '\\sigma' })).toBe('so $x = \\sigma$ holds')
    // A second raw span is added markup even where the text already has one.
    expect(applyExact('`a`{=latex} and b', { old: 'b', new: '`b`{=latex}' })).toBeNull()
  })

  it('reads a chart label that looks like a number as text, so one run never splits into two panels', () => {
    const panel = (labels: string[]) => ({ kind: 'hist', data: ['sim:S1:sum', 'sim:S2:sum'], labels, group: 'Rank correlation' }) as unknown as ChartPanel
    expect(panelLabels(panel(['−0.75', '+0.75']))).toEqual(['Rank correlation −0.75', 'Rank correlation +0.75'])
    expect(panelLabels(panel(['Old software', 'New software']))).toEqual(['Old software', 'New software'])
    expect(panelLabels({ ...panel(['+0.75', '0.5']), group: '2025' } as ChartPanel)).toEqual(['Run +0.75', 'Run 0.5'])
  })

  it('writes those labels into the rows a chart is drawn from', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const paper = Paper.create(join(dir, 'p'), 'seed')
    const out = simulate({ id: 'S1', title: 'Draws', method: 'monte_carlo', seed: 1, draws: 100, inputs: [{ name: 'x', dist: 'uniform(0, 1)' }], model: [], outputs: ['x'], events: [], correlations: [], sequential: null })
    if (!out.ok) throw new Error('the spec did not run')
    paper.state.simulations = Object.fromEntries(['S1', 'S2'].map((id) => [id, { id, title: 'Draws', purpose: '', assumptions: [], result: out.result }]))
    const drawn = panelRows(paper, { kind: 'hist', data: ['sim:S1:x', 'sim:S2:x'], labels: ['−0.75', '+0.75'], group: 'Rank correlation', x: '', y: '', unit: '', marks: [] })
    if ('problem' in drawn) throw new Error(drawn.problem)
    expect([...new Set(drawn.rows.map((r) => r['Rank correlation']))]).toEqual(['Rank correlation −0.75', 'Rank correlation +0.75'])
  })

  it('keeps one review of the literature, the outline\'s own until the review is in, and prints no heading for a section with no text', async () => {
    const paper = reviewing()
    applyOutline(paper, outline('Introduction', 'Targeted Literature Review', 'Benchmarking Systematic Review Tools', 'Discussion'))
    // While Canary runs, the outline's own review waits in its place, undrafted, its load-bearing claim placed elsewhere.
    expect(titles(paper)).toEqual(['Introduction', 'Targeted Literature Review', 'Benchmarking Systematic Review Tools', 'Discussion'])
    expect(paper.state.outline!.sections.find((sec) => sec.title === 'Discussion')!.claimIds).toContain('C1')
    expect(draft.ready(paper).map((t) => t.key)).toEqual(['draft:S1', 'draft:S3', 'draft:S4'])
    // A review that fails leaves it to be drafted, as the paper's related work.
    paper.state.literature = { question: 'q', status: 'failed' }
    expect(draft.ready(paper).map((t) => t.key)).toContain('draft:S2')
    // One that comes in takes its place, so the sections after it keep their numbers.
    paper.state.literature = { question: 'q', status: 'done', claimIds: [] }
    placeReview(paper)
    expect(titles(paper)).toEqual(['Introduction', 'Literature Review', 'Benchmarking Systematic Review Tools', 'Discussion'])

    paper.state.passages = { S1: { text: 'Why trees die.' }, S4: { text: 'What follows.' } } as unknown as typeof paper.state.passages
    const { markdown } = await buildManuscript(paper)
    expect(markdown).toContain('# Introduction')
    expect(markdown).not.toContain('# Literature Review')

    // An outline whose every section reviews the literature keeps them, and still places its load-bearing claim.
    applyOutline(paper, outline('Literature Review'))
    expect(paper.state.outline!.sections.flatMap((sec) => sec.claimIds)).toContain('C1')
  })

  it('takes every title that only names a review of the literature for one, and no title of original results', () => {
    const paper = reviewing()
    paper.state.literature = { question: 'q', status: 'done', claimIds: [] }
    applyOutline(paper, outline('Introduction', 'Systematic Review', 'Scoping Review', 'Review of Related Literature', 'Related Literature', 'Benchmarking Systematic Review Tools', 'Discussion'))
    expect(titles(paper)).toEqual(['Introduction', 'Literature Review', 'Benchmarking Systematic Review Tools', 'Discussion'])
  })

  it('drafts the related work without waiting when the literature review is switched off', () => {
    const paper = reviewing()
    paper.config.off.push('literature-review')
    applyOutline(paper, outline('Introduction', 'Related Work', 'Discussion'))
    expect(titles(paper)).toEqual(['Introduction', 'Related Work', 'Discussion'])
    expect(draft.ready(paper).map((t) => t.key)).toEqual(['draft:S1', 'draft:S2', 'draft:S3'])
  })
})

/** A paper with a literature review, its plan held and its evidence switched off, so only the review holds a draft back. */
function reviewing(): Paper {
  dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  const paper = Paper.create(join(dir, 'p'), 'Street trees die young.', { literatureReview: true, off: ['plan-review', 'find-evidence'] })
  paper.state.claims = [{ id: 'C1', text: 'Soil volume sets lifespan.', kind: 'contribution', seedQuote: '', origin: 'seed', need: 'internal', loadBearing: true, dependsOn: [], status: 'internal', history: [] } as Claim]
  return paper
}

/** An outline of these titles, the claim C1 in the second section. */
const outline = (...titles: string[]) => ({
  sections: titles.map((title, i) => ({ id: `S${i + 1}`, title, purpose: `About ${title}.`, claim_ids: i === 1 ? ['C1'] : [], words: 600, figures: [] })),
  style: '', glossary: [],
})
const titles = (paper: Paper) => paper.state.outline!.sections.map((sec) => sec.title)

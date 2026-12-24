// A replay of a run asks what the run asked, but its own hours, calls and tokens are other numbers. A prompt carries
// each of them keyed by its name, so the replay finds the answers the run recorded, and the model still reads them (#32).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { manuscriptBlock, placeholderLegend } from '../../src/engine/behaviors/common.js'
import { matchDrawing } from '../../src/engine/behaviors/write.js'
import { asSent, requestKey } from '../../src/engine/models.js'
import { Paper } from '../../src/engine/paper.js'
import { obj, str } from '../../src/engine/schema.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

const spec = { family: 'claude' as const, model: 'claude-opus-5-5', effort: 'xhigh' }
const schema = obj({ text: str() })

/** Two runs of one seed, alike but for their counts: 3 calls in no time, and 41 calls over three hours. */
function runs(): Paper[] {
  dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  return [[0, 3], [3, 41]].map(([hours, calls], i) => {
    const paper = Paper.create(join(dir, `p${i}`), 'Seed.', {})
    paper.state.createdAt = new Date(Date.now() - hours * 3_600_000).toISOString()
    for (let n = 0; n < calls; n++) paper.journal({ event: 'call', behavior: 'draft', target: 'x', seat: 'author', family: 'claude', model: spec.model, effort: spec.effort, cached: false })
    return paper
  })
}

it('keys the production counts in a prompt by their names, and sends their values', () => {
  const prompts = runs().map((paper) => {
    paper.state.frame = { title: 'T', abstract: 'Made in {{run.hours}} hours with {{run.calls}} model calls.', keywords: [], limitations: '', opens: '' }
    return `${manuscriptBlock(paper)}\n${placeholderLegend(paper, 'Of them, {{run.calls_claude}} were Claude calls.')}`
  })
  expect(requestKey(spec, prompts[0], schema)).toBe(requestKey(spec, prompts[1], schema))
  expect(asSent(prompts[0])).toContain('Made in 0.0 hours with 3 model calls.')
  expect(asSent(prompts[1])).toContain('Made in 3.0 hours with 41 model calls.')
  expect(asSent(prompts[1])).toContain('{{run.calls_claude}} = 41')
})

it('keys them so in the caption a drawn figure is checked against, too', async () => {
  const prompts = await Promise.all(runs().map(async (paper) => {
    paper.state.outline = { sections: [{ id: 'S1', title: 'Results', purpose: '', claimIds: [], words: 1, figureIds: ['F1'] }], style: '', glossary: [] }
    paper.state.figures = [{ id: 'F1', caption: 'Drawn after {{run.calls}} model calls.', spec: 'A box.', sectionId: 'S1', status: 'rendered', source: '#box[]' }]
    let prompt = ''
    paper.ask = (async (options: { prompt: string }) => { prompt = options.prompt; return { mismatches: [] } }) as Paper['ask']
    await matchDrawing(paper, paper.state.figures[0], 'figure')
    return prompt
  }))
  expect(requestKey(spec, prompts[0], schema)).toBe(requestKey(spec, prompts[1], schema))
  expect(asSent(prompts[1])).toContain('Drawn after 41 model calls.')
})

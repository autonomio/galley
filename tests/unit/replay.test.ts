// A replay of a run asks what the run asked, but its own hours, calls and tokens are other numbers. A prompt carries
// each of them keyed by its name, so the replay finds the answers the run recorded, and the model still reads them (#32).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { manuscriptBlock, placeholderLegend } from '../../src/engine/behaviors/common.js'
import { asSent, requestKey } from '../../src/engine/models.js'
import { Paper } from '../../src/engine/paper.js'
import { obj, str } from '../../src/engine/schema.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

it('keys the production counts in a prompt by their names, and sends their values', () => {
  dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  const spec = { family: 'claude' as const, model: 'claude-opus-5-5', effort: 'xhigh' }
  const prompts = [[0, 3], [3, 41]].map(([hours, calls], i) => {
    const paper = Paper.create(join(dir, `p${i}`), 'Seed.', {})
    paper.state.createdAt = new Date(Date.now() - hours * 3_600_000).toISOString()
    paper.state.frame = { title: 'T', abstract: 'Made in {{run.hours}} hours with {{run.calls}} model calls.', keywords: [], limitations: '', opens: '' }
    for (let n = 0; n < calls; n++) paper.journal({ event: 'call', behavior: 'draft', target: 'x', seat: 'author', family: 'claude', model: spec.model, effort: spec.effort, cached: false })
    return `${manuscriptBlock(paper)}\n${placeholderLegend(paper, 'Of them, {{run.calls_claude}} were Claude calls.')}`
  })
  expect(requestKey(spec, prompts[0], obj({ text: str() }))).toBe(requestKey(spec, prompts[1], obj({ text: str() })))
  expect(asSent(prompts[0])).toContain('Made in 0.0 hours with 3 model calls.')
  expect(asSent(prompts[1])).toContain('Made in 3.0 hours with 41 model calls.')
  expect(asSent(prompts[1])).toContain('{{run.calls_claude}} = 41')
})

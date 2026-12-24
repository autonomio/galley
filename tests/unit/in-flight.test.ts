// Work in flight never replaces what a person wrote meanwhile, and a draft with no text never settles its section.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { draft, fidelity } from '../../src/engine/behaviors/write.js'
import { Paper } from '../../src/engine/paper.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

function paper(): Paper {
  dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  const p = Paper.create(join(dir, 'p'), 'seed', { off: ['find-evidence', 'plan-review'] })
  p.state.outline = { sections: [{ id: 'S1', title: 'Results', purpose: '', claimIds: [], words: 200, figureIds: [] }], style: '', glossary: [] }
  return p
}

describe('work in flight', () => {
  it('leaves a section a person wrote while it was drafted as they wrote it', async () => {
    const p = paper()
    p.ask = (async () => {
      p.state.passages.S1 = { sectionId: 'S1', text: 'My own words.', revisions: [{ at: '', text: 'My own words.', by: { kind: 'human', name: 'Ada' }, reason: 'written in the editor' }], checked: 'unchecked' }
      return { markdown: 'The draft.', used_claims: [], notes: [] }
    }) as Paper['ask']
    await draft.ready(p)[0].run()
    expect(p.state.passages.S1.text).toBe('My own words.')
  })

  it('fails a draft that came back empty, so it is tried again instead of settling with no section', async () => {
    const p = paper()
    p.ask = (async () => ({ markdown: '  \n', used_claims: [], notes: [] })) as Paper['ask']
    await expect(draft.ready(p)[0].run()).rejects.toThrow(/empty/)
    expect(p.state.passages.S1).toBeUndefined()
  })

  it('makes the fidelity fixes in the section as a person left it', async () => {
    const p = paper()
    p.state.passages.S1 = { sectionId: 'S1', text: 'Cold starts always dominate. The fleet ran for a week.', revisions: [], checked: 'unchecked' }
    p.ask = (async () => {
      p.state.passages.S1.text = 'Cold starts always dominate. The fleet ran for two weeks.'
      return { issues: [{ problem: 'overclaim', severity: 'material', old: 'always dominate', new: 'dominate' }] }
    }) as Paper['ask']
    await fidelity.ready(p)[0].run()
    expect(p.state.passages.S1.text).toBe('Cold starts dominate. The fleet ran for two weeks.')
  })
})

// The plan is read before drafting: families other than the author's read it,
// the author revises it until a reading finds nothing more, and drafting waits
// for that, but never longer than the last reading.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { briefBlock, restateDirection } from '../../src/engine/behaviors/common.js'
import { reviewPlan } from '../../src/engine/behaviors/plan-review.js'
import { draft } from '../../src/engine/behaviors/write.js'
import { Paper } from '../../src/engine/paper.js'
import type { Claim } from '../../src/engine/types.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

/** A paper planned and outlined, with nothing drafted, and evidence search off so drafting waits on the plan alone. */
function planned(): Paper {
  dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  const paper = Paper.create(join(dir, 'p'), 'Street trees die young.')
  const s = paper.state
  paper.config.off = ['find-evidence']
  s.brief = { hasSubject: true, concern: 'Street trees die young.', contribution: '', objectType: 'finding', field: 'urban forestry', audience: '', aboutSystem: false }
  s.plan = { thesis: 'Soil volume sets how long a street tree lives.', workingTitle: 'Soil and street trees', noun: '', opens: [], objectType: 'finding' }
  s.claims = [{ id: 'C1', text: 'Soil volume alone sets lifespan.', kind: 'contribution', seedQuote: '', origin: 'seed', need: 'internal', loadBearing: true, dependsOn: [], status: 'internal', history: [] } as Claim]
  s.outline = { sections: [{ id: 'S1', title: 'Results', purpose: 'Shows the lifespans.', claimIds: ['C1'], words: 600, figureIds: [] }], style: '', glossary: [] }
  return paper
}

const revision = {
  thesis: 'Soil volume and drought together set how long a street tree lives.', working_title: 'Soil, drought and street trees', noun: '', opens: [],
  claims: [{ id: 'C1', action: 'reword', text: 'Soil volume sets lifespan once drought is accounted for.', kind: 'contribution', need: 'internal', load_bearing: true, depends_on: [], reason: 'the reading showed drought confounds it' }],
  sections: [{ id: 'S1', title: 'Results', purpose: 'Shows the lifespans by soil volume and drought.', claim_ids: ['C1'], words: 600, figures: [] }],
  style: '', glossary: ['drought: a season below half the usual rain'],
}
/** The other reading family's answer when it confirms what it is shown. */
const holds = { verdicts: [{ n: 1, holds: true, reason: 'It holds.' }] }

describe('reading the plan before drafting', () => {
  it('has the author revise what a reading finds, reads it again, and lets drafting start once it holds', async () => {
    const paper = planned()
    const s = paper.state
    const asked: string[] = []
    paper.ask = (async (o: { target: string }) => {
      asked.push(o.target)
      if (o.target.startsWith('confirm-')) return holds
      if (o.target === 'revision-1') return { ...revision, answers: [{ id: 'R1.1', action: 'fixed', how: 'Drought is now part of the claim and the section.' }] }
      if (o.target.startsWith('reading-1:') && asked.filter((t) => t.startsWith('reading-1:')).length === 1) {
        return { findings: [{ category: '2', about: 'argument', where: 'C1', problem: 'Lifespan also turns on drought, which the claim leaves out.', fix: 'Account for drought.' }] }
      }
      return { findings: [] }
    }) as Paper['ask']

    // Nothing is drafted from a plan no other family has read.
    expect(draft.ready(paper)).toEqual([])
    await reviewPlan.ready(paper)[0].run()

    expect(asked.filter((t) => t.startsWith('reading-1:'))).toHaveLength(2)
    expect(asked).toContain('revision-1')
    expect(asked.filter((t) => t.startsWith('reading-2:'))).toHaveLength(2)
    expect(s.planReview).toMatchObject({ readings: 2, holds: true })
    expect(s.planReview!.findings[0]).toMatchObject({ id: 'R1.1', category: 2, answer: { action: 'fixed' } })
    expect(s.plan!.thesis).toBe(revision.thesis)
    expect(s.claims[0].text).toBe('Soil volume sets lifespan once drought is accounted for.')
    expect(s.outline!.glossary).toEqual(['drought: a season below half the usual rain'])
    expect(draft.ready(paper).map((t) => t.key)).toEqual(['draft:S1'])
  })

  it('restates the chosen direction where the revised plan argues less than it promised, and every seat reads that', async () => {
    const paper = planned()
    const s = paper.state
    const proposed = { id: 'D1', title: 'Soil sets lifespan everywhere', question: 'Does soil volume alone set how long street trees live in every city?', shift: 'From one city to all cities.', opens: '', residue: '' }
    s.directions = [{ ...proposed }]
    s.selectedDirection = { id: 'D1', reason: 'It serves the concern best.' }
    const restated = { title: 'Soil and drought set lifespan', question: 'How do soil volume and drought together set how long street trees live?', shift: 'From soil alone to soil and drought.' }
    const asked: { target: string; prompt: string }[] = []
    paper.ask = (async (o: { target: string; prompt: string }) => {
      asked.push(o)
      if (o.target.startsWith('confirm-')) return holds
      if (o.target === 'revision-1') return { ...revision, answers: [{ id: 'R1.1', action: 'fixed', how: 'The direction now names drought.' }], direction: restated }
      if (o.target.startsWith('reading-1:') && asked.filter((x) => x.target.startsWith('reading-1:')).length === 1) {
        return { findings: [{ category: '2', about: 'argument', where: 'Selected direction', problem: 'The direction promises soil alone in every city.', fix: 'Narrow the direction to the thesis.' }] }
      }
      return { findings: [] }
    }) as Paper['ask']
    await reviewPlan.ready(paper)[0].run()

    expect(asked.find((x) => x.target === 'revision-1')!.prompt).toContain('- direction: the selected direction as this plan takes it')
    expect(s.selectedDirection.restated).toEqual({ ...restated, by: 'plan-review' })
    // The proposal stays as it was proposed: its title and shift as much as its question.
    expect(s.directions[0]).toEqual(proposed)
    expect(asked.find((x) => x.target.startsWith('reading-2:'))!.prompt).toContain(`Selected direction: ${restated.title}: ${restated.question} (shift: ${restated.shift})`)
    expect(briefBlock(paper)).not.toContain('every city')
  })

  it('carries no earlier shift into a narrower question a restatement gives without one', () => {
    const paper = planned()
    const s = paper.state
    s.directions = [{ id: 'D1', title: 'Soil sets lifespan', question: 'Does soil volume alone set lifespan in every city?', shift: 'From one city to all cities.', opens: '', residue: '' }]
    s.selectedDirection = { id: 'D1', reason: '' }
    restateDirection(paper, { title: '', question: 'Does soil volume set lifespan in this city?', shift: '' }, 'plan')
    expect(s.selectedDirection.restated).toEqual({ title: 'Soil sets lifespan', question: 'Does soil volume set lifespan in this city?', shift: '', by: 'plan' })
    expect(briefBlock(paper)).toContain('Selected direction: Soil sets lifespan: Does soil volume set lifespan in this city?')
    expect(briefBlock(paper)).not.toMatch(/\(shift:|all cities/)
  })

  it('stops after its last reading, leaves what still stands to the authors, and drafting goes ahead', async () => {
    const paper = planned()
    const s = paper.state
    paper.ask = (async (o: { target: string }) => o.target.startsWith('confirm-') ? holds : o.target.startsWith('revision-')
      ? { ...revision, answers: [] }
      : { findings: [{ category: '3', about: 'definition', where: 'S1', problem: 'Lifespan is never defined.', fix: 'Define it.' }] }) as Paper['ask']
    await reviewPlan.ready(paper)[0].run()

    expect(s.planReview).toMatchObject({ readings: 3, holds: false })
    expect((s.authorNotes ?? []).filter((n) => n.behavior === 'plan-review').map((n) => n.text)).toEqual(expect.arrayContaining([expect.stringContaining('Lifespan is never defined.')]))
    expect(draft.ready(paper)).toHaveLength(1)
    expect(reviewPlan.ready(paper)).toEqual([])
  })

  it('drops a finding the other reading family does not confirm, and the plan holds as it was made', async () => {
    const paper = planned()
    const s = paper.state
    const { checker, challenger } = paper.config.seats
    const asked: { target: string; seat: string }[] = []
    paper.ask = (async (o: { target: string; seat: string }) => {
      asked.push(o)
      if (o.target === `reading-1:${checker}`) return { findings: [{ category: '2', about: 'argument', where: 'C1', quote: 'Soil volume alone sets lifespan.', evidence: 'Shows the lifespans.', problem: 'Nothing in the plan supports "alone".', fix: 'Narrow C1.' }] }
      if (o.target.startsWith('confirm-')) return { verdicts: [{ n: 1, holds: false, reason: 'The quoted purpose does not bear on what C1 rests on.' }] }
      return { findings: [] }
    }) as Paper['ask']
    await reviewPlan.ready(paper)[0].run()

    // The checker's finding goes to the challenger's family, and nothing is revised for it.
    expect(asked.filter((o) => !o.target.startsWith('reading-'))).toEqual([expect.objectContaining({ target: `confirm-1:${checker}`, seat: 'challenger', family: challenger })])
    expect(s.planReview).toEqual({ readings: 1, holds: true, findings: [] })
    expect(s.claims[0].text).toBe('Soil volume alone sets lifespan.')
    expect(s.notes.map((n) => n.text)).toEqual([expect.stringContaining('Nothing in the plan supports "alone".')])
  })

  it('records a plan no other family could read as unread, not as holding', async () => {
    const paper = planned()
    const seats = paper.config.seats
    seats.checker = seats.author
    seats.challenger = seats.author
    paper.ask = (async () => { throw new Error('no reading is asked for') }) as Paper['ask']
    await reviewPlan.ready(paper)[0].run()

    expect(paper.state.planReview).toMatchObject({ readings: 0, holds: false })
  })

  it('tells the authors of an analysis finding the argument was narrowed around, not of one the author rebutted', async () => {
    const paper = planned()
    const s = paper.state
    paper.ask = (async (o: { target: string }) => {
      if (o.target.startsWith('confirm-')) return holds
      if (o.target === 'revision-1') return { ...revision, answers: [{ id: 'R1.1', action: 'fixed', how: 'C1 now rests only on the sheets the analysis covered.' }, { id: 'R1.2', action: 'rebutted', how: 'The analysis reads the window the claim names.' }] }
      if (o.target === `reading-1:${paper.config.seats.checker}`) return { findings: [{ category: '2', about: 'analysis', where: 'P1', problem: 'The analysis covers one sheet of three.', fix: 'Narrow C1.' }] }
      if (o.target === `reading-1:${paper.config.seats.challenger}`) return { findings: [{ category: '1', about: 'analysis', where: 'P2', problem: 'The analysis reads the wrong window.', fix: 'Read the switchover window.' }] }
      return { findings: [] }
    }) as Paper['ask']
    await reviewPlan.ready(paper)[0].run()

    expect(s.planReview).toMatchObject({ readings: 2, holds: true })
    expect((s.authorNotes ?? []).filter((n) => n.behavior === 'plan-review').map((n) => n.text)).toEqual([expect.stringContaining('C1 now rests only on the sheets the analysis covered.')])
  })
})

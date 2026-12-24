// A referee's finding reaches the author only once another model, never the
// author's, confirms it breaks the paper, and no confirmed finding is dropped:
// a rejected answer is answered again at full effort, a verdict that cannot tell
// is asked again, a decision must land in the text, and a limitation, or what
// adjudication cannot settle, is left for the authors beside the text, never
// written into the paper.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { adjudicate, handleFinding, referee, resolved, respond, verifyDisposition } from '../../src/engine/behaviors/review.js'
import { catalogModel, type ModelRouting } from '../../src/engine/model-catalog.js'
import { Paper, type AskOptions } from '../../src/engine/paper.js'
import { importProposalDecisions } from '../../src/engine/render.js'
import type { Disposition, Finding } from '../../src/engine/types.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

function paperWith(findings: Finding[], routing?: ModelRouting): Paper {
  dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  const paper = Paper.create(join(dir, 'p'), 'seed', routing ? { routing } : {})
  const s = paper.state
  s.outline = { sections: [{ id: 'S1', title: 'Results', purpose: '', claimIds: [], words: 300, figureIds: [] }, { id: 'S2', title: 'Limitations', purpose: '', claimIds: [], words: 200, figureIds: [] }], style: '', glossary: [] }
  s.passages = {
    S1: { sectionId: 'S1', text: 'The bench always switches in 200 ms. The meter resolves 10 ms.', revisions: [], checked: 'faithful' },
    S2: { sectionId: 'S2', text: 'The bench used one vendor.', revisions: [], checked: 'faithful' },
  }
  s.findings = findings
  return paper
}

const rejected = (): Disposition => ({ at: '', kind: 'fixed', text: 'Fixed.', edits: [], family: 'claude', verification: { outcome: 'disagrees', reason: 'Still too strong.', family: 'gpt' } })
const finding = (id: string, quote: string, dispositions: Disposition[], status: Finding['status'] = 'open'): Finding => ({
  id, round: 1, seat: 'methods', family: 'gpt', model: 'gpt-6.2-sol', severity: 'material', sectionId: 'S1', quote, question: `Is "${quote}" supported?`,
  alternatives: '', evidence: '', decision: 'narrow it', edit: null, status, assignee: 'agents', origin: 'agent', dispositions,
})

describe('referee findings', () => {
  it('sends a referee\'s confirmed breaking finding on to the author, and drops one the third family does not confirm, with a note', async () => {
    const paper = paperWith([])
    const s = paper.state
    s.frame = { title: 'T', abstract: 'A', keywords: [], limitations: '', opens: '' }
    const asked: { target: string; seat: string }[] = []
    paper.ask = (async (o: { target: string; seat: string }) => {
      asked.push(o)
      return o.target.endsWith(':confirm')
        ? { verdicts: [{ n: 1, holds: true, reason: 'The bench record spreads from 180 to 260 ms.' }, { n: 2, holds: false, reason: 'A matter of wording.' }] }
        : { verdict: 'major_revision', summary: 'One number is wrong.', findings: [
          { category: '1', section_id: 'S1', quote: 'The bench always switches in 200 ms.', evidence: 'switchover: 180 to 260 ms', question: 'The record does not show a fixed 200 ms.', alternatives: '', decision: 'State the range.', edit: null },
          { category: '3', section_id: 'S1', quote: 'The meter resolves 10 ms.', evidence: 'The meter resolves 10 ms.', question: 'The sentence reads awkwardly.', alternatives: '', decision: 'Reword it.', edit: null },
        ] }
    }) as Paper['ask']
    const methods = referee.ready(paper)[0]
    await methods.run()

    // The methods referee is GPT's; its findings are confirmed by Gemini, which is neither its family nor the author's.
    expect(asked.map((o) => [o.target, o.seat])).toEqual([['r1:methods', 'referee:methods'], ['r1:methods:confirm', 'challenger']])
    expect(s.findings.map((f) => [f.id, f.category, f.severity, f.status])).toEqual([['F1-methods-1', 1, 'critical', 'open']])
    expect(s.notes.map((n) => n.text)).toEqual([expect.stringContaining('The sentence reads awkwardly. (A matter of wording.)')])
    expect(respond.ready(paper).map((t) => t.key)).toEqual(['respond:F1-methods-1.0'])
  })

  it('has the pilot\'s Gemini 4 Hydrogen referee confirmed by Gemini 4 Carbon, never by the GPT author, and names both in the note', async () => {
    // The pilot papers' routing: GPT-6.2 Sol is the author, and two Gemini models fill every other seat.
    const pilot: ModelRouting = {
      slots: { primary: catalogModel('codex', 'gpt-6.2-sol', 'xhigh'), secondary: catalogModel('antigravity', 'gemini-4-carbon-high', 'high'), tertiary: catalogModel('antigravity', 'gemini-4-hydrogen-medium', 'medium') },
      places: { author: 'primary', checker: 'secondary', challenger: 'tertiary', verifier: 'tertiary', methods: 'secondary', field: 'tertiary', citations: 'secondary', editor: 'tertiary', adjudicator: 'independent' },
    }
    const paper = paperWith([], pilot)
    const s = paper.state
    s.frame = { title: 'T', abstract: 'A', keywords: [], limitations: '', opens: '' }
    const asked: AskOptions[] = []
    paper.ask = (async (o: AskOptions) => {
      asked.push(o)
      return o.target.endsWith(':confirm')
        ? { verdicts: [{ n: 1, holds: true, reason: 'The bench record spreads from 180 to 260 ms.' }, { n: 2, holds: false, reason: 'A matter of wording.' }] }
        : { verdict: 'major_revision', summary: 'One number is wrong.', findings: [
          { category: '1', section_id: 'S1', quote: 'The bench always switches in 200 ms.', evidence: 'switchover: 180 to 260 ms', question: 'The record does not show a fixed 200 ms.', alternatives: '', decision: 'State the range.', edit: null },
          { category: '3', section_id: 'S1', quote: 'The meter resolves 10 ms.', evidence: 'The meter resolves 10 ms.', question: 'The sentence reads awkwardly.', alternatives: '', decision: 'Reword it.', edit: null },
        ] }
    }) as Paper['ask']
    await referee.ready(paper).find((t) => t.key === 'referee:r1:field')!.run()

    // The confirmation goes as the checker, the seat Carbon plays, and carries Carbon itself: the model each call's
    // journal entry records is the one it was assigned. Hydrogen read and Carbon confirmed; GPT, the author, did neither.
    expect(asked.find((o) => o.target === 'r1:field:confirm')).toMatchObject({ seat: 'checker', family: 'gemini', assignedModel: { identity: 'gemini-4-carbon-high' } })
    expect(asked.map((o) => [o.target, paper.modelFor(o).model])).toEqual([['r1:field', 'gemini-4-hydrogen-medium'], ['r1:field:confirm', 'gemini-4-carbon-high']])
    expect(s.findings.map((f) => [f.id, f.assignedModel?.identity])).toEqual([['F1-field-1', 'gemini-4-hydrogen-medium']])
    expect(s.notes.map((n) => n.text)).toEqual([expect.stringMatching(/^Gemini 4 Carbon did not confirm these, of what Gemini 4 Hydrogen reported, .*\(A matter of wording\.\)$/)])
  })

  it('answers a rejected finding again at full effort, and gives a finding the reply left out its next attempt', async () => {
    const paper = paperWith([finding('F1', 'always switches in 200 ms', [rejected()]), finding('F2', 'resolves 10 ms', [rejected()])])
    const asked: { light?: boolean }[] = []
    paper.ask = (async (options: { light?: boolean }) => {
      asked.push(options)
      return { answers: [{ finding_id: 'F1', kind: 'fixed', reply: 'Narrowed.', edits: [{ old: 'always switches in 200 ms', new: 'switches in a median of 200 ms' }], evidence_claim: null }] }
    }) as Paper['ask']
    await respond.ready(paper)[0].run()

    expect(asked.map((o) => o.light)).toEqual([false])
    const [f1, f2] = paper.state.findings
    expect(f1.status).toBe('fixed')
    expect([f2.status, f2.dispositions.length, f2.dispositions[1].kind]).toEqual(['open', 2, 'unanswered'])
    expect(respond.ready(paper).map((t) => t.key)).toEqual(['respond:F2.2'])
  })

  it('answers again a minor finding whose "fixed" answer changed nothing, since no referee checks it', async () => {
    const paper = paperWith([{ ...finding('F1', 'resolves 10 ms', []), severity: 'minor' }])
    paper.ask = (async () => ({ answers: [{ finding_id: 'F1', kind: 'fixed', reply: 'Fixed.', edits: [], evidence_claim: null }] })) as Paper['ask']
    await respond.ready(paper)[0].run()
    const f = paper.state.findings[0]
    expect([f.status, resolved(f), f.dispositions[0].verification?.outcome]).toEqual(['open', false, 'disagrees'])
    expect(respond.ready(paper).map((t) => t.key)).toEqual(['respond:F1.1'])
  })

  it('uses no answer or decision for a finding a person resolved while it was being written', async () => {
    const paper = paperWith([finding('F1', 'always switches in 200 ms', []), finding('F2', 'resolves 10 ms', [rejected(), rejected(), rejected()])])
    const [f1, f2] = paper.state.findings
    const resolve = (f: Finding) => { f.status = 'noted'; f.assignee = 'humans' }
    paper.ask = (async () => { resolve(f1); return { answers: [{ finding_id: 'F1', kind: 'fixed', reply: 'Narrowed.', edits: [{ old: 'always switches', new: 'switches' }], evidence_claim: null }] } }) as Paper['ask']
    await respond.ready(paper)[0].run()
    paper.ask = (async () => { resolve(f2); return { decisions: [{ id: 'F2', decision: 'narrow', reason: 'Coarser.', edits: [{ old: 'resolves 10 ms', new: 'resolves 20 ms' }], handled_by: null }] } }) as Paper['ask']
    await adjudicate.ready(paper)[0].run()
    expect(paper.state.passages.S1.text).toBe('The bench always switches in 200 ms. The meter resolves 10 ms.')
    expect([f1.status, f1.dispositions.length, f2.status, f2.adjudication]).toEqual(['noted', 0, 'noted', undefined])
  })

  it('asks a verdict that cannot tell again at full effort, and sends the answer back when it still cannot tell', async () => {
    const paper = paperWith([finding('F1', 'always switches in 200 ms', [{ at: '', kind: 'fixed', text: 'Narrowed.', edits: [], family: 'claude' }], 'fixed')])
    const asked: { light?: boolean }[] = []
    paper.ask = (async (options: { light?: boolean }) => {
      asked.push(options)
      return { verdicts: [{ finding_id: 'F1', outcome: 'uncertain', reason: 'The change is not visible.' }] }
    }) as Paper['ask']
    const f = paper.state.findings[0]

    await verifyDisposition.ready(paper)[0].run()
    expect([f.status, resolved(f)]).toEqual(['fixed', false])
    await verifyDisposition.ready(paper)[0].run()
    expect(asked.map((o) => o.light)).toEqual([true, false])
    expect(f.status).toBe('open')
    expect(f.dispositions[0].verification).toMatchObject({ outcome: 'disagrees', rechecked: true })
  })

  it('asks again for a decision that does not land in the text, then leaves the finding for the authors, the paper unedited', async () => {
    const paper = paperWith([finding('F1', 'always switches in 200 ms', [rejected(), rejected(), rejected()])])
    const f = paper.state.findings[0]
    paper.ask = (async () => ({ decisions: [{ id: 'F1', decision: 'set_aside', reason: 'Out of scope.', edits: [], handled_by: 'A sentence the paper does not have.' }] })) as Paper['ask']
    await adjudicate.ready(paper)[0].run()
    expect(f.status).toBe('open')
    await adjudicate.ready(paper)[0].run()
    expect([adjudicate.ready(paper), f.status]).toEqual([[], 'open'])

    paper.ask = (async () => { throw new Error('no model call: the finding is left as it stands') }) as Paper['ask']
    await handleFinding.ready(paper)[0].run()
    expect(paper.state.passages.S2.text).toBe('The bench used one vendor.')
    expect([f.status, f.adjudication?.fallback, resolved(f)]).toEqual(['adjudicated', true, true])
  })

  it('settles a limitation beside the text: neither the author nor a third family writes it into the paper', async () => {
    const paper = paperWith([finding('F1', 'always switches in 200 ms', []), finding('F2', 'resolves 10 ms', [rejected(), rejected(), rejected()])])
    paper.ask = (async () => ({ answers: [{ finding_id: 'F1', kind: 'limitation', reply: 'One bench cannot show other vendors switch as fast.', edits: [{ old: 'The bench used one vendor.', new: 'The bench used one vendor, so the result may not generalise.' }], evidence_claim: null }] })) as Paper['ask']
    await respond.ready(paper)[0].run()
    paper.ask = (async () => ({ decisions: [{ id: 'F2', decision: 'limitation', reason: 'The meter was not calibrated against a reference.', edits: [{ old: 'The meter resolves 10 ms.', new: 'The meter resolves 10 ms, though it may drift.' }], handled_by: null }] })) as Paper['ask']
    await adjudicate.ready(paper)[0].run()
    expect([paper.state.passages.S1.text, paper.state.passages.S2.text]).toEqual(['The bench always switches in 200 ms. The meter resolves 10 ms.', 'The bench used one vendor.'])
    expect(paper.state.findings.map((f) => f.status)).toEqual(['limitation', 'adjudicated'])
  })

  it('leaves a finding aside only on a person\'s decision', () => {
    const f = finding('F1', 'always switches in 200 ms', [], 'noted')
    expect(resolved(f)).toBe(false)
    expect(resolved({ ...f, assignee: 'humans' })).toBe(true)
  })


  it('reopens a finding an earlier engine left noted, so a saved paper can still finish its review', () => {
    const paper = paperWith([finding('F1', 'always switches in 200 ms', [rejected(), rejected(), rejected()], 'noted'), { ...finding('F2', 'resolves 10 ms', [rejected()], 'noted'), assignee: 'humans' }])
    paper.save()
    const opened = Paper.open(join(dir, 'p'))
    expect(opened.state.findings.map((f) => [f.id, f.status, f.assignee])).toEqual([['F1', 'open', 'agents'], ['F2', 'noted', 'humans']])
    expect(adjudicate.ready(opened).map((t) => t.label)).toEqual(['1 finding(s) in S1 by gemini'])
  })

  it('a person who declines every change proposed for a finding settles it themselves', () => {
    const paper = paperWith([finding('F1', 'always switches in 200 ms', [rejected()])])
    paper.config.editorDir = dir
    paper.config.editorDoc = 'paper'
    paper.state.proposals = [{ id: 'P1', findingId: 'F1', description: 'Narrow it.', old: 'always switches', new: 'switches', by: 'claude', state: 'pending' }]
    writeFileSync(join(dir, 'paper.proposals.json'), JSON.stringify({ proposals: [{ id: 'P1', state: 'declined' }] }))
    importProposalDecisions(paper)
    const f = paper.state.findings[0]
    expect([f.status, f.assignee, resolved(f)]).toEqual(['noted', 'humans', true])
  })
})

// The live view a host draws beside the editor: read from a paper's files alone.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { familyModels, livePapers, liveView } from '../../src/engine/live.js'
import { catalogModel, type ModelRouting } from '../../src/engine/model-catalog.js'
import { Paper } from '../../src/engine/paper.js'
import type { PaperState } from '../../src/engine/types.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

describe('liveView', () => {
  it('reports the actual independent adjudicator model from the last call', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-live-'))
    const paper = Paper.create(join(dir, 'p'), 'seed', {})
    appendFileSync(paper.path('journal.jsonl'), JSON.stringify({ at: new Date().toISOString(), event: 'call', behavior: 'adjudicate', seat: 'adjudicator', family: 'gpt', model: 'gpt-6.1-sol', effort: 'xhigh' }) + '\n')
    expect(liveView(paper.dir)!.team.find((member) => member.seat === 'adjudicator')?.detail).toBe('gpt-6.1-sol-xhigh')
  })
  it('says who is working on what, where the paper stands, and what has happened', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-live-'))
    const paper = Paper.create(join(dir, 'Seed-Paper'), 'seed', {})
    const s = paper.state
    s.brief = { hasSubject: true, concern: 'c', contribution: 'k', objectType: 'finding', field: 'Ecology', audience: 'a' }
    s.plan = { thesis: 't', workingTitle: 'Pit Size and Tree Survival', noun: 'n', opens: [], objectType: 'finding' }
    s.outline = { sections: [{ id: 'S1', title: 'Introduction', purpose: '', claimIds: [], words: 1, figureIds: [] }], style: '', glossary: [] }
    paper.save()
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
    for (const e of [
      { at: at(9), event: 'call', behavior: 'outline', seat: 'author', family: 'claude', model: 'claude-opus-5-5' },
      { at: at(8), event: 'settled', behavior: 'outline', target: 'outline:paper', how: 'done' },
      { at: at(2), event: 'human_edits', sections: ['title'] },
    ]) appendFileSync(paper.path('journal.jsonl'), JSON.stringify(e) + '\n')
    // A run in progress: this process stands in for it.
    writeFileSync(paper.path('progress.json'), JSON.stringify({ pid: process.pid, outcome: null, inFlight: [{ behavior: 'draft', target: 'S1', what: 'claude-opus-5-5 (author)', started: at(1) }] }))

    const view = liveView(paper.dir)!
    expect(view.doc).toBe('seed-paper')
    expect(view.title).toBe('Pit Size and Tree Survival')
    expect(view.running).toBe(true)
    expect(view.stage).toEqual({ id: 'evidence', label: 'Evidence' })
    expect(view.now).toEqual([expect.objectContaining({ seat: 'author', name: 'Author', family: 'claude', doing: 'drafting Introduction', section: 'S1' })])
    expect(view.team.slice(0, 4).map((m) => [m.seat, m.family])).toEqual([['author', 'claude'], ['checker', 'gpt'], ['challenger', 'gemini'], ['verifier', 'gemini']])
    expect(view.sections).toEqual([{ id: 'S1', title: 'Introduction', written: false }])
    expect(view.notes.map((n) => n.key)).toEqual(['seed', 'evidence', 'claims', 'sections', 'updated'])
    // The last note says the run is alive: how long since anything changed, and who is working on what now.
    expect(view.notes.at(-1)!.text).toMatch(/^\d+ s ago \(\d\d:\d\d:\d\d\) · now: Author drafting Introduction \(1 min\)$/)
    expect(Date.now() - Date.parse(view.updated!)).toBeLessThan(60_000)
    expect(view.activity.map((e) => [e.name, e.text])).toEqual([
      ['You', 'started the paper from your seed.'],
      ['Author', 'outlined 1 section.'],
      ['You', 'edited the title.'],
    ])
  })

  it('shows the analysis of the authors\' data as it goes, and a run that has stopped as stopped', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-live-'))
    const paper = Paper.create(join(dir, 'p'), 'seed', {})
    const planned = (id: string) => ({ id, claims: [], question: 'q', method: 'm', uncertainty: 'u', assumptions: [], checks: [], datasets: ['D1'] })
    paper.state.analysis = {
      field: 'f', conventions: [], preparation: [], mode: 'code', plan: [planned('P1'), planned('P2'), planned('P3')], reviewed: { family: 'gpt', notes: [] },
      prepare: { ok: true, code: '' }, runs: { P1: { ok: true, code: '', results: [], checks: [], attempts: 1, ms: 1 } },
    }
    paper.save()
    // The run that wrote it has ended: no process holds its pid.
    writeFileSync(paper.path('progress.json'), JSON.stringify({ pid: 999_999_999, outcome: null, inFlight: [{ behavior: 'analyze', target: 'P2', what: 'claude-opus-5-5 (author)', started: new Date().toISOString() }] }))
    const view = liveView(paper.dir)!
    expect(view.notes.find((n) => n.key === 'analysis')?.text).toBe('3 analyses planned, reviewed by GPT-6.2 Sol · shared preparation done · 1 of 3 computed')
    expect(view.notes.at(-1)!.text).toMatch(/ · the run has stopped; run it again to resume$/)
  })
  it('names the model that reviewed the analysis: its call\'s, else the one the routing gives the checker', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-live-'))
    const routing: ModelRouting = {
      slots: { primary: catalogModel('codex', 'gpt-6.2-sol', 'xhigh'), secondary: catalogModel('antigravity', 'gemini-4-carbon-high', 'high'), tertiary: catalogModel('antigravity', 'gemini-4-hydrogen-medium', 'medium') },
      places: { author: 'primary', checker: 'tertiary', challenger: 'secondary', verifier: 'secondary', methods: 'secondary', field: 'tertiary', citations: 'secondary', editor: 'tertiary', adjudicator: 'independent' },
    }
    const paper = Paper.create(join(dir, 'p'), 'seed', { routing })
    paper.state.analysis = {
      field: 'f', conventions: [], preparation: [], mode: 'code', reviewed: { family: 'gemini', notes: [] }, prepare: { ok: true, code: '' }, runs: {},
      plan: [{ id: 'P1', claims: [], question: 'q', method: 'm', uncertainty: 'u', assumptions: [], checks: [], datasets: ['D1'] }],
    }
    paper.save()
    const analysis = () => liveView(paper.dir)!.notes.find((n) => n.key === 'analysis')?.text
    expect(analysis()).toBe('1 analysis planned, reviewed by Gemini 4 Hydrogen · shared preparation done · 0 of 1 computed')
    paper.journal({ event: 'call', behavior: 'analysis-review', target: 'data', seat: 'checker', family: 'gemini', model: 'gemini-4-carbon-high', effort: 'high' })
    expect(analysis()).toBe('1 analysis planned, reviewed by Gemini 4 Carbon · shared preparation done · 0 of 1 computed')
  })

  it('names a family by every model the routing gives it, and by none where it gives it none', () => {
    const routing: ModelRouting = {
      slots: { primary: catalogModel('codex', 'gpt-6.2-sol', 'xhigh'), secondary: catalogModel('antigravity', 'gemini-4-carbon-high', 'high'), tertiary: catalogModel('antigravity', 'gemini-4-hydrogen-medium', 'medium') },
      places: { author: 'primary', checker: 'secondary', challenger: 'tertiary', verifier: 'tertiary', methods: 'secondary', field: 'tertiary', citations: 'secondary', editor: 'tertiary', adjudicator: 'independent' },
    }
    expect(familyModels(routing, 'gemini')).toBe('Gemini 4 Carbon and Gemini 4 Hydrogen')
    expect(familyModels(routing, 'gpt')).toBe('GPT-6.2 Sol')
    // The status window names such a family by its name alone.
    expect(familyModels(routing, 'claude')).toBe('')
  })

  it('shows what a plan restated of the direction, though its title stays', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-live-'))
    const paper = Paper.create(join(dir, 'p'), 'seed', {})
    paper.state.directions = [{ id: 'D1', title: 'Soil and lifespan', question: 'Does soil set lifespan in every city?', shift: 'From one city to all.', opens: '', residue: '' }]
    paper.state.selectedDirection = { id: 'D1', reason: '', restated: { title: 'Soil and lifespan', question: 'Does soil set lifespan in tree pits?', shift: 'From parks to pits.', by: 'plan' } }
    paper.save()
    expect(liveView(paper.dir)!.notes.find((n) => n.key === 'direction')?.text).toBe('D1 · Soil and lifespan · restated: Does soil set lifespan in tree pits? (shift: From parks to pits.)')
  })

  it('is null for a folder that holds no paper', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-live-'))
    expect(liveView(dir)).toBeNull()
  })
})

describe('livePapers', () => {
  it('lists every paper, those being written first, with how far each has come', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-live-'))
    const finding = (id: string, status: 'open' | 'resolved', origin: 'agent' | 'human' = 'agent') => ({ id, round: 1, seat: 'methods', family: 'gpt', model: 'm', severity: 'minor', sectionId: 'S1', quote: '', question: '', alternatives: '', evidence: '', decision: '', status, origin }) as unknown as PaperState['findings'][number]
    const make = (name: string, created: string, change: (s: PaperState) => void, rounds?: number) => {
      const paper = Paper.create(join(dir, name), 'seed', rounds ? { rounds } : {})
      paper.state.createdAt = created
      change(paper.state)
      paper.save()
      return paper
    }
    make('stopped', '2026-01-03T00:00:00Z', () => {})
    // A paper that does not set its rounds has the engine's default.
    make('ready', '2026-01-01T00:00:00Z', (s) => { s.outcome = 'ready_for_submission'; s.round = 1 })
    const writing = make('writing', '2026-01-02T00:00:00Z', (s) => {
      s.outline = { sections: [{ id: 'S1', title: 'One', purpose: '', claimIds: [], words: 1, figureIds: [] }, { id: 'S2', title: 'Two', purpose: '', claimIds: [], words: 1, figureIds: [] }], style: '', glossary: [] }
      s.passages = { S1: { text: 'x' } } as unknown as PaperState['passages']
      s.round = 1
      s.findings = [finding('F1', 'open'), finding('F2', 'open'), finding('F3', 'resolved'), finding('H-1', 'open', 'human')]
    }, 3)
    writeFileSync(writing.path('progress.json'), JSON.stringify({ pid: process.pid, outcome: null, inFlight: [] }))
    // Neither an upload nor a folder without a paper is a paper.
    mkdirSync(join(dir, '.uploads'))
    mkdirSync(join(dir, 'empty'))

    const papers = livePapers(dir)
    expect(papers.map((p) => [p.view.slug, p.view.running, p.view.outcome])).toEqual([['writing', true, null], ['ready', false, 'ready_for_submission'], ['stopped', false, null]])
    expect(papers[0].dir).toBe(writing.dir)
    expect(papers[0].view.started).toBe('2026-01-02T00:00:00Z')
    expect(papers[0].view.progress).toEqual({ sections: { written: 1, total: 2 }, review: { round: 1, rounds: 3, findings: 3, open: 2 } })
    expect(papers[1].view.progress.review).toEqual({ round: 1, rounds: 2, findings: 0, open: 0 })
    expect(papers[2].view.progress).toEqual({ sections: null, review: null })
    expect(livePapers(join(dir, 'missing'))).toEqual([])
  })
})

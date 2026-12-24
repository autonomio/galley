// What a paper delivers: one whole revision in every format and in its package, the
// editor's changes taken in first, and every part of it saying what the paper holds.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ready } from '../../src/engine/behaviors/close.js'
import { Paper } from '../../src/engine/paper.js'
import { availabilityBlock, buildManuscript, contentHash, exportEvidence, fitTables, importEditorEdits, printedSections, productionRecord, syncEditor, typeset } from '../../src/engine/render.js'
import { simulate } from '../../src/engine/simulation/index.js'
import type { SimulationRun } from '../../src/engine/simulations.js'
import type { Citation, Claim, Finding, Work } from '../../src/engine/types.js'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'galley-test-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')
const passage = (sectionId: string, text: string) => ({ sectionId, text, revisions: [], checked: 'faithful' as const })
const section = (id: string, title: string) => ({ id, title, purpose: '', claimIds: [], words: 100, figureIds: [] })
/** A saved change, made a while ago: galley reads a file once the person has paused. */
const saved = (path: string, text: string) => { writeFileSync(path, text); const past = new Date(Date.now() - 60_000); utimesSync(path, past, past) }
const claim = (id: string, text: string, origin: Claim['origin']): Claim => ({ id, text, kind: 'background', seedQuote: '', origin, need: 'external', loadBearing: false, dependsOn: [], status: origin === 'review' ? 'supported' : 'internal', history: [] })
/** The paper's evidence package, written afresh, as one text per folder (sources, evidence). */
const evidence = (p: Paper) => {
  exportEvidence(p, productionRecord(p), join(dir, 'package'))
  return (kind: string) => readdirSync(join(dir, 'package', 'evidence', kind)).map((f) => readFileSync(join(dir, 'package', 'evidence', kind, f), 'utf8')).join('\n')
}
function profitRun(): SimulationRun {
  const run = simulate({ id: 'S1', title: 'Profit', method: 'monte_carlo', seed: 7, draws: 5000, inputs: [{ name: 'price', dist: 'triangular(8, 10, 14)' }], model: [{ name: 'profit', expr: 'price - 9' }], outputs: ['profit'], events: [], correlations: [], sequential: null })
  if (!run.ok) throw new Error('the spec did not run')
  return { id: 'S1', title: 'Profit', purpose: 'p', assumptions: [], result: run.result }
}

function paper(): Paper {
  const p = Paper.create(join(dir, 'p'), 'seed', { authors: [{ name: 'Ada Lovelace', affiliation: 'Engines Co' }], editorDir: join(dir, 'docs') })
  p.state.frame = { title: 'Delays', abstract: 'A.', keywords: [], limitations: '', opens: '' }
  p.state.outline = { sections: [section('S1', 'One'), section('S2', 'Two')], style: '', glossary: [] }
  p.state.passages = { S1: passage('S1', 'First.'), S2: passage('S2', 'Second.') }
  return p
}

describe('a typeset revision', () => {
  it('is whole: the byline in every format, its figures, its sign-off and its own render in the package, and nothing an earlier revision held', async () => {
    const p = paper()
    p.state.figures = [{ id: 'F1', caption: 'Delays by stage.', spec: '', sectionId: 'S1', status: 'rendered', file: 'figures/F1.png' }]
    // A copy of the paper: its figures travel in out/ without build/, and an earlier revision held a simulation since removed.
    mkdirSync(p.path('out', 'figures'), { recursive: true })
    writeFileSync(p.path('out', 'figures', 'F1.png'), PNG)
    mkdirSync(p.path('out', 'simulation'))
    writeFileSync(p.path('out', 'simulation', 'S1.json'), '{}')
    syncEditor(p)
    const doc = join(dir, 'docs', 'p.md')
    saved(doc, readFileSync(doc, 'utf8').replace('First.', 'First, as a person wrote it.'))

    const made = await typeset(p)
    const out = p.path('out')
    const names = (zip: string) => execFileSync('unzip', ['-Z1', zip]).toString().split('\n')
    expect(readFileSync(join(out, 'manuscript.md'), 'utf8')).toContain('First, as a person wrote it.')
    expect(readFileSync(join(out, 'paper.tex'), 'utf8')).toContain('\\author{Ada Lovelace, Engines Co}')
    expect(execFileSync('unzip', ['-p', join(out, 'paper.docx'), 'docProps/core.xml']).toString()).toContain('<dc:creator>Ada Lovelace, Engines Co</dc:creator>')
    expect(names(join(out, 'paper.docx')).some((n) => n.startsWith('word/media/'))).toBe(true)
    expect(names(join(out, 'submission.zip'))).toEqual(expect.arrayContaining(['signoff.md', 'figures/F1.png', 'production-journal.jsonl']))
    expect(existsSync(join(out, 'simulation'))).toBe(false)
    const journal = readFileSync(join(out, 'production-journal.jsonl'), 'utf8').trim().split('\n')
    expect(JSON.parse(journal.at(-1)!)).toMatchObject({ event: 'typeset', hash: contentHash(p), files: made.filter((f) => f !== 'submission.zip') })
  // pandoc and Typst take longer than a unit test's usual limit on a busy machine.
  }, 60_000)

  it('is a new one when the claim ledger is asked to print, or no longer is', () => {
    const p = paper()
    const before = contentHash(p)
    p.config.ledgerAppendix = true
    expect(contentHash(p)).not.toBe(before)
  })

  it('takes a ready paper back through its gates once a person changes it, and marks the new revision ready again', async () => {
    const p = paper()
    const s = p.state
    s.round = p.config.rounds
    s.editorBase = { title: 'Delays', abstract: 'A.', S1: 'First.', S2: 'Second.' }
    s.outcome = 'ready_for_submission'
    p.settle('ready:paper', 'done')
    expect(importEditorEdits(p, '# Delays\n\n## Abstract\n\nA.\n\n## One\n\nFirst, changed.\n\n## Two\n\nSecond.\n')).toEqual(['S1'])
    expect(s.outcome).toBeUndefined()
    const hash = contentHash(p)
    for (const key of ['frame:final', 'reprofile:final', `typeset:${hash}`, `proof:${hash}`]) p.settle(key, 'done')
    const [target] = ready.ready(p)
    expect(p.isSettled(target.key)).toBe(false)
    await target.run()
    expect(s.outcome).toBe('ready_for_submission')
  })
})

describe('what the paper prints', () => {
  it('lists two works that share a title once each, and one work found twice once', async () => {
    const p = paper()
    const work = (id: string, author: string): Work => ({ id, doi: null, title: 'A Survey of Delay in Networks', authors: [author], year: 2020, venue: 'Networks', abstract: '', citedBy: null, url: null, titleChecked: true })
    p.state.works = { W1: work('W1', 'Ada Lovelace'), W2: work('W2', 'Bob Smith'), W3: work('W3', 'A. Lovelace') }
    p.state.citations = ['W1', 'W2', 'W3'].map((workId, i): Citation => ({ id: `K${i + 1}`, claimId: 'C1', workId, passage: 'Delay grows.', role: 'support', status: 'verified', chosenBy: 'auto' }))
    const { refs } = await buildManuscript(p)
    expect(refs.map((r) => r.id)).toEqual([p.state.works.W1.bibKey, p.state.works.W2.bibKey])
  })

  it('sets a table by the cells it prints, so a row with a cell too many is no tall table', () => {
    expect(fitTables('| a | b |\n|---|---|\n| 1 | 2 | 3 |')).not.toContain('{=typst}')
  })

  it('prints no heading for a section that holds only raw LaTeX, which the PDF and Word drop', () => {
    const p = paper()
    p.state.passages.S1.text = '```{=latex}\n\\vspace{1em}\n```\n\n\\begin{center}\nWide\n\\end{center}'
    p.state.passages.S2.text = '$x$ \\textbf{grows}'
    expect(printedSections(p).map((sec) => sec.id)).toEqual(['S2'])
  })

  it('links a measured claim to its measurement, and a review finding to the full text it was quoted from', () => {
    const p = paper()
    const s = p.state
    s.claims = [claim('C1', 'The mean delay is {{data.A1}} s.', 'seed'), claim('C2', 'Delay grows with load.', 'review')]
    s.measurements = { A1: { id: 'A1', value: '2', summary: 'Mean of delay over 87 rows: 2 s.', n: 87 } }
    s.works = { W1: { id: 'W1', doi: null, title: 'Load and delay', authors: ['Bob Smith'], year: 2021, venue: null, abstract: '', citedBy: null, url: null } }
    s.citations = [
      { id: 'K1', claimId: 'C2', workId: 'W1', passage: 'Delay grew with load in every trial.', role: 'support', status: 'verified', chosenBy: 'auto', locator: 'full text: W1-p0004 (p. 4)' },
      // Imported before the review's locators were kept.
      { id: 'K2', claimId: 'C2', workId: 'W1', passage: 'Delay doubled at full load.', role: 'support', status: 'verified', chosenBy: 'auto' },
    ]
    const read = evidence(p)
    expect(read('sources')).toContain('locator: "measurements.json#/0"\nexcerpt: "Mean of delay over 87 rows: 2 s."')
    expect(read('sources')).toContain('locator: "full text: W1-p0004 (p. 4)"')
    expect(read('sources')).toContain('locator: "full text"')
    expect(read('sources')).not.toContain('Argument plan')
    expect(read('evidence')).not.toContain('Verified against the abstract')
  })

  it('links a simulated claim to the run that produced its numbers', () => {
    const p = paper()
    p.state.simulations = { S1: profitRun() }
    p.state.claims = [claim('C1', 'In one year in twenty, profit tops {{sim.S1.profit.p95}}.', 'system')]
    const read = evidence(p)
    expect(read('sources')).toMatch(/kind: "simulation"\ntitle: "Simulation S1: Profit"\nuri: null\ndate: "[\d-]+"\nlocator: "simulations\/S1\.json"\nexcerpt: "sim\.S1\.profit\.p95 = [^"]+ \(95th percentile of profit\)"/)
    expect(read('evidence')).toContain('kind: "simulation"')
    expect(read('sources')).not.toContain('Argument plan')
  })

  it('labels a web source and a world model source by what each was verified against', () => {
    const p = paper()
    const s = p.state
    mkdirSync(p.path('world-model'))
    writeFileSync(p.path('world-model', 'world-model.json'), JSON.stringify({ name: 'grid', sha256: 'x', claims: [], evidence: [], graph: [], sources: [{ id: 'S-wm1', kind: 'publication', title: 'Reserve rules', uri: 'https://example.org/rules', excerpt: 'Frequency reserves must respond within two seconds of a deviation.' }] }))
    p.config.worldModel = { name: 'grid', file: 'world-model/world-model.json', only: true, sha256: 'x', claims: 0, evidence: 0, sources: 1 }
    s.claims = [claim('C1', 'Reserves respond within two seconds.', 'seed')]
    const work = (id: string, url: string): Work => ({ id, doi: null, title: 'Reserve rules', authors: [], year: 2025, venue: null, abstract: '', citedBy: null, url })
    s.works = { 'web:0123456789abcdef': work('web:0123456789abcdef', 'https://tso.example/rules'), 'S-wm1': work('S-wm1', 'https://example.org/rules') }
    s.citations = [
      { id: 'K1', claimId: 'C1', workId: 'web:0123456789abcdef', passage: 'Reserves respond within two seconds.', role: 'support', status: 'verified', chosenBy: 'auto' },
      { id: 'K2', claimId: 'C1', workId: 'S-wm1', passage: 'must respond within two seconds', role: 'support', status: 'verified', chosenBy: 'auto' },
    ]
    const read = evidence(p)
    expect(read('sources')).toContain('kind: "web"')
    expect(read('sources')).toContain('locator: "fetched document"')
    expect(read('sources')).toContain('locator: "world model source S-wm1"')
    expect(read('evidence')).toContain('the document galley fetched')
    expect(read('evidence')).toContain('excerpt in the world model')
    expect(read('evidence')).not.toContain('Verified against the abstract')
  })

  it('says its reproduction package checks each run against the numbers recorded at typesetting, not against the manuscript', () => {
    const p = paper()
    p.state.simulations = { S1: profitRun() }
    expect(availabilityBlock(p).text).toContain('which checks every number of each run against the value recorded when this manuscript was typeset.')
  })
})

describe('the editor copy', () => {
  it('takes a section a person removed as no change to the section after it', () => {
    const p = paper()
    p.state.editorBase = { title: 'Delays', abstract: 'A.', S1: 'First.', S2: 'Second.' }
    expect(importEditorEdits(p, '# Delays\n\n## Abstract\n\nA.\n\n## Two\n\nSecond.\n')).toEqual([])
    expect(p.state.passages.S1.text).toBe('First.')
  })

  it('goes on past a notes file cut short, and keeps it beside the run', () => {
    const p = paper()
    syncEditor(p)
    const notes = join(dir, 'docs', 'p.annotations.json')
    saved(notes, '{"annotations": [{"id": "n1", "comm')
    expect(syncEditor(p).notes).toBe(0)
    expect(readFileSync(p.path('unreadable.p.annotations.json'), 'utf8')).toBe('{"annotations": [{"id": "n1", "comm')
    expect(JSON.parse(readFileSync(notes, 'utf8')).annotations).toEqual([])
  })

  it('shows a minor finding its referee could not fix in place as a thread, open until it is answered', () => {
    const p = paper()
    const finding = (id: string, status: Finding['status']): Finding => ({ id, at: '2026-11-20T10:00:00.000Z', round: 1, seat: 'field', family: 'gpt', model: 'gpt-6.2-sol', severity: 'minor', sectionId: 'S1', quote: 'First.', question: 'Say more?', alternatives: '', evidence: '', decision: '', edit: null, status, assignee: 'agents', origin: 'agent', dispositions: [] })
    p.state.findings = [finding('F1', 'open'), finding('F2', 'applied')]
    syncEditor(p)
    const threads = JSON.parse(readFileSync(join(dir, 'docs', 'p.annotations.json'), 'utf8')).annotations
    expect(threads.map((a: { id: string, labels: { text: string }[] }) => [a.id, a.labels.at(-1)!.text])).toEqual([['galley-F1', 'open']])
  })
})

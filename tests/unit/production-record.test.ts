// The AI statement says only what the run's call records show: which model did what, who checked whom, and a
// safeguard only where it held. A two-family run, like the atomic-inference pilot, gave four statements its records
// contradicted. The sign-off sheet and the editor name the models that did the work the same way.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { catalogModel, type ModelRouting } from '../../src/engine/model-catalog.js'
import { Paper } from '../../src/engine/paper.js'
import { productionRecord } from '../../src/engine/record.js'
import { disclosure, signoff, syncEditor } from '../../src/engine/render.js'
import type { Annotation } from '../../src/types.js'
import type { Finding } from '../../src/engine/types.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

const routing: ModelRouting = {
  slots: { primary: catalogModel('codex', 'gpt-6.2-sol', 'xhigh'), secondary: catalogModel('antigravity', 'gemini-4-carbon-high', 'high'), tertiary: catalogModel('antigravity', 'gemini-4-hydrogen-medium', 'medium') },
  places: { author: 'primary', checker: 'secondary', challenger: 'tertiary', verifier: 'tertiary', methods: 'secondary', field: 'tertiary', citations: 'secondary', editor: 'tertiary', adjudicator: 'independent' },
}

const finding = (id: string, model: string, adjudication: Finding['adjudication']): Finding => ({
  id, round: 1, seat: id.split('-')[1], family: 'gemini', model, severity: 'material', sectionId: null, quote: '', question: 'q', alternatives: '', evidence: '', decision: '', edit: null,
  status: 'adjudicated', assignee: 'agents', origin: 'agent', dispositions: [{ at: '', kind: 'rebutted', text: '', edits: [], family: 'gpt' }], adjudication,
})

describe('the AI statement and production record', () => {
  it('states in a two-family run only what its calls, adjudications and review show', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const paper = Paper.create(join(dir, 'p'), 'Seed.', { routing, editorDir: join(dir, 'docs'), editorDoc: 'p' })
    const [gpt, carbon, hydrogen] = [['gpt', 'gpt-6.2-sol', 'xhigh'], ['gemini', 'gemini-4-carbon-high', 'high'], ['gemini', 'gemini-4-hydrogen-medium', 'medium']]
    const calls: [string, string, string[], string?][] = [
      ['extract', 'author', gpt], ['plan', 'author', gpt], ['draft', 'author', gpt], ['find-evidence', 'checker', carbon], ['fidelity', 'checker', carbon],
      ['review-idea', 'challenger', hydrogen], ['verify', 'verifier', hydrogen], ['referee', 'referee:methods', carbon, 'r1:methods'], ['referee', 'referee:editor', hydrogen, 'r1:editor'],
      ['respond', 'author', gpt, 'F1-methods-1,F1-editor-1'], ['verify-disposition', 'referee', carbon, 'F1-methods-1'], ['verify-disposition', 'referee', hydrogen, 'F1-editor-1'],
      // An independent adjudicator with two families on is the referee's family's other model.
      ['adjudicate', 'adjudicator', hydrogen, 'F1-methods-1'], ['adjudicate', 'adjudicator', carbon, 'F1-editor-1'],
    ]
    for (const [behavior, seat, [family, model, effort], target = 'x'] of calls) paper.journal({ event: 'call', behavior, target, seat, family, model, effort, cached: false })
    paper.state.round = 1
    paper.state.findings = [
      finding('F1-methods-1', 'gemini-4-carbon-high', { decision: 'adopt_referee: r', family: 'gemini', edits: [{ old: 'a', new: 'b' }] }),
      finding('F1-editor-1', 'gemini-4-hydrogen-medium', { decision: 'set_aside: r', family: 'gemini', edits: [], setAside: true, handledBy: 'b' }),
      // The author's fallback for a finding adjudication could not settle is no adjudication.
      finding('F1-field-1', 'gemini-4-hydrogen-medium', { decision: 'limitation: left for the authors', family: 'gpt', edits: [], fallback: true }),
    ]
    paper.state.literature = { question: 'q', status: 'done', models: { research: 'gpt-6.1-sol', audit: 'gpt-6.1-sol' } }
    const record = productionRecord(paper)
    const text = disclosure(paper, record)

    for (const contradicted of ['No model reviewed its own work', 'third model family', 'lighter', 'Gemini 4 Carbon challenged', 'own family answered']) expect(text).not.toContain(contradicted)
    expect(text).toContain("GPT-6.2 Sol extracted the seed's claims, planned the argument, drafted every section and answered the referees. Gemini 4 Carbon wrote the literature searches, selected candidate passages and checked each section against its claims. Gemini 4 Hydrogen challenged the idea before drafting and verified every citation outside the literature review against the passage it rests on.")
    expect(text).toContain('Referee reports came from Gemini 4 Carbon and Gemini 4 Hydrogen, never from the family that drafted the text, and each answer to a material finding was verified by the referee family that raised it.')
    expect(text).toContain('GPT-6.1 Sol planned the search of OpenAlex, screened the candidates, read the full texts and quoted the passages behind each finding, and the same model audited every finding')
    expect(text).toContain('Some checks were made by the family whose work they judged: Gemini 4 Hydrogen verified passages its own family chose; Gemini 4 Hydrogen and Gemini 4 Carbon decided findings their own family raised.')
    expect(text).toContain('1 decided by Gemini 4 Hydrogen, of the family that raised it, 1 set aside by Gemini 4 Carbon, of the family that raised it, with the text answering it')
    expect(record['run.findings_adjudicated']).toBe(2)

    expect(signoff(paper, record)).toContain('## Findings set aside in adjudication (1), by Gemini 4 Carbon, of the family that raised it. Check that each reason holds')
    // In the editor, the editor referee's finding carries Hydrogen, which raised it, and Carbon, which set it aside.
    syncEditor(paper)
    const thread = (JSON.parse(readFileSync(join(dir, 'docs', 'p.annotations.json'), 'utf8')).annotations as Annotation[]).find((a) => a.id === 'galley-F1-editor-1')!
    expect(thread.author?.detail).toBe('Gemini 4 Hydrogen')
    expect(thread.replies?.find((r) => r.id === 'galley-F1-editor-1-adj')?.author.detail).toBe('Gemini 4 Carbon')
  })
})

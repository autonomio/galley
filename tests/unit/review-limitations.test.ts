// A paper that is the literature review states the review's limits: its outline
// gets a Limitations section, the limits of how the review was done come from
// what Canary's run recorded, and the abstract leaves them to a section that exists.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { limitationsPlace } from '../../src/engine/behaviors/close.js'
import { applyOutline } from '../../src/engine/behaviors/front.js'
import { storyCaveats } from '../../src/engine/behaviors/story.js'
import { importReview } from '../../src/engine/literature.js'
import { Paper } from '../../src/engine/paper.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

const reviewPaper = () => {
  dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  const paper = Paper.create(join(dir, 'p'), 'seed', { literatureReview: 'load-bearing' })
  paper.state.literature = { question: 'How does soil volume affect street-tree survival?', status: 'done', key: 'k' }
  return paper
}

// Canary's record of a finished run, as its bundle gives it: a stub, with only what the limits are taken from.
const record = (audit: string, reviewed: number, truncated: boolean) => ({
  bundle: { created_at: '2026-12-01T00:00:00Z', specification: { resolved: { retrieval: { selection: 'coverage', target_papers: 50, corpus: 'fresh', access: 'open_full_text' } } } },
  research: {
    run: { started_at: '2026-12-01T00:00:00Z', research_model: 'gpt-6.1-sol', audit_model: audit },
    query_net: { concepts: [], eligibility: {}, queries: [{ id: 'q1', search: 'street tree soil volume' }, { id: 'q2', search: 'tree pit size survival' }, { id: 'q3', search: 'urban tree mortality' }] },
    access: { accepted: [], excluded: [{ work_id: 'W8', status: 'unavailable' }, { work_id: 'W9', status: 'retrieval_or_extraction_failed' }] },
    coverage: {
      selection_method: 'coverage-guided', target_papers: 50, reviewed_papers: reviewed,
      stopping_reason: 'The last records screened added no concept the included papers did not cover.',
      search_progress: { queries: { q1: { pages: 5, complete: !truncated, truncated }, q2: { pages: 2, complete: true, truncated: false }, q3: { pages: 1, complete: true, truncated: false } } },
    },
    answer: { claims: [], caveats: ['Most included studies are from temperate cities.'] },
  },
})

describe('the limits of a paper that is the literature review', () => {
  it('gives its outline a Limitations section, printed after the conclusion', () => {
    const paper = reviewPaper()
    applyOutline(paper, { sections: [{ title: 'Introduction' }, { title: 'Discussion' }, { title: 'Conclusion' }], style: '', glossary: [] })
    expect(paper.state.outline!.sections.map((sec) => [sec.id, sec.title, sec.role])).toEqual([['S1', 'Introduction', undefined], ['S2', 'Discussion', undefined], ['S3', 'Conclusion', undefined], ['S4', 'Limitations', 'limitations']])
    // One the outline planned before its conclusion goes after it.
    applyOutline(paper, { sections: [{ title: 'Introduction' }, { title: 'Limitations' }, { title: 'Conclusion' }], style: '', glossary: [] })
    expect(paper.state.outline!.sections.map((sec) => [sec.id, sec.role])).toEqual([['S1', undefined], ['S3', undefined], ['S2', 'limitations']])
  })

  it('takes the limits of how the review was done from what its run recorded, as galley\'s own notes', () => {
    const paper = reviewPaper()
    importReview(paper, record('gpt-6.1-sol', 50, true), 'canary/review-bundle.json')
    const lit = paper.state.literature!
    for (const text of ['one bibliographic source, OpenAlex', 'open-access full text', 'of the publications it sought in full, 2 could not be read', 'One model screened the records and extracted the findings', 'the same model audited each finding in a separate session', 'rather than every record its searches found', 'It stopped screening by the rule it recorded: The last records screened added no concept', '1 of its 3 searches stopped before their last page']) expect(lit.limits!.join(' ')).toContain(text)
    expect(lit.caveats).toEqual(['Most included studies are from temperate cities.'])
    expect(paper.state.authorNotes!.map((n) => [n.text, n.seat, n.family, n.sectionId])).toEqual(lit.limits!.map((text) => [text, 'galley', null, null]))

    // Another run records other limits.
    const other = reviewPaper()
    importReview(other, record('gpt-6-astra', 31, false), 'canary/review-bundle.json')
    const limits = other.state.literature!.limits!.join(' ')
    expect(limits).toContain('a second model audited each finding')
    expect(limits).toContain('It included 31 papers read in full, fewer than its target of 50.')
    expect(limits).not.toContain('searches stopped before')
  })

  it('keeps them when the story gathers the caveats: stated already, and limits of the work', async () => {
    const paper = reviewPaper()
    const s = paper.state
    const limit = 'One model screened the records and extracted the findings, rather than people working independently, and the same model audited each finding in a separate session.'
    s.outline = { sections: [{ id: 'S1', title: 'Results', purpose: '', claimIds: [], words: 300, figureIds: [] }, { id: 'S2', title: 'Conclusion', purpose: '', claimIds: [], words: 100, figureIds: [] }, { id: 'S3', title: 'Limitations', purpose: '', claimIds: [], words: 250, figureIds: [], role: 'limitations' }], style: '', glossary: [] }
    s.passages = {
      S1: { sectionId: 'S1', text: 'Larger soil volumes are associated with higher survival.', revisions: [], checked: 'faithful' },
      S2: { sectionId: 'S2', text: 'Soil volume matters.', revisions: [], checked: 'faithful' },
      S3: { sectionId: 'S3', text: limit, revisions: [], checked: 'unchecked' },
    }
    s.frame = { title: 'Soil Volume and Street-Tree Survival', abstract: 'A', keywords: [], limitations: '', opens: '' }
    s.round = paper.config.rounds
    paper.settle('named:works', 'done')
    s.authorNotes = [
      { id: 'N1', sectionId: null, quote: '', text: limit, kind: 'limitation', seat: 'galley', family: null, behavior: 'literature-review', at: '' },
      { id: 'N2', sectionId: 'S1', quote: '', text: 'Only three cities were studied.', kind: 'limitation', seat: 'author', family: 'gpt', behavior: 'draft', at: '' },
    ]
    let prompt = ''
    paper.ask = (async (options: { seat: string; prompt: string }) => {
      if (options.seat === 'checker') return { parts: [{ id: 'S3', verdict: 'kept', what: '' }] }
      prompt = options.prompt
      return { edits: [], limitations: `${limit} Only three cities were studied.` }
    }) as Paper['ask']
    await storyCaveats.ready(paper)[0].run()
    expect(prompt).toContain(`ALREADY STATED WHERE THE PAPER STATES ITS LIMITS (keep each):\n- ${limit}`)
    expect(prompt).toContain('(not yet in the paper):\n- Only three cities were studied.')
    expect(prompt).toContain('not remarks on how the paper was made')
    expect(prompt).not.toContain('return limitations empty')
    expect(s.passages.S3.text).toContain(limit)
  })

  it('keeps the section as it stands when the story replies with no limitations', async () => {
    const paper = reviewPaper()
    const s = paper.state
    const limit = 'One model screened the records and extracted the findings.'
    s.outline = { sections: [{ id: 'S1', title: 'Results', purpose: '', claimIds: [], words: 300, figureIds: [] }, { id: 'S2', title: 'Limitations', purpose: '', claimIds: [], words: 250, figureIds: [], role: 'limitations' }], style: '', glossary: [] }
    s.passages = {
      S1: { sectionId: 'S1', text: 'Larger soil volumes are associated with higher survival.', revisions: [], checked: 'faithful' },
      S2: { sectionId: 'S2', text: limit, revisions: [], checked: 'unchecked' },
    }
    s.frame = { title: 'Soil Volume and Street-Tree Survival', abstract: 'A', keywords: [], limitations: '', opens: '' }
    s.round = paper.config.rounds
    paper.settle('named:works', 'done')
    s.authorNotes = [{ id: 'N1', sectionId: null, quote: '', text: limit, kind: 'limitation', seat: 'galley', family: null, behavior: 'literature-review', at: '' }]
    paper.ask = (async (options: { seat: string }) => options.seat === 'checker' ? { parts: [{ id: 'S2', verdict: 'kept', what: '' }] } : { edits: [], limitations: '' }) as Paper['ask']
    await storyCaveats.ready(paper)[0].run()
    expect(s.passages.S2.text).toBe(limit)
  })

  it('points the abstract to the section that states them, and to none before one does', () => {
    const paper = reviewPaper()
    const s = paper.state
    s.outline = { sections: [{ id: 'S1', title: 'Discussion', purpose: '', claimIds: [], words: 900, figureIds: [] }, { id: 'S2', title: 'Limitations', purpose: '', claimIds: [], words: 250, figureIds: [], role: 'limitations' }], style: '', glossary: [] }
    const text = (t: string) => ({ text: t }) as unknown as (typeof s.passages)[string]
    expect(limitationsPlace(paper)).toBeNull()
    s.passages.S1 = text('The studies disagree on narrow pits.\n\n## Limitations\n\nIt searched one bibliographic source.')
    expect(limitationsPlace(paper)).toBe('the Limitations subsection of S1 Discussion')
    s.passages.S2 = text('It searched one bibliographic source, OpenAlex.')
    expect(limitationsPlace(paper)).toBe('the Limitations section (S2)')
  })
})

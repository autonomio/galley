// What a paper delivers: one whole revision in every format and in its package, the
// editor's changes taken in first, and every part of it saying what the paper holds.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ready } from '../../src/engine/behaviors/close.js'
import { Paper } from '../../src/engine/paper.js'
import { contentHash, importEditorEdits, syncEditor, typeset } from '../../src/engine/render.js'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'galley-test-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')
const passage = (sectionId: string, text: string) => ({ sectionId, text, revisions: [], checked: 'faithful' as const })
const section = (id: string, title: string) => ({ id, title, purpose: '', claimIds: [], words: 100, figureIds: [] })
/** A saved change, made a while ago: galley reads a file once the person has paused. */
const saved = (path: string, text: string) => { writeFileSync(path, text); const past = new Date(Date.now() - 60_000); utimesSync(path, past, past) }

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

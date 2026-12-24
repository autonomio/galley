// One name for the literature review wherever a person meets it. It screens the
// records that cover most of its question, so the start dialog, the CLI help and
// the sign-off sheet call it targeted and never systematic.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Paper } from '../../src/engine/paper.js'
import { writeSignoff } from '../../src/engine/render.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
// The CLI prints the comment at the top of its file, after the shebang, as its help.
const help = () => {
  const lines = source('src/engine/cli.ts').split('\n').slice(1)
  return lines.slice(0, lines.findIndex((l) => !l.startsWith('//'))).join('\n')
}

describe('the literature review (targeted)', () => {
  it('is never called systematic in the start dialog, the CLI help or the sign-off sheet', () => {
    const dialog = source('demo/wizard.ts')
    expect(dialog).toContain('\'Literature review (targeted)\'')
    expect(dialog).toContain('It does not screen every record its searches find.')
    expect(dialog).not.toMatch(/systematic/i)

    expect(help()).toContain('--literature-review <yes|load-bearing>   add a literature review (targeted)')
    expect(help()).toContain('It does not screen every record its searches find.')
    expect(help()).toContain('galley doctor')
    expect(help()).not.toMatch(/systematic/i)

    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const review = Paper.create(join(dir, 'review'), 'seed', { literatureReview: 'load-bearing' })
    review.state.literature = { question: 'q', status: 'done', key: 'k', limits: ['It searched one bibliographic source, OpenAlex.'], caveats: ['Most studies are from one country.'] }
    const only = Paper.create(join(dir, 'only'), 'seed')
    only.config.worldModel = { name: 'grid', file: 'world-model/world-model.json', only: true, sha256: 'x', claims: 0, evidence: 0, sources: 1 }
    for (const paper of [review, only]) {
      mkdirSync(paper.path('out'), { recursive: true })
      writeSignoff(paper)
      expect(readFileSync(paper.path('out', 'signoff.md'), 'utf8')).not.toMatch(/systematic/i)
    }
    const sheet = readFileSync(review.path('out', 'signoff.md'), 'utf8')
    expect(sheet).toContain('## The literature review (targeted)\nTargeted means that Canary screens the records that cover most of the question')
    expect(sheet).toContain('- It searched one bibliographic source, OpenAlex.')
    expect(sheet).toContain('- Most studies are from one country.')
  })
})

// What Settings keeps beside the model catalog: a new paper's defaults, read
// back whatever the file holds, and the OpenAlex key, which wins over the
// environment once saved and is never part of a settings answer.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { findOpenalexKey } from '../../src/engine/evidence.js'
import { PAPER_DEFAULTS, paperDefaultsRevision, readPaperDefaults, removeOpenalexKey, saveOpenalexKey, savePaperDefaults } from '../../src/engine/settings.js'

const dirs: string[] = []
const temp = () => { const dir = mkdtempSync(join(tmpdir(), 'galley-settings-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('paper defaults', () => {
  it('start from the built-in ones and save only what can be chosen in the wizard', () => {
    const path = join(temp(), '.galley-settings.json')
    expect(readPaperDefaults(path)).toEqual(PAPER_DEFAULTS)
    const saved = savePaperDefaults({ author: '  Ada Lovelace ', words: 5000, dial: 'assisted', literatureReview: true }, path)
    expect(saved).toMatchObject({ author: 'Ada Lovelace', words: 5000, dial: 'assisted', literatureReview: true, venue: PAPER_DEFAULTS.venue })
    expect(readPaperDefaults(path)).toEqual(saved)
    expect(paperDefaultsRevision(saved)).not.toBe(paperDefaultsRevision(PAPER_DEFAULTS))
    // A change with one value that cannot be saved changes nothing.
    expect(() => savePaperDefaults({ rounds: 1, words: 6000 }, path)).toThrow('Choose one of the options.')
    expect(() => savePaperDefaults({ venue: '' }, path)).toThrow('Name a venue.')
    expect(() => savePaperDefaults({ author: 'two\nlines' }, path)).toThrow('Write it on one line.')
    expect(() => savePaperDefaults({ mode: 'thesis' } as never, path)).toThrow('There is no default called mode.')
    expect(readPaperDefaults(path).rounds).toBe(PAPER_DEFAULTS.rounds)
  })

  it('read a field that no longer reads as valid as its built-in value', () => {
    const path = join(temp(), '.galley-settings.json')
    writeFileSync(path, JSON.stringify({ papers: { words: 12, venue: 'journal article', simulation: 'yes' } }))
    expect(readPaperDefaults(path)).toEqual({ ...PAPER_DEFAULTS, venue: 'journal article' })
  })
})

describe('the OpenAlex key', () => {
  const env = process.env.OPENALEX_API_KEY
  afterEach(() => { if (env === undefined) delete process.env.OPENALEX_API_KEY; else process.env.OPENALEX_API_KEY = env })

  it('saved in Settings wins over the environment, and removing it falls back', () => {
    const path = join(temp(), '.galley-openalex-key')
    process.env.OPENALEX_API_KEY = 'from-the-environment'
    expect(findOpenalexKey(path)).toEqual({ key: 'from-the-environment', source: 'environment' })
    expect(() => saveOpenalexKey('has spaces in it', path)).toThrow(/does not look like an OpenAlex key/)
    saveOpenalexKey('saved-in-settings-123', path)
    expect(findOpenalexKey(path)).toEqual({ key: 'saved-in-settings-123', source: 'settings' })
    removeOpenalexKey(path)
    expect(findOpenalexKey(path)?.source).toBe('environment')
  })
})

describe('the paper defaults over HTTP', () => {
  it('save against the revision read, refuse another site, and say what is wrong', async () => {
    const { createServer } = await import('node:http')
    const { settingsHandler } = await import('../../src/server/settings.js')
    const dir = temp()
    const handler = settingsHandler({ settings: join(dir, '.galley-settings.json'), documents: dir, papers: dir, engine: join(dir, 'cli.js'), root: dir })
    const server = createServer((req, res) => void handler(req, res))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    const put = (body: unknown, headers: Record<string, string> = {}) => fetch(base, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
    try {
      const first = await (await fetch(base)).json()
      expect(first).toMatchObject({ papers: PAPER_DEFAULTS, builtins: PAPER_DEFAULTS })
      const saved = await put({ revision: first.revision, papers: { rounds: 1 } })
      expect(saved.status).toBe(200)
      const after = await saved.json()
      expect(after.papers.rounds).toBe(1)
      const stale = await put({ revision: first.revision, papers: { rounds: 2 } })
      expect(stale.status).toBe(409)
      expect((await stale.json()).current.papers.rounds).toBe(1)
      expect((await put({ revision: after.revision, papers: { words: 12 } })).status).toBe(400)
      expect((await put({ revision: after.revision, papers: { rounds: 2 } }, { Origin: 'https://elsewhere.example' })).status).toBe(403)
      expect((await put({ revision: after.revision, papers: { rounds: 2 } }, { Origin: base })).status).toBe(200)
    } finally { server.close() }
  })
})

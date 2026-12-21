// What Settings keeps beside the model catalog: what a new paper starts with,
// and the OpenAlex key. Each is a file in the documents folder, next to
// .galley-models.json, so the server that saves it and the engine that reads
// it find the same one. The key has a file of its own, so no settings answer
// and no revision ever holds it.
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { defaultConfig, type PaperConfig } from './config.js'

export interface PaperDefaults {
  /** Filled in at typesetting; never part of a prompt. */
  author: string
  affiliation: string
  venue: string
  words: number
  rounds: number
  dial: PaperConfig['dial']
  citations: PaperConfig['citations']
  literatureReview: boolean
  simulation: boolean
  webSources: boolean
}

/** The choices the wizard offers, so a saved default is always one of them. */
export const PAPER_CHOICES = {
  words: [3000, 5000, 7000, 9000],
  rounds: [1, 2],
  dial: ['autonomous', 'assisted', 'propose'],
  citations: ['auto', 'mixed', 'choose'],
} as const

const base = defaultConfig()
export const PAPER_DEFAULTS: PaperDefaults = {
  author: '', affiliation: '',
  venue: base.venue, words: base.words, rounds: base.rounds, dial: base.dial, citations: base.citations,
  literatureReview: false, simulation: false, webSources: true,
}

const dataDir = (dir?: string) => dir ?? (process.env.GALLEY_DIR || '.galley-data')
export const settingsPath = (dir?: string) => resolve(dataDir(dir), '.galley-settings.json')
export const openalexKeyPath = (dir?: string) => resolve(dataDir(dir), '.galley-openalex-key')

const CONTROL = /[\u0000-\u001f\u007f]/
const TEXT_LIMITS: Partial<Record<keyof PaperDefaults, number>> = { author: 200, affiliation: 300, venue: 200 }

/** Why a value cannot be saved as this default, or '' when it can. */
export function paperDefaultProblem(key: keyof PaperDefaults, value: unknown): string {
  if (!Object.hasOwn(PAPER_DEFAULTS, key)) return `There is no default called ${key}.`
  const limit = TEXT_LIMITS[key]
  if (limit) {
    if (typeof value !== 'string' || CONTROL.test(value)) return 'Write it on one line.'
    if (value.length > limit) return `Keep it to ${limit} characters.`
    if (key === 'venue' && !value.trim()) return 'Name a venue.'
    return ''
  }
  if (typeof PAPER_DEFAULTS[key] === 'boolean') return typeof value === 'boolean' ? '' : 'Choose on or off.'
  const choices = PAPER_CHOICES[key as keyof typeof PAPER_CHOICES] as readonly unknown[]
  return choices.includes(value) ? '' : 'Choose one of the options.'
}

/** The saved defaults over the built-in ones; a field that no longer reads as valid falls back to its built-in value. */
export function readPaperDefaults(path = settingsPath()): PaperDefaults {
  let saved: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { papers?: unknown }
    if (parsed.papers && typeof parsed.papers === 'object') saved = parsed.papers as Record<string, unknown>
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const defaults = { ...PAPER_DEFAULTS }
  for (const key of Object.keys(PAPER_DEFAULTS) as (keyof PaperDefaults)[]) {
    if (Object.hasOwn(saved, key) && !paperDefaultProblem(key, saved[key])) (defaults as Record<string, unknown>)[key] = typeof saved[key] === 'string' ? (saved[key] as string).trim() : saved[key]
  }
  return defaults
}

export const paperDefaultsRevision = (defaults: PaperDefaults) => createHash('sha256').update(JSON.stringify(defaults)).digest('hex')

function writePrivate(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, text, { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
  } finally { rmSync(temp, { force: true }) }
}

/** Saves a change to some defaults, refusing all of it if any value cannot be saved. */
export function savePaperDefaults(change: Partial<Record<keyof PaperDefaults, unknown>>, path = settingsPath()): PaperDefaults {
  const next = readPaperDefaults(path)
  for (const [key, value] of Object.entries(change)) {
    const problem = paperDefaultProblem(key as keyof PaperDefaults, value)
    if (problem) throw new Error(problem)
    ;(next as unknown as Record<string, unknown>)[key] = typeof value === 'string' ? value.trim() : value
  }
  writePrivate(path, JSON.stringify({ papers: next }, null, 2) + '\n')
  return next
}

/** An OpenAlex key as openalex.org issues it: one token, no spaces or quotes. */
export const OPENALEX_KEY = /^[A-Za-z0-9._~+/=-]{8,200}$/

export function readSavedOpenalexKey(path = openalexKeyPath()): string | null {
  try {
    const key = readFileSync(path, 'utf8').trim()
    return OPENALEX_KEY.test(key) ? key : null
  } catch { return null }
}

export function saveOpenalexKey(key: string, path = openalexKeyPath()): void {
  if (!OPENALEX_KEY.test(key)) throw new Error('That does not look like an OpenAlex key: paste the key on its own.')
  writePrivate(path, `${key}\n`)
}

export const removeOpenalexKey = (path = openalexKeyPath()): void => rmSync(path, { force: true })

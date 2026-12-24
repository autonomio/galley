// The production record, read from the journal: what ran, who answered, what
// it cost. Manuscripts state these numbers as placeholders, filled in wherever
// the text is shown (to referees, to the author, in the typeset paper), so
// they are always the run's own.
import { existsSync, readFileSync, statSync } from 'node:fs'
import type { Paper } from './paper.js'
import { resolved } from './findings.js'
import { counter } from './models.js'
import { simulationPlaceholders } from './simulations.js'
import { softwareNumbers } from './software.js'
import type { Family, Finding } from './types.js'

export interface Record_ {
  [key: string]: string | number
}

/** A model call as the journal records it: when it answered, the behavior that asked, the seat it asked, and the model and effort that answered. */
export interface Call {
  at: string
  behavior: string
  target: string
  seat: string
  family: Family
  model: string
  effort: string
  /** Its record in the calls folder: the prompt as sent and the answer. */
  call?: string
}

function journalEvents(paper: Paper): any[] {
  const lines = existsSync(paper.path('journal.jsonl')) ? readFileSync(paper.path('journal.jsonl'), 'utf8').split('\n').filter(Boolean) : []
  return lines.map((line) => { try { return JSON.parse(line) } catch { return null } }).filter(Boolean)
}

// The journal only grows, so its calls are read again only once it has: every comment in the editor names its model.
const read = new WeakMap<Paper, { size: number; calls: Call[] }>()

/** Every model call the run made, replays included: the cache is keyed by model and effort, so a replay names the model that answered. */
export function modelCalls(paper: Paper): Call[] {
  const path = paper.path('journal.jsonl')
  const size = existsSync(path) ? statSync(path).size : 0
  const known = read.get(paper)
  if (known?.size === size) return known.calls
  const calls = journalEvents(paper).filter((e) => e.event === 'call')
  read.set(paper, { size, calls })
  return calls
}

/** The production record, from the journal: what ran, who answered, what it cost. */
export function productionRecord(paper: Paper): Record_ {
  const events = journalEvents(paper)
  const calls = events.filter((e) => e.event === 'call' && !e.cached)
  const byFamily = (f: Family) => calls.filter((e) => e.family === f).length
  const sum = (field: 'input' | 'output') => calls.reduce((n, e) => n + (e.usage?.[field] || 0), 0)
  const first = Date.parse(paper.state.createdAt)
  const last = events.length ? Date.parse(events[events.length - 1].at) : Date.now()
  const s = paper.state
  const active = s.claims.filter((c) => c.status !== 'dropped')
  const material = s.findings.filter((f) => f.severity !== 'minor')
  const agreed = (f: Finding, status: Finding['status']) => f.status === status && f.dispositions.at(-1)?.verification?.outcome === 'verified'
  return {
    'run.hours': ((last - first) / 3_600_000).toFixed(1),
    'run.calls': calls.length,
    'run.calls_claude': byFamily('claude'),
    'run.calls_gpt': byFamily('gpt'),
    'run.calls_gemini': byFamily('gemini'),
    'run.tokens_in_m': (sum('input') / 1e6).toFixed(1),
    'run.tokens_out_k': Math.round(sum('output') / 1e3),
    'run.behaviors': new Set(events.filter((e) => e.event === 'settled').map((e) => e.behavior)).size,
    'run.claims': active.length,
    'run.claims_seed': active.filter((c) => c.origin === 'seed').length,
    'run.claims_added': active.filter((c) => c.origin === 'system').length,
    'run.claims_narrowed': active.filter((c) => c.status === 'narrowed').length,
    'run.claims_unsupported': active.filter((c) => c.status === 'unsupported').length,
    'run.works_screened': Object.keys(s.works).length,
    'run.citations_verified': s.citations.filter((c) => c.status === 'verified').length,
    'run.citations_rejected': s.citations.filter((c) => c.status === 'rejected').length,
    'run.findings': s.findings.length,
    'run.findings_material': material.length,
    'run.findings_resolved': material.filter(resolved).length,
    // A finding adjudication could not settle is marked adjudicated too, but the author's fallback settled it, not adjudication.
    'run.findings_adjudicated': s.findings.filter((f) => f.status === 'adjudicated' && !f.adjudication?.fallback).length,
    // How each material finding was settled; together they account for every one.
    'run.findings_fixed': material.filter((f) => agreed(f, 'fixed')).length,
    'run.findings_rebutted': material.filter((f) => agreed(f, 'rebutted')).length,
    'run.findings_limitation': material.filter((f) => agreed(f, 'limitation')).length,
    'run.findings_decided': material.filter((f) => f.status === 'adjudicated' && !f.adjudication?.setAside && !f.adjudication?.fallback).length,
    'run.findings_set_aside': material.filter((f) => f.status === 'adjudicated' && f.adjudication?.setAside).length,
    'run.findings_fallback': material.filter((f) => f.status === 'adjudicated' && f.adjudication?.fallback).length,
    'run.findings_yours': material.filter((f) => f.status === 'noted' && f.assignee === 'humans').length,
    'run.findings_open': material.filter((f) => !resolved(f)).length,
    'run.rounds': s.round,
    'run.calibration': s.calibration ? `${s.calibration.caught} of ${s.calibration.planted}` : 'none to check',
    'run.calibration_controls': s.calibration ? `${s.calibration.details.filter((d) => d.kind === 'control' && d.caught).length} of ${s.calibration.details.filter((d) => d.kind === 'control').length}` : 'none to check',
    'run.claims_review': active.filter((c) => c.origin === 'review').length,
    // The literature review's own numbers, as Canary reported them.
    ...Object.fromEntries(Object.entries(s.literature?.counts ?? {}).map(([key, value]) => [`lit.${key}`, value])),
    // Each number of its study table and syntheses, and each outcome's certainty, as Canary recorded them (studies.ts).
    ...s.literature?.records?.numbers,
    // A review paper's abstract figures, in Canary's words for its entries of PRISMA 2020 for Abstracts.
    ...s.literature?.prisma?.numbers,
    // Every simulated number, at the precision its Monte Carlo error supports.
    ...simulationPlaceholders(paper),
    ...softwareNumbers(s.softwareEvaluation),
    // Numbers from the authors' data, as galley computed them.
    ...Object.fromEntries(Object.values(s.measurements ?? {}).flatMap((m) => [[`data.${m.id}`, m.value], [`data.${m.id}.n`, m.n.toLocaleString('en-US')], ...(m.ci ? [[`data.${m.id}.ci`, m.ci]] : [])])),
  }
}

/**
 * The record's numbers of the run's own production: its hours, calls and tokens so far. A replay of the run that asks
 * the same has other ones, so a prompt carries each as a counter (models.ts): sent as its value, keyed by its name.
 */
const COUNTERS = ['run.hours', 'run.calls', 'run.calls_claude', 'run.calls_gpt', 'run.calls_gemini', 'run.tokens_in_m', 'run.tokens_out_k']

/** The production record as a prompt carries it: the same values, each production counter marked as one. */
export function promptRecord(paper: Paper): Record_ {
  const record = productionRecord(paper)
  for (const key of COUNTERS) record[key] = counter(key, record[key])
  return record
}

export function fillPlaceholders(text: string, record: Record_): { text: string; unknown: string[] } {
  const unknown: string[] = []
  const filled = text.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (whole, key: string) => {
    if (key in record) return String(record[key])
    unknown.push(key)
    return '[not recorded]'
  })
  return { text: filled, unknown }
}

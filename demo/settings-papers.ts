// Settings → Papers: what a new paper starts with. The wizard opens with these
// and each paper can change any of them; a change here reaches the next paper,
// never one already running. The byline is filled in when a paper is typeset
// and is never part of a prompt.
import type { PaperDefaults } from '../src/engine/settings.js'
import { button, element, request, savedAt, segmented, toggle, type Section, type SectionContext } from './settings-ui.js'

interface Reply {
  revision: string
  papers: PaperDefaults
  builtins: PaperDefaults
  current?: Reply
}

type Key = keyof PaperDefaults
interface Row {
  key: Key
  group: string
  label: string
  gloss: string
  kind: 'text' | 'choice' | 'switch'
  options?: readonly (readonly [string, string | number])[]
  /** Said after an option's label where the label is said alone, as in Reset to 7,000 words. */
  unit?: string
  placeholder?: string
  list?: readonly string[]
}

const URL_PATH = '/api/galley-settings'
const n = (value: number) => value.toLocaleString('en-US')
const VENUES = ['preprint (arXiv)', 'preprint (bioRxiv)', 'preprint (medRxiv)', 'preprint (SSRN)', 'preprint (EdArXiv)', 'journal article']

const ROWS: Row[] = [
  { key: 'author', group: 'Byline', label: 'Author', kind: 'text', placeholder: 'Name', gloss: 'Your name as the byline prints it. Filled in when a paper is typeset; never sent to a model.' },
  { key: 'affiliation', group: 'Byline', label: 'Affiliation', kind: 'text', placeholder: 'Affiliation', gloss: 'Printed with your name.' },
  { key: 'venue', group: 'A new paper', label: 'Venue', kind: 'text', placeholder: 'Venue', list: VENUES, gloss: 'Shapes the outline and how the referees read the paper.' },
  { key: 'words', group: 'A new paper', label: 'Length', kind: 'choice', options: [3000, 5000, 7000, 9000].map((w) => [n(w), w] as const), unit: ' words', gloss: 'How long the paper is written to be, in words.' },
  { key: 'rounds', group: 'A new paper', label: 'Review', kind: 'choice', options: [['1 round', 1], ['2 rounds', 2]], gloss: 'Referee rounds. Four referee seats a round, from the families that did not write the text; about 50 minutes a round.' },
  { key: 'dial', group: 'A new paper', label: 'Your part', kind: 'choice', options: [['Autonomous', 'autonomous'], ['Assisted', 'assisted'], ['Propose', 'propose']], gloss: 'Autonomous: nothing waits for you, and you review the finished paper. Assisted: sources for load-bearing claims, and answers to critical findings, wait for you. Propose: every answer to a referee waits for your Accept in the editor.' },
  { key: 'citations', group: 'A new paper', label: 'Citations', kind: 'choice', options: [['Galley picks', 'auto'], ['Load-bearing ones', 'mixed'], ['Every one', 'choose']], gloss: 'Galley picks: each claim takes the source the verifier confirms against its passage. Load-bearing ones: those claims wait for you to choose among sources. Every one: every claim that needs a source waits for your choice.' },
  { key: 'literatureReview', group: 'What it includes', label: 'Literature review (targeted)', kind: 'switch', gloss: 'Canary screens the records that cover most of the question, reads at least the target number of full papers, and stops by a recorded rule. It does not screen every record its searches find. A paper that introduces your software always has one.' },
  { key: 'simulation', group: 'What it includes', label: 'Simulation', kind: 'switch', gloss: 'The author writes a Monte Carlo model and the basis of every input, and galley runs it on the machine it runs on.' },
  { key: 'webSources', group: 'What it includes', label: 'Primary sources from the web', kind: 'switch', gloss: 'When the scholarly index has no source for a claim, GPT searches the web for the issuer’s own document: rules, standards, specifications, datasheets, official reports.' },
]

export const PAPERS: Section = {
  key: 'papers',
  name: 'Papers',
  what: 'What a new paper starts with. The wizard opens with these, and each paper can change them.',
  rows: ROWS.map((row) => ({ key: row.key, label: row.label, text: `${row.group} ${row.gloss} default` })),
  mount,
}

function words(row: Row, value: PaperDefaults[Key]): string {
  if (row.kind === 'switch') return value ? 'on' : 'off'
  if (row.kind === 'choice') return `${row.options?.find(([, v]) => v === value)?.[0] ?? String(value)}${row.unit ?? ''}`
  return value ? `“${value}”` : 'empty'
}

function mount(ctx: SectionContext): void {
  const { body } = ctx
  let known: Reply
  let busy = false
  const undos = new Map<Key, ReturnType<typeof setTimeout>>()
  // Rows whose status says what their last save did; a redraw leaves those words alone.
  const held = new Set<Key>()
  const say = (key: Key, message: string, tone: '' | 'is-error' | 'is-saved' = '') => { held.add(key); return ctx.notice(key, message, tone) }

  function state(row: Row, status: HTMLElement): void {
    const value = known.papers[row.key]
    const builtin = known.builtins[row.key]
    if (value === builtin) { status.className = 'gms-status'; status.textContent = 'Default'; return }
    status.className = 'gms-status'
    status.textContent = 'Changed · '
    status.append(button(row.kind === 'text' && !builtin ? 'Clear' : `Reset to ${words(row, builtin)}`, () => void save(row, builtin), 'gms-link'))
  }

  async function save(row: Row, value: PaperDefaults[Key], before?: PaperDefaults[Key]): Promise<void> {
    if (busy) return
    busy = true
    const focus = (document.activeElement as HTMLElement)?.id
    say(row.key, 'Saving…')
    try {
      const { response, data } = await request<Reply>(URL_PATH, 'PUT', { revision: known.revision, papers: { [row.key]: value } }, ctx.signal)
      if (response.status === 409 && data.current) {
        known = data.current
        render(focus)
        const status = say(row.key, `${row.label} is now ${words(row, known.papers[row.key])}, changed in another tab. `, 'is-error')
        status.append(button('Save mine', () => void save(row, value, before), 'gms-link'))
        return
      }
      if (!response.ok) throw new Error(data.error ?? 'The default could not be saved.')
      known = data
      render(focus)
      const status = say(row.key, `Saved ${savedAt()} · from the next paper`, 'is-saved')
      if (before !== undefined && before !== value) {
        const undo = button('Undo', () => void save(row, before), 'gms-link')
        status.append(undo)
        clearTimeout(undos.get(row.key))
        undos.set(row.key, setTimeout(() => undo.remove(), 8000))
      }
    } catch (error) {
      if (ctx.signal.aborted) return
      render(focus)
      say(row.key, `Not saved: ${(error as Error).message}`, 'is-error')
    } finally { busy = false }
  }

  function textControl(row: Row, status: HTMLElement): HTMLElement {
    const input = element('input', 'gms-input')
    input.id = `gms-${row.key}`
    input.value = String(known.papers[row.key])
    input.placeholder = row.placeholder ?? ''
    input.setAttribute('aria-label', row.label)
    input.autocomplete = 'off'
    const saved = () => String(known.papers[row.key])
    input.addEventListener('input', () => {
      held.delete(row.key)
      if (input.value !== saved()) { status.className = 'gms-status'; status.textContent = 'Enter saves · Esc puts back' }
      else state(row, status)
    })
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); input.blur() }
      if (event.key === 'Escape') { input.value = saved(); held.delete(row.key); state(row, status) }
    })
    input.addEventListener('change', () => {
      if (input.value.trim() !== saved()) void save(row, input.value.trim(), known.papers[row.key])
    })
    const wrap = element('span', 'gms-field')
    wrap.append(input)
    if (row.list) {
      const list = element('datalist')
      list.id = `gms-${row.key}-list`
      for (const value of row.list) list.append(new Option(value, value))
      input.setAttribute('list', list.id)
      wrap.append(list)
    }
    return wrap
  }

  function render(focus?: string): void {
    body.replaceChildren()
    const groups = new Map<string, HTMLElement>()
    for (const row of ROWS) {
      if (!groups.has(row.group)) groups.set(row.group, ctx.group(row.group))
      const { control, status } = ctx.row(groups.get(row.group)!, row.key, row.label, row.gloss)
      const value = known.papers[row.key]
      if (row.kind === 'text') control.append(textControl(row, status))
      else if (row.kind === 'choice') control.append(segmented(row.label, row.options!, value as string | number, (next) => void save(row, next, value), `gms-${row.key}`))
      else {
        const flip = toggle(row.label, value as boolean, (on) => void save(row, on, value))
        flip.id = `gms-${row.key}`
        control.append(flip)
      }
      if (!held.has(row.key)) state(row, status)
    }
    ctx.filter()
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true })
  }

  async function open(): Promise<void> {
    body.replaceChildren(element('p', 'gms-note', 'Loading…'))
    try {
      const { response, data } = await request<Reply>(URL_PATH, 'GET', undefined, ctx.signal)
      if (!response.ok) throw new Error(data.error ?? 'The paper defaults could not be read.')
      known = data
      render()
    } catch (error) {
      if (ctx.signal.aborted) return
      body.replaceChildren(element('p', 'gms-status is-error', (error as Error).message), button('Retry', () => void open()))
    }
  }
  void open()
}

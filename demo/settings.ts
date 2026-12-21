// Settings, laid out the way Poise lays out its own: the sections down the
// side, each a column of rows, and Find over all of them. ?settings=<section>
// opens a section and &setting=<row> lights one row in it, so any setting can
// be linked to. Moving between sections changes the link in place, so Back
// leaves Settings.
import './settings.css'
import { ACCOUNTS } from './settings-accounts.js'
import { INSTALL } from './settings-install.js'
import { MODELS } from './settings-models.js'
import { PAPERS } from './settings-papers.js'
import { element, SECTION_KEYS, type Findable, type RowParts, type Section, type SectionContext, type SectionKey } from './settings-ui.js'

export const SECTIONS: Record<SectionKey, Section> = { accounts: ACCOUNTS, models: MODELS, papers: PAPERS, install: INSTALL }

export const isSection = (value: string | null): value is SectionKey => !!value && (SECTION_KEYS as readonly string[]).includes(value)

export function mountSettings(root: HTMLElement, back: string, first: SectionKey): void {
  const nav = element('nav', 'gms-nav')
  nav.setAttribute('aria-label', 'Settings sections')
  const find = element('input', 'gms-find')
  find.type = 'search'
  find.placeholder = 'Find a setting'
  find.setAttribute('aria-label', find.placeholder)
  const found = element('ul', 'gms-found')
  found.setAttribute('aria-label', 'Settings found')
  found.hidden = true
  const links = new Map<SectionKey, HTMLAnchorElement>()
  const list = element('div', 'gms-sections')
  for (const key of SECTION_KEYS) {
    const link = element('a', 'gms-go', SECTIONS[key].name)
    link.href = address(key)
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
      event.preventDefault()
      open(key)
    })
    links.set(key, link)
    list.append(link)
  }
  nav.append(find, found, list)

  const content = element('div', 'gms-main')
  const column = element('div', 'gms-col')
  const head = element('header', 'gms-head')
  const returnLink = element('a', 'gms-back', '← Back to Galley')
  returnLink.href = back
  const title = element('h1')
  const what = element('p')
  head.append(returnLink, title, what)
  const body = element('div', 'gms-body')
  column.append(head, body)
  content.append(column)
  root.append(nav, content)

  // What Find knows of each section: its rows as declared, then as drawn.
  const known = new Map<SectionKey, Findable[]>(SECTION_KEYS.map((key) => [key, SECTIONS[key].rows]))
  let leave = new AbortController()
  // A row a link names is lit once its section has drawn it, which may be after a read.
  let pending: string | undefined
  let statuses = new Map<string, HTMLElement>()

  function address(key: SectionKey, setting?: string): string {
    const url = new URL(location.href)
    url.searchParams.set('settings', key)
    if (setting) url.searchParams.set('setting', setting)
    else url.searchParams.delete('setting')
    return url.href
  }

  function filter(): void {
    const query = find.value.trim().toLowerCase()
    for (const row of body.querySelectorAll<HTMLElement>('[data-setting]')) {
      row.hidden = !!query && !row.textContent?.toLowerCase().includes(query)
    }
    for (const group of body.querySelectorAll<HTMLElement>('.gms-group')) {
      group.hidden = !!query && !group.querySelector('[data-setting]:not([hidden])')
    }
    found.replaceChildren()
    found.hidden = !query
    if (!query) return
    const matches = SECTION_KEYS.flatMap((key) => (known.get(key) ?? [])
      .filter((row) => `${row.label} ${row.text} ${SECTIONS[key].name}`.toLowerCase().includes(query))
      .map((row) => ({ key, row })))
    for (const { key, row } of matches.slice(0, 8)) {
      const item = element('li')
      const link = element('a', 'gms-hit')
      link.href = address(key, row.key)
      link.append(element('span', '', row.label), element('span', 'gms-micro', SECTIONS[key].name))
      link.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
        event.preventDefault()
        // A setting found is shown among the rest of its section, lit.
        find.value = ''
        open(key, row.key)
      })
      item.append(link)
      found.append(item)
    }
    if (!matches.length) found.append(element('li', 'gms-note', 'Nothing matches.'))
  }

  function drawn(): void {
    filter()
    if (pending && body.querySelector(`[data-setting="${CSS.escape(pending)}"]`)) {
      light(pending)
      pending = undefined
    }
  }

  find.addEventListener('input', filter)
  find.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { find.value = ''; filter(); return }
    if (event.key !== 'Enter') return
    const first = found.querySelector<HTMLAnchorElement>('.gms-hit')
    first?.click()
  })
  document.addEventListener('keydown', (event) => {
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || (event.target as HTMLElement)?.matches('input, textarea, select, [contenteditable], .xterm *')) return
    event.preventDefault()
    find.focus()
  })

  function light(setting: string): void {
    const row = body.querySelector<HTMLElement>(`[data-setting="${CSS.escape(setting)}"]`)
    if (!row) return
    row.scrollIntoView({ block: 'center' })
    row.classList.add('is-lit')
    setTimeout(() => row.classList.remove('is-lit'), 1800)
  }

  function open(key: SectionKey, setting?: string): void {
    leave.abort()
    leave = new AbortController()
    pending = setting
    statuses = new Map()
    history.replaceState(history.state, '', address(key, setting))
    document.title = `Galley — Settings · ${SECTIONS[key].name}`
    for (const [section, link] of links) {
      if (section === key) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    }
    title.textContent = SECTIONS[key].name
    what.textContent = SECTIONS[key].what
    body.replaceChildren()
    const signal = leave.signal
    const ctx: SectionContext = {
      body, signal,
      group(label) {
        const node = element('section', 'gms-group')
        node.append(element('h2', '', label))
        body.append(node)
        return node
      },
      row(parent, rowKey, label, gloss, wide = false): RowParts {
        const node = element('div', `gms-row${wide ? ' is-wide' : ''}`)
        node.dataset.setting = rowKey
        const description = element('div', 'gms-label')
        description.append(element('h3', '', label), element('p', '', gloss))
        const control = element('div', 'gms-control')
        // A status outlives a redraw of its row, so what a save said stays on screen.
        let status = statuses.get(rowKey)
        if (!status) {
          status = element('div', 'gms-status')
          status.setAttribute('role', 'status')
          statuses.set(rowKey, status)
        }
        node.append(description, control, status)
        parent.append(node)
        return { node, control, status }
      },
      notice(rowKey, message, tone = '') {
        const status = statuses.get(rowKey) ?? element('div')
        status.className = `gms-status ${tone}`
        status.textContent = message
        return status
      },
      index(rows) {
        if (signal.aborted) return
        known.set(key, rows)
        filter()
      },
      filter: drawn,
    }
    SECTIONS[key].mount(ctx)
    drawn()
  }

  open(first, new URLSearchParams(location.search).get('setting') ?? undefined)
}

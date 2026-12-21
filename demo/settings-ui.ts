// What every Settings section is built from (settings.ts lays them out): a
// section is rows in groups, and a row is a label, what it does, a control
// and a status line saying what became of the last change.

export const SECTION_KEYS = ['accounts', 'models', 'papers', 'install'] as const
export type SectionKey = (typeof SECTION_KEYS)[number]

/** A row as Find knows it, before or after its section has drawn it. */
export interface Findable { key: string; label: string; text: string }

export interface RowParts { node: HTMLElement; control: HTMLElement; status: HTMLElement }

export interface SectionContext {
  readonly body: HTMLElement
  /** Aborted when the section is left. */
  readonly signal: AbortSignal
  group(label: string): HTMLElement
  row(parent: HTMLElement, key: string, label: string, gloss: string, wide?: boolean): RowParts
  notice(key: string, message: string, tone?: '' | 'is-error' | 'is-saved'): HTMLElement
  /** The rows the section has now, for Find in the other sections. */
  index(rows: Findable[]): void
  /** Hides the rows Find does not match, once the section has drawn them again. */
  filter(): void
}

export interface Section {
  key: SectionKey
  name: string
  what: string
  /** What Find knows of the section before it is opened. */
  rows: Findable[]
  mount(ctx: SectionContext): void
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

export function button(label: string, run: (button: HTMLButtonElement) => void, className = 'gms-ghost'): HTMLButtonElement {
  const node = element('button', className, label)
  node.type = 'button'
  node.addEventListener('click', () => run(node))
  return node
}

export async function request<T>(url: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<{ response: Response; data: T & { error?: string } }> {
  const response = await fetch(url, {
    method, cache: 'no-store', signal,
    ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  let data: T & { error?: string }
  try { data = JSON.parse(text) } catch { data = { error: text.trim() || `${response.status} ${response.statusText}` } as T & { error?: string } }
  return { response, data }
}

/** Choices side by side, the one in use pressed. */
export function segmented<T>(label: string, options: readonly (readonly [string, T])[], current: T, pick: (value: T) => void, id = ''): HTMLElement {
  const choices = element('div', 'gms-seg')
  choices.setAttribute('role', 'group')
  choices.setAttribute('aria-label', label)
  for (const [text, value] of options) {
    const option = button(text, () => { if (value !== current) pick(value) }, '')
    if (id) option.id = `${id}-${String(value)}`
    option.setAttribute('aria-pressed', String(value === current))
    choices.append(option)
  }
  return choices
}

/** On or off. */
export function toggle(label: string, on: boolean, flip: (on: boolean) => void): HTMLButtonElement {
  const control = button(on ? 'On' : 'Off', () => flip(!on), 'gms-switch')
  control.setAttribute('role', 'switch')
  control.setAttribute('aria-checked', String(on))
  control.setAttribute('aria-label', label)
  return control
}

export const savedAt = (): string => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

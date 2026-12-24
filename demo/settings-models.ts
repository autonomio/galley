// Settings → Models: the three models, where each one runs, and the catalog
// they come from. A change is saved as it is made, against the revision this
// page read, so a change made in another tab is never overwritten unseen.
import type { ModelCatalog, Place, Places, Provider, Slot } from '../src/engine/model-catalog.js'
import { button, element, request, segmented, type Section, type SectionContext } from './settings-ui.js'

type Change = { slots: ModelCatalog['slots'] } | { place: Place; slot: Places[Place] }
interface Settings extends ModelCatalog {
  revision: string
  canary: string
  roles: { key: Place; label: string; description: string }[]
  providers: { provider: Provider; name: string }[]
}
type Reply = Settings & { current?: Settings; identity?: string }

const URL_PATH = '/api/galley-models'
const SLOTS = { primary: 'Primary', secondary: 'Secondary', tertiary: 'Tertiary' } as const
const slots = Object.keys(SLOTS) as Slot[]

export const MODELS: Section = {
  key: 'models',
  name: 'Models',
  what: 'The three models, where each one runs, and the catalog they come from.',
  rows: [
    { key: 'slots', label: 'Models', text: 'primary secondary tertiary model test' },
    { key: 'canary', label: 'Literature review (targeted)', text: 'Canary research audit model' },
    { key: 'catalog', label: 'Model catalog', text: 'check now providers catalog' },
  ],
  mount,
}

function mount(ctx: SectionContext): void {
  const { body, notice } = ctx
  let known: Settings
  const expiry = new Map<string, ReturnType<typeof setTimeout>>()
  let busy = false
  let checking = false

  const say = (key: string, message: string, tone: '' | 'is-error' | 'is-saved' = '') => {
    clearTimeout(expiry.get(key))
    return notice(key, message, tone)
  }

  async function save(key: string, change: Change, before?: Change): Promise<void> {
    if (busy) return
    busy = true
    const focus = (document.activeElement as HTMLElement)?.id
    const controls = [...body.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('.gms-seg button, .gms-select select')]
    controls.forEach((control) => { control.disabled = true })
    say(key, 'Saving…')
    try {
      const { response, data } = await request<Reply>(URL_PATH, 'PUT', { revision: known.revision, ...change }, ctx.signal)
      if (response.status === 409 && data.current) {
        const status = say(key, data.error ?? 'The settings changed.', 'is-error')
        known = data.current
        status.append(
          button('Save mine', () => {
            void save(key, change, 'slots' in change ? { slots: known.slots } : { place: change.place, slot: known.places[change.place] })
          }, 'gms-link'),
          button('Use theirs', () => { say(key, 'Read the current settings.'); render(focus) }, 'gms-link'),
        )
        render(focus)
        return
      }
      if (!response.ok) throw new Error(data.error ?? 'The setting could not be saved.')
      known = data
      render(focus)
      const status = say(key, 'Saved · from the next paper', 'is-saved')
      if (before) {
        const undo = button('Undo', () => void save(key, before), 'gms-link')
        status.append(undo)
        expiry.set(key, setTimeout(() => undo.remove(), 8000))
      }
    } catch (error) {
      if (ctx.signal.aborted) return
      say(key, (error as Error).message, 'is-error')
      render(focus)
    } finally {
      busy = false
      controls.forEach((control) => { control.disabled = false })
    }
  }

  async function refresh(control: HTMLButtonElement): Promise<void> {
    if (checking) return
    checking = true
    control.disabled = true
    say('catalog', 'Checking model catalogs…')
    try {
      const { response, data } = await request<Reply>(`${URL_PATH}/refresh`, 'POST', {}, ctx.signal)
      if (!response.ok) throw new Error(data.error ?? 'The catalog could not be checked.')
      const added = data.models.filter((model) => !known.models.some((entry) => entry.identity === model.identity)).length
      // A save completing while this request was in flight may be newer than the report.
      const latest = await request<Reply>(URL_PATH, 'GET', undefined, ctx.signal)
      if (!latest.response.ok) throw new Error(latest.data.error ?? 'The catalog could not be read.')
      known = latest.data
      say('catalog', added ? `Checked · ${added} new model${added === 1 ? '' : 's'}` : 'Checked')
      render(control.id)
    } catch (error) {
      if (!ctx.signal.aborted) say('catalog', (error as Error).message, 'is-error')
    } finally {
      checking = false
      const check = body.querySelector<HTMLButtonElement>('#gms-check')
      if (check) check.disabled = false
    }
  }

  function render(focus?: string): void {
    body.replaceChildren()
    const top = ctx.row(ctx.group('The three models'), 'slots', 'Models', 'Chosen once. Changing a slot changes every role that uses it.', true)
    const grid = element('div', 'gms-grid')
    for (const slot of slots) {
      const field = element('div', 'gms-slot')
      const label = element('label', 'gms-micro', SLOTS[slot])
      label.htmlFor = `gms-${slot}`
      const wrap = element('span', 'gms-select')
      const select = element('select')
      select.id = label.htmlFor
      select.setAttribute('aria-label', `${SLOTS[slot]} model`)
      for (const model of known.models) select.add(new Option(model.identity, model.identity))
      select.value = known.slots[slot]
      wrap.append(select)
      select.addEventListener('change', () => {
        const chosen = select.value
        select.value = known.slots[slot]
        void save('slots', { slots: { ...known.slots, [slot]: chosen } }, { slots: known.slots })
      })
      field.append(label, wrap, button(`Test ${SLOTS[slot].toLowerCase()} model`, async (control) => {
        const identity = known.slots[slot]
        control.disabled = true
        say('slots', `Testing ${identity}…`)
        try {
          const { response, data } = await request<Reply>(`${URL_PATH}/test`, 'POST', { identity }, ctx.signal)
          if (!response.ok || data.identity !== identity) throw new Error(data.error ?? 'The provider did not confirm the selected model.')
          say('slots', `${identity} answered`, 'is-saved')
        } catch (error) { if (!ctx.signal.aborted) say('slots', (error as Error).message, 'is-error') }
        finally { control.disabled = false }
      }, 'gms-link'))
      grid.append(field)
    }
    top.control.append(grid)

    const roles = ctx.group('Where each one runs')
    for (const role of known.roles) {
      const { control } = ctx.row(roles, role.key, role.label, role.description)
      const current = known.places[role.key]
      const available = role.key === 'adjudicator' ? [...slots, 'independent'] as const : slots
      const choices = segmented(role.label, available.map((slot) => [slot === 'independent' ? 'Independent' : SLOTS[slot], slot] as const), current as Places[Place],
        (slot) => void save(role.key, { place: role.key, slot }, { place: role.key, slot: current }), `gms-${role.key}`)
      control.append(choices, element('span', 'gms-note', current === 'independent' ? 'Third model from the three slots' : known.slots[current]))
    }

    const canary = ctx.row(ctx.group('Set by Canary'), 'canary', 'Literature review (targeted)', 'Canary uses the same model for its research and audit sessions.')
    canary.control.append(element('span', 'gms-note', known.canary))

    const catalog = ctx.group('Catalog')
    const catalogRow = ctx.row(catalog, 'catalog', 'Model catalog', 'Every model choice comes from this list. Check now reads the catalogs of the provider CLIs on the machine galley runs on; a CLI that is not signed in lists none (Settings → Accounts).')
    const line = element('div', 'gms-line')
    const checked = known.checked ? `checked ${new Date(known.checked.at).toLocaleString()}` : 'not checked yet'
    const check = button('Check now', (control) => void refresh(control))
    check.id = 'gms-check'
    check.disabled = checking
    line.append(element('span', 'gms-note', `${known.models.length} models · ${checked}`), check)
    catalogRow.control.append(line)
    if (known.checked) {
      for (const { provider, name } of known.providers) catalogRow.control.append(element('span', 'gms-note', `${name}: ${known.checked.providers[provider]}`))
    }

    ctx.index([
      ...MODELS.rows,
      ...known.roles.map((role) => ({ key: role.key, label: role.label, text: `${role.description} role seat` })),
    ])
    ctx.filter()
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true })
  }

  async function open(): Promise<void> {
    body.replaceChildren(element('p', 'gms-note', 'Loading…'))
    try {
      const { response, data } = await request<Reply>(URL_PATH, 'GET', undefined, ctx.signal)
      if (!response.ok) throw new Error(data.error ?? 'The model catalog could not be read.')
      known = data
      render()
    } catch (error) {
      if (ctx.signal.aborted) return
      body.replaceChildren(element('p', 'gms-status is-error', (error as Error).message), button('Retry', () => void open()))
    }
  }
  void open()
}

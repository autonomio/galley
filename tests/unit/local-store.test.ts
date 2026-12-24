// The local store, as browser tabs share it: one localStorage key for all.
import { describe, expect, it } from 'vitest'
import { ConflictError } from '../../src/core/errors.js'
import { createLocalStore } from '../../src/stores/memory.js'

function storage(refuse = () => false) {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuse()) throw new Error('quota exceeded')
      items.set(key, value)
    },
  }
}

describe('local store', () => {
  it('works from what another tab stored, not from its own old copy', async () => {
    const shared = storage()
    const { slug } = await createLocalStore({ storage: shared }).create()
    const one = createLocalStore({ storage: shared })
    const two = createLocalStore({ storage: shared })
    const base = (await one.read(slug)).version
    await one.write(slug, 'from tab one', { clientId: 'one', revision: 1, baseVersion: base })
    await expect(two.write(slug, 'from tab two', { clientId: 'two', revision: 1, baseVersion: base }))
      .rejects.toBeInstanceOf(ConflictError)
    await two.create()
    expect((await createLocalStore({ storage: shared }).read(slug)).content).toBe('from tab one')
  })

  it('keeps nothing of a write storage refused, so its retry is written', async () => {
    let full = false
    const shared = storage(() => full)
    const store = createLocalStore({ storage: shared })
    const { slug } = await store.create()
    const base = (await store.read(slug)).version
    full = true
    await expect(store.write(slug, 'kept', { clientId: 'a', revision: 1, baseVersion: base })).rejects.toThrow('quota exceeded')
    full = false
    expect((await store.write(slug, 'kept', { clientId: 'a', revision: 1, baseVersion: base })).stale).toBeUndefined()
    expect((await createLocalStore({ storage: shared }).read(slug)).content).toBe('kept')
  })
})

// Motion for text that arrives: an editor made again on the same element
// leaves nothing of the one before it listening there.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMotion } from '../../src/editor/motion.js'

afterEach(() => { vi.unstubAllGlobals() })

describe('createMotion', () => {
  it('stops listening to its root when it is destroyed', () => {
    vi.stubGlobal('window', globalThis)
    const listening = new Set<unknown>()
    const root = {
      addEventListener: (_type: string, handler: unknown) => { listening.add(handler) },
      removeEventListener: (_type: string, handler: unknown) => { listening.delete(handler) },
    } as unknown as HTMLElement
    const ghosts = { replaceChildren() {} } as unknown as HTMLElement
    const motion = createMotion({ root, scroller: root, page: root, doc: root, ghosts, follow: () => [] })
    expect(listening.size).toBe(1)
    motion.destroy()
    expect(listening.size).toBe(0)
  })
})

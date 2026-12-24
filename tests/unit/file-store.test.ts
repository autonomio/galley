// The file store's own rules, beyond the contract every store keeps.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createFileStore } from '../../src/server/file-store.js'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))) })

describe('file store', () => {
  it('lets only one of two stores on one folder write from the same base', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'galley-file-store-'))
    dirs.push(dir)
    const one = createFileStore({ dir })
    const two = createFileStore({ dir })
    const { slug } = await one.create()
    const base = (await one.read(slug)).version
    const writes = await Promise.allSettled([
      one.write(slug, 'from one', { clientId: 'a', revision: 1, baseVersion: base }),
      two.write(slug, 'from two', { clientId: 'b', revision: 1, baseVersion: base }),
    ])
    expect(writes.map((w) => w.status).sort()).toEqual(['fulfilled', 'rejected'])
  })
})

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { tmpdir } from 'os'
import { join } from 'path'
import { promises as fs } from 'fs'
import { ProjectRegistry } from './projects.js'

describe('ProjectRegistry', () => {
  let registry: ProjectRegistry
  let tmpDb: string

  beforeEach(async () => {
    tmpDb = join(tmpdir(), `projects-test-${Date.now()}.json`)
    registry = new ProjectRegistry(tmpDb)
  })

  afterEach(async () => {
    await fs.rm(tmpDb, { force: true })
  })

  it('addProject stores a project and getAll returns it', () => {
    registry.addProject({ name: 'my-app', path: '/Users/josh/my-app' })
    const all = registry.getAll()
    expect(all).toHaveLength(1)
    expect(all[0].name).toBe('my-app')
  })

  it('getCurrent returns null initially', () => {
    expect(registry.getCurrent()).toBeNull()
  })

  it('setCurrent sets the active project', () => {
    registry.addProject({ name: 'my-app', path: '/Users/josh/my-app' })
    registry.setCurrent('my-app')
    expect(registry.getCurrent()?.name).toBe('my-app')
  })

  it('addProject throws if name already exists', () => {
    registry.addProject({ name: 'dup', path: '/a' })
    expect(() => registry.addProject({ name: 'dup', path: '/b' })).toThrow()
  })
})

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import { DB_PATH } from '@ai-worker/shared'

export interface ProjectEntry {
  name: string
  path: string
  addedAt: number
}

interface ProjectStore {
  current: string | null
  projects: ProjectEntry[]
}

export class ProjectRegistry {
  private dbPath: string

  constructor(dbPath?: string) {
    this.dbPath = dbPath ?? `${DB_PATH}/projects.json`
  }

  private load(): ProjectStore {
    if (!existsSync(this.dbPath)) {
      return { current: null, projects: [] }
    }
    return JSON.parse(readFileSync(this.dbPath, 'utf-8')) as ProjectStore
  }

  private save(store: ProjectStore): void {
    mkdirSync(dirname(this.dbPath), { recursive: true })
    writeFileSync(this.dbPath, JSON.stringify(store, null, 2), 'utf-8')
  }

  addProject(entry: { name: string; path: string }): ProjectEntry {
    const store = this.load()
    if (store.projects.find((p) => p.name === entry.name)) {
      throw new Error(`Project "${entry.name}" already exists.`)
    }
    const project: ProjectEntry = { ...entry, addedAt: Date.now() }
    store.projects.push(project)
    if (store.projects.length === 1) store.current = entry.name
    this.save(store)
    return project
  }

  getAll(): ProjectEntry[] {
    return this.load().projects
  }

  getCurrent(): ProjectEntry | null {
    const store = this.load()
    if (!store.current) return null
    return store.projects.find((p) => p.name === store.current) ?? null
  }

  setCurrent(name: string): void {
    const store = this.load()
    if (!store.projects.find((p) => p.name === name)) {
      throw new Error(`Project "${name}" not found.`)
    }
    store.current = name
    this.save(store)
  }

  removeProject(name: string): void {
    const store = this.load()
    store.projects = store.projects.filter((p) => p.name !== name)
    if (store.current === name) store.current = store.projects[0]?.name ?? null
    this.save(store)
  }
}

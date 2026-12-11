import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { handleFsRead, handleFsWrite } from './filesystem.js'

describe('filesystem tools', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(join(tmpdir(), 'ai-worker-test-'))
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true })
  })

  it('fs_write creates a file and fs_read reads it back', async () => {
    const path = join(tmpDir, 'hello.txt')
    await handleFsWrite({ path, content: 'hello world' })
    const result = await handleFsRead({ path })
    expect(result).toBe('hello world')
  })

  it('fs_read throws if file does not exist', async () => {
    await expect(
      handleFsRead({ path: join(tmpDir, 'missing.txt') })
    ).rejects.toThrow()
  })
})

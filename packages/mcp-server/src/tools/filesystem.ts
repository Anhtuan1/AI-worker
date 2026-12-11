import { promises as fs } from 'fs'
import { dirname } from 'path'

export async function handleFsRead({ path }: { path: string }): Promise<string> {
  return fs.readFile(path, 'utf-8')
}

export async function handleFsWrite({
  path,
  content,
}: {
  path: string
  content: string
}): Promise<void> {
  await fs.mkdir(dirname(path), { recursive: true })
  await fs.writeFile(path, content, 'utf-8')
}

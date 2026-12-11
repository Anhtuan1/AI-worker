import { requestJson, requireEnv, type FetchLike } from './http.js'

export interface FigmaFileSummary {
  key: string
  name: string
  lastModified: string
  version: string
  pages: Array<{ id: string; name: string; frames: Array<{ id: string; name: string; type: string }> }>
}

/** Figma REST client — read only (the API has no write for file content). */
export class FigmaClient {
  constructor(
    private readonly token: string,
    private readonly fetchFn: FetchLike = fetch
  ) {}

  static fromEnv(fetchFn?: FetchLike): FigmaClient {
    const [token] = requireEnv('figma', 'FIGMA_API_TOKEN')
    return new FigmaClient(token, fetchFn)
  }

  /** Accepts a file key or a figma.com/file|design URL. Returns pages and their top-level frames. */
  async readFile(fileKeyOrUrl: string): Promise<FigmaFileSummary> {
    const key = parseFigmaKey(fileKeyOrUrl)
    const f = await requestJson<{
      name: string
      lastModified: string
      version: string
      document: { children: Array<{ id: string; name: string; children?: Array<{ id: string; name: string; type: string }> }> }
    }>('figma', this.fetchFn, `https://api.figma.com/v1/files/${key}?depth=2`, {
      headers: { 'X-Figma-Token': this.token },
    })
    return {
      key,
      name: f!.name,
      lastModified: f!.lastModified,
      version: f!.version,
      pages: f!.document.children.map((p) => ({
        id: p.id,
        name: p.name,
        frames: (p.children ?? []).map((c) => ({ id: c.id, name: c.name, type: c.type })),
      })),
    }
  }
}

export function parseFigmaKey(input: string): string {
  const m = input.match(/figma\.com\/(?:file|design|proto)\/([A-Za-z0-9]+)/)
  return m ? m[1] : input.trim()
}

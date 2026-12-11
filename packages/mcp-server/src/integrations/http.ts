/** Minimal JSON-over-HTTP helper shared by the integration clients. */

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export class IntegrationError extends Error {
  constructor(
    public readonly service: string,
    public readonly status: number,
    message: string
  ) {
    super(`[${service}] ${status}: ${message}`)
    this.name = 'IntegrationError'
  }
}

export interface RequestOptions {
  method?: string
  headers?: Record<string, string>
  body?: unknown
  /** Treat this status as "not found" and return null instead of throwing */
  allow404?: boolean
}

export async function requestJson<T>(
  service: string,
  fetchFn: FetchLike,
  url: string,
  opts: RequestOptions = {}
): Promise<T | null> {
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers }
  let body: string | undefined
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  const res = await fetchFn(url, { method: opts.method ?? 'GET', headers, body })
  if (opts.allow404 && res.status === 404) return null
  const text = await res.text()
  if (!res.ok) {
    let msg = text.slice(0, 300)
    try {
      const j = JSON.parse(text) as { message?: string; errorMessages?: string[]; err?: string; error?: string }
      msg = j.message ?? j.errorMessages?.join('; ') ?? j.err ?? j.error ?? msg
    } catch { /* not JSON */ }
    throw new IntegrationError(service, res.status, msg)
  }
  return (text ? JSON.parse(text) : {}) as T
}

export function requireEnv(service: string, ...names: string[]): string[] {
  const missing = names.filter((n) => !process.env[n])
  if (missing.length) {
    throw new IntegrationError(service, 0, `${missing.join(', ')} not set in environment`)
  }
  return names.map((n) => process.env[n] as string)
}

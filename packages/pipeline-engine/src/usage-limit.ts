/** The model refused because its usage or rate limit is spent. Retrying at once only keeps the run hanging. */
const USAGE_LIMIT = /hit your .*limit|usage limit|rate.?limit|quota|\bHTTP 429\b|too many requests/i

export function isUsageLimit(msg: string): boolean {
  return USAGE_LIMIT.test(msg)
}

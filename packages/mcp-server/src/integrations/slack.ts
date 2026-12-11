import { requestJson, requireEnv, IntegrationError, type FetchLike } from './http.js'

/** Slack Web API client — chat.postMessage only. */
export class SlackClient {
  constructor(
    private readonly token: string,
    private readonly fetchFn: FetchLike = fetch
  ) {}

  static fromEnv(fetchFn?: FetchLike): SlackClient {
    const [token] = requireEnv('slack', 'SLACK_BOT_TOKEN')
    return new SlackClient(token, fetchFn)
  }

  async send(params: { channel: string; text: string; threadTs?: string }): Promise<{ channel: string; ts: string }> {
    const res = await requestJson<{ ok: boolean; error?: string; channel: string; ts: string }>(
      'slack', this.fetchFn, 'https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}` },
        body: { channel: params.channel, text: params.text, thread_ts: params.threadTs },
      }
    )
    // Slack answers 200 with ok:false on errors
    if (!res!.ok) throw new IntegrationError('slack', 200, res!.error ?? 'unknown error')
    return { channel: res!.channel, ts: res!.ts }
  }
}

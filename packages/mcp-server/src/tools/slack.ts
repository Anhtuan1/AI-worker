import { SlackClient } from '../integrations/slack.js'

export async function handleSlackSend(params: { channel: string; text: string; threadTs?: string }): Promise<{ channel: string; ts: string }> {
  return SlackClient.fromEnv().send(params)
}

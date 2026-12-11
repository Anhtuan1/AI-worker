// dashboard/src/agent-style.ts — colours/emoji for core agents, falling back to what the server sent (trade agents)
import type { AgentStateEntry } from '../../packages/shared/src/types.js'

const COLORS: Record<string, string> = {
  pm: '#00ff88', po: '#a855f7', planner: '#00ccff', coder: '#0088ff', reviewer: '#ff6600', reporter: '#a855f7',
}
const EMOJIS: Record<string, string> = {
  pm: '📋', po: '🎯', planner: '🧠', coder: '⚡', reviewer: '🔍', reporter: '📝',
}

const safeColor = (c?: string) => (c && /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : undefined)

export const colorOf = (id: string, a?: AgentStateEntry) => safeColor(a?.color) ?? COLORS[id] ?? '#8b9cff'
export const emojiOf = (id: string, a?: AgentStateEntry) => a?.emoji ?? EMOJIS[id] ?? '🤖'
export const nameOf = (id: string, a?: AgentStateEntry) => a?.name ?? id.charAt(0).toUpperCase() + id.slice(1)

// Flow diagram of a workflow: agents in run order, which results each agent reads (blue arcs above),
// and where a reviewer sends rejected work back (red dashed arcs below).
import { esc, type WorkflowAgent } from './api.js'

const W = 132, H = 58, GAP = 46, TOP = 74, PAD = 16

/** Who revises when reviewer at index i rejects: its sendBackTo, else the nearest earlier non-reviewer. */
export function revisorOf(agents: WorkflowAgent[], pipeline: string[], i: number): string | undefined {
  const a = agents.find((x) => x.id === pipeline[i])
  const earlier = pipeline.slice(0, i)
  if (a?.sendBackTo && earlier.includes(a.sendBackTo)) return a.sendBackTo
  return [...earlier].reverse().find((id) => !agents.find((x) => x.id === id)?.receivesChecks)
}

export function flowDiagram(agents: WorkflowAgent[], pipeline: string[], highlight?: string | null): string {
  const n = pipeline.length
  if (!n) return ''
  const x = (i: number) => PAD + i * (W + GAP)
  const cx = (i: number) => x(i) + W / 2
  const width = x(n - 1) + W + PAD
  const height = TOP + H + 74
  const parts: string[] = []
  // Run order
  for (let i = 0; i < n - 1; i++) {
    parts.push(`<line x1="${x(i) + W}" y1="${TOP + H / 2}" x2="${x(i + 1) - 4}" y2="${TOP + H / 2}" class="fd-next" marker-end="url(#fd-arrow)"/>`)
  }
  pipeline.forEach((id, i) => {
    const a = agents.find((y) => y.id === id)
    if (!a) return
    // Reads from (only explicit connections that skip the agent right before are drawn as arcs)
    for (const f of a.from ?? []) {
      const j = pipeline.indexOf(f)
      if (j < 0 || j >= i) continue
      const lift = 22 + (i - j) * 10
      parts.push(`<path d="M ${cx(j)} ${TOP} C ${cx(j)} ${TOP - lift}, ${cx(i)} ${TOP - lift}, ${cx(i)} ${TOP - 3}" class="fd-from ${highlight && (highlight === id || highlight === f) ? 'hl' : ''}" marker-end="url(#fd-arrow-from)"><title>${esc(a.name)} reads results of ${esc(agents.find((y) => y.id === f)?.name ?? f)}</title></path>`)
    }
    // Sent back on rejection
    if (a.receivesChecks) {
      const to = revisorOf(agents, pipeline, i)
      const j = to ? pipeline.indexOf(to) : -1
      if (j >= 0) {
        const drop = 26 + (i - j) * 8
        const y0 = TOP + H
        parts.push(`<path d="M ${cx(i)} ${y0} C ${cx(i)} ${y0 + drop}, ${cx(j)} ${y0 + drop}, ${cx(j)} ${y0 + 3}" class="fd-back ${a.sendBackTo ? '' : 'auto'}" marker-end="url(#fd-arrow-back)"><title>${esc(a.name)} rejected → ${esc(agents.find((y) => y.id === to)?.name ?? to!)} fixes${a.sendBackTo ? '' : ' (default)'}</title></path>`)
        parts.push(`<text x="${(cx(i) + cx(j)) / 2}" y="${y0 + drop * 0.75 + 12}" class="fd-label back">rejected → fix</text>`)
      }
    }
  })
  // Nodes on top
  pipeline.forEach((id, i) => {
    const a = agents.find((y) => y.id === id)
    if (!a) return
    const reads = a.from?.length ? `reads: ${a.from.map((f) => agents.find((y) => y.id === f)?.name ?? f).join(', ')}` : i ? 'reads: all earlier steps' : 'reads: the request'
    parts.push(`<g class="fd-node ${a.receivesChecks ? 'rev' : ''} ${highlight === id ? 'hl' : ''}" data-node="${esc(id)}">
      <rect x="${x(i)}" y="${TOP}" width="${W}" height="${H}" rx="10"/>
      <text x="${x(i) + 10}" y="${TOP + 22}" class="fd-name">${esc(clip(`${a.emoji} ${a.name}`, 17))}</text>
      <text x="${x(i) + 10}" y="${TOP + 41}" class="fd-sub">${esc(clip(reads, 22))}</text>
      <title>${esc(`${i + 1}. ${a.name}${a.receivesChecks ? ' (reviewer)' : ''}\n${a.role}\n${reads}`)}</title>
    </g>`)
  })
  return `<div class="fd-wrap"><svg class="fd" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <marker id="fd-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" class="fd-m-next"/></marker>
      <marker id="fd-arrow-from" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" class="fd-m-from"/></marker>
      <marker id="fd-arrow-back" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" class="fd-m-back"/></marker>
    </defs>${parts.join('')}</svg>
    <div class="fd-legend"><span class="l-next">→ run order</span><span class="l-from">⌒ reads results of</span><span class="l-back">⌣ sent back to fix when rejected</span></div></div>`
}

const clip = (s: string, n: number) => ([...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s)

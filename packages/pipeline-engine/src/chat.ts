const MAX_CHAT = 1600

/** A reply short enough for the live conversation. File bodies stay out. Verdicts stay in. */
export function chatText(output: string, max = MAX_CHAT): string {
  let s = output.replace(/<!--\s*shell\s*-->[^\n]*/g, '')
  s = s.replace(/^(`{3,})\s*file:([^\s`]+)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, (_, _fence, path) => `Delivered \`${path}\`.`)
  s = s.replace(/^(`{3,})\s*run[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm, (_, _fence, body) => {
    const cmds = String(body).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 6)
    return cmds.map((c) => `$ ${c}`).join('\n')
  })
  s = s.replace(/^(`{3,})\s*text[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm, (_, _fence, body) => condense(String(body)))
  s = s.replace(/\n{3,}/g, '\n\n').trim()
  if (s.length <= max) return s
  const tail = s.slice(s.length - (max - 320)).trim()
  return `${s.slice(0, 280).trim()}\n…\n${tail}`
}

function condense(body: string): string {
  const lines = body.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim())
  const keep = lines.filter((l) => /RESULT:|VERDICT:|\b(?:PASS|FAIL)\b|exit |error|Error|refused/.test(l))
  return (keep.length ? keep : lines.slice(-8)).slice(-12).join('\n')
}

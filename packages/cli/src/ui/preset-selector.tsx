import React, { useState } from 'react'
import { Box, Text, useInput } from 'ink'
import type { PresetName } from '@ai-worker/shared'

const PRESETS: Array<{ name: PresetName; label: string; agents: string }> = [
  { name: 'dev', label: 'Development', agents: 'PM + Planner + Coder + Reviewer' },
  { name: 'report', label: 'Report', agents: 'PM + PO + Planner + Reporter' },
  { name: 'video', label: 'Video Script', agents: 'PM + Planner + Coder + Reviewer' },
  { name: 'full', label: 'Full Pipeline', agents: 'All 6 agents' },
]

interface Props {
  onSelect: (preset: PresetName) => void
}

export function PresetSelector({ onSelect }: Props) {
  const [selected, setSelected] = useState(0)

  useInput((_, key) => {
    if (key.upArrow) setSelected((s) => Math.max(0, s - 1))
    if (key.downArrow) setSelected((s) => Math.min(PRESETS.length - 1, s + 1))
    if (key.return) onSelect(PRESETS[selected].name)
  })

  return (
    <Box flexDirection="column" padding={1}>
      <Text bold color="green">⚡ Select pipeline preset:</Text>
      {PRESETS.map((p, i) => (
        <Box key={p.name} marginTop={1}>
          <Text color={i === selected ? 'cyan' : 'gray'}>
            {i === selected ? '▶ ' : '  '}
            <Text bold={i === selected}>{p.label}</Text>
            {'  '}
            <Text dimColor>{p.agents}</Text>
          </Text>
        </Box>
      ))}
      <Box marginTop={1}>
        <Text dimColor>↑↓ navigate · Enter select</Text>
      </Box>
    </Box>
  )
}

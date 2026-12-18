import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { getTradePack } from '@ai-worker/agent-runtime'
import { writeCompany, readCompany, readAgentOverrides, withTradeSkills } from './company.js'

describe('writeCompany', () => {
  let dir: string
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('writes company.json, one editable file per agent, and merges business rules once', () => {
    dir = mkdtempSync(join(tmpdir(), 'company-'))
    const packs = [getTradePack('software'), getTradePack('finance')]
    const models = { reasoning: 'claude-sonnet-4-6', fast: 'claude-haiku-4-5' }
    const first = writeCompany(dir, packs, 'finance', models)

    expect(readCompany(dir)).toMatchObject({ trades: ['software', 'finance'], defaultTrade: 'finance', models })
    expect(first.created).toHaveLength(9)
    expect(readdirSync(join(dir, 'agents'))).toContain('cfo-memo.json')
    const cfo = JSON.parse(readFileSync(join(dir, 'agents', 'cfo-memo.json'), 'utf8'))
    expect(cfo).toMatchObject({ id: 'cfo-memo', model: 'claude-sonnet-4-6', trade: 'finance' })
    expect(cfo.instructions).toBeUndefined()

    // A user edit survives a second init
    writeFileSync(join(dir, 'agents', 'coder.json'), JSON.stringify({ id: 'coder', model: 'gpt-4o' }))
    const second = writeCompany(dir, packs, 'software', models)
    expect(second.kept).toContain('coder')
    expect(readAgentOverrides(dir).coder).toEqual({ id: 'coder', model: 'gpt-4o' })

    const rules = JSON.parse(readFileSync(join(dir, 'rules', 'business.json'), 'utf8')).rules
    expect(rules.map((r: any) => r.id)).toEqual(['software.require-tests', 'software.no-secrets', 'software.ui-checked', 'finance.inputs-only', 'finance.not-advice'])
  })

  it('adds the software pack skills and keeps a skill the agent already has', () => {
    dir = mkdtempSync(join(tmpdir(), 'company-'))
    mkdirSync(join(dir, 'agents'), { recursive: true })
    writeFileSync(join(dir, 'agents', 'coder.json'), JSON.stringify({ id: 'coder', skills: ['web-security'] }))
    const pack = getTradePack('software')
    const merged = withTradeSkills(pack, readAgentOverrides(dir, ['coder', 'reviewer', 'tester']), dir)
    expect(merged.coder.skills).toEqual(['web-security', 'test-first', 'minimal-diff'])
    expect(merged.coder.skillsText).toMatch(/Web security/)
    expect(merged.coder.skillsText).toMatch(/Test first/)
    expect(merged.reviewer.skills).toEqual(['review-checklist'])
    expect(merged.tester.skills).toEqual(['ui-evidence'])
    expect(merged.tester.skillsText).toMatch(/screen, page, or browser scenario/)
    expect(JSON.parse(readFileSync(join(dir, 'agents', 'coder.json'), 'utf8')).skills).toEqual(['web-security'])
    expect(readdirSync(join(dir, 'agents'))).toEqual(['coder.json'])
  })
})

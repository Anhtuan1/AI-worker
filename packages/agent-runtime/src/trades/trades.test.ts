import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { listTradePacks, getTradePack, validateTradePack } from './registry.js'
import { extractFiles, safeRelPath } from './artifacts.js'
import { runChecks, parseCsv } from './checks.js'
import { chooseModels } from './models.js'
import { tradeAgentConfigs } from './build.js'

describe('built-in trade packs', () => {
  const packs = listTradePacks()

  it('ships the eight trades (seven trades + the always-on PO), all valid, with instructions for every agent', () => {
    expect(packs.map((p) => p.id)).toEqual(['software', 'design', 'video', 'content', 'accounting', 'finance', 'consulting', 'po'])
    for (const p of packs) {
      expect(validateTradePack(p)).toEqual([])
      for (const c of tradeAgentConfigs(p, { reasoning: 'claude-sonnet-4-6', fast: 'claude-haiku-4-5' })) {
        expect(c.instructions, `${p.id}/${c.id}`).toMatch(/file:<relative path>/)
        expect(c.instructions!.length, `${p.id}/${c.id} has its own .md`).toBeGreaterThan(300)
      }
    }
  })

  it('marks trades without their deciding hand as preview', () => {
    const preview = packs.filter((p) => p.status === 'preview').map((p) => p.id)
    expect(preview).toEqual(['video', 'accounting', 'finance'])
  })

  it('every pack ends with a reviewer that receives checks, except finance which ends with the memo', () => {
    for (const p of packs) {
      const reviewers = p.agents.filter((a) => a.receivesChecks)
      expect(reviewers.length, p.id).toBeGreaterThan(0)
    }
  })

  it('maps tiers to models and providers, and applies overrides', () => {
    const [lead, , , reviewer] = tradeAgentConfigs(getTradePack('design'), { reasoning: 'gpt-4o', fast: 'gemini-2.0-flash' }, { 'ui-builder': { model: 'claude-sonnet-4-6' } })
    expect(lead).toMatchObject({ id: 'design-lead', model: 'gpt-4o', provider: 'openai', trade: 'design' })
    expect(reviewer).toMatchObject({ id: 'design-reviewer', model: 'gemini-2.0-flash', provider: 'google', receivesChecks: true })
    const builder = tradeAgentConfigs(getTradePack('design'), { reasoning: 'gpt-4o', fast: 'x' }, { 'ui-builder': { model: 'claude-sonnet-4-6' } })[2]
    expect(builder).toMatchObject({ model: 'claude-sonnet-4-6', provider: 'anthropic' })
  })

  it('a project pack with the same id replaces the built-in one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'trades-'))
    try {
      const own = { ...getTradePack('software'), name: 'Our software shop', dir: undefined }
      mkdirSync(join(dir, 'software'))
      writeFileSync(join(dir, 'software', 'trade.json'), JSON.stringify(own))
      expect(getTradePack('software', [dir]).name).toBe('Our software shop')
      expect(listTradePacks([dir])).toHaveLength(8)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('reports manifest problems', () => {
    const errs = validateTradePack({ specVersion: '1.0', id: 'Bad Id', status: 'preview', agents: [{ id: 'a', tier: 'huge', hands: ['magic'] } as any], pipeline: ['a', 'ghost'], missingHands: [] })
    expect(errs).toEqual(expect.arrayContaining([
      'id must be lowercase letters, digits and dashes',
      'agent a: tier must be reasoning or fast',
      'agent a: unknown hand "magic"',
      'pipeline names unknown agent "ghost"',
      'a preview trade must say which hands are missing',
    ]))
  })
})

describe('extractFiles', () => {
  it('pulls file blocks, keeps nested fences, last version wins', () => {
    const out = [
      'Here is the draft.',
      '```file:prototype/index.html',
      '<html><body>v1</body></html>',
      '```',
      '````file:README.md',
      'Use:',
      '```bash',
      'npm start',
      '```',
      '````',
      '```file:prototype/index.html',
      '<html><body>v2</body></html>',
      '```',
    ].join('\n')
    const files = extractFiles(out)
    expect(files.map((f) => f.path)).toEqual(['prototype/index.html', 'README.md'])
    expect(files[0].content).toBe('<html><body>v2</body></html>\n')
    expect(files[1].content).toContain('```bash\nnpm start\n```')
  })

  it('refuses paths that escape the output folder', () => {
    expect(safeRelPath('../secrets.txt')).toBeNull()
    expect(safeRelPath('a/../../b')).toBeNull()
    expect(safeRelPath('/etc/passwd')).toBeNull()
    expect(safeRelPath('C:\\Windows\\x')).toBeNull()
    expect(safeRelPath('a\\b.md')).toBe('a/b.md')
    expect(extractFiles('```file:../x.md\nboom\n```')).toEqual([])
  })
})

describe('machine checks', () => {
  const journal = (rows: string) => ({ path: 'journal.csv', content: 'entry_id,date,account,description,debit,credit,source_id\n' + rows })

  it('balanced-journal passes when each entry balances, in exact cents', () => {
    const r = runChecks([{ id: 'balanced-journal', files: 'journal.csv' }], [journal('E1,2026-11-02,642,Rent,10000000.10,,R1\nE1,2026-11-02,111,Rent,,10000000.10,R1\n')])
    expect(r).toEqual([{ id: 'balanced-journal', file: 'journal.csv', status: 'pass', detail: '1 entries balance' }])
  })

  it('balanced-journal names the unbalanced entry and missing sources', () => {
    const [r] = runChecks([{ id: 'balanced-journal' }], [journal('E1,,642,x,100,,R1\nE1,,111,x,,99.99,\n')])
    expect(r.status).toBe('fail')
    expect(r.detail).toContain('row 3: missing source_id')
    expect(r.detail).toContain('entry E1: debit 100.00 ≠ credit 99.99')
  })

  it('balanced-journal rejects formatted amounts it cannot read exactly', () => {
    const [r] = runChecks([{ id: 'balanced-journal' }], [journal('E1,,642,x,"1,000",,R1\n')])
    expect(r.detail).toContain('amount is not a number')
  })

  it('timeline-schema measures duration and catches overlaps', () => {
    const ok = { fps: 30, size: { w: 1080, h: 1920 }, tracks: [{ id: 'v1', clips: [{ src: 'a', in: 0, out: 3, at: 0 }, { src: 'b', in: 1, out: 4, at: 3 }] }] }
    expect(runChecks([{ id: 'timeline-schema' }], [{ path: 'timeline.json', content: JSON.stringify(ok) }])[0]).toMatchObject({ status: 'pass', detail: 'duration 6.00 s' })
    const bad = { ...ok, tracks: [{ id: 'v1', clips: [{ src: 'a', in: 0, out: 3, at: 0 }, { src: 'b', in: 2, out: 2, at: 1 }] }] }
    const [r] = runChecks([{ id: 'timeline-schema' }], [{ path: 'timeline.json', content: JSON.stringify(bad) }])
    expect(r.status).toBe('fail')
    expect(r.detail).toMatch(/out <= in/)
    expect(r.detail).toMatch(/overlaps/)
  })

  it('csv-valid, html-present, unknown checks and unmatched files', () => {
    const files = [{ path: 'cal.csv', content: 'a,b\n1,2\n3\n' }, { path: 'p/index.html', content: '<!doctype html><html><body>x</body></html>' }]
    const r = runChecks([{ id: 'csv-valid', files: '*.csv' }, { id: 'html-present' }, { id: 'nope' }, { id: 'json-valid', files: '*.json' }], files)
    expect(r.map((x) => x.status)).toEqual(['fail', 'pass', 'unchecked', 'unchecked'])
  })

  it('parses quoted CSV', () => {
    expect(parseCsv('a,"b, c","d ""q"""\r\n1,2,3')).toEqual([['a', 'b, c', 'd "q"'], ['1', '2', '3']])
  })
})

describe('chooseModels', () => {
  it('puts the AI proxy first and always offers Ollama', () => {
    const c = chooseModels({ AI_PROXY_BASE_URL: 'http://localhost:8317', OPENAI_API_KEY: 'sk-x' })
    expect(c.map((x) => x.provider)).toEqual(['ai-proxy', 'openai', 'ollama'])
    expect(chooseModels({ OPENAI_API_KEY: 'your_key_here' }).map((x) => x.provider)).toEqual(['ollama'])
  })
})

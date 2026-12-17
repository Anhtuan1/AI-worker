import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { listWorkflows, createWorkflow, saveWorkflow, removeWorkflow } from './workflows.js'
import { listSkills, parseSkill, skillsText } from './skills.js'

describe('workflows', () => {
  let configDir: string
  beforeEach(() => { configDir = join(mkdtempSync(join(tmpdir(), 'aiw-wf-')), '.ai-worker') })
  afterEach(() => rmSync(join(configDir, '..'), { recursive: true, force: true }))

  it('lists the built-in workflows as templates', () => {
    const w = listWorkflows(configDir)
    expect(w.find((x) => x.id === 'software')).toMatchObject({ source: 'built-in', overridesBuiltIn: false })
    expect(w.find((x) => x.id === 'po')).toBeTruthy()
  })

  it('editing a built-in workflow makes a project copy; the template is unchanged', () => {
    const before = listWorkflows(configDir).find((x) => x.id === 'software')!
    const after = saveWorkflow(configDir, 'software', { maxRevisions: 3, pipeline: [...before.pipeline].reverse() })
    expect(after).toMatchObject({ source: 'project', overridesBuiltIn: true, maxRevisions: 3, pipeline: [...before.pipeline].reverse() })
    expect(existsSync(join(configDir, 'trades', 'software', 'trade.json'))).toBe(true)
    // Removing the copy brings the built-in back (the copy goes to trash)
    removeWorkflow(configDir, 'software')
    expect(listWorkflows(configDir).find((x) => x.id === 'software')).toMatchObject({ source: 'built-in', maxRevisions: before.maxRevisions })
    expect(readdirSync(join(configDir, 'trash')).length).toBe(1)
    expect(() => removeWorkflow(configDir, 'software')).toThrow(/[Bb]uilt-in|you created/)
  })

  it('creates a new workflow from a template and adds an agent with its instructions', () => {
    const w = createWorkflow(configDir, 'software', 'Viết bài SEO')
    expect(w.id).toBe('viet-bai-seo')
    const agents = [...w.agents.map(({ instructions: _i, ...a }) => a), { id: 'editor', name: 'Biên tập', emoji: '✍', role: 'Sửa câu chữ', tier: 'fast' as const, hands: ['text'], instructions: '# Biên tập\nSửa lỗi chính tả.' }]
    const saved = saveWorkflow(configDir, w.id, { agents, pipeline: [...w.pipeline, 'editor'] })
    expect(saved.pipeline.at(-1)).toBe('editor')
    expect(saved.agents.find((a) => a.id === 'editor')).toMatchObject({ name: 'Biên tập', instructions: expect.stringContaining('Sửa lỗi chính tả') })
    // Dropping an agent from the pipeline removes it from the pack
    expect(saveWorkflow(configDir, w.id, { pipeline: saved.pipeline.filter((x) => x !== 'editor') }).agents.some((a) => a.id === 'editor')).toBe(false)
    expect(() => createWorkflow(configDir, 'software', 'Viết bài SEO')).toThrow(/already/)
  })

  it('refuses an invalid workflow', () => {
    expect(() => saveWorkflow(configDir, 'software', { pipeline: ['nobody'] })).toThrow()
  })
})

describe('skills', () => {
  it('ships built-in skills and turns attached ones into instruction text', () => {
    const all = listSkills()
    expect(all.map((s) => s.id)).toEqual(expect.arrayContaining(['seo-technical', 'web-security', 'review-checklist']))
    const text = skillsText(['web-security', 'nope'])!
    expect(text).toMatch(/^## Web security/)
    expect(text).toMatch(/Use when/)
    expect(text).not.toMatch(/parameterised/)
    expect(skillsText([])).toBeUndefined()
  })
  it('parses front matter', () => {
    expect(parseSkill('x', '---\nname: A\ndescription: B\ntags: c, d\n---\nbody', 'user')).toMatchObject({ name: 'A', description: 'B', tags: ['c', 'd'], body: 'body' })
  })
})

describe('agents: templates, placement and connections', () => {
  let configDir: string
  beforeEach(() => { configDir = join(mkdtempSync(join(tmpdir(), 'aiw-ag-')), '.ai-worker') })
  afterEach(() => rmSync(join(configDir, '..'), { recursive: true, force: true }))

  it('ships 16 agent templates, each with role, connections and instructions; reviewers end with a VERDICT', async () => {
    const { listAgentTemplates } = await import('./agent-templates.js')
    const all = listAgentTemplates()
    expect(all).toHaveLength(16)
    for (const t of all) {
      expect(t.role.length, t.id).toBeGreaterThan(10)
      expect(t.inputs && t.outputs && t.instructions.length > 100, t.id).toBeTruthy()
      if (t.reviewer) expect(t.instructions, t.id).toMatch(/VERDICT: APPROVE/)
    }
    expect(all.find((t) => t.id === 'qa-tester')).toMatchObject({ reviewer: true, tier: 'fast', category: 'Testing' })
  })

  it('places a new agent before the reviewer, a reviewer at the end, and keeps only valid connections', async () => {
    const { addAgentToWorkflow } = await import('./workflows.js')
    const { listAgentTemplates } = await import('./agent-templates.js')
    const seo = listAgentTemplates().find((t) => t.id === 'seo-strategist')!
    const a = addAgentToWorkflow(configDir, 'content', { ...seo, from: ['strategist'] })
    expect(a.workflow.pipeline).toEqual(['strategist', 'writer', a.id, 'content-editor'])
    expect(a.workflow.agents.find((x) => x.id === a.id)).toMatchObject({ from: ['strategist'] })
    expect(a.workflow.agents.find((x) => x.id === a.id)!.instructions).toContain('# SEO strategist')
    // The editor used to send rejected work back to the writer; adding the SEO agent before it keeps that
    expect(a.workflow.agents.find((x) => x.id === 'content-editor')!.sendBackTo).toBe('writer')

    const r = addAgentToWorkflow(configDir, 'content', { name: 'Rà soát bảo mật', role: 'Tìm lỗ hổng', reviewer: true, sendBackTo: 'writer', from: ['nobody'] })
    expect(r.workflow.pipeline.at(-1)).toBe(r.id)
    expect(r.workflow.agents.find((x) => x.id === r.id)).toMatchObject({ sendBackTo: 'writer', receivesChecks: true })
    expect(r.workflow.agents.find((x) => x.id === r.id)!.from).toBeUndefined()

    // Moving the writer after the reviewer that sends back to it drops that connection; removing strategist drops "from"
    const w = saveWorkflow(configDir, 'content', { pipeline: ['writer', a.id, 'content-editor', r.id].filter((x) => x !== 'strategist') })
    expect(w.agents.find((x) => x.id === a.id)!.from).toBeUndefined()
    expect(w.agents.find((x) => x.id === r.id)!.sendBackTo).toBe('writer')
    const w2 = saveWorkflow(configDir, 'content', { pipeline: [a.id, 'content-editor', r.id, 'writer'] })
    expect(w2.agents.find((x) => x.id === r.id)!.sendBackTo).toBeUndefined()
  })

  it('saves and removes own templates; built-in ones cannot be removed', async () => {
    const { saveAgentTemplate, listAgentTemplates, removeAgentTemplate } = await import('./agent-templates.js')
    const t = saveAgentTemplate({ id: 'zz-test-agent', name: 'Thử', role: 'Agent dùng để thử nghiệm', reviewer: true, skills: ['web-security', 'nope'] })
    expect(t).toMatchObject({ scope: 'user', reviewer: true, skills: ['web-security'] })
    expect(listAgentTemplates().some((x) => x.id === 'zz-test-agent')).toBe(true)
    removeAgentTemplate('zz-test-agent')
    expect(listAgentTemplates().some((x) => x.id === 'zz-test-agent')).toBe(false)
    expect(() => removeAgentTemplate('qa-tester')).toThrow(/[Bb]uilt-in|you created/)
  })
})

describe('new project: scan and team', () => {
  let root: string
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'aiw-scan-')) })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('scan reads key files but never private ones, and lists those as private', async () => {
    const { mkdirSync, writeFileSync } = await import('fs')
    const { collectProject } = await import('./project-scan.js')
    mkdirSync(join(root, 'data')); mkdirSync(join(root, 'backup')); mkdirSync(join(root, 'pages'))
    writeFileSync(join(root, 'README.md'), '# Site bán căn hộ')
    writeFileSync(join(root, 'index.php'), '<?php echo "hi";')
    writeFileSync(join(root, '.env'), 'KEY=secret-value')
    writeFileSync(join(root, 'wp-config.php'), 'DB_PASSWORD')
    writeFileSync(join(root, 'data', 'registrations.json'), '[{"phone":"0912345678"}]')
    writeFileSync(join(root, 'data', 'knowledge.txt'), 'facts')
    writeFileSync(join(root, 'backup', 'site.zip'), 'x')
    writeFileSync(join(root, 'pages', 'home.php'), '<h1>Home</h1>')
    const c = collectProject(root)
    const all = JSON.stringify(c.samples)
    expect(c.samples.map((s) => s.path)).toEqual(expect.arrayContaining(['README.md', 'index.php']))
    expect(all).not.toMatch(/secret-value|0912345678|DB_PASSWORD/)
    expect(c.privateFiles).toEqual(expect.arrayContaining(['.env', 'wp-config.php', 'data/registrations.json', 'backup']))
    expect(c.tree).toContain('pages/home.php')
    expect(c.tree.join('\n')).not.toContain('registrations.json')
  })

  it('the wizard team becomes the project workflow: order, connections, shell to read the project', async () => {
    const { writeTeamWorkflow } = await import('./project-team.js')
    const configDir = join(root, '.ai-worker')
    const t = writeTeamWorkflow(configDir, { name: 'Đội site', description: 'Site BĐS', agents: [
      { key: 'ba', name: 'Phân tích', role: 'Viết work order' },
      { key: 'dev', name: 'Lập trình PHP', role: 'Sửa code', from: ['ba'] },
      { key: 'seo', name: 'SEO', role: 'Tối ưu', from: ['nobody'] },
      { key: 'qa', name: 'Kiểm thử', role: 'Chấm', reviewer: true, sendBackTo: 'dev' },
    ] })
    const w = listWorkflows(configDir).find((x) => x.id === t.id)!
    expect(w.pipeline).toEqual(['phan-tich', 'lap-trinh-php', 'seo', 'kiem-thu'])
    expect(w.agents.find((a) => a.id === 'lap-trinh-php')).toMatchObject({ from: ['phan-tich'], hands: ['text', 'shell'] })
    expect(w.agents.find((a) => a.id === 'seo')!.from).toBeUndefined()
    expect(w.agents.find((a) => a.id === 'kiem-thu')).toMatchObject({ receivesChecks: true, sendBackTo: 'lap-trinh-php' })
    expect(w.shellAllow[0]).toContain('peek')
    expect(w.shellAllow.some((a) => a.includes('browser-run'))).toBe(true)
    expect(existsSync(join(configDir, 'trades', t.id, 'tools', 'peek.mjs'))).toBe(true)
    expect(existsSync(join(configDir, 'trades', t.id, 'tools', 'browser-run.mjs'))).toBe(true)
  })

  it('team shell commands cover read, git, and tests, and refuse servers and escapes', async () => {
    const { TEAM_SHELL_ALLOW } = await import('./project-team.js')
    const { refuseReason, shellPolicy } = await import('@ai-worker/pipeline-engine')
    const policy = shellPolicy({ cwd: '.', allow: TEAM_SHELL_ALLOW, timeoutSec: 180 }, root)
    const ok = (cmd: string) => expect(refuseReason(cmd, policy), cmd).toBeNull()
    const no = (cmd: string, why: RegExp) => expect(refuseReason(cmd, policy), cmd).toMatch(why)
    ok('node {pack}/tools/peek.mjs grep "width: 1" aicc-cc-member-app/src/components')
    ok('node {pack}/tools/peek.mjs grep "private async" aicc-center/backend/src/a.ts')
    ok('node {pack}/tools/peek.mjs read a.ts 360 b.ts 460')
    ok('node {pack}/tools/browser-run.mjs find')
    ok('git status')
    ok('git -C aicc-center status')
    ok('git -C aicc-center/backend diff -- src/main.ts')
    ok('pnpm --dir aicc-cc-member-app run test')
    ok('pnpm --dir aicc-cc-member-app run qa:browser')
    ok('npm --prefix aicc-center/backend run test:e2e')
    ok('pnpm --dir aicc-center/frontend run test:e2e:mocked -- --grep seat')
    ok('pnpm --dir aicc-center/frontend run i18n:check')
    ok('pnpm --dir aicc-center/backend run test:cov')
    ok('node --test scripts/foo.test.mjs')
    ok('node --test aicc-center/backend/scripts/check-migration-fixtures.test.mjs')
    ok('node aicc-cc-member-app/scripts/qa-member-app-browser.mjs')
    no('node {pack}/tools/peek.mjs grep "a|b" file', /operators/)
    no('pnpm --dir ../x run test', /allowlist/)
    no('pnpm run dev', /allowlist/)
    no('pnpm run start', /allowlist/)
    no('pnpm run web', /allowlist/)
    no('pnpm run test:watch', /allowlist/)
    no('pnpm run test:e2e:ui', /allowlist/)
    no('pnpm run test:e2e:docker', /allowlist/)
    no('pnpm run seed', /allowlist/)
    no('pnpm run format', /allowlist/)
    no('pnpm run migration:run', /allowlist/)
    no('npx jest', /allowlist/)
    no('node /tmp/x.mjs', /allowlist/)
    no('node ../x.mjs', /allowlist/)
    no('git push', /allowlist/)
    no('git -C ../x status', /allowlist/)
    no('rm -rf .', /allowlist/)
    no('npm run test && rm', /operators/)
  })
})

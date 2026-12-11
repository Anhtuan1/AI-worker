import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ApprovalStore } from './store.js'
import { gatedCall, approveAndRun, reject, autoApproved, EXTERNAL_TOOLS } from './gate.js'

describe('approval gate', () => {
  let dir: string
  let store: ApprovalStore
  let exec: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ai-worker-appr-'))
    store = new ApprovalStore(join(dir, 'a.db'))
    exec = vi.spyOn(EXTERNAL_TOOLS.slack_send, 'exec').mockResolvedValue('Sent to C1 (ts 1)')
  })
  afterEach(() => {
    exec.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  })

  const params = { channel: '#team', text: 'Release is out' }

  it('queues an external write instead of running it', async () => {
    const r = await gatedCall('slack_send', params, { store, env: {} })
    expect(r.executed).toBe(false)
    expect(r.text).toMatch(/waiting for human approval/)
    expect(exec).not.toHaveBeenCalled()
    expect(store.list({ status: 'pending' })[0]).toMatchObject({ tool: 'slack_send', summary: 'Post to Slack #team: "Release is out"' })
  })

  it('runs immediately when the tool is auto-approved', async () => {
    const r = await gatedCall('slack_send', params, { store, env: { AI_WORKER_AUTO_APPROVE: 'github_pr, slack_send' } })
    expect(r).toEqual({ executed: true, text: 'Sent to C1 (ts 1)' })
    expect(store.list()).toHaveLength(0)
  })

  it('parses AI_WORKER_AUTO_APPROVE', () => {
    expect(autoApproved('github_push', {})).toBe(false)
    expect(autoApproved('github_push', { AI_WORKER_AUTO_APPROVE: '*' })).toBe(true)
    expect(autoApproved('github_push', { AI_WORKER_AUTO_APPROVE: 'github_pr' })).toBe(false)
  })

  it('approving executes once, by short id, and records the result', async () => {
    const { approval } = await gatedCall('slack_send', params, { store, env: {} })
    const done = await approveAndRun(approval!.id.slice(0, 8), store)
    expect(done).toMatchObject({ status: 'executed', result: 'Sent to C1 (ts 1)' })
    expect(exec).toHaveBeenCalledWith(params)
    await expect(approveAndRun(approval!.id, store)).rejects.toThrow(/already executed/)
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('records a failed execution', async () => {
    exec.mockRejectedValueOnce(new Error('[slack] 200: channel_not_found'))
    const { approval } = await gatedCall('slack_send', params, { store, env: {} })
    expect(await approveAndRun(approval!.id, store)).toMatchObject({ status: 'failed', result: '[slack] 200: channel_not_found' })
  })

  it('a rejected request never runs', async () => {
    const { approval } = await gatedCall('slack_send', params, { store, env: {} })
    expect(reject(approval!.id, 'not now', store)).toMatchObject({ status: 'rejected', result: 'not now' })
    await expect(approveAndRun(approval!.id, store)).rejects.toThrow(/already rejected/)
    expect(exec).not.toHaveBeenCalled()
  })

  it('summarises every external tool', () => {
    expect(EXTERNAL_TOOLS.github_push.summary({ repo: 'o/r', branch: 'b', message: 'm', files: [{}, {}] }))
      .toBe('Push 2 file(s) to o/r:b — "m"')
    expect(EXTERNAL_TOOLS.github_pr.summary({ repo: 'o/r', head: 'f', base: 'main', title: 'T' }))
      .toBe('Open PR in o/r: f → main — "T"')
    expect(EXTERNAL_TOOLS.jira_create.summary({ projectKey: 'P', title: 'T' })).toBe('Create Task in Jira P — "T"')
  })
})

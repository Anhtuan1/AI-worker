// packages/dashboard-server/src/broadcaster.test.ts
import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import { Broadcaster } from './broadcaster.js'

function makeFakeWs(readyState = 1) {
  return { readyState, send: vi.fn() }
}

describe('Broadcaster', () => {
  it('sends log message to all open clients', () => {
    const engine = new EventEmitter()
    const bc = new Broadcaster(engine as any)
    const ws1 = makeFakeWs()
    const ws2 = makeFakeWs()
    bc.addClient(ws1 as any)
    bc.addClient(ws2 as any)

    engine.emit('agentChat', { agentId: 'coder', name: 'Coder', text: 'Done.', revision: 0, at: 1 })
    engine.emit('log', { agentId: 'coder', line: 'hello' })

    const chat = JSON.parse(ws1.send.mock.calls[0][0])
    expect(chat).toEqual({ type: 'agentChat', agentId: 'coder', name: 'Coder', text: 'Done.', revision: 0, at: 1 })
    const msg = JSON.parse(ws1.send.mock.calls[1][0])
    expect(msg).toEqual({ type: 'log', agentId: 'coder', line: 'hello' })
    expect(ws2.send).toHaveBeenCalled()
  })

  it('skips closed clients', () => {
    const engine = new EventEmitter()
    const bc = new Broadcaster(engine as any)
    const ws = makeFakeWs(3) // CLOSED
    bc.addClient(ws as any)

    engine.emit('log', { agentId: 'pm', line: 'test' })
    expect(ws.send).not.toHaveBeenCalled()
  })

  it('sends agentStatus message', () => {
    const engine = new EventEmitter()
    const bc = new Broadcaster(engine as any)
    const ws = makeFakeWs()
    bc.addClient(ws as any)

    engine.emit('agentStatus', { agentId: 'planner', status: 'running' })

    const msg = JSON.parse(ws.send.mock.calls[0][0])
    expect(msg).toEqual({ type: 'agentStatus', agentId: 'planner', status: 'running' })
  })

  it('removeClient stops receiving messages', () => {
    const engine = new EventEmitter()
    const bc = new Broadcaster(engine as any)
    const ws = makeFakeWs()
    bc.addClient(ws as any)
    bc.removeClient(ws as any)

    engine.emit('log', { agentId: 'pm', line: 'after remove' })
    expect(ws.send).not.toHaveBeenCalled()
  })
})

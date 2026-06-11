import test from 'node:test'
import assert from 'node:assert/strict'
import { PiAcpAgent } from '../../src/acp/agent.js'
import { FakeAgentSideConnection, asAgentConn } from '../helpers/fakes.js'

class FakeSessions {
  constructor(private readonly session: any) {}
  get(_id: string) {
    return this.session
  }
}

async function flushScheduledWork(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

function withCapturedTimeouts<T>(fn: (scheduled: Array<() => void>) => Promise<T>): Promise<T> {
  const realSetTimeout = globalThis.setTimeout
  const scheduled: Array<() => void> = []
  ;(globalThis as any).setTimeout = (cb: () => void, _ms?: number) => {
    scheduled.push(cb)
    return 0 as any
  }

  return fn(scheduled).finally(() => {
    ;(globalThis as any).setTimeout = realSetTimeout
  })
}

test('PiAcpAgent: prompt emits footer metadata via session_info_update', async () => {
  await withCapturedTimeouts(async scheduled => {
    const conn = new FakeAgentSideConnection()

    const state = {
      thinkingLevel: 'medium',
      model: { provider: 'github-copilot', id: 'gpt-5.4' },
      autoCompactionEnabled: true
    }

    const proc = {
      getState: async () => state,
      getSessionStats: async () => ({
        cost: 0.026,
        contextUsage: { percent: 4.2, contextWindow: 400000 }
      })
    }

    const session = {
      sessionId: 's1',
      proc,
      prompt: async () => 'end_turn',
      wasCancelRequested: () => false
    }

    const agent = new PiAcpAgent(asAgentConn(conn))
    ;(agent as any).sessions = new FakeSessions(session) as any

    const res = await agent.prompt({
      sessionId: 's1',
      prompt: [{ type: 'text', text: 'hello' }]
    } as any)

    assert.equal(res.stopReason, 'end_turn')
    assert.equal(scheduled.length, 1)
    scheduled[0]!()
    await flushScheduledWork()

    const footerUpdate = conn.updates.find(update => update.update.sessionUpdate === 'session_info_update')
    assert.ok(footerUpdate)
    assert.equal(
      (footerUpdate as any).update._meta.piAcp.footer,
      'Thinking: medium · github-copilot/gpt-5.4 · $0.026 · 4.2%/400k (auto)'
    )
    assert.deepEqual((footerUpdate as any).update._meta.piAcp.footerState, {
      thinkingLevel: 'medium',
      currentModelId: 'github-copilot/gpt-5.4',
      cost: 0.026,
      contextPercent: 4.2,
      contextWindow: 400000,
      autoCompactEnabled: true,
      usingSubscription: null
    })
  })
})

test('PiAcpAgent: setSessionMode refreshes footer metadata with the new thinking level', async () => {
  await withCapturedTimeouts(async scheduled => {
    const conn = new FakeAgentSideConnection()

    const state = {
      thinkingLevel: 'medium',
      model: { provider: 'github-copilot', id: 'gpt-5.4' },
      autoCompactionEnabled: true
    }

    const proc = {
      getState: async () => state,
      getSessionStats: async () => ({
        cost: 0.026,
        contextUsage: { percent: 4.2, contextWindow: 400000 }
      }),
      setThinkingLevel: async (level: string) => {
        state.thinkingLevel = level
      }
    }

    const session = {
      sessionId: 's1',
      proc
    }

    const agent = new PiAcpAgent(asAgentConn(conn))
    ;(agent as any).sessions = new FakeSessions(session) as any

    await agent.setSessionMode({ sessionId: 's1', modeId: 'high' } as any)

    assert.equal(scheduled.length, 1)
    scheduled[0]!()
    await flushScheduledWork()

    const modeUpdate = conn.updates.find(update => update.update.sessionUpdate === 'current_mode_update')
    assert.ok(modeUpdate)
    assert.equal((modeUpdate as any).update.currentModeId, 'high')

    const footerUpdate = conn.updates.find(update => update.update.sessionUpdate === 'session_info_update')
    assert.ok(footerUpdate)
    assert.equal(
      (footerUpdate as any).update._meta.piAcp.footer,
      'Thinking: high · github-copilot/gpt-5.4 · $0.026 · 4.2%/400k (auto)'
    )
  })
})

test('PiAcpAgent: unstable_setSessionModel refreshes footer metadata with the new model', async () => {
  await withCapturedTimeouts(async scheduled => {
    const conn = new FakeAgentSideConnection()

    const state = {
      thinkingLevel: 'medium',
      model: { provider: 'github-copilot', id: 'gpt-5.4' },
      autoCompactionEnabled: true
    }

    const proc = {
      getState: async () => state,
      getSessionStats: async () => ({
        cost: 0.026,
        contextUsage: { percent: 4.2, contextWindow: 400000 }
      }),
      getAvailableModels: async () => ({
        models: [{ provider: 'github-copilot', id: 'gpt-5.5', name: 'GPT-5.5' }]
      }),
      setModel: async (provider: string, modelId: string) => {
        state.model = { provider, id: modelId }
      }
    }

    const session = {
      sessionId: 's1',
      proc
    }

    const agent = new PiAcpAgent(asAgentConn(conn))
    ;(agent as any).sessions = new FakeSessions(session) as any

    await agent.unstable_setSessionModel({ sessionId: 's1', modelId: 'gpt-5.5' })

    assert.equal(scheduled.length, 1)
    scheduled[0]!()
    await flushScheduledWork()

    const footerUpdate = conn.updates.find(update => update.update.sessionUpdate === 'session_info_update')
    assert.ok(footerUpdate)
    assert.equal(
      (footerUpdate as any).update._meta.piAcp.footer,
      'Thinking: medium · github-copilot/gpt-5.5 · $0.026 · 4.2%/400k (auto)'
    )
  })
})

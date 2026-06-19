import test from 'node:test'
import assert from 'node:assert/strict'
import { PiAcpAgent } from '../../src/acp/agent.js'
import { FakeAgentSideConnection, asAgentConn } from '../helpers/fakes.js'
import { PiRpcProcess } from '../../src/pi-rpc/process.js'

test('PiAcpAgent: newSession advertises /reload as an available command', async () => {
  const realSetTimeout = globalThis.setTimeout
  const scheduled: Array<() => void> = []
  ;(globalThis as any).setTimeout = (fn: () => void, _ms?: number) => {
    scheduled.push(fn)
    return 0 as any
  }

  const originalSpawn = PiRpcProcess.spawn
  ;(PiRpcProcess as any).spawn = async () => {
    return {
      onEvent: () => () => {},
      getState: async () => ({ sessionId: 's1', sessionFile: '/tmp/s1.jsonl', thinkingLevel: 'medium' }),
      getAvailableModels: async () => ({ models: [{ provider: 'test', id: 'model', name: 'model' }] }),
      getCommands: async () => ({ commands: [] })
    } as any
  }

  try {
    const conn = new FakeAgentSideConnection()
    const agent = new PiAcpAgent(asAgentConn(conn))

    await agent.newSession({ cwd: '/tmp/project', mcpServers: [] } as any)

    assert.equal(scheduled.length, 2)
    scheduled[0]!()
    scheduled[1]!()
    await Promise.resolve()
    await Promise.resolve()

    const cmdUpdate = conn.updates.find(update => update.update.sessionUpdate === 'available_commands_update')
    assert.ok(cmdUpdate)

    const commands = (cmdUpdate as any).update.availableCommands as Array<{ name: string }>
    assert.ok(commands.some(command => command.name === 'reload'))
  } finally {
    ;(globalThis as any).setTimeout = realSetTimeout
    PiRpcProcess.spawn = originalSpawn
  }
})

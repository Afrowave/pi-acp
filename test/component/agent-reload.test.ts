import test from 'node:test'
import assert from 'node:assert/strict'
import { PiAcpAgent } from '../../src/acp/agent.js'
import { FakeAgentSideConnection, FakePiRpcProcess, asAgentConn } from '../helpers/fakes.js'
import { PiRpcProcess } from '../../src/pi-rpc/process.js'

class ReloadableSessions {
  current: any
  closedSessionId: string | null = null

  constructor(session: any) {
    this.current = session
  }

  get(_sessionId: string) {
    return this.current
  }

  close(sessionId: string) {
    this.closedSessionId = sessionId
    this.current = null
  }

  getOrCreate(sessionId: string, params: any) {
    this.current = {
      sessionId,
      cwd: params.cwd,
      mcpServers: params.mcpServers,
      proc: params.proc
    }
    return this.current
  }

  closeAllExcept() {
    // noop
  }
}

test('PiAcpAgent: /reload restarts the backing pi session and re-advertises commands', async () => {
  const realSetTimeout = globalThis.setTimeout
  const scheduled: Array<() => void> = []
  ;(globalThis as any).setTimeout = (fn: () => void, _ms?: number) => {
    scheduled.push(fn)
    return 0 as any
  }

  const currentProc = new FakePiRpcProcess() as any
  currentProc.getState = async () => ({ sessionFile: '/tmp/reload-session.jsonl' })

  const reloadedProc = {
    onEvent: () => () => {},
    getCommands: async () => ({ commands: [] }),
    getState: async () => ({ sessionFile: '/tmp/reload-session.jsonl' })
  } as any

  const originalSpawn = PiRpcProcess.spawn
  let spawnArgs: any = null
  ;(PiRpcProcess as any).spawn = async (args: any) => {
    spawnArgs = args
    return reloadedProc
  }

  try {
    const conn = new FakeAgentSideConnection()
    const agent = new PiAcpAgent(asAgentConn(conn))
    const sessions = new ReloadableSessions({
      sessionId: 's1',
      cwd: '/tmp/project',
      mcpServers: [],
      proc: currentProc
    })
    ;(agent as any).sessions = sessions as any

    const res = await agent.prompt({
      sessionId: 's1',
      prompt: [{ type: 'text', text: '/reload' }]
    } as any)

    assert.equal(res.stopReason, 'end_turn')
    assert.equal(sessions.closedSessionId, 's1')
    assert.deepEqual(spawnArgs, {
      cwd: '/tmp/project',
      sessionPath: '/tmp/reload-session.jsonl',
      piCommand: process.env.PI_ACP_PI_COMMAND
    })

    for (const fn of scheduled) fn()
    await Promise.resolve()
    await Promise.resolve()

    const textUpdates = conn.updates.filter(update => update.update.sessionUpdate === 'agent_message_chunk')
    assert.ok(textUpdates.some(update => /Reloaded prompts, skills, themes/.test((update as any).update.content.text)))

    const commandsUpdate = conn.updates.find(update => update.update.sessionUpdate === 'available_commands_update')
    assert.ok(commandsUpdate)
    const commands = (commandsUpdate as any).update.availableCommands as Array<{ name: string }>
    assert.ok(commands.some(command => command.name === 'reload'))
  } finally {
    ;(globalThis as any).setTimeout = realSetTimeout
    PiRpcProcess.spawn = originalSpawn
  }
})

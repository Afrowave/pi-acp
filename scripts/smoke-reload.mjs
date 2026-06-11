import { spawn } from 'node:child_process'

const cwd = process.cwd()

await new Promise((resolve, reject) => {
  const p = spawn('npm', ['run', 'build'], { stdio: 'inherit', cwd })
  p.on('exit', code => (code === 0 ? resolve() : reject(new Error(`build failed: ${code}`))))
})

const child = spawn('node', ['dist/index.js'], {
  cwd,
  stdio: ['pipe', 'pipe', 'inherit'],
  env: process.env
})

let buffer = ''
let sessionId = null
let sawReloadAck = false
let sawReloadCommand = false
let finished = false

child.stdout.setEncoding('utf8')
child.stdout.on('data', chunk => {
  process.stdout.write(chunk)

  buffer += chunk
  const lines = buffer.split('\n')
  buffer = lines.pop() ?? ''

  for (const line of lines) {
    if (!line.trim()) continue

    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      continue
    }

    if (msg?.id === 2 && msg?.result?.sessionId && !sessionId) {
      sessionId = msg.result.sessionId
      send({
        jsonrpc: '2.0',
        id: 3,
        method: 'session/prompt',
        params: {
          sessionId,
          prompt: [{ type: 'text', text: '/reload' }]
        }
      })
      continue
    }

    if (msg?.method === 'session/update' && msg?.params?.update?.sessionUpdate === 'available_commands_update') {
      const commands = Array.isArray(msg.params.update.availableCommands) ? msg.params.update.availableCommands : []
      if (commands.some(command => command?.name === 'reload')) sawReloadCommand = true
    }

    if (msg?.method === 'session/update' && msg?.params?.update?.sessionUpdate === 'agent_message_chunk') {
      const text = typeof msg.params.update.content?.text === 'string' ? msg.params.update.content.text : ''
      if (text.includes('Reloaded prompts, skills, themes')) sawReloadAck = true
    }

    if (msg?.id === 3) {
      const ok = msg?.result?.stopReason === 'end_turn' && sawReloadAck && sawReloadCommand
      console.log(
        JSON.stringify(
          {
            stopReason: msg?.result?.stopReason ?? null,
            sawReloadAck,
            sawReloadCommand,
            ok
          },
          null,
          2
        )
      )
      finish(ok ? 0 : 1)
    }
  }
})

child.on('exit', code => {
  if (!finished) process.exit(code ?? 0)
})

function send(obj) {
  child.stdin.write(JSON.stringify(obj) + '\n')
}

function finish(code) {
  if (finished) return
  finished = true
  setTimeout(() => {
    child.kill('SIGTERM')
    process.exit(code)
  }, 100)
}

send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } })
send({ jsonrpc: '2.0', id: 2, method: 'session/new', params: { cwd, mcpServers: [] } })

setTimeout(() => {
  console.error('Timed out waiting for /reload smoke test')
  finish(1)
}, 20000)

import type { EngineInterface, Register } from 'claude-code'

// Herdr's my-spaces mod reads every file here and matches `cwd` to its agent panes.
const DIR = '.cache/claude-subagents'
const LIVE = new Set(['pending', 'running'])

// A live count is rewritten this often; Herdr ignores one older than 3x this (a killed session).
const BEAT_MS = 5000

let file = ''
let last = -1
let wroteAt = 0

async function publish($: EngineInterface) {
  const count = (await $.agent.list()).filter(a => LIVE.has(a.status)).length
  const now = await $.clock.now()
  if (!file || (count === last && (count === 0 || now - wroteAt < BEAT_MS))) return
  last = count
  wroteAt = now
  await $.fs.write(file, JSON.stringify({ cwd: await $.session.cwd(), count, at: now }) + '\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const dir = `${await $.env.get('HOME')}/${DIR}`
    await $.process.run(['mkdir', '-p', dir])
    file = `${dir}/${await $.session.id()}.json`
    last = -1
    await publish($)
    // ponytail: polls agent.list every 2s; switch to agent.spawn/agent.report hooks if the poll ever shows up in profiles
    $.clock.every(2000, () => void publish($).catch(() => {}))
    return started
  })

  on('session.end', async ($, e, next) => {
    // A /clear keeps the process (and this file) going under a new session id.
    if (e.reason !== 'clear' && file) await $.fs.remove(file).catch(() => {})
    return next(e)
  })
}

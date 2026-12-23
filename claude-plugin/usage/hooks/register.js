// Writes the plan limits that Claude Code already knows to a small file, for the Claude widget.
// It never looks at prompts or answers, and uses no network.
let last = '', wroteAt = 0

async function save($, limits) {
  if (!limits?.length) return
  const body = JSON.stringify(limits.map(l => ({ kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt ?? null })))
  const now = await $.clock.now()
  if (body === last && now - wroteAt < 60_000) return
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  if (!home) return
  last = body
  wroteAt = now
  await $.fs.write(`${home}/.claude/usage-status.json`, `{"updatedAt":"${new Date(now).toISOString()}","limits":${body}}\n`)
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    $.session.usage().then(u => save($, u.rateLimits)).catch(error => $.ui.log(String(error), { to: 'debug' }))
    return result
  })
  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    save($, e.rateLimits).catch(error => $.ui.log(String(error), { to: 'debug' }))
    return result
  })
}

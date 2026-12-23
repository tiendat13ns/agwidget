import { expect, mock, test } from 'claude-code/testing'

const limits = (percentUsed: number) => [{ kind: 'five_hour', percentUsed, resetsAt: '2026-12-23T07:30:00.000Z' }, { kind: 'seven_day', percentUsed: 48 }]

test('saves the limits, and not again while nothing changes', async ($, on) => {
  const saved: any[] = []
  const clock = mock.clock(on)
  mock.env(on, { USERPROFILE: 'C:/Users/someone' })
  on('fs.write', (_: unknown, e: any) => { saved.push(e); return { value: undefined } })
  on('session.measure', () => ({ changed: [] }))
  const measure = async (rateLimits: any[]) => { await $.session.measure({ rateLimits } as any); await new Promise(r => setTimeout(r, 20)) }

  await measure([])
  expect(saved.length).toBe(0)
  await measure(limits(12))
  await measure(limits(12))
  expect(saved.length).toBe(1)
  expect(saved[0].path.replaceAll('\\', '/')).toBe('C:/Users/someone/.claude/usage-status.json')
  const file = JSON.parse(saved[0].text ?? saved[0].content ?? saved[0].data)
  expect(file.limits).toEqual([{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-12-23T07:30:00.000Z' }, { kind: 'seven_day', percentUsed: 48, resetsAt: null }])
  await measure(limits(13))
  expect(saved.length).toBe(2)
})

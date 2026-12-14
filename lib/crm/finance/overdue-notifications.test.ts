import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notificationText } from '../push/messages'
import type { Queryable } from '../push/store'
import { enqueueOverdueDigest, listOverdueReceivables, overdueCollectionDraft, overdueCollectionLink, overdueSlotKey } from './overdue-notifications'

test('three Brasília slots, each bounded and independent by day', () => {
  const key = (time: string) => overdueSlotKey(new Date('2026-12-14T' + time + ':00Z'))
  assert.equal(key('11:59'), null)
  assert.equal(key('12:00'), 'finance_overdue:2026-12-14:540')
  assert.equal(key('12:10'), key('12:00'))
  assert.equal(key('12:20'), null)
  assert.equal(key('16:00'), 'finance_overdue:2026-12-14:780')
  assert.equal(key('20:29'), null)
  assert.equal(key('20:30'), 'finance_overdue:2026-12-14:1050')
  assert.equal(key('20:50'), null)
  assert.equal(overdueSlotKey(new Date('2026-12-15T12:00:00Z')), 'finance_overdue:2026-12-15:540')
})

test('considers the effective business due date and copies the outstanding amount', async () => {
  const rows = ['2026-12-11', '2026-12-12'].map((due, i) =>
    ({ id: String(i), due, cents: '5070', client: 'Empresa Fictícia', description: 'Hospedagem', whatsapp: null }))
  let lookup: unknown[] = []
  const pool = { query: async (_: string, params: unknown[]) => { lookup = params; return { rows } } } as unknown as Queryable
  const actual = await listOverdueReceivables(pool, '2026-12-14')
  assert.deepEqual(lookup, ['2026-12-14', false])
  assert.deepEqual(actual.map(row => row.due), ['2026-12-11']) // sábado vence só na segunda
  assert.match(overdueCollectionDraft(actual[0], '2026-12-14'), /11\/12\/2026[\s\S]*R\$ 50,70/)
  const draft = overdueCollectionDraft(actual[0], '2026-12-14')
  assert.equal(overdueCollectionLink(null, draft), null)
  assert.match(overdueCollectionLink('5531988001100', draft) ?? '', /^https:\/\/wa\.me\/5531988001100\?text=/)
})

test('only queues with pending debts in a slot; idempotency is scoped to time and local date', async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const pool = { query: async (sql: string, params: unknown[]) => {
    calls.push({ sql, params })
    return sql.startsWith('SELECT') ? { rows: [{ due: '2026-12-10', cents: '20000' }] } : { rowCount: 2 }
  } } as unknown as Queryable
  assert.equal(await enqueueOverdueDigest(pool, new Date('2026-12-14T08:50:00Z')), 0)
  assert.equal(calls.length, 0)
  assert.equal(await enqueueOverdueDigest(pool, new Date('2026-12-14T16:00:00Z')), 2)
  assert.match(calls[1].sql, /ON CONFLICT \(dedupe_key\) DO NOTHING/)
  assert.deepEqual(calls[1].params, ['finance_overdue:2026-12-14:780'])
  assert.deepEqual(notificationText('finance_overdue', { overdueCount: 2, amount: 'R$ 200,00' }),
    { title: 'Cobranças em atraso', body: '2 cobranças vencidas · R$ 200,00' })
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { collectionMessage, dueWithinWindow, enqueueFinanceDue, enqueueFinanceSettlementNotice, isFinanceReminderHour } from './notifications'
import { validateClient } from './validation'
import { notificationText } from '../push/messages'
import type { Queryable } from '../push/store'

test('finance reminders start up to 3 calendar days before effective business due date', () => {
  assert.equal(dueWithinWindow('2026-12-19', '2026-12-18'), '2026-12-21')
  assert.equal(dueWithinWindow('2026-12-19', '2026-12-17'), null)
  assert.equal(dueWithinWindow('2026-12-18', '2026-12-19'), null)
  assert.equal(dueWithinWindow('2026-12-18', '2026-12-18'), '2026-12-18')
})

test('collection draft works without a phone and uses balance and effective date', () => {
  const text = collectionMessage({ description: 'Hospedagem', due: '2026-12-21', cents: 9900 })
  assert.match(text, /Hospedagem/)
  assert.match(text, /99,00/)
  assert.match(text, /21\/12\/2026/)
  assert.match(text, /Se já pagou/)
})

test('phone is optional, normalized for WhatsApp, and rejected if invalid', () => {
  const normal = validateClient({ name: 'Cliente Exemplo', whatsapp: '(31) 99999-1234' })
  assert.equal(normal.ok && normal.value.whatsapp, '5531999991234')
  assert.equal(validateClient({ name: 'Cliente Exemplo', whatsapp: '123' }).ok, false)
  const blank = validateClient({ name: 'Cliente Exemplo', whatsapp: '' })
  assert.equal(blank.ok && blank.value.whatsapp, null)
})

test('lock screen text is generic even if display details are provided', () => {
  for (const kind of ['finance_received', 'finance_paid', 'finance_due'] as const) {
    const text = notificationText(kind, { fullName: 'Empresa Restrita' })
    assert.doesNotMatch(JSON.stringify(text), /Restrita|R\$|https?:/)
  }
})

test('queues write notifications and deliveries together and use dedupe', async () => {
  const calls: Array<[string, unknown[]]> = []
  const pool = { query: async (sql: string, params: unknown[]) => {
    calls.push([sql, params])
    return { rows: [{ id: 'opaque-id', due: '2026-12-19' }] }
  } } as unknown as Queryable
  assert.deepEqual(await enqueueFinanceSettlementNotice(pool, 'settlement-id', true), ['opaque-id'])
  assert.match(calls[0][0], /CASE e.direction WHEN 'in' THEN 'finance_received' ELSE 'finance_paid'/)
  assert.match(calls[0][0], /ON CONFLICT \(dedupe_key\) DO NOTHING/)
  assert.match(calls[0][0], /INSERT INTO crm.push_deliveries/)
  assert.deepEqual(await enqueueFinanceDue(pool, '2026-12-18', false), ['opaque-id'])
  assert.deepEqual(JSON.parse(String(calls[2][1][0])), [{ id: 'opaque-id', raw_due: '2026-12-19', due: '2026-12-21' }])
  assert.equal(calls[2][1][1], false)
})

test('manual sweep outside 9h Brasília cannot create due notices', () => {
  assert.equal(isFinanceReminderHour(new Date('2026-12-14T12:05:00Z')), true)
  assert.equal(isFinanceReminderHour(new Date('2026-12-13T23:45:00Z')), false)
})

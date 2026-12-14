import assert from 'node:assert/strict'
import test from 'node:test'
import { collectionMessage, dueWithinWindow, enqueueFinanceDue, enqueueFinanceSettlementNotice, isFinanceReminderHour } from './notifications'
import { validateClient } from './validation'
import { notificationText } from '../push/messages'
import type { Queryable } from '../push/store'

test('finance reminders run at 5, 1 and 0 calendar days before the effective business due date', () => {
  assert.equal(dueWithinWindow('2026-12-19', '2026-12-16'), '2026-12-21')
  assert.equal(dueWithinWindow('2026-12-19', '2026-12-18'), null)
  assert.equal(dueWithinWindow('2026-12-19', '2026-12-20'), '2026-12-21')
  assert.equal(dueWithinWindow('2026-12-19', '2026-12-21'), '2026-12-21')
  assert.equal(dueWithinWindow('2026-12-19', '2026-12-22'), null)
})

test('approved WhatsApp copy includes exact client, accurate balance, due date and PIX at every stage', () => {
  const details = { client: 'Terriê Serralheria', description: 'Hospedagem', due: '2026-12-21', cents: 6990, category: 'hosting' }
  const stages = ['2026-12-16', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-26']
  const drafts = stages.map(today => collectionMessage({ ...details, today }))
  for (const draft of drafts) {
    assert.match(draft, /automático/)
    assert.ok(draft.includes('*Terriê Serralheria*'))
    assert.ok(draft.includes('*21/12/2026*') || draft.includes(', 21/12/2026*'))
    assert.match(draft, /R\$ 69,90/)
    assert.ok(draft.includes('*Chave Pix (CNPJ):* 67.311.701/0001-12'))
  }
  assert.ok(drafts[0].includes('vence em *21/12/2026*'))
  assert.ok(drafts[1].includes('vence *amanhã, 21/12/2026*'))
  assert.ok(drafts[2].includes('vence *hoje, 21/12/2026*'))
  assert.ok(drafts[3].includes('Regularize *antes de 26/12/2026*'))
  assert.ok(drafts[4].includes('terminou em *26/12/2026*'))
  const other = collectionMessage({ ...details, description: 'Plano mensal', category: 'marketing_monthly', cents: 12345, today: '2026-12-27' })
  assert.match(other, /R\$ 123,45/)
  assert.match(other, /Pix/)
  assert.doesNotMatch(other, /suspens|site saia do ar/)
  const partial = collectionMessage({ ...details, cents: 1990, today: '2026-12-22' })
  assert.match(partial, /Valor em aberto: R\$ 19,90/)
  assert.doesNotMatch(partial, /69,90/)
  assert.equal(notificationText('finance_due', { fullName: 'João Silva', amount: 'R$ 99,00', dueDate: '21/12/2026', dueOffset: 1 }).body,
    'João · R$ 99,00 · vence amanhã (21/12)')
  assert.equal(notificationText('finance_due', { fullName: 'João Silva', amount: 'R$ 99,00', dueDate: '21/12/2026', dueOffset: 0 }).body,
    'João · R$ 99,00 · vence hoje (21/12)')
})

test('phone is optional, normalized for WhatsApp, and rejected if invalid', () => {
  const normal = validateClient({ name: 'Cliente Exemplo', whatsapp: '(31) 99999-1234' })
  assert.equal(normal.ok && normal.value.whatsapp, '5531999991234')
  assert.equal(validateClient({ name: 'Cliente Exemplo', whatsapp: '123' }).ok, false)
  const blank = validateClient({ name: 'Cliente Exemplo', whatsapp: '' })
  assert.equal(blank.ok && blank.value.whatsapp, null)
})

test('lock screen does not include full contact name or URL', () => {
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
  assert.deepEqual(await enqueueFinanceDue(pool, '2026-12-16', false), ['opaque-id'])
  assert.deepEqual(JSON.parse(String(calls[2][1][0])), [{ id: 'opaque-id', raw_due: '2026-12-19', due: '2026-12-21', day_offset: 5 }])
  assert.equal(calls[2][1][1], false)
  assert.match(calls[2][0], /t.day_offset::text/)
})

test('manual sweep outside 9h Brasília cannot create due notices', () => {
  assert.equal(isFinanceReminderHour(new Date('2026-12-14T12:05:00Z')), true)
  assert.equal(isFinanceReminderHour(new Date('2026-12-13T23:45:00Z')), false)
})

import type { Queryable } from '../push/store'
import { cleanText, whatsappSendLink } from '../whatsapp-message'
import { categoryLabel, effectiveBusinessDueDate, formatCents, todayInBrazil } from './model'

const LOOKAHEAD_DAYS = 3
const shift = (value: string, days: number) => {
  const date = new Date(value + 'T12:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
const displayDate = (date: string) => date.split('-').reverse().join('/')
const balance = `GREATEST(0, e.amount_cents - COALESCE((
  SELECT SUM(s.amount_cents) FROM crm.finance_settlements s
   WHERE s.entry_id = e.id AND s.reversed_at IS NULL
), 0))`

export function dueWithinWindow(rawDue: string, today: string): string | null {
  const due = effectiveBusinessDueDate(rawDue)
  return due >= today && due <= shift(today, LOOKAHEAD_DAYS) ? due : null
}

export function collectionMessage(input: { client?: string | null; description: string; due: string; cents: number }) {
  const name = cleanText(input.client, 120).replace(/\n+/g, ' ')
  const label = cleanText(input.description, 180).replace(/\n+/g, ' ')
  return [
    name ? `Olá, ${name}! Tudo bem?` : 'Olá! Tudo bem?',
    '',
    `Passando para lembrar do pagamento de ${label}, no valor de ${formatCents(input.cents)}, com vencimento em ${displayDate(input.due)}.`,
    'Se precisar da cobrança novamente, responda por aqui. Se já pagou, pode desconsiderar este aviso.',
    '',
    'Equipe Cassiellos',
  ].join('\n')
}

export function isFinanceReminderHour(now: Date): boolean {
  const hour = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23',
  }).format(now)
  return hour === '09'
}

/** One internal notice per settlement. Direction comes only from the recorded entry. */
export async function enqueueFinanceSettlementNotice(pool: Queryable, settlementId: string, pushReady: boolean): Promise<string[]> {
  const r = await pool.query<{ id: string }>(
    `WITH added AS (
      INSERT INTO crm.push_notifications (kind, dedupe_key, is_test, finance_entry_id, finance_settlement_id)
      SELECT k.kind, k.kind || ':' || s.id::text, false, e.id, s.id
      FROM crm.finance_settlements s JOIN crm.finance_entries e ON e.id = s.entry_id
      CROSS JOIN LATERAL (SELECT CASE e.direction WHEN 'in' THEN 'finance_received' ELSE 'finance_paid' END AS kind) k
      WHERE s.id = $1 AND s.reversed_at IS NULL AND e.direction IN ('in', 'out') AND e.status = 'open'
      ON CONFLICT (dedupe_key) DO NOTHING RETURNING id
    ), deliveries AS (
      INSERT INTO crm.push_deliveries (notification_id, subscription_id)
      SELECT a.id, s.id FROM added a CROSS JOIN crm.push_subscriptions s
      WHERE $2::boolean AND s.status = 'active'
      ON CONFLICT (notification_id, subscription_id) DO NOTHING
    ) SELECT id FROM added`, [settlementId, pushReady])
  return r.rows.map(x => x.id)
}

/** One reminder for each open incoming entry and effective due date, even if cron retries. */
export async function enqueueFinanceDue(pool: Queryable, today: string, pushReady: boolean): Promise<string[]> {
  const r = await pool.query<{ id: string; due: string }>(
    `SELECT e.id, e.due_date::text AS due FROM crm.finance_entries e
      WHERE e.direction = 'in' AND e.status = 'open' AND e.client_id IS NOT NULL
        AND e.due_date BETWEEN $1::date AND $2::date AND ${balance} > 0`,
    [shift(today, -14), shift(today, LOOKAHEAD_DAYS)])
  const candidates = r.rows.flatMap(row => {
    const due = dueWithinWindow(row.due, today)
    return due ? [{ id: row.id, raw_due: row.due, due }] : []
  })
  if (!candidates.length) return []
  const added = await pool.query<{ id: string }>(
    `WITH added AS (
      INSERT INTO crm.push_notifications (kind, dedupe_key, is_test, finance_entry_id, finance_due_date)
      SELECT 'finance_due', 'finance_due:' || e.id::text || ':' || t.due::text, false, e.id, t.due
      FROM jsonb_to_recordset($1::jsonb) AS t(id uuid, raw_due date, due date)
      JOIN crm.finance_entries e ON e.id = t.id AND e.due_date = t.raw_due
      WHERE e.direction = 'in' AND e.status = 'open' AND ${balance} > 0
      ON CONFLICT (dedupe_key) DO NOTHING RETURNING id
    ), deliveries AS (
      INSERT INTO crm.push_deliveries (notification_id, subscription_id)
      SELECT a.id, s.id FROM added a CROSS JOIN crm.push_subscriptions s
      WHERE $2::boolean AND s.status = 'active'
      ON CONFLICT (notification_id, subscription_id) DO NOTHING
    ) SELECT id FROM added`, [JSON.stringify(candidates), pushReady])
  return added.rows.map(x => x.id)
}

type EventRow = {
  kind: 'finance_received' | 'finance_paid' | 'finance_due'; client: string | null; description: string; supplier: string | null; category: string
  nominal_due: string; expected_due: string | null; whatsapp: string | null; cents: string
  status: string; remaining: string; settled_on: string | null; reversed: boolean
}
export async function loadFinanceNotice(pool: Queryable, id: string, includeContact = true) {
  const row = (await pool.query<EventRow>(
    `SELECT n.kind, cl.name AS client, e.description, src.supplier, e.category, e.status, CASE WHEN $2::boolean THEN cl.whatsapp END AS whatsapp,
      e.due_date::text AS nominal_due, n.finance_due_date::text AS expected_due,
      s.amount_cents::text AS cents, s.settled_on::text, s.reversed_at IS NOT NULL AS reversed,
      ${balance}::text AS remaining
      FROM crm.push_notifications n JOIN crm.finance_entries e ON e.id = n.finance_entry_id
      LEFT JOIN crm.finance_clients cl ON cl.id = e.client_id
      LEFT JOIN crm.finance_sources src ON src.id = e.source_id
      LEFT JOIN crm.finance_settlements s ON s.id = n.finance_settlement_id AND s.entry_id = e.id
      WHERE n.id = $1 AND ((e.direction = 'in' AND n.kind IN ('finance_received', 'finance_due'))
         OR (e.direction = 'out' AND n.kind = 'finance_paid'))`, [id, includeContact])).rows[0]
  if (!row) return null
  const common = { client: row.client, description: row.description, supplier: row.supplier, category: categoryLabel(row.category) }
  if (row.kind === 'finance_received' || row.kind === 'finance_paid') return {
    ...common, kind: row.kind, current: row.status === 'open' && !row.reversed && Boolean(row.settled_on),
    amount: formatCents(Number(row.cents)), date: row.settled_on ? displayDate(row.settled_on) : '',
  } as const
  const due = effectiveBusinessDueDate(row.nominal_due)
  const cents = Number(row.remaining)
  const current = row.status === 'open' && cents > 0 && due === row.expected_due
  const message = current && includeContact ? collectionMessage({ client: row.client, description: row.description, due, cents }) : null
  const link = message ? whatsappSendLink(row.whatsapp, message) : null
  return { ...common, kind: row.kind, current, amount: formatCents(cents), date: displayDate(due),
    message, whatsappUrl: link?.ok ? link.url : null } as const
}

export { todayInBrazil }

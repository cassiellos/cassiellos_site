import type { Queryable } from '../push/store'
import { cleanText, whatsappSendLink } from '../whatsapp-message'
import { effectiveBusinessDueDate, formatCents, todayInBrazil } from './model'

const SLOTS = [9 * 60, 13 * 60, 17 * 60 + 30]
const slotClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

/** The ten-minute CRM cron can retry within the slot, never deliver at night. */
export function overdueSlotKey(now: Date): string | null {
  const [hour, minute] = slotClock.format(now).split(':').map(Number)
  const elapsed = hour * 60 + minute
  const slot = SLOTS.find(start => elapsed >= start && elapsed < start + 20)
  return slot === undefined ? null : `finance_overdue:${todayInBrazil(now)}:${slot}`
}

type OverdueRow = { id: string; client: string; description: string; due: string; cents: string; whatsapp: string | null }
export async function listOverdueReceivables(pool: Queryable, today: string, includeContacts = false) {
  const result = await pool.query<OverdueRow>(
    `SELECT e.id, c.name AS client, e.description, e.due_date::text AS due,
            CASE WHEN $2::boolean THEN c.whatsapp END AS whatsapp, balance.remaining::text AS cents
     FROM crm.finance_entries e
     JOIN crm.finance_clients c ON c.id = e.client_id AND c.archived_at IS NULL
     CROSS JOIN LATERAL (
       SELECT e.amount_cents - COALESCE(SUM(s.amount_cents), 0) AS remaining
       FROM crm.finance_settlements s WHERE s.entry_id = e.id AND s.reversed_at IS NULL
     ) balance
     WHERE e.direction = 'in' AND e.status = 'open' AND e.due_date < $1::date AND balance.remaining > 0
     ORDER BY e.due_date, c.name, e.id`, [today, includeContacts])
  return result.rows.flatMap(row => {
    const due = effectiveBusinessDueDate(row.due)
    return due < today ? [{ ...row, due, cents: Number(row.cents) }] : []
  })
}

export function overdueCollectionDraft(row: { client: string; description: string; cents: number; due: string }) {
  const client = cleanText(row.client, 120).replace(/\n+/g, ' ')
  const service = cleanText(row.description, 180).replace(/\n+/g, ' ')
  return [
    client ? `Olá, ${client}! Tudo bem?` : 'Olá! Tudo bem?',
    '',
    `No nosso financeiro, ainda consta em aberto o pagamento de ${service}, no valor de ${formatCents(row.cents)}, que venceu em ${row.due.split('-').reverse().join('/')}.`,
    'Pode nos confirmar a previsão de pagamento? Se já pagou, pode desconsiderar este aviso ou nos encaminhar o comprovante por aqui.',
    '',
    'Equipe Cassiellos',
  ].join('\n')
}

export function overdueCollectionLink(number: string | null, message: string) {
  const link = whatsappSendLink(number, message)
  return link.ok ? link.url : null
}

export async function enqueueOverdueDigest(pool: Queryable, now: Date): Promise<number> {
  const key = overdueSlotKey(now)
  if (!key) return 0
  const entries = await listOverdueReceivables(pool, todayInBrazil(now))
  if (!entries.length) return 0
  const result = await pool.query(
    `WITH added AS (
       INSERT INTO crm.push_notifications (kind, dedupe_key, is_test)
       SELECT 'finance_overdue', $1, false
       WHERE EXISTS (SELECT 1 FROM crm.push_subscriptions WHERE status = 'active')
       ON CONFLICT (dedupe_key) DO NOTHING RETURNING id
     )
     INSERT INTO crm.push_deliveries (notification_id, subscription_id)
     SELECT a.id, s.id FROM added a CROSS JOIN crm.push_subscriptions s WHERE s.status = 'active'
     ON CONFLICT (notification_id, subscription_id) DO NOTHING RETURNING id`, [key])
  return result.rowCount ?? 0
}

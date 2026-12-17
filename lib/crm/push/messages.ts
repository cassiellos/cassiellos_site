import { createHmac, timingSafeEqual } from 'node:crypto'

/** Prévia curta para aparelhos autorizados. Contatos, links externos e notas ficam no CRM. */
export type NotificationKind = 'lead_created' | 'meeting_confirmed' | 'meeting_whatsapp_ready' | 'finance_received' | 'finance_paid' | 'finance_due' | 'finance_overdue' | 'test'
/** Only fixed, fictitious samples; no lead/appointment is created for a preview push. */
export type PushDemoVariant = 'generic' | 'meeting' | 'whatsapp'
export function isPushDemoVariant(value: unknown): value is PushDemoVariant {
  return value === 'generic' || value === 'meeting' || value === 'whatsapp'
}

export const NOTIFICATION_TEXT: Readonly<Record<NotificationKind, { title: string; body: string }>> = {
  lead_created: {
    title: '👤 Novo lead',
    body: 'Formulário recebido.',
  },
  meeting_confirmed: {
    title: '📅 Reunião marcada',
    body: 'Confira o horário.',
  },
  meeting_whatsapp_ready: {
    title: '💬 Enviar WhatsApp',
    body: 'Confirme a reunião.',
  },
  finance_received: { title: 'Pagamento recebido', body: 'Entrada confirmada.' },
  finance_paid: { title: 'Pagamento registrado', body: 'Saída confirmada.' },
  finance_due: { title: 'Cobrança a vencer', body: 'Mensagem pronta para copiar.' },
  finance_overdue: { title: 'Cobranças em atraso', body: 'Confira as pendências no Financeiro.' },
  test: {
    title: '✅ Aviso de teste',
    body: 'Tudo funcionando.',
  },
}

/** Dados consultados apenas no momento do envio; nunca persistidos no histórico do push. */
export type PushDisplayDetails = {
  fullName?: string | null
  startsAt?: Date | string | null
  expenseLabel?: string | null
  amount?: string | null
  dueDate?: string | null
  dueOffset?: 5 | 1 | 0 | null
  overdueCount?: number
}

const BRAZIL_TZ = 'America/Sao_Paulo'
const weekday = new Intl.DateTimeFormat('pt-BR', { timeZone: BRAZIL_TZ, weekday: 'long' })
const timeParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: BRAZIL_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

/** First-name only. Rejects e-mail, phone, markup and overlong/unusual tokens. */
export function safePushFirstName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const first = value.trim().split(/\s+/u)[0] || ''
  return /^[\p{L}][\p{L}\p{M}'’-]{0,27}$/u.test(first) ? first : null
}

/** Preserve o nome do cliente em recebimentos sem expor contatos ou documentos no push. */
function safePushReceiptName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const label = value.trim().replace(/[\p{Zs}\t]+/gu, ' ')
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&'’()–—-]*$/u.test(label)
    || !/\p{L}/u.test(label) || /\d{4}|(?:https?|www)(?:\.|$)|\.[a-z]{2,}\b/iu.test(label)
    || (label.match(/\d/g)?.length ?? 0) > 5) return null
  const max = 40
  if (label.length <= max) return label
  const clipped = label.slice(0, max - 1)
  const lastSpace = clipped.lastIndexOf(' ')
  return (lastSpace >= 20 ? clipped.slice(0, lastSpace) : clipped).trimEnd() + '…'
}

export function safePushMeetingTime(value: unknown): string | null {
  if (!(value instanceof Date) && typeof value !== 'string') return null
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return null
  const parts = timeParts.formatToParts(date)
  const hour = parts.find(part => part.type === 'hour')?.value
  const minute = parts.find(part => part.type === 'minute')?.value
  if (!hour || !minute) return null
  return weekday.format(date) + ', às ' + Number(hour) + 'h' + (minute === '00' ? '' : minute)
}

/** Usa só o rótulo curto, sem notas, números de documento, telefone ou URL. */
export function safePushExpenseLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const label = (value.trim().split(/ +[—–-] +/u)[0] ?? '').trim()
  if (label.length > 32 || /^(https?|www)$/iu.test(label)) return null
  return /^[\p{L}\p{M}][\p{L}\p{M}'’-]*(?: [\p{L}\p{M}][\p{L}\p{M}'’-]*){0,3}$/u.test(label) ? label : null
}

/** The preview alerts deliberately reuse the actual formatting functions. */
export function demoNotificationText(variant: PushDemoVariant): { title: string; body: string } {
  const details: PushDisplayDetails = { fullName: 'Márcio Exemplo', startsAt: '2026-11-04T12:30:00.000Z' }
  if (variant === 'meeting') return notificationText('meeting_confirmed', details)
  if (variant === 'whatsapp') return notificationText('meeting_whatsapp_ready', details)
  return NOTIFICATION_TEXT.test
}

export function notificationText(kind: NotificationKind, details?: PushDisplayDetails): { title: string; body: string } {
  const fallback = NOTIFICATION_TEXT[kind]
  const name = safePushFirstName(details?.fullName)
  if (kind === 'finance_paid' || kind === 'finance_received' || kind === 'finance_due') {
    const rawAmount = details?.amount?.replace(/[\u00a0\u202f]/g, ' ') ?? ''
    const amount = /^R\$ (?:\d{1,3}(?:\.\d{3}){1,4}|\d{1,3}),\d{2}$/.test(rawAmount) ? rawAmount : null
    const subject = kind === 'finance_paid' ? safePushExpenseLabel(details?.expenseLabel)
      : kind === 'finance_received' ? (amount ? safePushReceiptName(details?.fullName) : null) : name
    const due = kind === 'finance_due' && /^\d{2}\/\d{2}\/\d{4}$/.test(details?.dueDate ?? '') ? details?.dueDate?.slice(0, 5) : null
    const timing = kind === 'finance_due' && details?.dueOffset === 0 ? 'vence hoje'
      : kind === 'finance_due' && details?.dueOffset === 1 ? 'vence amanhã' : null
    const summary = [subject, amount, timing ? timing + (due ? ' (' + due + ')' : '') : due ? 'vence ' + due : null].filter(Boolean).join(' · ')
    return { title: fallback.title, body: summary || fallback.body }
  }
  if (kind === 'finance_overdue' && details?.overdueCount && Number.isSafeInteger(details.overdueCount) && details.overdueCount > 0) {
    const count = details.overdueCount
    const amount = details?.amount?.replace(/[\u00a0\u202f]/g, ' ') ?? ''
    const body = (count === 1 ? '1 cobrança vencida' : `${count} cobranças vencidas`)
      + (/^R\$ [\d.]+,\d{2}$/.test(amount) ? ' · ' + amount : '')
    return { title: fallback.title, body }
  }
  if (kind === 'lead_created') {
    return { title: fallback.title, body: name ? name + ' preencheu o formulário' : fallback.body }
  }
  if (kind === 'meeting_confirmed') {
    const dateTime = safePushMeetingTime(details?.startsAt)
    return {
      title: fallback.title,
      body: name && dateTime ? name + ' marcou ' + dateTime.replace(', às ', ' às ') : name ? name + ' marcou uma reunião'
        : dateTime ? 'Reunião marcada para ' + dateTime : fallback.body,
    }
  }
  if (kind === 'meeting_whatsapp_ready') {
    return { title: fallback.title, body: name ? 'Confirme com ' + name : fallback.body }
  }
  return fallback
}

/** Envelope mínimo cifrado em Web Push. Só t/b contêm o resumo visível. */
export type PushPayload = {
  v: 1
  k: NotificationKind
  t: string
  b: string
  /** Caminho interno opaco; autenticado antes de abrir o CRM ou WhatsApp. */
  u: string
  g: string
  d: string
  r: string
}

export function openPath(notificationId: string): string {
  return '/crm/notificacoes/abrir/' + encodeURIComponent(notificationId)
}

export function buildPushPayload(input: {
  kind: NotificationKind; notificationId: string; deliveryId: string; secret: string; details?: PushDisplayDetails; demoVariant?: PushDemoVariant
}): PushPayload {
  const text = input.kind === 'test' && input.demoVariant
    ? demoNotificationText(input.demoVariant)
    : notificationText(input.kind, input.details)
  return {
    v: 1, k: input.kind, t: text.title, b: text.body,
    u: openPath(input.notificationId), g: input.notificationId,
    d: input.deliveryId, r: receiptToken(input.secret, input.deliveryId),
  }
}

/** Recibo sem sessão: HMAC do ID da entrega com o segredo do CRM (não guardado no banco). */
export function receiptToken(secret: string, deliveryId: string): string {
  return createHmac('sha256', secret).update('push-receipt:v1:' + deliveryId).digest('base64url').slice(0, 32)
}

export function validReceipt(secret: string | undefined, deliveryId: unknown, token: unknown): deliveryId is string {
  if (!secret || typeof deliveryId !== 'string' || typeof token !== 'string') return false
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deliveryId)) return false
  const expected = Buffer.from(receiptToken(secret, deliveryId))
  const given = Buffer.from(token)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export { safeCrmReturnPath } from '../return-path'

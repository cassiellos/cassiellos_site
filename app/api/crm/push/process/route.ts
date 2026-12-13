import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { pushRuntimeDeps } from '@/lib/crm/push/runtime'
import { dispatchQueuedFinancePayments, sweepPushQueue } from '@/lib/crm/push/store'
import { enqueueFinanceDue, isFinanceReminderHour, todayInBrazil } from '@/lib/crm/finance/notifications'
import { isCrmRuntimeEnabled } from '@/lib/crm/runtime-env'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Reprocessamento da fila por um agendador EXTERNO (opcional, para o futuro). Desligado enquanto
 * CRM_PUSH_PROCESS_SECRET não existir. A Vercel não executa Cron em deploys Preview; em Production,
 * um Cron da Vercel poderia chamar esta rota com "Authorization: Bearer <segredo>".
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRM_PUSH_PROCESS_SECRET?.trim()
  if (!isCrmRuntimeEnabled() || !secret || secret.length < 32) return new NextResponse(null, { status: 404 })
  const given = Buffer.from(req.headers.get('authorization') ?? '')
  const expected = Buffer.from('Bearer ' + secret)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return new NextResponse(null, { status: 401 })
  const processed = await sweepPushQueue(pushRuntimeDeps(), { limit: 20 }).catch(() => -1)
  return NextResponse.json({ ok: processed >= 0, processed }, { headers: { 'Cache-Control': 'no-store' } })
}

/** Vercel Cron (somente Production): cria avisos internos, nunca envia cobrança ao cliente. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim()
  if (process.env.VERCEL_ENV !== 'production' || !isCrmRuntimeEnabled() || !secret || secret.length < 32) {
    return new NextResponse(null, { status: 404 })
  }
  const given = Buffer.from(req.headers.get('authorization') ?? '')
  const expected = Buffer.from('Bearer ' + secret)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return new NextResponse(null, { status: 401 })
  const deps = pushRuntimeDeps()
  try {
    const now = new Date()
    if (!isFinanceReminderHour(now)) {
      const processed = await dispatchQueuedFinancePayments(deps)
      return NextResponse.json({ ok: true, queued: 0, processed }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const ids = await enqueueFinanceDue(deps.pool, todayInBrazil(now), deps.env().ready)
    const processed = deps.env().ready ? await sweepPushQueue(deps, { limit: 20 }) : 0
    return NextResponse.json({ ok: true, queued: ids.length, processed }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ ok: false, error: 'FINANCE_NOTICE_SWEEP_FAILED' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}

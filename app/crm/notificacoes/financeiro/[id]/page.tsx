import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { crmSessionCookieName, verifyCrmSession } from '@/lib/crm/auth'
import { getCrmPool } from '@/lib/crm/db'
import { loadFinanceNotice } from '@/lib/crm/finance/notifications'
import { isUuid } from '@/lib/crm/finance/validation'
import { isCrmRuntimeEnabled } from '@/lib/crm/runtime-env'
import { CollectionActions } from './collection-actions'
import Link from 'next/link'

export const dynamic = 'force-dynamic'

export default async function FinanceNoticePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isCrmRuntimeEnabled() || !isUuid(id)) notFound()
  const cookieStore = await cookies()
  if (!verifyCrmSession(cookieStore.get(crmSessionCookieName())?.value)) {
    redirect('/crm/login?next=' + encodeURIComponent('/crm/notificacoes/financeiro/' + id))
  }
  const event = await loadFinanceNotice(getCrmPool(), id)
  if (!event) notFound()
  const receipt = event.kind === 'finance_received'
  const paid = event.kind === 'finance_paid'
  return <main style={{ maxWidth: 620, padding: '32px 20px', margin: 'auto', overflowWrap: 'anywhere' }}>
    <Link href="/crm?view=notificacoes">← Notificações</Link>
    <h1>{receipt ? 'Pagamento recebido' : paid ? 'Pagamento registrado' : 'Cobrança perto do vencimento'}</h1>
    <p>{event.client ? event.client + ' · ' : ''}{event.description}</p>
    <p><strong>{event.amount}</strong>{event.date ? ' · ' + (receipt ? 'Recebido em ' : paid ? 'Pago em ' : 'Vence em ') + event.date : ''}</p>
    {!event.current && <p>{receipt ? 'Este recebimento foi estornado ou cancelado.' : paid ? 'Este pagamento foi estornado ou cancelado.' : 'A cobrança mudou ou não está mais em aberto. Confira no Financeiro antes de enviar.'}</p>}
    {event.kind === 'finance_due' && event.message && <CollectionActions message={event.message} whatsappUrl={event.whatsappUrl}/>}
    <p><Link href="/crm?view=financeiro">Abrir Financeiro</Link></p>
  </main>
}

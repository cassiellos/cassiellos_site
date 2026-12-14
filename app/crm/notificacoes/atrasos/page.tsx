import { cookies } from 'next/headers'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { crmSessionCookieName, verifyCrmSession } from '@/lib/crm/auth'
import { getCrmPool } from '@/lib/crm/db'
import { formatCents, todayInBrazil } from '@/lib/crm/finance/model'
import { listOverdueReceivables, overdueCollectionDraft, overdueCollectionLink } from '@/lib/crm/finance/overdue-notifications'
import { isCrmRuntimeEnabled } from '@/lib/crm/runtime-env'
import { CollectionActions } from '../financeiro/[id]/collection-actions'

export const dynamic = 'force-dynamic'

export default async function OverdueNoticesPage() {
  if (!isCrmRuntimeEnabled()) notFound()
  if (!verifyCrmSession((await cookies()).get(crmSessionCookieName())?.value)) {
    redirect('/crm/login?next=' + encodeURIComponent('/crm/notificacoes/atrasos'))
  }
  const today = todayInBrazil()
  const entries = await listOverdueReceivables(getCrmPool(), today, true)
  return <main style={{ maxWidth: 720, padding: '32px 20px', margin: 'auto', overflowWrap: 'anywhere' }}>
    <Link href="/crm?view=notificacoes">← Notificações</Link>
    <h1>Cobranças em atraso</h1>
    {entries.length ? <p>{entries.length === 1 ? '1 cobrança vencida' : `${entries.length} cobranças vencidas`} · <strong>{formatCents(entries.reduce((total, row) => total + row.cents, 0))}</strong></p> : <p>Nenhuma cobrança em atraso agora.</p>}
    {entries.map(entry => {
      const message = overdueCollectionDraft(entry, today)
      return <article key={entry.id} style={{ padding: '18px 0', borderTop: '1px solid #8790a466' }}>
        <h2 style={{ fontSize: 19 }}>{entry.client}</h2>
        <p>{entry.description} · <strong>{formatCents(entry.cents)}</strong> · Venceu em {entry.due.split('-').reverse().join('/')}</p>
        <CollectionActions message={message} whatsappUrl={overdueCollectionLink(entry.whatsapp, message)} />
      </article>
    })}
    <p><Link href="/crm?view=financeiro">Abrir Financeiro</Link></p>
  </main>
}

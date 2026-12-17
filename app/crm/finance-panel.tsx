'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  EXPENSE_CATEGORIES, FORMALIZATION_STATUS, INVOICE_STATUS, PERIODICITIES, REVENUE_CATEGORIES, SERVICE_STATUS, SOURCE_STATUS, addMonths, centsToInput, formatCents,
  formatChange, formatDate, monthLabel, parseMoneyToCents, percentChange, shortMonth, splitAgencyExpenseFunding, todayInBrazil,
} from '@/lib/crm/finance/model'
import { MONTH_BASIS_LABEL, civilMonthOf, entriesForMonth, monthListTotals, type MonthBasis } from '@/lib/crm/finance/month-filter'
import { forecastRevenueByDue } from '@/lib/crm/finance/forecast-by-due'
import './finance-panel.css'
import './finance-mobile.css'

/**
 * FINANCEIRO do CRM | Cassiellos. Somente administradores, somente Preview. Todos os números vêm do Neon (API
 * /api/crm/finance); sem dados → R$ 0,00 e um aviso explicativo. Nada financeiro é guardado no navegador
 * (sem localStorage): o estado vive só na memória desta aba.
 */

type Dir = 'in' | 'out'
type MonthTotals = { month: string; competenceIn: number; competenceOut: number; cashIn: number; cashOut: number }
type Settlement = { id: string; amountCents: number; settledOn: string; method: string; notes: string; createdAt: string | null; reversedAt: string | null; reversalReason: string | null }
type Entry = {
  id: string; direction: Dir; sourceId: string | null; installmentNumber: number | null; clientId: string | null; clientName: string | null; company: string | null; category: string
  categoryLabel: string; description: string; periodicity: string | null; competenceMonth: string; dueDate: string; amountCents: number; settledCents: number
  remainingCents: number; lastSettledOn: string | null; state: string; stateLabel: string; overdue: boolean; effectiveDueDate: string; clientAdBudget: boolean; cancelReason: string | null
  invoice: { status: keyof typeof INVOICE_STATUS; label: string; number: string | null; issuedOn: string | null; externalRef: string | null; notes: string; recorded: boolean } | null
  settlements: Settlement[]
}
type Client = { id: string; name: string; company: string | null; whatsapp?: string | null; notes: string; archived: boolean; contracts: number; activeContracts: number }
type Source = {
  id: string; direction: Dir; clientId: string | null; clientName: string | null; category: string; categoryLabel: string; description: string
  supplier: string | null; amountCents: number; periodicity: keyof typeof PERIODICITIES; costKind: 'fixed' | 'variable' | null; startDate: string
  endDate: string | null; dueDay: number; generateFrom: string; status: keyof typeof SOURCE_STATUS; invoiceRequired: boolean; clientAdBudget: boolean
  notes: string; monthlyEquivalentCents: number; installmentPlan: boolean; installmentCount: number; deliveryDueDate: string | null
  serviceStatus: keyof typeof SERVICE_STATUS; formalizationStatus: keyof typeof FORMALIZATION_STATUS; adminStatusUpdatedAt: string | null
}
type Comparison = { label: string; currentLabel: string; previousLabel: string; rows: { key: string; label: string; current: number; previous: number }[] }
type Overview = {
  ok: true; migrationPending: false; month: string; today: string
  kpis: Record<string, number>
  rateio: { expensesForecastCents: number; expensesPaidOfCompetenceCents: number; hostingForecastCents: number; hostingReceivedCents: number }
  charts: { year: number; yearMonths: MonthTotals[]; previousYearMonths: MonthTotals[]; last12: MonthTotals[]
    categories: Record<Dir, { category: string; label: string; competenceCents: number; cashCents: number }[]> }
  reports: Record<'monthVsPrevious' | 'monthVsSameMonthLastYear' | 'ytdVsPreviousYtd' | 'yearVsPreviousYear', Comparison>
  adminStatusAvailable: boolean; clients: Client[]; sources: Source[]; entries: Entry[]
  audit: { entity: string; entityId: string; action: string; actorRef: string; createdAt: string | null }[]
}
type Tab = 'geral' | 'contratos' | 'receitas' | 'despesas' | 'rateio' | 'receber' | 'pagar' | 'notas' | 'relatorios'
type DrilldownMode = 'month' | 'cash' | 'overdue'
const TABS: { id: Tab; label: string }[] = [
  { id: 'geral', label: 'Visão Geral' }, { id: 'contratos', label: 'Clientes e Contratos' }, { id: 'receitas', label: 'Receitas' },
  { id: 'despesas', label: 'Despesas' }, { id: 'rateio', label: 'Rateio dos Sócios' }, { id: 'receber', label: 'Contas a Receber' }, { id: 'pagar', label: 'Contas a Pagar' },
  { id: 'notas', label: 'Notas Fiscais' }, { id: 'relatorios', label: 'Relatórios' },
]

const ERRORS: Record<string, string> = {
  UNAUTHORIZED: 'Sua sessão administrativa expirou. Entre novamente.', FORBIDDEN: 'Origem não autorizada.', NOT_FOUND: 'Registro não encontrado.',
  MIGRATION_PENDING: 'A migração 0011 (Financeiro) ainda não foi aplicada neste banco.', PROJECT_MIGRATION_PENDING: 'A migração 0015 para projetos parcelados ainda não foi aplicada.', FINANCE_UNAVAILABLE: 'Financeiro indisponível no momento. Tente de novo.',
  DATABASE_NOT_CONFIGURED: 'Banco do CRM não configurado neste ambiente.', INVALID_DATA: 'Dados fora das regras do Financeiro.', INVALID_REQUEST: 'Requisição inválida.',
  INVALID_NAME: 'Informe o nome (mínimo 2 caracteres).', INVALID_COMPANY: 'Empresa muito longa.', INVALID_NOTES: 'Observações muito longas.',
  CLIENT_REQUIRED: 'Selecione o cliente.', INVALID_CLIENT: 'Cliente inválido.', CLIENT_NOT_FOUND: 'Cliente não encontrado.', CLIENT_ARCHIVED: 'Cliente arquivado: reative antes.',
  INVALID_CATEGORY: 'Selecione a categoria.', INVALID_DESCRIPTION: 'Informe a descrição (mínimo 2 caracteres).', INVALID_SUPPLIER: 'Fornecedor muito longo.',
  INVALID_AMOUNT: 'Valor inválido. Use o formato 1.234,56 (maior que zero).', INVALID_PERIODICITY: 'Selecione a periodicidade.', INVALID_COST_KIND: 'Indique se a despesa é fixa ou variável.',
  INVALID_START_DATE: 'Data de início inválida.', INVALID_END_DATE: 'Data de término inválida (não pode ser antes do início).', INVALID_DUE_DAY: 'Dia de vencimento entre 1 e 31.',
  INVALID_WHATSAPP: 'Informe um WhatsApp brasileiro com DDD ou deixe o campo vazio.',
  INVALID_GENERATE_FROM: 'O mês inicial de cobrança deve estar entre o início e o término.', INVALID_SETTLED_ON: 'Data inválida (não pode ser futura).',
  FINAL_PAYMENT_EXPENSE_ONLY: 'A quitação pelo valor real está disponível apenas para despesas.',
  INVALID_IDEMPOTENCY_KEY: 'Abra o formulário de novo.', AMOUNT_EXCEEDS_BALANCE: 'O valor é maior que o saldo em aberto.', ENTRY_ALREADY_SETTLED: 'Este lançamento já está quitado.',
  ENTRY_CANCELLED: 'Lançamento cancelado.', ENTRY_HAS_SETTLEMENTS: 'Há movimentos registrados: estorne-os antes.', IDEMPOTENCY_KEY_REUSED: 'Movimento já registrado com outros dados. Abra o formulário de novo.',
  REASON_REQUIRED: 'Informe o motivo (mínimo 3 caracteres).', SOURCE_ENDED: 'Contrato encerrado não pode ser reativado.', INVALID_DUE_DATE: 'Vencimento inválido.',
  INVALID_INVOICE_STATUS: 'Situação da nota inválida.', INVOICE_NUMBER_AND_DATE_REQUIRED: 'Nota emitida exige número e data de emissão.', INVALID_ISSUED_ON: 'Data de emissão inválida.',
  INVALID_INSTALLMENT_COUNT: 'Escolha de 1 a 5 parcelas.', INVALID_INSTALLMENT: 'Parcela inválida.',
  INVALID_INSTALLMENT_AMOUNT: 'Informe um valor positivo para cada parcela.',
  INSTALLMENT_DATES_OUT_OF_ORDER: 'As datas das parcelas devem estar em ordem cronológica.',
  INSTALLMENTS_TOTAL_MISMATCH: 'A soma das parcelas deve ser exatamente igual ao valor do contrato.',
  INVALID_PROJECT_KIND: 'O parcelamento personalizado é exclusivo de receitas avulsas.',
  INVALID_DELIVERY_DATE: 'O prazo de entrega não pode ser anterior ao início do projeto.',
  PROJECT_INSTALLMENT_AMOUNT_LOCKED: 'O valor de cada parcela faz parte do total contratado. Para alterar a distribuição, ajuste o plano completo.',
  PROJECT_INSTALLMENT_CANNOT_CANCEL: 'Não é possível cancelar apenas uma parcela sem revisar o total do contrato.',
  INVALID_SERVICE_STATUS: 'Situação do serviço inválida.', INVALID_FORMALIZATION_STATUS: 'Situação do contrato inválida.',
  ADMIN_STATUS_MIGRATION_PENDING: 'Situação do serviço e do contrato ainda indisponível: aguardando a migração 0012 no banco.',
  ADMIN_STATUS_ONLY_FOR_CONTRACTS: 'Situação do serviço/contrato só se aplica a receitas.',
  INVALID_INVOICE_NUMBER: 'Número muito longo.', INVALID_EXTERNAL_REF: 'Referência muito longa.', INVOICE_ONLY_FOR_RECEIVABLES: 'Nota fiscal só para receitas.',
}
const explain = (code: unknown) => (typeof code === 'string' && ERRORS[code]) || 'Não foi possível concluir. Tente de novo.'
const SERVICE_TONE: Record<string, string> = { unknown: 'muted', not_started: 'info', in_progress: 'ok', paused: 'warn', ended: 'muted' }
const FORMAL_TONE: Record<string, string> = { unknown: 'muted', not_sent: 'info', sent: 'info', awaiting_signature: 'sign', signed: 'ok', no_formal_contract: 'muted' }
const STATE_TONE: Record<string, string> = { settled: 'ok', partial: 'warn', overdue: 'bad', forecast: 'muted', open: 'info', cancelled: 'muted' }
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16)))

/** Valores curtos para eixos: R$ 1,2 mil / R$ 3,4 mi. */
function compact(cents: number): string {
  const v = cents / 100
  const a = Math.abs(v)
  if (a >= 1_000_000) return 'R$ ' + (v / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi'
  if (a >= 1_000) return 'R$ ' + (v / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil'
  return 'R$ ' + v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })
}

// ───────────────────────── gráficos (SVG simples, responsivos) ─────────────────────────

type Series = { name: string; color: string; values: number[] }
function BarChart({ labels, series, title }: { labels: string[]; series: Series[]; title: string }) {
  const W = 720, H = 230, L = 64, B = 26, T = 12
  const all = series.flatMap(s => s.values)
  const empty = all.every(v => v === 0)
  const max = Math.max(0, ...all), min = Math.min(0, ...all)
  const span = max - min || 1
  const y = (v: number) => T + (H - T - B) * (1 - (v - min) / span)
  const group = (W - L - 8) / labels.length
  const bw = Math.max(3, Math.min(18, (group - 6) / series.length))
  const ticks = [max, (max + min) / 2, min].filter((v, i, a) => a.indexOf(v) === i)
  return <figure className="crm-fin-chart">
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} preserveAspectRatio="xMidYMid meet">
      {ticks.map(t => <g key={t}><line x1={L} x2={W - 4} y1={y(t)} y2={y(t)} stroke="#334058" strokeOpacity=".5" strokeDasharray="4 6"/>
        <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#8195ac">{compact(t)}</text></g>)}
      <line x1={L} x2={W - 4} y1={y(0)} y2={y(0)} stroke="#4a5b75"/>
      {labels.map((label, i) => <g key={label + i}>
        {series.map((s, j) => {
          const v = s.values[i] ?? 0
          const x = L + i * group + (group - bw * series.length) / 2 + j * bw
          return <rect key={s.name} x={x} width={bw - 1} y={Math.min(y(v), y(0))} height={Math.max(v === 0 ? 0 : 1, Math.abs(y(v) - y(0)))}
            fill={s.color} rx="2"><title>{s.name + ' · ' + label + ': ' + formatCents(v)}</title></rect>
        })}
        <text x={L + i * group + group / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="#8195ac">{label}</text>
      </g>)}
    </svg>
    <figcaption className="crm-fin-legend">{series.map(s => <span key={s.name}><i style={{ background: s.color }}/>{s.name}</span>)}
      {empty && <em>Sem movimentos no período — R$ 0,00.</em>}</figcaption>
  </figure>
}

function LineChart({ labels, series, title }: { labels: string[]; series: Series[]; title: string }) {
  const W = 720, H = 230, L = 64, B = 26, T = 12
  const all = series.flatMap(s => s.values)
  const max = Math.max(1, ...all)
  const x = (i: number) => L + ((W - L - 16) * i) / Math.max(1, labels.length - 1)
  const y = (v: number) => T + (H - T - B) * (1 - v / max)
  return <figure className="crm-fin-chart">
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} preserveAspectRatio="xMidYMid meet">
      {[max, max / 2, 0].map(t => <g key={t}><line x1={L} x2={W - 4} y1={y(t)} y2={y(t)} stroke="#334058" strokeOpacity=".5" strokeDasharray="4 6"/>
        <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#8195ac">{compact(all.every(v => v === 0) ? 0 : t)}</text></g>)}
      {series.map(s => <g key={s.name}>
        <path d={s.values.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ')} fill="none" stroke={s.color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"/>
        {s.values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="3.5" fill={s.color}><title>{s.name + ' · ' + labels[i] + ': ' + formatCents(v)}</title></circle>)}
      </g>)}
      {labels.map((label, i) => <text key={label + i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#8195ac">{label}</text>)}
    </svg>
    <figcaption className="crm-fin-legend">{series.map(s => <span key={s.name}><i style={{ background: s.color }}/>{s.name}</span>)}
      {all.every(v => v === 0) && <em>Sem dados no período — R$ 0,00.</em>}</figcaption>
  </figure>
}

function CategoryBars({ rows, empty, firstBasis = 'Competência' }: { rows: { label: string; competenceCents: number; cashCents: number }[]; empty: string; firstBasis?: string }) {
  const max = Math.max(1, ...rows.flatMap(r => [r.competenceCents, r.cashCents]))
  if (!rows.length) return <p className="crm-fin-empty">{empty}</p>
  return <div className="crm-fin-cats">{rows.map(r => <div key={r.label} className="crm-fin-cat">
    <div className="crm-fin-cat-head"><span>{r.label}</span><strong>{formatCents(r.competenceCents)}</strong></div>
    <div className="crm-fin-track" title={firstBasis + ': ' + formatCents(r.competenceCents)}><i style={{ width: (100 * r.competenceCents / max) + '%' }}/></div>
    <div className="crm-fin-track crm-fin-track-cash" title={'Caixa: ' + formatCents(r.cashCents)}><i style={{ width: (100 * r.cashCents / max) + '%' }}/></div>
    <small>Caixa no mês: {formatCents(r.cashCents)}</small>
  </div>)}</div>
}

// ───────────────────────── peças de formulário ─────────────────────────

function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return <label className="crm-fin-field" data-wide={wide || undefined}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}
function MoneyInput({ value, onChange, name, required = true }: { value: string; onChange: (v: string) => void; name: string; required?: boolean }) {
  const invalid = value !== '' && parseMoneyToCents(value) === null
  return <><input name={name} inputMode="decimal" autoComplete="off" placeholder="0,00" value={value} required={required} aria-invalid={invalid || undefined}
    onChange={e => onChange(e.target.value.replace(/[^\d.,R$\s]/g, ''))}/>{invalid && <em className="crm-fin-inline-error">Use o formato 1.234,56</em>}</>
}

function Modal({ title, onClose, children, longForm = false }: { title: string; onClose: () => void; children: ReactNode; longForm?: boolean }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const dialog = dialogRef.current
    const scroller = scrollerRef.current
    if (!dialog || !scroller) return
    const previousFocus = document.activeElement as HTMLElement | null
    const originalHtmlOverflow = document.documentElement.style.overflow
    const originalBodyOverflow = document.body.style.overflow

    // showModal coloca o formulário na top layer nativa do navegador:
    // fica acima de qualquer card ou container rolável do CRM.
    if (!dialog.open) dialog.showModal()
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'

    // Listener não-passivo em DOCUMENTO, não no backdrop, para capturar
    // trackpad/mouse mesmo quando o navegador tenta rolar outro elemento.
    const wheelToDialog = (event: WheelEvent) => {
      if (!dialog.open || event.ctrlKey) return // preserva gesto de zoom
      event.preventDefault()
      const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1
      scroller.scrollTop += event.deltaY * factor
      scroller.scrollLeft += event.deltaX * factor
    }
    const stopBackgroundTouch = (event: TouchEvent) => {
      if (dialog.open && !scroller.contains(event.target as Node)) event.preventDefault()
    }
    document.addEventListener('wheel', wheelToDialog, { passive: false, capture: true })
    document.addEventListener('touchmove', stopBackgroundTouch, { passive: false, capture: true })

    return () => {
      document.removeEventListener('wheel', wheelToDialog, true)
      document.removeEventListener('touchmove', stopBackgroundTouch, true)
      if (dialog.open) dialog.close()
      document.documentElement.style.overflow = originalHtmlOverflow
      document.body.style.overflow = originalBodyOverflow
      previousFocus?.focus?.()
    }
  }, [])

  const modal = <dialog ref={dialogRef} className="crm-modal crm-fin-modal crm-fin-native-dialog"
    data-long-form={longForm || undefined} aria-label={title}
    onCancel={event => { event.preventDefault(); onCloseRef.current() }}
    onMouseDown={event => {
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) onCloseRef.current()
    }}>
    <div className="crm-fin-modal-head">
      <h2>{title}</h2>
      <button type="button" className="crm-icon-btn" aria-label="Fechar" onClick={() => onCloseRef.current()}>✕</button>
    </div>
    <div ref={scrollerRef} className="crm-fin-modal-body" tabIndex={0} aria-label="Conteúdo rolável do formulário">
      {children}
    </div>
  </dialog>

  // Mantemos o portal dentro do CRM para herdar a identidade visual.
  // O <dialog>.showModal() é renderizado na top layer, fora de quaisquer
  // contextos de empilhamento ou scroll de ancestrais.
  const root = typeof document !== 'undefined' ? document.getElementById('cassiellos-crm') : null
  return root ? createPortal(modal, root) : modal
}

// ───────────────────────── painel ─────────────────────────

type Dialog =
  | { kind: 'client'; client?: Client }
  | { kind: 'source'; direction: Dir; source?: Source; clientId?: string }
  | { kind: 'settle'; entry: Entry; key: string }
  | { kind: 'entry'; entry: Entry }
  | { kind: 'invoice'; entry: Entry }
  | { kind: 'history'; entry: Entry }
  | { kind: 'end'; source: Source }
  | null

export default function FinancePanel() {
  const [tab, setTab] = useState<Tab>('geral')
  const [drilldown, setDrilldown] = useState<DrilldownMode>('month')
  // Navegação financeira secundária, sem criar outra barra inferior junto ao menu global.
  const [mobileAreasOpen,setMobileAreasOpen] = useState(false)
  const [mobileFiltersOpen,setMobileFiltersOpen] = useState(false)
  const mobileTabsRef = useRef<HTMLElement>(null)
  // Receitas: recorte mensal por Vencimento (padrão) ou Competência — só apresentação (lib/crm/finance/month-filter.ts).
  const [revenueBasis, setRevenueBasis] = useState<MonthBasis>('due')
  const tabsRef = useRef<HTMLElement>(null)
  const navigateTo = (destination: Tab, mode: DrilldownMode = 'month') => {
    setTab(destination)
    setMobileAreasOpen(false)
    if (destination === 'rateio') setFilters({ client: '', category: '', source: '' })
    setDrilldown(mode)
    // Rola até a navegação visível do dispositivo, sem depender de abas ocultas no celular.
    requestAnimationFrame(() => {
      const mobile = window.matchMedia('(max-width: 830px)').matches
      const target = mobile ? mobileTabsRef.current : tabsRef.current
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }
  // O Financeiro da Cassiellos começou em 2026; o filtro visível fica em 2026–2030.
  const MIN_FINANCE_MONTH = '2026-01'
  const MAX_FINANCE_MONTH = '2030-12'
  const limitFinanceMonth = (value: string) => value < MIN_FINANCE_MONTH ? MIN_FINANCE_MONTH : value > MAX_FINANCE_MONTH ? MAX_FINANCE_MONTH : value
  const [month, setMonth] = useState(() => limitFinanceMonth(todayInBrazil().slice(0, 7)))
  const [filters, setFilters] = useState({ client: '', category: '', source: '' })
  const activeFilterCount = [filters.client,filters.category,filters.source].filter(Boolean).length
  const inMoreFinanceArea = !(['geral','receitas','despesas'] as Tab[]).includes(tab)
  // Cada resposta fica ligada à consulta (filtros) que a produziu. Os números só aparecem quando essa chave é a dos
  // filtros atuais — nunca valores de um período sob o rótulo de outro.
  const [result, setResult] = useState<{ key: string; body: Overview } | null>(null)
  const [pending, setPending] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<{ key: string; text: string } | null>(null)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  const inflight = useRef<AbortController | null>(null)
  const queryKey = useMemo(() => {
    const q = new URLSearchParams({ month })
    if (filters.client) q.set('client', filters.client)
    if (filters.category) q.set('category', filters.category)
    if (filters.source) q.set('source', filters.source)
    return q.toString()
  }, [month, filters])

  const load = useCallback(() => {
    // Só a consulta mais recente vale: a anterior é abortada e, se ainda assim responder, é descartada.
    const id = ++seq.current
    inflight.current?.abort()
    const ctrl = new AbortController()
    inflight.current = ctrl
    const key = queryKey
    setLoading(true)
    setLoadError(null)
    fetch('/api/crm/finance?' + key, { cache: 'no-store', credentials: 'same-origin', signal: ctrl.signal })
      .then(r => r.json().then(body => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (id !== seq.current) return
        if (!ok) { setResult(null); setLoadError({ key, text: explain(body?.error) }); return }
        if (body.migrationPending) { setPending(true); setResult(null); return }
        if (!body.kpis || typeof body.month !== 'string') { setResult(null); setLoadError({ key, text: explain(null) }); return }
        setPending(false); setResult({ key, body: body as Overview })
      })
      .catch(() => { if (id === seq.current && !ctrl.signal.aborted) { setResult(null); setLoadError({ key, text: 'Não foi possível consultar o Financeiro. Nenhum valor está sendo exibido até a consulta funcionar.' }) } })
      .finally(() => { if (id === seq.current) setLoading(false) })
  }, [queryKey])
  useEffect(() => { load(); return () => inflight.current?.abort() }, [load])

  // Dados válidos para os filtros atuais (ou nada). Durante a troca de filtros, nada antigo é mostrado.
  const data = result && result.key === queryKey ? result.body : null
  // Listas dos seletores (clientes/fontes) não são números: mantêm as opções enquanto carrega.
  const options = result?.body ?? null

  async function post(body: Record<string, unknown>, success: string): Promise<boolean> {
    setBusy(true); setMessage(null)
    try {
      const r = await fetch('/api/crm/finance', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const res = await r.json().catch(() => ({}))
      if (!r.ok) { setMessage({ kind: 'error', text: explain(res.error) }); return false }
      setMessage({ kind: 'ok', text: res.duplicate ? 'Movimento já estava registrado — nada foi duplicado.' : success })
      load()
      return true
    } catch { setMessage({ kind: 'error', text: 'Falha de conexão. Nada foi alterado se não houver confirmação.' }); return false }
    finally { setBusy(false) }
  }

  const today = data?.today ?? todayInBrazil()
  const k = data?.kpis ?? {}
  const v = (key: string) => k[key] ?? 0
  const activeClients = useMemo(() => (data?.clients ?? []).filter(c => !c.archived), [data])
  const entries = data?.entries ?? []
  const byDir = (d: Dir) => entries.filter(e => e.direction === d)

  if (pending) return <section className="crm-card crm-panel crm-fin">
    <div className="crm-info-box"><strong>Financeiro aguardando a migração 0011.</strong> O código já está publicado, mas as tabelas do Financeiro
      ainda não existem neste banco. Nenhum dado foi criado nem alterado. Depois da aplicação autorizada da migração
      <code> db/migrations/0011_finance.sql</code>, esta tela passa a funcionar sem nova publicação.</div>
    <Kpis v={() => 0}/>
  </section>

  return <div className="crm-fin">
    <nav ref={tabsRef} className="crm-fin-tabs" aria-label="Seções do Financeiro">
      {TABS.map(t => <button key={t.id} type="button" data-active={tab === t.id} aria-current={tab === t.id ? 'page' : undefined} onClick={() => navigateTo(t.id)}>{t.label}</button>)}
    </nav>
    <nav ref={mobileTabsRef} className="crm-fin-mobile-nav" aria-label="Navegação do Financeiro no celular">
      <div className="crm-fin-mobile-primary">
        {([{id:'geral',label:'Resumo'},{id:'receitas',label:'Receitas'},{id:'despesas',label:'Despesas'}] as const)
          .map(item=><button key={item.id} type="button" data-active={tab===item.id}
            aria-current={tab===item.id?'page':undefined} onClick={()=>navigateTo(item.id)}>{item.label}</button>)}
        <button type="button" data-active={inMoreFinanceArea} aria-expanded={mobileAreasOpen}
          aria-controls="crm-fin-mobile-areas" onClick={()=>setMobileAreasOpen(v=>!v)}>
          Mais <span aria-hidden="true">{mobileAreasOpen?'⌃':'⌄'}</span>
        </button>
      </div>
      {mobileAreasOpen&&<div id="crm-fin-mobile-areas" className="crm-fin-mobile-areas">
        {TABS.filter(item=>!(['geral','receitas','despesas'] as Tab[]).includes(item.id))
          .map(item=><button type="button" key={item.id} data-active={tab===item.id}
            aria-current={tab===item.id?'page':undefined} onClick={()=>navigateTo(item.id)}>{item.label}<span aria-hidden="true">›</span></button>)}
      </div>}
      {inMoreFinanceArea&&!mobileAreasOpen&&<p className="crm-fin-current-area">Área atual: <strong>{TABS.find(x=>x.id===tab)?.label}</strong></p>}
    </nav>

    <section className="crm-fin-filters" aria-label="Filtros">
      <Field label="Mês"><div className="crm-fin-month">
        <button type="button" className="crm-btn" aria-label="Mês anterior" disabled={month <= MIN_FINANCE_MONTH} onClick={() => setMonth(limitFinanceMonth(addMonths(month, -1)))}>‹</button>
        <input type="month" value={month} min={MIN_FINANCE_MONTH} max={MAX_FINANCE_MONTH} onChange={e => e.target.value && setMonth(limitFinanceMonth(e.target.value))} aria-label="Mês de referência"/>
        <button type="button" className="crm-btn" aria-label="Próximo mês" disabled={month >= MAX_FINANCE_MONTH} onClick={() => setMonth(limitFinanceMonth(addMonths(month, 1)))}>›</button>
      </div></Field>
      <button type="button" className="crm-fin-mobile-filter-toggle" aria-expanded={mobileFiltersOpen}
        aria-controls="crm-fin-advanced-fields" onClick={()=>setMobileFiltersOpen(v=>!v)}>
        <span aria-hidden="true">☷</span>
        <span>Filtrar por cliente, categoria ou fonte</span>
        {activeFilterCount>0&&<strong className="crm-fin-filter-count">{activeFilterCount}</strong>}
        <span aria-hidden="true">{mobileFiltersOpen?'⌃':'⌄'}</span>
      </button>
      <div className="crm-fin-advanced-fields" id="crm-fin-advanced-fields" data-open={mobileFiltersOpen}>
      <Field label="Ano"><select value={month.slice(0, 4)} onChange={e => setMonth(e.target.value + '-' + month.slice(5, 7))}>
        {[2026, 2027, 2028, 2029, 2030].map(y => <option key={y} value={String(y)}>{y}</option>)}</select></Field>
      <Field label="Cliente"><select value={filters.client} onChange={e => setFilters({ ...filters, client: e.target.value })}>
        <option value="">Todos</option>{(options?.clients ?? []).map(c => <option key={c.id} value={c.id}>{c.name}{c.archived ? ' (arquivado)' : ''}</option>)}</select></Field>
      <Field label="Categoria"><select value={filters.category} onChange={e => setFilters({ ...filters, category: e.target.value })}>
        <option value="">Todas</option>
        <optgroup label="Receitas">{Object.entries(REVENUE_CATEGORIES).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</optgroup>
        <optgroup label="Despesas">{Object.entries(EXPENSE_CATEGORIES).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</optgroup></select></Field>
      <Field label="Fonte de receita / despesa"><select value={filters.source} onChange={e => setFilters({ ...filters, source: e.target.value })}>
        <option value="">Todas</option>{(options?.sources ?? []).map(s => <option key={s.id} value={s.id}>{(s.direction === 'in' ? 'Receita · ' : 'Despesa · ') + s.description}</option>)}</select></Field>
      {(filters.client || filters.category || filters.source) && <button type="button" className="crm-btn crm-fin-clear-filters" onClick={() => setFilters({ client: '', category: '', source: '' })}>Limpar filtros</button>}
      </div>
    </section>

    {message && <p className="crm-fin-message" data-kind={message.kind} role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</p>}
    {!data && loading && <section className="crm-card crm-panel crm-fin-loading" role="status" aria-live="polite" aria-busy="true">
      <span className="crm-fin-spinner" aria-hidden="true"/><div><strong>Carregando {monthLabel(month)}{filters.client || filters.category || filters.source ? ' com os filtros escolhidos' : ''}…</strong>
      <small>Os valores aparecem assim que o Neon responder. Nenhum número de outro período é exibido.</small></div></section>}
    {!data && !loading && loadError && loadError.key === queryKey && <section className="crm-card crm-panel crm-fin-loading" role="alert" data-error>
      <div><strong>Não foi possível carregar o Financeiro.</strong><small>{loadError.text}</small></div>
      <button type="button" className="crm-btn" onClick={load}>Tentar de novo</button></section>}
    {data && loading && <p className="crm-fin-refresh" role="status">Atualizando…</p>}

    {data && tab === 'geral' && <Overview data={data} v={v} onNavigate={navigateTo}/>}
    {data && tab === 'contratos' && <Contracts data={data} month={month} setDialog={setDialog} post={post} busy={busy}/>}
    {data && tab === 'receitas' && (drilldown === 'cash'
      ? <CashActivity data={data} direction="in" month={month} setDialog={setDialog} onBack={() => setDrilldown('month')}/>
      : <RevenueMonth list={byDir('in')} month={month} basis={revenueBasis} onBasis={setRevenueBasis} setDialog={setDialog}/>)}
    {data && tab === 'despesas' && <Expenses data={data} month={month} setDialog={setDialog} post={post} busy={busy}/>}
    {data && tab === 'rateio' && <PartnerRateio month={month} values={data.rateio} onNavigate={navigateTo}/>}
    {data && tab === 'receber' && <MonthlyPending data={data} month={month} direction="in" setDialog={setDialog}
      onlyOverdue={drilldown === 'overdue'} onReset={() => setDrilldown('month')}/>}
    {data && tab === 'pagar' && (drilldown === 'cash'
      ? <CashActivity data={data} direction="out" month={month} setDialog={setDialog} onBack={() => setDrilldown('month')}/>
      : <MonthlyPending data={data} month={month} direction="out" setDialog={setDialog}
          onlyOverdue={drilldown === 'overdue'} onReset={() => setDrilldown('month')}/>)}
    {data && tab === 'notas' && <Invoices data={data} month={month} setDialog={setDialog}/>}
    {data && tab === 'relatorios' && <Reports data={data}/>}

    {dialog?.kind === 'client' && <ClientDialog dialog={dialog} onClose={() => setDialog(null)} post={post} busy={busy}/>}
    {dialog?.kind === 'source' && <SourceDialog dialog={dialog} clients={activeClients} today={today} adminAvailable={data?.adminStatusAvailable === true} onClose={() => setDialog(null)} post={post} busy={busy}/>}
    {dialog?.kind === 'settle' && <SettleDialog dialog={dialog} today={today} onClose={() => setDialog(null)} post={post} busy={busy}/>}
    {dialog?.kind === 'entry' && <EntryDialog entry={dialog.entry} onClose={() => setDialog(null)} post={post} busy={busy}/>}
    {dialog?.kind === 'invoice' && <InvoiceDialog entry={dialog.entry} today={today} onClose={() => setDialog(null)} post={post} busy={busy}/>}
    {dialog?.kind === 'end' && <EndDialog source={dialog.source} today={today} onClose={() => setDialog(null)} post={post} busy={busy}/>}
    {dialog?.kind === 'history' && <HistoryDialog entry={dialog.entry} onClose={() => setDialog(null)} post={post} busy={busy}/>}
  </div>
}


/** Rateio apenas consultivo: não cria movimentos financeiros nem simula transferência bancária. */
function PartnerRateio({ month, values, onNavigate }: {
  month: string
  values: Overview['rateio']
  onNavigate: (destination: Tab, mode?: DrilldownMode) => void
}) {
  const split = splitAgencyExpenseFunding({
    expensesForecastCents: values.expensesForecastCents,
    hostingForecastCents: values.hostingForecastCents,
    hostingReceivedCents: values.hostingReceivedCents,
  })
  const metrics = [
    ['Despesas do mês', values.expensesForecastCents, 'Competência · contas previstas, incluindo as já pagas'],
    ['Hospedagens consideradas no rateio', values.hostingForecastCents, 'Previsão integral de hospedagens · descontada mesmo antes do recebimento'],
    ['Hospedagens já recebidas', values.hostingReceivedCents, 'Apenas informativo · não muda o rateio projetado'],
    ['Total a dividir entre os sócios', split.projectedFundingCents, 'Despesas previstas menos todas as hospedagens previstas'],
  ] as const
  return <div className="crm-fin-rateio">
    <section className="crm-card crm-panel">
      <div className="crm-panel-title">Rateio de despesas dos sócios — {monthLabel(month)}</div>
      <div className="crm-panel-subtitle">Fechamento projetado · acerto de referência no dia 10. Consideramos todas as hospedagens previstas como recebidas para calcular o rateio, mesmo que ainda estejam pendentes. Outras receitas não entram neste abatimento.</div>
      <div className="crm-fin-share-metrics">
        {metrics.map(([label, amount, detail]) => <div key={label} className="crm-fin-share-metric">
          <span>{label}</span><strong>{formatCents(amount)}</strong><small>{detail}</small>
        </div>)}
      </div>
      <div className="crm-fin-share-equation" role="status">Despesas previstas ({formatCents(values.expensesForecastCents)}) − todas as hospedagens previstas ({formatCents(values.hostingForecastCents)}) = <strong>{formatCents(split.projectedFundingCents)} a dividir</strong></div>
      <div className="crm-fin-share-partners">
        <div><span>Daniel Barcelos · 50%</span><strong>{formatCents(split.danielProjectedCents)}</strong><small>Contribuição projetada para o acerto do dia 10</small></div>
        <div><span>Guilherme Cassim · 50%</span><strong>{formatCents(split.guilhermeProjectedCents)}</strong><small>Contribuição projetada para o acerto do dia 10</small></div>
      </div>
      {split.hostingPendingCents > 0 && <p className="crm-fin-share-note">
        Hospedagens ainda não recebidas: {formatCents(split.hostingPendingCents)}. Esse valor já foi descontado no rateio acima, por escolha dos sócios; ele continua pendente nas contas a receber e não entrou automaticamente no caixa.
      </p>}
      {values.hostingForecastCents > values.expensesForecastCents && <p className="crm-fin-share-note">
        As hospedagens previstas excedem as despesas em {formatCents(values.hostingForecastCents - values.expensesForecastCents)}. O rateio projetado é zero, sem representar lucro distribuído ou recebimento confirmado.
      </p>}
      <p className="crm-fin-share-note">Despesas da competência já pagas: {formatCents(values.expensesPaidOfCompetenceCents)}. Lorena e contabilidade, quando cadastradas, já integram as despesas previstas e não são somadas em duplicidade. Este rateio é uma simulação de fechamento, não um saldo de caixa nem um registro de aportes realizados. Remuneração de prestadores, pró-labore e distribuição de lucro são conceitos diferentes.</p>
      <div className="crm-fin-actions">
        <button type="button" className="crm-btn" onClick={() => onNavigate('receitas')}>Conferir receitas e hospedagens</button>
        <button type="button" className="crm-btn" onClick={() => onNavigate('despesas')}>Conferir despesas</button>
      </div>
    </section>
  </div>
}

function Kpis({ v, onNavigate, rateio, dueOpen }: { v: (key: string) => number; onNavigate?: (tab: Tab, mode?: DrilldownMode) => void; rateio?: Overview['rateio']; dueOpen?: number }) {
  // Só projeções visuais: nenhuma retirada dos sócios é lançada no Financeiro.
  const result = v('resultCashCents')
  const distributable = Math.max(0, result)
  const daniel = Math.ceil(distributable / 2)
  const guilherme = distributable - daniel
  const expenseSplit = rateio ? splitAgencyExpenseFunding({
    expensesForecastCents: rateio.expensesForecastCents,
    hostingForecastCents: rateio.hostingForecastCents,
    hostingReceivedCents: rateio.hostingReceivedCents,
  }) : null
  const allExpensesPaid = v('expensesForecastCents') > 0 && v('payableMonthCents') === 0
  type Tone = 'default' | 'green' | 'orange' | 'red'
  type Card = { label: string; cents: number; sub: string; extra?: string; tab?: Tab; mode?: DrilldownMode; tone: Tone }
  const cards: Card[] = [
    { label: 'A receber no mês', cents: dueOpen ?? v('receivableMonthCents'), sub: 'Cobranças com vencimento neste mês (não recebidas)',
      extra: 'Em aberto até o mês: ' + formatCents(v('receivableOpenTotalCents')), tab: 'receber', tone: 'default' },
    { label: 'Receita recebida', cents: v('revenueReceivedCashCents'), sub: 'Caixa · entrou no mês',
      extra: 'Da competência do mês: ' + formatCents(v('revenueReceivedOfCompetenceCents')), tab: 'receitas', mode: 'cash', tone: 'green' },
    { label: 'Despesas previstas', cents: v('expensesForecastCents'), sub: 'Competência · contas do mês',
      tab: 'despesas', tone: 'orange' },
    { label: 'Despesas pagas', cents: v('expensesPaidCashCents'), sub: 'Caixa · saiu no mês',
      extra: allExpensesPaid ? 'Despesas da competência quitadas' : 'Há despesas da competência a pagar',
      tab: 'pagar', mode: 'cash', tone: allExpensesPaid ? 'green' : 'orange' },
    { label: 'Resultado do mês (caixa)', cents: result, sub: 'Recebido − pago no mês',
      extra: 'Por competência: ' + formatCents(v('resultCompetenceCents')), tab: 'relatorios', tone: 'default' },
    { label: 'Em atraso (hoje)', cents: v('overdueReceivableCents'),
      sub: v('overdueReceivableCount') + ' cobrança(s) após o vencimento útil',
      extra: 'A pagar vencido: ' + formatCents(v('overduePayableCents')),
      tab: v('overdueReceivableCents') > 0 || v('overduePayableCents') === 0 ? 'receber' : 'pagar',
      mode: 'overdue', tone: v('overdueReceivableCents') > 0 || v('overduePayableCents') > 0 ? 'red' : 'green' },
  ]
  return <div className="crm-fin-kpis">
    {cards.map(card => {
      const body = <>
        <span>{card.label}</span><strong>{formatCents(card.cents)}</strong><small>{card.sub}</small>
        {card.extra && <small className="crm-fin-kpi-extra">{card.extra}</small>}
        {onNavigate && card.tab && <span className="crm-fin-kpi-open" aria-hidden="true">Ver detalhes <span>↗</span></span>}
      </>
      return onNavigate && card.tab
        ? <button key={card.label} type="button" className="crm-card crm-fin-kpi crm-fin-kpi-link"
            data-tone={card.tone} data-negative={card.cents < 0 || undefined}
            onClick={() => onNavigate(card.tab!, card.mode)}
            aria-label={card.label + ': ' + formatCents(card.cents) + '. Abrir detalhes.'}>{body}</button>
        : <div key={card.label} className="crm-card crm-fin-kpi"
            data-tone={card.tone} data-negative={card.cents < 0 || undefined}>{body}</div>
    })}
    <div className="crm-card crm-fin-kpi crm-fin-kpi-partner-combined" data-tone="green">
      <span>Daniel + Guilherme · Distribuição</span>
      <div className="crm-fin-kpi-partner-values">
        <div><small>Daniel Barcelos · 50%</small><strong>{formatCents(daniel)}</strong></div>
        <div><small>Guilherme Cassim · 50%</small><strong>{formatCents(guilherme)}</strong></div>
      </div>
      <small>50% da sobra positiva de caixa para cada um.</small>
      <small className="crm-fin-kpi-extra">Simulação, não é pró-labore nem retirada registrada.</small>
    </div>
    {onNavigate
      ? <button type="button" className="crm-card crm-fin-kpi crm-fin-kpi-link" data-tone="orange"
          onClick={() => onNavigate('rateio')}
          aria-label={'Rateio das despesas dos sócios: ' + formatCents(expenseSplit?.projectedFundingCents ?? 0) + '. Abrir Rateio dos Sócios.'}>
          <span>Rateio das despesas · Sócios</span>
          <strong>{formatCents(expenseSplit?.projectedFundingCents ?? 0)}</strong>
          <small>Daniel: {formatCents(expenseSplit?.danielProjectedCents ?? 0)} · Guilherme: {formatCents(expenseSplit?.guilhermeProjectedCents ?? 0)}</small>
          <small className="crm-fin-kpi-extra">Despesas − hospedagens previstas · acerto dia 10</small>
          <span className="crm-fin-kpi-open" aria-hidden="true">Ver rateio dos sócios <span>↗</span></span>
        </button>
      : <div className="crm-card crm-fin-kpi" data-tone="orange">
          <span>Rateio das despesas · Sócios</span><strong>{formatCents(expenseSplit?.projectedFundingCents ?? 0)}</strong>
          <small>Daniel: {formatCents(expenseSplit?.danielProjectedCents ?? 0)} · Guilherme: {formatCents(expenseSplit?.guilhermeProjectedCents ?? 0)}</small>
          <small>Despesas − hospedagens previstas</small>
        </div>}
    {onNavigate
      ? <button type="button" className="crm-card crm-fin-kpi crm-fin-kpi-link" onClick={() => onNavigate('contratos')}
          aria-label={'Contratos recorrentes ativos: ' + v('activeRecurringContracts') + '. Abrir clientes e contratos.'}>
          <span>Contratos recorrentes ativos</span><strong>{v('activeRecurringContracts')}</strong>
          <small>Equivalente mensal: {formatCents(v('recurringMonthlyCents'))}</small>
          <span className="crm-fin-kpi-open" aria-hidden="true">Ver clientes e contratos <span>↗</span></span>
        </button>
      : <div className="crm-card crm-fin-kpi"><span>Contratos recorrentes ativos</span>
          <strong>{v('activeRecurringContracts')}</strong>
          <small>Equivalente mensal: {formatCents(v('recurringMonthlyCents'))}</small></div>}
  </div>
}

/**
 * Resumo operacional do Financeiro em telas pequenas.
 * Os números vêm das mesmas consultas reais do desktop, sem estimativas locais.
 * "A receber" usa vencimento; "Recebido" e "Pago" são movimentos reais de caixa.
 */
function MobileFinanceOverview({ v, dueOpen, onNavigate, rateio }: {
  v: (key:string)=>number
  dueOpen:number
  onNavigate:(tab:Tab,mode?:DrilldownMode)=>void
  rateio:Overview['rateio']
}) {
  const projected = splitAgencyExpenseFunding({
    expensesForecastCents:rateio.expensesForecastCents,
    hostingForecastCents:rateio.hostingForecastCents,
    hostingReceivedCents:rateio.hostingReceivedCents,
  })
  const core: {label:string;value:number;tone:string;hint:string;dest:Tab;mode?:DrilldownMode}[] = [
    {label:'Recebido',value:v('revenueReceivedCashCents'),tone:'green',hint:'Entrou no caixa',dest:'receitas',mode:'cash'},
    {label:'A receber',value:dueOpen,tone:'neutral',hint:'Vence neste mês',dest:'receber'},
    {label:'Despesas pagas',value:v('expensesPaidCashCents'),tone:'orange',hint:'Saiu do caixa',dest:'pagar',mode:'cash'},
    {label:'Resultado do mês',value:v('resultCashCents'),tone:v('resultCashCents')>=0?'green':'red',
      hint:'Recebido − pago',dest:'relatorios'},
  ]
  const other: {label:string;value:string;dest:Tab;mode?:DrilldownMode}[] = [
    {label:'Despesas previstas',value:formatCents(v('expensesForecastCents')),dest:'despesas'},
    {label:'Recebíveis vencidos',value:formatCents(v('overdueReceivableCents')),dest:'receber',mode:'overdue'},
    {label:'Contratos recorrentes',value:String(v('activeRecurringContracts')),dest:'contratos'},
    {label:'Rateio projetado dos sócios',value:formatCents(projected.projectedFundingCents),dest:'rateio'},
  ]
  return <section className="crm-fin-mobile-overview" aria-label="Resumo financeiro do mês">
    <div className="crm-fin-mobile-summary-title"><strong>Essencial do mês</strong><small>Valores do CRM · toque para detalhar</small></div>
    <div className="crm-fin-mobile-core">
      {core.map(metric=><button type="button" key={metric.label} className="crm-fin-mobile-metric"
        data-tone={metric.tone} onClick={()=>onNavigate(metric.dest,metric.mode)}
        aria-label={metric.label+': '+formatCents(metric.value)+'. '+metric.hint+'. Abrir detalhes.'}>
        <span>{metric.label}</span>
        <strong>{formatCents(metric.value)}</strong>
        <small>{metric.hint}</small>
      </button>)}
    </div>
    <details className="crm-fin-mobile-secondary">
      <summary>Outros indicadores <span aria-hidden="true">⌄</span></summary>
      <div className="crm-fin-mobile-secondary-list">
        {other.map(metric=><button key={metric.label} type="button"
          aria-label={metric.label+': '+metric.value+'. Abrir detalhes.'}
          onClick={()=>onNavigate(metric.dest,metric.mode)}>
          <span>{metric.label}</span><strong>{metric.value}</strong><span aria-hidden="true">›</span>
        </button>)}
      </div>
    </details>
  </section>
}

function Overview({ data, v, onNavigate }: { data: Overview; v: (key: string) => number; onNavigate: (tab: Tab, mode?: DrilldownMode) => void }) {
  const [mobileChartsOpen,setMobileChartsOpen]=useState(false)
  const c = data.charts
  const due = forecastRevenueByDue(data.entries, data.month)
  const dueCategories = Array.from(new Set([...Object.keys(due.byCategory),...c.categories.in.map(row=>row.category)]))
    .map(category=>({category, label:(REVENUE_CATEGORIES as Record<string,string>)[category]||category,
      competenceCents:due.byCategory[category]||0,
      cashCents:c.categories.in.find(row=>row.category===category)?.cashCents||0}))
  const noData = !data.sources.length
  return <>
    {noData && <div className="crm-info-box"><strong>Ainda não há contratos nem despesas cadastrados.</strong> Os indicadores mostram R$ 0,00 até que
      você cadastre clientes, contratos e despesas reais. Nenhum valor é estimado ou inventado.</div>}
    <MobileFinanceOverview v={v} dueOpen={due.openCents} onNavigate={onNavigate} rateio={data.rateio}/>
    <div className="crm-fin-desktop-kpis"><Kpis v={v} onNavigate={onNavigate} rateio={data.rateio} dueOpen={due.openCents}/></div>
    <div className="crm-fin-actions crm-fin-desktop-rateio"><button className="crm-btn" type="button" onClick={() => onNavigate('rateio')}>Ver rateio de despesas entre Daniel e Guilherme ↗</button></div>
    {v('clientAdBudgetCents') > 0 && <p className="crm-fin-note">Verbas de anúncio de clientes neste mês (fora do caixa da agência, não entram nos totais): {formatCents(v('clientAdBudgetCents'))}</p>}
    <button type="button" className="crm-fin-mobile-chart-toggle" aria-controls="crm-fin-overview-charts"
      aria-expanded={mobileChartsOpen} onClick={()=>setMobileChartsOpen(v=>!v)}>
      <span><strong>Gráficos e análises</strong><small>Receitas, despesas e evolução mensal</small></span>
      <span aria-hidden="true">{mobileChartsOpen?'Ocultar −':'Ver gráficos +'}</span>
    </button>
    <div id="crm-fin-overview-charts" className="crm-fin-grid" data-mobile-open={mobileChartsOpen}>
      <section className="crm-card crm-panel"><div className="crm-panel-title">Entradas × saídas por mês — {c.year}</div>
        <div className="crm-panel-subtitle">Base caixa: datas reais de recebimento e pagamento</div>
        <BarChart title={'Entradas e saídas por mês em ' + c.year} labels={c.yearMonths.map(m => shortMonth(m.month))}
          series={[{ name: 'Entradas', color: '#34d6a0', values: c.yearMonths.map(m => m.cashIn) }, { name: 'Saídas', color: '#f13c4b', values: c.yearMonths.map(m => m.cashOut) }]}/></section>
      <section className="crm-card crm-panel"><div className="crm-panel-title">Receita dos últimos 12 meses</div>
        <div className="crm-panel-subtitle">Prevista por vencimento × recebida efetivamente (caixa)</div>
        <LineChart title="Receita dos últimos 12 meses" labels={c.last12.map(m => shortMonth(m.month))}
          series={[{ name: 'Prevista (vencimento)', color: '#8ca8ff', values: c.last12.map(m => forecastRevenueByDue(data.entries,m.month).expectedCents) }, { name: 'Recebida (caixa)', color: '#34d6a0', values: c.last12.map(m => m.cashIn) }]}/></section>
      <section className="crm-card crm-panel"><div className="crm-panel-title">Comparação dos meses de {c.year}</div>
        <div className="crm-panel-subtitle">Resultado de caixa mês a mês (recebido − pago) e receita recebida de {c.year - 1}</div>
        <BarChart title={'Resultado mensal em ' + c.year} labels={c.yearMonths.map(m => shortMonth(m.month))}
          series={[{ name: 'Resultado ' + c.year, color: '#22c7f2', values: c.yearMonths.map(m => m.cashIn - m.cashOut) },
            { name: 'Receita recebida ' + (c.year - 1), color: '#4a5b75', values: c.previousYearMonths.map(m => m.cashIn) }]}/></section>
      <section className="crm-card crm-panel"><div className="crm-panel-title">Receita por categoria — {monthLabel(data.month)}</div>
        <div className="crm-panel-subtitle">Barra cheia: cobrança com vencimento no mês · barra fina: caixa confirmado</div>
        <CategoryBars rows={dueCategories.filter(r=>r.competenceCents>0||r.cashCents>0)} firstBasis="Vencimento" empty="Sem cobranças com vencimento neste mês — R$ 0,00."/></section>
      <section className="crm-card crm-panel"><div className="crm-panel-title">Despesas por categoria — {monthLabel(data.month)}</div>
        <div className="crm-panel-subtitle">Gastos próprios da agência (sem verbas de anúncio de clientes)</div>
        <CategoryBars rows={c.categories.out} empty="Sem despesas neste mês — R$ 0,00."/></section>
    </div>
  </>
}

function Badge({ e }: { e: Entry }) { return <span className="crm-fin-badge" data-tone={STATE_TONE[e.state]}>{e.stateLabel}</span> }

function EntryRow({ e, setDialog }: { e: Entry; setDialog: (d: Dialog) => void }) {
  const open = e.state !== 'cancelled' && e.remainingCents > 0
  // Nas receitas, o cliente é a informação principal; o serviço e a competência ficam logo abaixo.
  const clientFirst = e.direction === 'in' && Boolean(e.clientName)
  return <div className="crm-fin-row" data-overdue={e.overdue || undefined}>
    <div className="crm-fin-row-main"><strong>{clientFirst ? e.clientName : e.description}</strong>
      <small>{[clientFirst ? e.description : e.clientName, e.categoryLabel, 'Competência ' + monthLabel(e.competenceMonth)].filter(Boolean).join(' · ')}{e.clientAdBudget ? ' · verba de cliente (fora do caixa)' : ''}</small></div>
    <div className="crm-fin-row-cell"><span>Vencimento</span>{formatDate(e.dueDate)}
      {e.effectiveDueDate !== e.dueDate && <small className="crm-fin-effective-due">Prazo útil: {formatDate(e.effectiveDueDate)}</small>}
    </div>
    <div className="crm-fin-row-cell"><span>Valor</span>{formatCents(e.amountCents)}</div>
    <div className="crm-fin-row-cell"><span>{e.direction === 'in' ? 'Recebido' : 'Pago'}</span>{formatCents(e.settledCents)}</div>
    <div className="crm-fin-row-cell"><span>Saldo</span><b>{formatCents(e.remainingCents)}</b></div>
    <div className="crm-fin-row-cell"><Badge e={e}/>{e.invoice && e.invoice.status === 'pending' && <span className="crm-fin-badge" data-tone="warn">NF pendente</span>}</div>
    <div className="crm-fin-row-actions">
      {open && <button type="button" className="crm-btn crm-btn-primary" onClick={() => setDialog({ kind: 'settle', entry: e, key: newKey() })}>{e.direction === 'in' ? 'Registrar recebimento' : 'Registrar pagamento'}</button>}
      <button type="button" className="crm-btn" onClick={() => setDialog({ kind: 'history', entry: e })}>Histórico ({e.settlements.length})</button>
      {e.state !== 'cancelled' && e.settledCents === 0 && <button type="button" className="crm-btn" onClick={() => setDialog({ kind: 'entry', entry: e })}>{e.installmentNumber !== null ? 'Ajustar vencimento' : 'Ajustar / cancelar'}</button>}
      {e.invoice && e.state !== 'cancelled' && <button type="button" className="crm-btn" onClick={() => setDialog({ kind: 'invoice', entry: e })}>Nota fiscal</button>}
    </div>
  </div>
}

function EntryList({ title, subtitle, list, setDialog, empty, totals }: { title: string; subtitle: string; list: Entry[]; setDialog: (d: Dialog) => void; empty: string; totals?: [string, number][] }) {
  return <section className="crm-card crm-panel">
    <div className="crm-panel-head"><div><div className="crm-panel-title">{title}</div><div className="crm-panel-subtitle">{subtitle}</div></div></div>
    {totals && <div className="crm-fin-totals">{totals.map(([l, c]) => <div key={l}><span>{l}</span><strong>{formatCents(c)}</strong></div>)}</div>}
    {list.length ? list.map(e => <EntryRow key={e.id} e={e} setDialog={setDialog}/>) : <p className="crm-fin-empty">{empty}</p>}
  </section>
}

/** Receitas do mês por Vencimento (padrão, ordem cronológica) ou Competência; totais seguem o critério exibido. */
function RevenueMonth({ list, month, basis, onBasis, setDialog }: {
  list: Entry[]; month: string; basis: MonthBasis; onBasis: (b: MonthBasis) => void; setDialog: (d: Dialog) => void
}) {
  const shown = entriesForMonth(list, month, basis)
  const totals = monthListTotals(shown)
  const criterion = MONTH_BASIS_LABEL[basis].toLowerCase()
  return <>
    <div className="crm-fin-view-switch" role="group" aria-label="Critério do mês nas receitas">
      <span><strong>Critério:</strong> {basis === 'due' ? 'vencimento no mês selecionado' : 'competência do mês selecionado'}</span>
      <span style={{ display: 'flex', gap: 8 }}>
        {(['due', 'competence'] as const).map(b => <button key={b} type="button" className={'crm-btn' + (basis === b ? ' crm-btn-primary' : '')}
          aria-pressed={basis === b} onClick={() => onBasis(b)}>Por {MONTH_BASIS_LABEL[b].toLowerCase()}</button>)}
      </span>
    </div>
    <EntryList title={'Receitas de ' + monthLabel(month) + ' · por ' + criterion}
      subtitle={basis === 'due'
        ? 'Cobranças com vencimento neste mês, em ordem de vencimento. A competência de cada cobrança aparece na linha e continua valendo para o DRE e os relatórios.'
        : 'Competência do mês selecionado (base contábil). Previsão não é receita: só vira caixa com recebimento confirmado.'}
      list={shown} setDialog={setDialog}
      empty={basis === 'due' ? 'Nenhuma receita com vencimento neste mês.' : 'Nenhuma receita com competência neste mês. Cadastre contratos em Clientes e Contratos.'}
      totals={[['Previsto (por ' + criterion + ')', totals.expectedCents], ['Recebido', totals.receivedCents], ['Em aberto', totals.openCents]]}/>
  </>
}

function CashActivity({ data, month, direction, setDialog, onBack }: {
  data: Overview; month: string; direction: Dir; setDialog: (d: Dialog) => void; onBack: () => void
}) {
  const movements = data.entries.flatMap(entry => entry.direction === direction && !entry.clientAdBudget && entry.state !== 'cancelled'
    ? entry.settlements.filter(s => !s.reversedAt && s.settledOn.slice(0, 7) === month).map(settlement => ({ entry, settlement }))
    : []).sort((a, b) => b.settlement.settledOn.localeCompare(a.settlement.settledOn))
  const sum = movements.reduce((total, item) => total + item.settlement.amountCents, 0)
  const received = direction === 'in'
  return <section className="crm-card crm-panel">
    <div className="crm-panel-head">
      <div><div className="crm-panel-title">{received ? 'Recebimentos efetivos' : 'Pagamentos efetuados'} — {monthLabel(month)}</div>
        <div className="crm-panel-subtitle">Movimentos financeiros pela data real do caixa, inclusive antecipações de outras competências.</div></div>
      <button type="button" className="crm-btn" onClick={onBack}>{received ? 'Ver receitas previstas' : 'Ver contas a pagar'}</button>
    </div>
    <div className="crm-fin-totals"><div><span>{received ? 'Total recebido no mês' : 'Total pago no mês'}</span>
      <strong>{formatCents(sum)}</strong></div></div>
    {movements.length ? movements.map(({ entry, settlement }) => <div key={settlement.id} className="crm-fin-cash-row">
      <div className="crm-fin-cash-row-main"><strong>{received ? entry.clientName || entry.description : entry.description}</strong>
        <small>{[received ? entry.description : entry.categoryLabel, 'Competência ' + monthLabel(entry.competenceMonth)].filter(Boolean).join(' · ')}</small></div>
      <div className="crm-fin-cash-detail"><span>Data do movimento</span><strong>{formatDate(settlement.settledOn)}</strong></div>
      <div className="crm-fin-cash-detail"><span>{received ? 'Valor recebido' : 'Valor pago'}</span><strong>{formatCents(settlement.amountCents)}</strong></div>
      <button type="button" className="crm-btn" onClick={() => setDialog({ kind: 'history', entry })}>Ver histórico</button>
    </div>) : <p className="crm-fin-empty">Nenhum {received ? 'recebimento' : 'pagamento'} confirmado em {monthLabel(month)}.</p>}
  </section>
}

function MonthlyPending({ data, month, direction, setDialog, onlyOverdue = false, onReset }: {
  data: Overview; month: string; direction: Dir; setDialog: (d: Dialog) => void; onlyOverdue?: boolean; onReset?: () => void
}) {
  const [showOverdue, setShowOverdue] = useState(false)
  const allOpen = data.entries.filter(e => e.direction === direction && e.state !== 'cancelled' && e.remainingCents > 0)
  const current = allOpen.filter(e => direction === 'in' ? civilMonthOf(e.dueDate) === month : e.competenceMonth === month)
  const previousOverdue = allOpen.filter(e => (direction === 'in' ? (civilMonthOf(e.dueDate)||'9999-99') : e.competenceMonth) < month && e.overdue)
  const allOverdue = allOpen.filter(e => e.overdue)
  const overdueTotal = allOverdue.reduce((sum, e) => sum + e.remainingCents, 0)
  const olderTotal = previousOverdue.reduce((sum, e) => sum + e.remainingCents, 0)
  const currentTotal = current.reduce((sum, e) => sum + e.remainingCents, 0)
  const noun = direction === 'in' ? 'receber' : 'pagar'
  if (onlyOverdue) return <>
    <div className="crm-fin-view-switch"><span><strong>Filtro:</strong> cobranças vencidas e ainda não quitadas</span>
      <button type="button" className="crm-btn" onClick={onReset}>Voltar às contas do mês</button></div>
    <EntryList title={'Contas a ' + noun + ' em atraso — hoje'}
      subtitle="Pendências vencidas até hoje, incluindo meses anteriores. Não inclui valores já quitados."
      list={allOverdue} setDialog={setDialog} empty="Não há contas vencidas em aberto."
      totals={[[direction === 'in' ? 'Total vencido a receber' : 'Total vencido a pagar', overdueTotal]]}/>
  </>
  return <>
    <EntryList title={'Contas a ' + noun + ' — ' + monthLabel(month)}
      subtitle={direction === 'in'
         ? 'Cobranças ainda em aberto com vencimento neste mês. Recebimentos efetivos continuam separados da previsão.'
         : 'Despesas em aberto da competência selecionada. Pagamentos reais continuam no histórico.'}
      list={current} setDialog={setDialog}
      empty={'Nenhuma cobrança pendente em ' + monthLabel(month) + '.'}
      totals={[[direction === 'in' ? 'Saldo a receber neste mês' : 'Saldo a pagar neste mês', currentTotal]]}/>
    {previousOverdue.length > 0 && <section className="crm-card crm-panel crm-fin-older-debts">
      <div className="crm-panel-head">
        <div><div className="crm-panel-title">Pendências anteriores <span className="crm-fin-badge" data-tone="bad">{previousOverdue.length} em atraso</span></div>
          <div className="crm-panel-subtitle">Competências anteriores ao mês selecionado, sem pagamento integral. Não misturadas com o faturamento do mês.</div></div>
        <button type="button" className="crm-btn" aria-expanded={showOverdue}
          onClick={() => setShowOverdue(x => !x)}>{showOverdue ? 'Ocultar atrasos' : 'Ver atrasos'}</button>
      </div>
      <div className="crm-fin-older-total">Total em atraso de meses anteriores: <strong>{formatCents(olderTotal)}</strong></div>
      {showOverdue && previousOverdue.map(e => <EntryRow key={e.id} e={e} setDialog={setDialog}/>)}
    </section>}
  </>
}

function SourceRow({ s, setDialog, post, busy, monthEntry, monthEntries, referenceMonth }: { s: Source; setDialog: (d: Dialog) => void; post: (b: Record<string, unknown>, ok: string) => Promise<boolean>; busy: boolean; monthEntry?: Entry | null; monthEntries?: Entry[]; referenceMonth?: string }) {
  const scheduled = monthEntries ?? (monthEntry ? [monthEntry] : [])
  const dueTotal = scheduled.reduce((sum, e) => sum + e.amountCents, 0)
  const receivedTotal = scheduled.reduce((sum, e) => sum + e.settledCents, 0)
  const pendingTotal = scheduled.reduce((sum, e) => sum + e.remainingCents, 0)
  return <div className="crm-fin-row">
    <div className="crm-fin-row-main"><strong>{s.description}</strong>
      <small>{[s.clientName ?? s.supplier, s.categoryLabel, PERIODICITIES[s.periodicity], s.costKind === 'fixed' ? 'Fixa' : s.costKind === 'variable' ? 'Variável' : null,
        s.clientAdBudget ? 'Verba de cliente (fora do caixa)' : null, s.invoiceRequired ? 'Emite NF' : null].filter(Boolean).join(' · ')}</small></div>
    <div className="crm-fin-row-cell"><span>{s.installmentPlan ? 'Total contratado' : 'Valor'}</span>{formatCents(s.amountCents)}</div>
    <div className="crm-fin-row-cell"><span>{s.installmentPlan ? 'Plano de pagamento' : 'Vencimento'}</span>
      {s.installmentPlan ? s.installmentCount + ' parcela(s) com datas livres' : 'dia ' + s.dueDay}</div>
    <div className="crm-fin-row-cell"><span>Início cadastrado / término</span>{formatDate(s.startDate)} → {s.endDate ? formatDate(s.endDate) : 'sem término'}
      {s.generateFrom > s.startDate.slice(0, 7) && !s.installmentPlan && <small>Cobranças recorrentes desde {monthLabel(s.generateFrom)}</small>}
      {s.installmentPlan && <small>Prazo de entrega: {s.deliveryDueDate ? formatDate(s.deliveryDueDate) : 'não informado'}</small>}</div>
    <div className="crm-fin-row-cell"><span className="crm-fin-badge" data-tone={s.status === 'active' ? 'ok' : s.status === 'paused' ? 'warn' : 'muted'}>{SOURCE_STATUS[s.status]}</span></div>
    {s.direction === 'in' && <div className="crm-fin-admin" aria-label="Situação administrativa (não altera cobranças)">
      <span className="crm-fin-badge" data-tone={SERVICE_TONE[s.serviceStatus]}>Serviço: {SERVICE_STATUS[s.serviceStatus]}</span>
      <span className="crm-fin-badge" data-tone={FORMAL_TONE[s.formalizationStatus]}>{s.formalizationStatus === 'awaiting_signature' ? '✍ ' : ''}Contrato: {FORMALIZATION_STATUS[s.formalizationStatus]}</span>
    </div>}
    {s.direction === 'in' && referenceMonth && <div className="crm-fin-month-status">
      <span className="crm-fin-badge" data-tone={scheduled.length
        ? pendingTotal <= 0 ? 'ok' : scheduled.some(e => e.overdue) ? 'bad' : receivedTotal > 0 ? 'warn' : 'info' : 'muted'}>
        {monthLabel(referenceMonth)}: {scheduled.length ? (pendingTotal <= 0 ? 'Quitado' : scheduled.some(e => e.overdue) ? 'Em atraso' : 'Pendente')
          : 'Sem cobrança nesta competência'}
      </span>
      {scheduled.length > 0 && <small>{s.installmentPlan ? scheduled.length+' parcela(s) · ' : ''}Previsto {formatCents(dueTotal)} · recebido {formatCents(receivedTotal)} · saldo {formatCents(pendingTotal)}</small>}
    </div>}
    <div className="crm-fin-row-actions">
      {s.status !== 'ended' && <button type="button" className="crm-btn" onClick={() => setDialog({ kind: 'source', direction: s.direction, source: s })}>Editar</button>}
      {s.status === 'active' && s.periodicity !== 'one_time' && <button type="button" className="crm-btn" disabled={busy}
        onClick={() => post({ action: 'source_status', id: s.id, status: 'paused' }, 'Pausado. Previsões futuras sem movimento foram canceladas (histórico preservado).')}>Pausar</button>}
      {s.status === 'paused' && <button type="button" className="crm-btn" disabled={busy}
        onClick={() => post({ action: 'source_status', id: s.id, status: 'active' }, 'Reativado a partir do mês atual.')}>Reativar</button>}
      {s.status !== 'ended' && <button type="button" className="crm-btn" disabled={busy} onClick={() => setDialog({ kind: 'end', source: s })}>Encerrar</button>}
    </div>
  </div>
}

function Contracts({ data, month, setDialog, post, busy }: { data: Overview; month: string; setDialog: (d: Dialog) => void; post: (b: Record<string, unknown>, ok: string) => Promise<boolean>; busy: boolean }) {
  const [onlyAwaiting, setOnlyAwaiting] = useState(false)
  const [showEnded, setShowEnded] = useState(false)
  const all = data.sources.filter(s => s.direction === 'in')
  const awaiting = all.filter(s => s.formalizationStatus === 'awaiting_signature' && s.status !== 'ended')
  const visible = all.filter(s => showEnded || s.status !== 'ended')
  const contracts = onlyAwaiting ? awaiting : visible
  const clients = onlyAwaiting ? data.clients.filter(c => awaiting.some(s => s.clientId === c.id)) : data.clients
  return <>
    {!data.adminStatusAvailable && <p className="crm-fin-note">Situação do serviço e do contrato: disponível após a aplicação da migração 0012 (todos aparecem como "Não informado").</p>}
    <div className="crm-info-box">Esta seção mostra os <strong>serviços contratados</strong>, não uma linha por faturamento mensal.
      Os pagamentos são registrados por competência em Contas a Receber; o histórico permanece disponível em cada cliente.</div>
    {awaiting.length > 0 && <div className="crm-fin-awaiting" role="status"><span>✍ <strong>{awaiting.length}</strong> contrato(s) aguardando assinatura</span>
      <button type="button" className="crm-btn" aria-pressed={onlyAwaiting} onClick={() => setOnlyAwaiting(!onlyAwaiting)}>{onlyAwaiting ? 'Mostrar todos' : 'Ver somente estes'}</button></div>}
    <div className="crm-fin-actions">
      <button type="button" className="crm-btn crm-btn-primary" onClick={() => setDialog({ kind: 'client' })}>+ Novo cliente</button>
      <button type="button" className="crm-btn" disabled={!data.clients.some(c => !c.archived)} onClick={() => setDialog({ kind: 'source', direction: 'in' })}>+ Novo contrato / receita</button>
      {all.some(s => s.status === 'ended') && <button type="button" className="crm-btn" aria-pressed={showEnded}
        onClick={() => setShowEnded(x => !x)}>{showEnded ? 'Ocultar contratos encerrados' : 'Ver contratos encerrados'}</button>}
    </div>
    {!data.clients.length && <p className="crm-fin-empty">Nenhum cliente financeiro cadastrado.</p>}
    {clients.map(c => {
      const services = contracts.filter(s => s.clientId === c.id)
      const activeCount = services.filter(s => s.status === 'active').length
      const history = data.entries.filter(e => e.direction === 'in' && e.clientId === c.id && (civilMonthOf(e.dueDate)||'9999-99') <= month && e.state !== 'cancelled')
        .sort((a, b) => b.dueDate.localeCompare(a.dueDate))
      return <section key={c.id} className="crm-card crm-panel crm-fin-client" data-archived={c.archived || undefined}>
        <div className="crm-panel-head"><div><div className="crm-panel-title">{c.name}{c.archived && <span className="crm-fin-badge" data-tone="muted">Arquivado</span>}</div>
          <div className="crm-panel-subtitle">{[c.company, activeCount + ' serviço(s) ativo(s) de ' + services.length + ' cadastrado(s)'].filter(Boolean).join(' · ')}{c.notes ? ' · ' + c.notes : ''}</div></div>
          <div className="crm-fin-row-actions">
            {!c.archived && <button type="button" className="crm-btn" onClick={() => setDialog({ kind: 'source', direction: 'in', clientId: c.id })}>+ Serviço</button>}
            <button type="button" className="crm-btn" onClick={() => setDialog({ kind: 'client', client: c })}>Editar cliente</button>
            <button type="button" className="crm-btn" disabled={busy} onClick={() => post({ action: 'client_archive', id: c.id, archived: !c.archived }, c.archived ? 'Cliente reativado.' : 'Cliente arquivado (histórico preservado).')}>{c.archived ? 'Reativar' : 'Arquivar'}</button>
          </div></div>
        {services.map(s => <div key={s.id} className="crm-fin-service">
          <SourceRow s={s} setDialog={setDialog} post={post} busy={busy} referenceMonth={month}
            monthEntries={data.entries.filter(e => e.sourceId === s.id && civilMonthOf(e.dueDate) === month && e.state !== 'cancelled')}/>
          {s.installmentPlan && <details className="crm-fin-client-history crm-fin-project-history">
            <summary>Cronograma das parcelas ({s.installmentCount}) · total {formatCents(s.amountCents)}</summary>
            {data.entries.filter(e => e.sourceId === s.id && e.installmentNumber !== null)
              .sort((a,b) => (a.installmentNumber ?? 0) - (b.installmentNumber ?? 0))
              .map(e => <EntryRow key={e.id} e={e} setDialog={setDialog}/>)}
          </details>}
        </div>)}
        {!services.length && <p className="crm-fin-empty">Nenhum serviço ativo cadastrado para este cliente.</p>}
        <details className="crm-fin-client-history">
          <summary>Histórico de cobranças por vencimento até {monthLabel(month)} ({history.length})</summary>
          {history.length ? history.map(e => <EntryRow key={e.id} e={e} setDialog={setDialog}/>)
            : <p className="crm-fin-empty">Sem lançamentos históricos neste período.</p>}
        </details>
      </section>
    })}
  </>
}

function Expenses({ data, month, setDialog, post, busy }: { data: Overview; month: string; setDialog: (d: Dialog) => void; post: (b: Record<string, unknown>, ok: string) => Promise<boolean>; busy: boolean }) {
  const list = data.sources.filter(s => s.direction === 'out')
  const monthEntries = data.entries.filter(e => e.direction === 'out' && e.competenceMonth === month && e.state !== 'cancelled')
  const monthTotal = monthEntries.filter(e => !e.clientAdBudget).reduce((sum, e) => sum + e.amountCents, 0)
  return <>
    <EntryList title={'Despesas previstas — ' + monthLabel(month)}
      subtitle="Contas e parcelas da competência selecionada. Pagamentos reais continuam separados da previsão."
      list={monthEntries} setDialog={setDialog} empty="Nenhuma despesa prevista neste mês."
      totals={[[ 'Total previsto nesta competência', monthTotal ]]}/>
    <div className="crm-fin-actions"><button type="button" className="crm-btn crm-btn-primary" onClick={() => setDialog({ kind: 'source', direction: 'out' })}>+ Nova despesa</button></div>
    <section className="crm-card crm-panel"><div className="crm-panel-title">Compromissos e despesas cadastrados</div>
      <div className="crm-panel-subtitle">Cadastros de despesas fixas e variáveis, separados das cobranças de cada mês.</div>
      {list.length ? list.map(source => <SourceRow key={source.id} s={source} setDialog={setDialog} post={post} busy={busy}/>) : <p className="crm-fin-empty">Nenhuma despesa cadastrada — R$ 0,00.</p>}
    </section>
  </>
}

function Invoices({ data, month, setDialog }: { data: Overview; month: string; setDialog: (d: Dialog) => void }) {
  const ins = data.entries.filter(e => e.direction === 'in' && e.state !== 'cancelled')
  const pendingReceived = ins.filter(e => e.invoice?.status === 'pending' && e.settledCents > 0)
  const ofMonth = ins.filter(e => e.competenceMonth === month)
  return <>
    <div className="crm-info-box">Controle administrativo das notas fiscais. <strong>Não há emissão automática de NF-e/NFS-e nem cálculo de impostos</strong>:
      registre aqui o número e a data da nota emitida no sistema oficial.</div>
    <section className="crm-card crm-panel"><div className="crm-panel-title">Recebidas com nota pendente</div>
      <div className="crm-panel-subtitle">Cobranças com recebimento registrado e emissão ainda pendente</div>
      {pendingReceived.length ? pendingReceived.map(e => <InvoiceRow key={e.id} e={e} setDialog={setDialog}/>) : <p className="crm-fin-empty">Nenhuma nota pendente para cobranças recebidas.</p>}
    </section>
    <section className="crm-card crm-panel"><div className="crm-panel-title">Notas das cobranças de {monthLabel(month)}</div>
      {ofMonth.length ? ofMonth.map(e => <InvoiceRow key={e.id} e={e} setDialog={setDialog}/>) : <p className="crm-fin-empty">Nenhuma cobrança neste mês.</p>}
    </section>
  </>
}
function InvoiceRow({ e, setDialog }: { e: Entry; setDialog: (d: Dialog) => void }) {
  const inv = e.invoice!
  return <div className="crm-fin-row">
    <div className="crm-fin-row-main"><strong>{e.description}</strong><small>{[e.clientName, 'Competência ' + monthLabel(e.competenceMonth)].filter(Boolean).join(' · ')}</small></div>
    <div className="crm-fin-row-cell"><span>Valor</span>{formatCents(e.amountCents)}</div>
    <div className="crm-fin-row-cell"><span>Recebido</span>{formatCents(e.settledCents)}</div>
    <div className="crm-fin-row-cell"><span>Nota</span><span className="crm-fin-badge" data-tone={inv.status === 'issued' ? 'ok' : inv.status === 'pending' ? 'warn' : 'muted'}>{inv.label}</span></div>
    <div className="crm-fin-row-cell"><span>Número / emissão</span>{inv.number ? inv.number + ' · ' + formatDate(inv.issuedOn) : '—'}</div>
    <div className="crm-fin-row-actions"><button type="button" className="crm-btn" onClick={() => setDialog({ kind: 'invoice', entry: e })}>Atualizar nota</button></div>
  </div>
}

function Reports({ data }: { data: Overview }) {
  const year = data.month.slice(0, 4)
  const ACTIONS: Record<string, string> = { created: 'Cadastro', updated: 'Alteração', archived: 'Arquivado', unarchived: 'Reativado', recorded: 'Movimento registrado',
    reversed: 'Estorno', cancelled: 'Cancelamento', adjusted: 'Ajuste', status_paused: 'Pausa', status_active: 'Reativação', status_ended: 'Encerramento', admin_status: 'Situação do serviço/contrato' }
  const ENTITY: Record<string, string> = { client: 'Cliente', source: 'Contrato/despesa', entry: 'Lançamento', settlement: 'Recebimento/pagamento', invoice: 'Nota fiscal' }
  return <>
    <div className="crm-fin-actions">
      <a className="crm-btn" href={'/api/crm/finance/export?kind=entries&year=' + year} download>Exportar lançamentos {year} (CSV)</a>
      <a className="crm-btn" href={'/api/crm/finance/export?kind=movements&year=' + year} download>Exportar movimentos de caixa {year} (CSV)</a>
    </div>
    <div className="crm-fin-grid">
      {Object.values(data.reports).map(r => <section key={r.label} className="crm-card crm-panel">
        <div className="crm-panel-title">{r.label}</div><div className="crm-panel-subtitle">{r.currentLabel} × {r.previousLabel} · filtros aplicados</div>
        <div className="crm-table-wrap"><table className="crm-fin-table"><thead><tr><th>Indicador</th><th>Atual</th><th>Anterior</th><th>Evolução</th></tr></thead>
          <tbody>{r.rows.map(row => {
            const c = percentChange(row.current, row.previous)
            return <tr key={row.key}><td>{row.label}</td><td>{formatCents(row.current)}</td><td>{formatCents(row.previous)}</td>
              <td data-trend={c.comparable ? (c.percent > 0 ? 'up' : c.percent < 0 ? 'down' : 'flat') : 'na'}>{formatChange(row.current, row.previous)}</td></tr>
          })}</tbody></table></div>
      </section>)}
    </div>
    <section className="crm-card crm-panel"><div className="crm-panel-title">Trilha de auditoria</div>
      <div className="crm-panel-subtitle">Últimas 60 alterações financeiras (quem: referência não reversível da sessão administrativa)</div>
      {data.audit.length ? <div className="crm-table-wrap"><table className="crm-fin-table"><thead><tr><th>Quando</th><th>Registro</th><th>Ação</th><th>Sessão</th></tr></thead>
        <tbody>{data.audit.map((a, i) => <tr key={i}><td>{a.createdAt ? new Date(a.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—'}</td>
          <td>{ENTITY[a.entity] ?? a.entity}</td><td>{ACTIONS[a.action] ?? (a.action.startsWith('set_') ? 'Nota: ' + (INVOICE_STATUS[a.action.slice(4) as keyof typeof INVOICE_STATUS] ?? a.action) : a.action)}</td>
          <td><code>{a.actorRef}</code></td></tr>)}</tbody></table></div> : <p className="crm-fin-empty">Nenhuma alteração registrada ainda.</p>}
    </section>
  </>
}

// ───────────────────────── diálogos ─────────────────────────

type PostFn = (b: Record<string, unknown>, ok: string) => Promise<boolean>

function ClientDialog({ dialog, onClose, post, busy }: { dialog: { client?: Client }; onClose: () => void; post: PostFn; busy: boolean }) {
  const c = dialog.client
  const [f, setF] = useState({ name: c?.name ?? '', company: c?.company ?? '', whatsapp: c?.whatsapp ?? '', notes: c?.notes ?? '' })
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (await post({ action: c ? 'client_update' : 'client_create', id: c?.id, ...f }, c ? 'Cliente atualizado.' : 'Cliente cadastrado.')) onClose()
  }
  return <Modal title={c ? 'Editar cliente' : 'Novo cliente'} onClose={onClose}>
    <form className="crm-fin-form" onSubmit={submit}>
      <Field label="Nome do cliente" wide><input required minLength={2} maxLength={160} value={f.name} onChange={e => setF({ ...f, name: e.target.value })}/></Field>
      <Field label="Empresa" wide><input maxLength={160} value={f.company} onChange={e => setF({ ...f, company: e.target.value })}/></Field>
      <Field label="WhatsApp para cobranças (opcional)" wide><input type="tel" autoComplete="tel" maxLength={40} placeholder="(31) 99999-9999" value={f.whatsapp} onChange={e => setF({ ...f, whatsapp: e.target.value })}/></Field>
      <Field label="Observações" wide><textarea maxLength={2000} rows={3} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })}/></Field>
      <div className="crm-modal-actions"><button type="button" className="crm-btn" onClick={onClose}>Cancelar</button><button className="crm-btn crm-btn-primary" disabled={busy}>Salvar</button></div>
    </form>
  </Modal>
}

function SourceDialog({ dialog, clients, today, adminAvailable, onClose, post, busy }: { dialog: { direction: Dir; source?: Source; clientId?: string }; clients: Client[]; today: string; adminAvailable: boolean; onClose: () => void; post: PostFn; busy: boolean }) {
  const s = dialog.source
  const dir = dialog.direction
  const cats = dir === 'in' ? REVENUE_CATEGORIES : EXPENSE_CATEGORIES
  const [f, setF] = useState({
    clientId: s?.clientId ?? dialog.clientId ?? '', category: s?.category ?? '', description: s?.description ?? '', supplier: s?.supplier ?? '',
    amount: s ? centsToInput(s.amountCents) : '', periodicity: s?.periodicity ?? 'monthly', costKind: s?.costKind ?? 'fixed',
    startDate: s?.startDate ?? today, endDate: s?.endDate ?? '', dueDay: String(s?.dueDay ?? (dir === 'out' ? Number(today.slice(8, 10)) : 10)),
    generateFrom: '', invoiceRequired: s?.invoiceRequired ?? false, clientAdBudget: s?.clientAdBudget ?? false, notes: s?.notes ?? '', applyToOpenFuture: false,
    serviceStatus: s?.serviceStatus ?? 'unknown', formalizationStatus: s?.formalizationStatus ?? 'unknown',
  })
  const [customPlan, setCustomPlan] = useState(false)
  const [deliveryDueDate, setDeliveryDueDate] = useState(s?.deliveryDueDate ?? '')
  const [installments, setInstallments] = useState<{ amount: string; dueDate: string }[]>([
    { amount: '', dueDate: today }, { amount: '', dueDate: today },
  ])
  const contractCents = parseMoneyToCents(f.amount) ?? 0
  const allocatedCents = installments.reduce((sum, row) => sum + (parseMoneyToCents(row.amount) ?? 0), 0)
  const validPlan = contractCents > 0 && allocatedCents === contractCents &&
    installments.length >= 1 && installments.length <= 5 &&
    installments.every((row, i) => !!row.dueDate && parseMoneyToCents(row.amount) !== null &&
      (i === 0 || row.dueDate >= installments[i - 1].dueDate))
  const isCustomProject = !s && dir === 'in' && f.periodicity === 'one_time' && customPlan

  /** Reparte o valor total em centavos. Entrada configurável; o último item absorve arredondamentos. */
  const applyDistribution = (percent: number, count = installments.length) => {
    if (!contractCents) return
    const first = count === 1 ? contractCents : Math.round(contractCents * percent / 100)
    const rest = contractCents - first
    const newRows = Array.from({ length: count }, (_, i) => {
      const amountCents = i === 0 ? first :
        i === count - 1 ? rest - Math.floor(rest / (count - 1)) * (count - 2) : Math.floor(rest / (count - 1))
      return { amount: centsToInput(amountCents),
        dueDate: installments[i]?.dueDate ?? (deliveryDueDate || installments[installments.length - 1]?.dueDate || today) }
    })
    setInstallments(newRows)
  }
  const initial = useRef(f)
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch })
  const past = f.startDate.slice(0, 7) < today.slice(0, 7)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!s) {
      if (isCustomProject && !validPlan) return
      const body = { action: isCustomProject ? 'source_create_project' : 'source_create',
        direction: dir, ...f, clientId: dir === 'in' || f.clientAdBudget ? f.clientId : '',
        ...(isCustomProject ? { installments, deliveryDueDate } : {}),
        ...(dir === 'in' && adminAvailable ? {} : { serviceStatus: 'unknown', formalizationStatus: 'unknown' }) }
      if (await post(body, isCustomProject
        ? 'Projeto e parcelas cadastrados. Para marcar uma parcela paga, registre o recebimento no mês correspondente.'
        : 'Cadastrado. Previsões geradas sem duplicidade.')) onClose()
      return
    }
    // Situação do serviço/contrato vai por uma ação própria, que não toca em valores nem em lançamentos.
    const i = initial.current
    const statusChanged = f.serviceStatus !== i.serviceStatus || f.formalizationStatus !== i.formalizationStatus
    const coreKeys = ['category', 'description', 'supplier', 'amount', 'startDate', 'dueDay', 'endDate', 'costKind', 'invoiceRequired', 'notes', 'applyToOpenFuture'] as const
    const coreChanged = coreKeys.some(k => f[k] !== i[k]) || (Boolean(s.installmentPlan) && deliveryDueDate !== (s.deliveryDueDate ?? ''))
    if (coreChanged && !await post({ action: 'source_update', id: s.id, direction: dir, category: f.category, description: f.description, supplier: f.supplier,
      amount: f.amount, startDate: dir === 'in' && s.periodicity === 'monthly' ? f.startDate : undefined,
       deliveryDueDate: s.installmentPlan ? deliveryDueDate : undefined, dueDay: f.dueDay, endDate: f.endDate, costKind: f.costKind, invoiceRequired: f.invoiceRequired, notes: f.notes,
      applyToOpenFuture: f.applyToOpenFuture }, 'Alterações salvas. Movimentos já registrados não foram alterados.')) return
    if (statusChanged && !await post({ action: 'source_admin_status', id: s.id, serviceStatus: f.serviceStatus, formalizationStatus: f.formalizationStatus },
      coreChanged ? 'Alterações e situação do contrato salvas. Cobranças não foram alteradas.' : 'Situação atualizada. Nenhuma cobrança foi gerada ou cancelada.')) return
    onClose()
  }
  return <Modal title={(s ? 'Editar ' : 'Nova ') + (dir === 'in' ? 'receita / contrato' : 'despesa')} onClose={onClose} longForm={isCustomProject}>
    <form className="crm-fin-form" onSubmit={submit}>
      {dir === 'in' && !s && <Field label="Cliente" wide><select required value={f.clientId} onChange={e => set({ clientId: e.target.value })}>
        <option value="">Selecione…</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}{c.company ? ' — ' + c.company : ''}</option>)}</select></Field>}
      <Field label={dir === 'in' ? 'Tipo de serviço / receita' : 'Categoria'} wide><select required value={f.category} onChange={e => set({ category: e.target.value })}>
        <option value="">Selecione…</option>{Object.entries(cats).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select></Field>
      <Field label="Descrição" wide><input required minLength={2} maxLength={200} value={f.description} onChange={e => set({ description: e.target.value })}/></Field>
      {dir === 'out' && <Field label="Fornecedor (opcional)" wide><input maxLength={160} value={f.supplier} onChange={e => set({ supplier: e.target.value })}/></Field>}
      <Field label={dir === 'in' ? 'Valor contratado (R$)' : 'Valor (R$)'}>{s?.installmentPlan
        ? <input value={f.amount} readOnly aria-label="Valor total contratado, fixo após criação" title="A soma das parcelas está vinculada a este total"/>
        : <MoneyInput name="amount" value={f.amount} onChange={amount => set({ amount })}/>}</Field>
      {!s && <Field label="Periodicidade"><select value={f.periodicity} onChange={e => set({ periodicity: e.target.value as Source['periodicity'] })}>
        {Object.entries(PERIODICITIES).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select></Field>}
      {dir === 'out' && <Field label="Tipo de despesa"><select value={f.costKind ?? 'fixed'} onChange={e => set({ costKind: e.target.value as 'fixed' | 'variable' })}>
        <option value="fixed">Fixa</option><option value="variable">Variável</option></select></Field>}
      {s && dir === 'in' && s.periodicity === 'monthly' && <Field label="Início real dos trabalhos" hint="Atualiza apenas a data do serviço, sem alterar competências nem pagamentos já lançados.">
        <input type="date" required value={f.startDate} onChange={e => set({ startDate: e.target.value })}/></Field>}
      {!s && <Field label={dir === 'in' ? 'Data de início' : 'Data da primeira ocorrência'}><input type="date" required value={f.startDate}
        onChange={e => set({ startDate: e.target.value, dueDay: dir === 'out' && e.target.value ? String(Number(e.target.value.slice(8, 10))) : f.dueDay })}/></Field>}
      {!isCustomProject && !s?.installmentPlan && <Field label="Dia de vencimento" hint="Em meses mais curtos, vence no último dia."><input inputMode="numeric" pattern="[0-9]*" required value={f.dueDay}
        onChange={e => set({ dueDay: e.target.value.replace(/\D/g, '').slice(0, 2) })}/></Field>}
      {!s && dir === 'in' && f.periodicity === 'one_time' && <section className="crm-fin-project-panel" data-wide>
        <label className="crm-fin-check"><input type="checkbox" checked={customPlan} onChange={e => {
          setCustomPlan(e.target.checked)
          if (e.target.checked) applyDistribution(50)
        }}/>
          <span><strong>Projeto avulso com cronograma de pagamento</strong>
            <small>Até 5 parcelas com valores e datas livres. Não cria mensalidades automáticas.</small></span>
        </label>
        {customPlan && <div className="crm-fin-project-details">
          <Field label="Prazo previsto de entrega (opcional)" hint="É a data para concluir o trabalho; não gera recebimento automaticamente.">
            <input type="date" min={f.startDate} value={deliveryDueDate} onChange={e => setDeliveryDueDate(e.target.value)}/></Field>
          <Field label="Quantidade de parcelas">
            <select value={installments.length} onChange={e => applyDistribution(50, Number(e.target.value))}>
              {[1,2,3,4,5].map(n => <option key={n} value={n}>{n} {n === 1 ? 'parcela' : 'parcelas'}</option>)}
            </select>
          </Field>
          <div className="crm-fin-project-presets">
            <span>Distribuição sugerida:</span>
            <button className="crm-btn" type="button" onClick={() => applyDistribution(40)}>Entrada 40%</button>
            <button className="crm-btn" type="button" onClick={() => applyDistribution(50)}>Entrada 50%</button>
          </div>
          <p className="crm-fin-note">Ajuste cada parcela livremente. Podem existir meses sem cobranças ou várias parcelas no mesmo mês. O vencimento de cada uma define em qual mês ela entra na previsão.</p>
          {installments.map((row, idx) => <div className="crm-fin-project-installment" key={idx}>
            <strong>Parcela {idx + 1} de {installments.length}</strong>
            <Field label="Valor da parcela (R$)">
              <MoneyInput name={'installment-amount-'+idx} value={row.amount} onChange={amount =>
                setInstallments(current => current.map((x, i) => i === idx ? { ...x, amount } : x))}/></Field>
            <Field label="Vencimento previsto">
              <input type="date" required value={row.dueDate} onChange={ev =>
                setInstallments(current => current.map((x, i) => i === idx ? { ...x, dueDate: ev.target.value } : x))}/></Field>
            <small>{contractCents && parseMoneyToCents(row.amount) !== null
              ? ((parseMoneyToCents(row.amount)! / contractCents) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '% do contrato'
              : 'Informe um valor válido'}</small>
          </div>)}
          <div className="crm-fin-project-summary" aria-live="polite">
            <span>Somatório das parcelas: <strong>{formatCents(allocatedCents)}</strong></span>
            <span>Valor do contrato: <strong>{formatCents(contractCents)}</strong></span>
            {allocatedCents === contractCents && contractCents > 0
              ? <strong className="crm-fin-valid">Valores conferidos</strong>
              : <strong className="crm-fin-invalid">A soma deve ser exatamente igual ao contrato</strong>}
          </div>
        </div>}
      </section>}
      {s?.installmentPlan && <div className="crm-fin-project-panel" data-wide>
        <strong>Projeto avulso com {s.installmentCount} parcela(s) programada(s).</strong>
        <p className="crm-fin-note">As datas e os recebimentos são administrados em Contas a Receber. O total contratado não muda ao editar um vencimento.</p>
        <Field label="Prazo previsto de entrega" hint="Não altera automaticamente o vencimento das parcelas.">
          <input type="date" min={f.startDate} value={deliveryDueDate} onChange={e => setDeliveryDueDate(e.target.value)}/></Field>
      </div>}
      {f.periodicity !== 'one_time' && <Field label="Data de término (opcional)"><input type="date" value={f.endDate} onChange={e => set({ endDate: e.target.value })}/></Field>}
      {!s && past && f.periodicity !== 'one_time' && <Field label="Gerar cobranças a partir de" hint="Padrão: mês atual. Escolha um mês anterior só se quiser lançar meses passados.">
        <input type="month" value={f.generateFrom || today.slice(0, 7)} min={f.startDate.slice(0, 7)} onChange={e => set({ generateFrom: e.target.value })}/></Field>}
      {dir === 'in' && <fieldset className="crm-fin-admin-fields" data-wide disabled={!adminAvailable}>
        <legend>Controle administrativo <small>(não bloqueia cobranças nem recebimentos)</small></legend>
        <Field label="Situação do serviço"><select value={f.serviceStatus} onChange={e => set({ serviceStatus: e.target.value as Source['serviceStatus'] })}>
          {Object.entries(SERVICE_STATUS).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select></Field>
        <Field label="Situação do contrato / formalização"><select value={f.formalizationStatus} onChange={e => set({ formalizationStatus: e.target.value as Source['formalizationStatus'] })}>
          {Object.entries(FORMALIZATION_STATUS).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select></Field>
        {!adminAvailable && <small className="crm-fin-admin-hint">Disponível após a migração 0012. Até lá, fica "Não informado".</small>}
      </fieldset>}
      {dir === 'in' && <label className="crm-fin-check" data-wide><input type="checkbox" checked={f.invoiceRequired} onChange={e => set({ invoiceRequired: e.target.checked })}/>Emitir nota fiscal (controle manual)</label>}
      {dir === 'out' && !s && <label className="crm-fin-check" data-wide><input type="checkbox" checked={f.clientAdBudget} onChange={e => set({ clientAdBudget: e.target.checked })}/>Verba de anúncio de cliente (não passa pelo caixa da agência)</label>}
      {dir === 'out' && f.clientAdBudget && !s && <Field label="Cliente da verba (opcional)" wide><select value={f.clientId} onChange={e => set({ clientId: e.target.value })}>
        <option value="">—</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
      {s && <label className="crm-fin-check" data-wide><input type="checkbox" checked={f.applyToOpenFuture} onChange={e => set({ applyToOpenFuture: e.target.checked })}/>
        Aplicar o novo valor/vencimento aos lançamentos futuros já gerados e sem movimento (o mês atual e os pagos não mudam)</label>}
      <Field label="Observações" wide><textarea rows={2} maxLength={2000} value={f.notes} onChange={e => set({ notes: e.target.value })}/></Field>
      <div className="crm-modal-actions"><button type="button" className="crm-btn" onClick={onClose}>Cancelar</button>
        <button className="crm-btn crm-btn-primary" disabled={busy || (isCustomProject && (!validPlan || (!!deliveryDueDate && deliveryDueDate < f.startDate)))}>Salvar</button></div>
    </form>
  </Modal>
}

const PAYMENT_METHODS = ['Pix', 'Cartão de crédito', 'Cartão de débito', 'Dinheiro', 'Boleto', 'Transferência bancária']

function SettleDialog({ dialog, today, onClose, post, busy }: { dialog: { entry: Entry; key: string }; today: string; onClose: () => void; post: PostFn; busy: boolean }) {
  const e = dialog.entry
  const isExpense = e.direction === 'out'
  const [f, setF] = useState({ amount: '', settledOn: today, method: '', notes: '' })
  const [finalExpense, setFinalExpense] = useState(isExpense)
  const [receiptMode, setReceiptMode] = useState<'partial' | 'full'>('full')
  const [otherMethod, setOtherMethod] = useState('')
  const partialReceipt = !isExpense && receiptMode === 'partial'
  const amount = !isExpense && !partialReceipt ? centsToInput(e.remainingCents) : f.amount
  const cents = parseMoneyToCents(amount)
  const validAmount = cents !== null && cents > 0
    && (finalExpense || (partialReceipt ? cents < e.remainingCents : cents <= e.remainingCents))
  const remainingAfter = validAmount && cents !== null ? e.remainingCents - cents : null
  const canSubmit = !busy && validAmount && (f.method !== 'other' || Boolean(otherMethod.trim()))
  const submit = async (ev: FormEvent) => {
    ev.preventDefault()
    if (!canSubmit) return
    // A chave permanece estável após falha de rede: o mesmo pagamento não é registrado duas vezes.
    const message = isExpense ? 'Pagamento registrado.'
      : partialReceipt ? 'Recebimento parcial registrado. A cobrança continua em aberto.' : 'Recebimento registrado. Cobrança quitada.'
    if (await post({ action: 'settle', entryId: e.id, idempotencyKey: dialog.key, ...f, amount,
      method: f.method === 'other' ? otherMethod.trim() : f.method, finalExpensePayment: isExpense && finalExpense,
    }, message)) onClose()
  }
  return <Modal title={isExpense ? 'Registrar pagamento' : 'Registrar recebimento'} onClose={onClose}>
    <p className="crm-fin-modal-sub">{e.description} · competência {monthLabel(e.competenceMonth)} · {isExpense ? 'saldo de referência ' : 'saldo '}{formatCents(e.remainingCents)}</p>
    <form className="crm-fin-form" onSubmit={submit}>
      {!isExpense && <Field label="Tipo de recebimento" wide>
        <select value={receiptMode} disabled={busy} onChange={ev => setReceiptMode(ev.target.value === 'partial' ? 'partial' : 'full')}>
          <option value="full">Quitar saldo em aberto</option>
          <option value="partial">Registrar recebimento parcial</option>
        </select>
      </Field>}
      {(isExpense || partialReceipt) && <Field label={isExpense ? 'Valor efetivamente pago (R$)' : 'Valor recebido agora (R$)'}
        hint={isExpense ? (!finalExpense && remainingAfter !== null && remainingAfter > 0 ? 'Parcial: restará ' + formatCents(remainingAfter) : undefined)
          : cents !== null && cents >= e.remainingCents ? 'Para receber todo o saldo, escolha Quitar saldo em aberto.' : 'Informe apenas o valor que entrou.'}>
        <MoneyInput name="amount" value={f.amount} onChange={amount => setF({ ...f, amount })}/></Field>}
      {!isExpense && <div className="crm-fin-totals" data-wide aria-live="polite">
        <div><span>Já recebido</span><strong>{formatCents(e.settledCents)}</strong></div>
        <div><span>{partialReceipt ? 'Saldo após este recebimento' : 'Valor a receber agora'}</span>
          <strong>{partialReceipt ? (remainingAfter === null ? '—' : formatCents(remainingAfter)) : formatCents(e.remainingCents)}</strong></div>
      </div>}
      <Field label={isExpense ? 'Data em que saiu' : 'Data em que entrou'}><input type="date" required max={today} value={f.settledOn} onChange={ev => setF({ ...f, settledOn: ev.target.value })}/></Field>
      {isExpense && <label className="crm-fin-check" data-wide><input type="checkbox" checked={finalExpense} onChange={ev => setFinalExpense(ev.target.checked)}/>Quitar pelo valor informado. Desmarque para registrar só uma parte.</label>}
      <Field label="Forma de pagamento (opcional)"><select value={f.method} onChange={ev => setF({ ...f, method: ev.target.value })}>
        <option value="">Selecione</option>
        {PAYMENT_METHODS.map(method => <option key={method} value={method}>{method}</option>)}
        <option value="other">Outra forma</option>
      </select></Field>
      {f.method === 'other' && <Field label="Qual forma?"><input required maxLength={60} value={otherMethod} onChange={ev => setOtherMethod(ev.target.value)}/></Field>}
      <Field label="Observações" wide><input maxLength={500} value={f.notes} onChange={ev => setF({ ...f, notes: ev.target.value })}/></Field>
      <div className="crm-modal-actions"><button type="button" className="crm-btn" onClick={onClose}>Cancelar</button>
        <button className="crm-btn crm-btn-primary" disabled={!canSubmit}>{isExpense ? 'Confirmar' : partialReceipt ? 'Registrar parcela' : 'Confirmar quitação'}</button></div>
    </form>
  </Modal>
}

function EntryDialog({ entry: e, onClose, post, busy }: { entry: Entry; onClose: () => void; post: PostFn; busy: boolean }) {
  const [f, setF] = useState({ amount: centsToInput(e.amountCents), dueDate: e.dueDate, reason: '' })
  return <Modal title="Ajustar ou cancelar lançamento" onClose={onClose}>
    <p className="crm-fin-modal-sub">{e.description} · competência {monthLabel(e.competenceMonth)}.
      {e.installmentNumber !== null ? ' O valor da parcela permanece vinculado ao total do contrato; altere a data prevista caso a entrega mude.'
        : ' Só é possível ajustar sem movimentos registrados; tudo fica na auditoria.'}</p>
    <form className="crm-fin-form" onSubmit={async ev => { ev.preventDefault(); if (await post({ action: 'entry_update', id: e.id, amount: f.amount, dueDate: f.dueDate }, 'Lançamento ajustado.')) onClose() }}>
      <Field label="Valor (R$)">{e.installmentNumber !== null
        ? <input readOnly value={f.amount} aria-label="Valor fixo da parcela"/>
        : <MoneyInput name="amount" value={f.amount} onChange={amount => setF({ ...f, amount })}/>}</Field>
      <Field label="Vencimento"><input type="date" required value={f.dueDate} onChange={ev => setF({ ...f, dueDate: ev.target.value })}/></Field>
      <div className="crm-modal-actions"><button className="crm-btn crm-btn-primary" disabled={busy}>Salvar ajuste</button></div>
    </form>
    {e.installmentNumber === null && <form className="crm-fin-form crm-fin-danger" onSubmit={async ev => { ev.preventDefault(); if (await post({ action: 'entry_cancel', id: e.id, reason: f.reason }, 'Lançamento cancelado (permanece no histórico).')) onClose() }}>
      <Field label="Motivo do cancelamento" wide><input required minLength={3} maxLength={300} value={f.reason} onChange={ev => setF({ ...f, reason: ev.target.value })}/></Field>
      <div className="crm-modal-actions"><button type="button" className="crm-btn" onClick={onClose}>Fechar</button><button className="crm-btn" disabled={busy}>Cancelar lançamento</button></div>
    </form>}
  </Modal>
}

function InvoiceDialog({ entry: e, today, onClose, post, busy }: { entry: Entry; today: string; onClose: () => void; post: PostFn; busy: boolean }) {
  const inv = e.invoice!
  const [f, setF] = useState({ status: inv.status, number: inv.number ?? '', issuedOn: inv.issuedOn ?? '', externalRef: inv.externalRef ?? '', notes: inv.notes })
  return <Modal title="Nota fiscal" onClose={onClose}>
    <p className="crm-fin-modal-sub">{e.description} · {formatCents(e.amountCents)} · competência {monthLabel(e.competenceMonth)}</p>
    <form className="crm-fin-form" onSubmit={async ev => { ev.preventDefault(); if (await post({ action: 'invoice_set', entryId: e.id, ...f }, 'Nota fiscal atualizada.')) onClose() }}>
      <Field label="Situação"><select value={f.status} onChange={ev => setF({ ...f, status: ev.target.value as typeof f.status })}>
        {Object.entries(INVOICE_STATUS).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select></Field>
      <Field label="Número"><input maxLength={60} required={f.status === 'issued'} value={f.number} onChange={ev => setF({ ...f, number: ev.target.value })}/></Field>
      <Field label="Data de emissão"><input type="date" max={today} required={f.status === 'issued'} value={f.issuedOn} onChange={ev => setF({ ...f, issuedOn: ev.target.value })}/></Field>
      <Field label="Referência externa (opcional)"><input maxLength={200} value={f.externalRef} onChange={ev => setF({ ...f, externalRef: ev.target.value })}/></Field>
      <Field label="Observações" wide><input maxLength={1000} value={f.notes} onChange={ev => setF({ ...f, notes: ev.target.value })}/></Field>
      <div className="crm-modal-actions"><button type="button" className="crm-btn" onClick={onClose}>Cancelar</button><button className="crm-btn crm-btn-primary" disabled={busy}>Salvar</button></div>
    </form>
  </Modal>
}

function HistoryDialog({ entry: e, onClose, post, busy }: { entry: Entry; onClose: () => void; post: PostFn; busy: boolean }) {
  const [reason, setReason] = useState('')
  const [target, setTarget] = useState<string | null>(null)
  return <Modal title="Histórico de movimentos" onClose={onClose}>
    <p className="crm-fin-modal-sub">{e.description} · valor {formatCents(e.amountCents)} · {e.direction === 'in' ? 'recebido' : 'pago'} {formatCents(e.settledCents)} · saldo {formatCents(e.remainingCents)}
      {e.cancelReason ? ' · cancelado: ' + e.cancelReason : ''}</p>
    {e.settlements.length ? e.settlements.map(s => <div key={s.id} className="crm-fin-row" data-reversed={!!s.reversedAt || undefined}>
      <div className="crm-fin-row-main"><strong>{formatCents(s.amountCents)} em {formatDate(s.settledOn)}</strong>
        <small>{[s.method, s.notes, s.reversedAt ? 'ESTORNADO: ' + (s.reversalReason ?? '') : null].filter(Boolean).join(' · ') || 'Sem observações'}</small></div>
      {!s.reversedAt && <div className="crm-fin-row-actions"><button type="button" className="crm-btn" onClick={() => setTarget(s.id)}>Estornar</button></div>}
    </div>) : <p className="crm-fin-empty">Nenhum movimento registrado.</p>}
    {target && <form className="crm-fin-form crm-fin-danger" onSubmit={async ev => { ev.preventDefault(); if (await post({ action: 'settlement_reverse', id: target, reason }, 'Movimento estornado (permanece no histórico).')) onClose() }}>
      <Field label="Motivo do estorno" wide><input required minLength={3} maxLength={300} value={reason} onChange={ev => setReason(ev.target.value)}/></Field>
      <div className="crm-modal-actions"><button type="button" className="crm-btn" onClick={() => setTarget(null)}>Voltar</button><button className="crm-btn" disabled={busy}>Confirmar estorno</button></div>
    </form>}
  </Modal>
}

function EndDialog({ source: s, today, onClose, post, busy }: { source: Source; today: string; onClose: () => void; post: PostFn; busy: boolean }) {
  const [endDate, setEndDate] = useState(today >= s.startDate ? today : s.startDate)
  return <Modal title={s.direction === 'in' ? 'Encerrar contrato' : 'Encerrar despesa'} onClose={onClose}>
    <p className="crm-fin-modal-sub">{s.description}. Lançamentos posteriores ao mês de término e sem movimento serão cancelados com motivo; nada é apagado
      e o histórico de recebimentos/pagamentos permanece. Encerrado não pode ser reativado.</p>
    <form className="crm-fin-form" onSubmit={async ev => { ev.preventDefault(); if (await post({ action: 'source_status', id: s.id, status: 'ended', endDate }, 'Encerrado. Histórico preservado.')) onClose() }}>
      <Field label="Data de término"><input type="date" required min={s.startDate} value={endDate} onChange={ev => setEndDate(ev.target.value)}/></Field>
      <div className="crm-modal-actions"><button type="button" className="crm-btn" onClick={onClose}>Voltar</button><button className="crm-btn crm-btn-primary" disabled={busy}>Encerrar</button></div>
    </form>
  </Modal>
}

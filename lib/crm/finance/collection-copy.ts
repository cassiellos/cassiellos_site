import { LEGAL_CONTROLLER } from '../../legal/policy'
import { cleanText } from '../whatsapp-message'
import { formatCents, todayInBrazil } from './model'

export const COLLECTION_OFFSETS = [5, 1, 0] as const
export type CollectionOffset = typeof COLLECTION_OFFSETS[number]
const DAY_MS = 86_400_000
const HOSTING_GRACE_DAYS = 5

/** Days are calendar days in Brasília. The caller supplies the effective business due date. */
export function collectionDaysUntil(due: string, today: string): number {
  return (Date.parse(due + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / DAY_MS
}

export function collectionDueOffset(due: string, today: string): CollectionOffset | null {
  const days = collectionDaysUntil(due, today)
  return COLLECTION_OFFSETS.find(offset => offset === days) ?? null
}

export function shiftCollectionDate(date: string, days: number): string {
  return new Date(Date.parse(date + 'T12:00:00Z') + days * DAY_MS).toISOString().slice(0, 10)
}

const show = (date: string) => date.split('-').reverse().join('/')
const singleLine = (s: string | null | undefined, limit: number) => cleanText(s, limit).replace(/\n+/g, ' ')

export function collectionMessage(input: {
  client?: string | null
  description: string
  due: string
  cents: number
  category?: string
  today?: string
}): string {
  const client = singleLine(input.client, 120)
  const service = singleLine(input.description, 180)
  const amount = formatCents(input.cents)
  const due = show(input.due)
  const today = input.today ?? todayInBrazil()
  const days = collectionDaysUntil(input.due, today)
  const body: string[] = []
  if (days === 1) {
    body.push(`O pagamento de ${service}, no valor de ${amount}, vence amanhã, dia ${due}.`)
  } else if (days === 0) {
    body.push(`O pagamento de ${service}, no valor de ${amount}, vence hoje, dia ${due}. Evite atrasos e regularize até o fim do dia.`)
  } else if (days < 0) {
    body.push(`O pagamento de ${service}, no valor de ${amount}, venceu em ${due} e segue em aberto no nosso financeiro.`)
    if (input.category === 'hosting') {
      const suspension = show(shiftCollectionDate(input.due, HOSTING_GRACE_DAYS))
      body.push(days > -HOSTING_GRACE_DAYS
        ? `Regularize para evitar que o site saia do ar. Se o pagamento não for identificado, a hospedagem poderá ser suspensa a partir de ${suspension}, cinco dias corridos após o vencimento.`
        : `O prazo de cinco dias após o vencimento terminou em ${suspension}. Regularize agora para evitar a suspensão da hospedagem e que o site saia do ar.`)
    } else {
      body.push('Pedimos a regularização do pagamento o quanto antes.')
    }
    body.push(`Pix (chave CNPJ da Cassiellos): ${LEGAL_CONTROLLER.cnpj}.`)
    body.push('Se puder, envie o comprovante por aqui para atualizarmos o financeiro.')
  } else {
    body.push(`Lembrete: o pagamento de ${service}, no valor de ${amount}, vence em ${due}.`)
  }
  body.push('Se já pagou, pode desconsiderar este aviso.')
  return [client ? `Olá, ${client}! Tudo bem?` : 'Olá! Tudo bem?', ...body, 'Financeiro | Agência Cassiellos'].join('\n\n')
}

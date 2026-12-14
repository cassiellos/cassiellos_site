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
  const client = singleLine(input.client, 160)
  const hosting = input.category === 'hosting'
  const service = singleLine(input.description, 180)
  const amount = formatCents(input.cents).replace(/[\u00a0\u202f]/g, ' ')
  const due = show(input.due)
  const days = collectionDaysUntil(input.due, input.today ?? todayInBrazil())
  const greeting = client ? `Olá, equipe da *${client}*!` : 'Olá! Tudo bem?'
  const charge = hosting ? 'A mensalidade da hospedagem do seu site' : `O pagamento de ${service}`
  const billing = `*${days < 0 ? 'Valor em aberto' : 'Valor'}: ${amount}*\n*Chave Pix (CNPJ):* ${LEGAL_CONTROLLER.cnpj}`
  const signature = 'Financeiro | Agência Cassiellos'
  const output = (title: string, intro: string, call: string) =>
    [title, `${greeting} ${intro}`, billing, call, signature].join('\n\n')

  if (days >= 2) {
    return output(hosting ? '📅 *Lembrete automático de hospedagem*' : '📅 *Lembrete automático de pagamento*',
      `${charge} vence em *${due}*.`,
      hosting ? 'Você já pode deixar o pagamento programado para manter o site no ar sem interrupções. Se já pagou, pode desconsiderar este aviso.'
        : 'Você já pode programar o pagamento para ficar em dia. Se já pagou, pode desconsiderar este aviso.')
  }
  if (days === 1) {
    return output(hosting ? '⏰ *Aviso automático: sua hospedagem vence amanhã*' : '⏰ *Aviso automático: seu pagamento vence amanhã*',
      `${charge} vence *amanhã, ${due}*.`,
      hosting ? 'Se puder, já faça o Pix e deixe a hospedagem em dia. Se já pagou, pode desconsiderar este aviso.'
        : 'Se puder, já faça o Pix e deixe o pagamento em dia. Se já pagou, pode desconsiderar este aviso.')
  }
  if (days === 0) {
    return output(hosting ? '📌 *Aviso automático: sua hospedagem vence hoje*' : '📌 *Aviso automático: seu pagamento vence hoje*',
      `${charge} vence *hoje, ${due}*.`,
      'Pague até o fim do dia para evitar atraso. Se já pagou, pode desconsiderar este aviso.')
  }
  if (!hosting) {
    return output('⚠️ *Aviso automático: pagamento em atraso*',
      `O pagamento de ${service}, com vencimento em *${due}*, ainda consta em aberto.`,
      '*Regularize o pagamento* por Pix. Se já pagou, envie o comprovante por aqui para atualizarmos o financeiro.')
  }
  const suspension = show(shiftCollectionDate(input.due, HOSTING_GRACE_DAYS))
  if (days > -HOSTING_GRACE_DAYS) {
    return output('⚠️ *Aviso automático: hospedagem em atraso*',
      `O pagamento da hospedagem com vencimento em *${due}* ainda consta em aberto.`,
      `Regularize *antes de ${suspension}* para evitar que o site saia do ar. Se o pagamento não for identificado, a hospedagem poderá ser suspensa a partir dessa data.\n\nSe já pagou, envie o comprovante por aqui para atualizarmos o financeiro.`)
  }
  return output('🚨 *Aviso automático: prazo de regularização encerrado*',
    `A hospedagem com vencimento em *${due}* segue em aberto. O prazo de cinco dias terminou em *${suspension}* e o site já pode sair do ar por suspensão da hospedagem.`,
    '*Regularize agora* e envie o comprovante por aqui. Se já pagou, basta encaminhar o comprovante para conferência.')
}

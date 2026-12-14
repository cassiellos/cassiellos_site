'use client'

import { useId, useRef, useState } from 'react'

export function CollectionActions({ message, whatsappUrl }: { message: string; whatsappUrl: string | null }) {
  const draftId = useId()
  const input = useRef<HTMLTextAreaElement>(null)
  const [result, setResult] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(message)
      setResult('Mensagem copiada.')
    } catch {
      input.current?.focus()
      input.current?.select()
      setResult('Selecione e copie a mensagem acima.')
    }
  }
  return <section>
    <label htmlFor={draftId}>Mensagem de cobrança</label>
    <textarea id={draftId} ref={input} readOnly value={message} rows={8}
      style={{ display: 'block', width: '100%', resize: 'vertical', margin: '8px 0 12px' }}/>
    <button type="button" onClick={copy}>Copiar mensagem</button>
    {whatsappUrl ? <p><a href={whatsappUrl} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp com a mensagem pronta</a></p>
      : <p>Sem WhatsApp cadastrado. Você pode copiar a mensagem ou adicionar o número em Financeiro → Clientes.</p>}
    <p aria-live="polite">{result}</p>
  </section>
}

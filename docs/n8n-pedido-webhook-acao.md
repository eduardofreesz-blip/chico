# Fluxo n8n: pedido -> webhook -> ação

Objetivo: transformar um pedido enviado ao Chico em evento estruturado para o `n8n`.

## Variável do Chico

Preencha no `.env`:

```env
N8N_ORDER_WEBHOOK_URL=https://seu-n8n/webhook/chico-pedido
```

Se `N8N_ORDER_WEBHOOK_URL` estiver vazio, o Chico tenta usar `N8N_WEBHOOK_URL`.

## Como disparar pelo WhatsApp

Use o comando:

```text
pedido <produto> | <valor opcional> | <detalhes opcionais>
```

Exemplos:

```text
pedido netflix premium | 29.90 | cliente quer acesso hoje
pedido unitv anual | 120 | pagamento em pix
pedido recarga vivo 20 | 20 | entregar após confirmação
```

## Payload enviado ao n8n

```json
{
  "source": "chico",
  "category": "order-request",
  "remoteJid": "5511999999999@s.whatsapp.net",
  "provider": "chatgpt",
  "order": {
    "product": "netflix premium",
    "amount": 29.9,
    "details": "cliente quer acesso hoje",
    "rawText": "pedido netflix premium | 29.90 | cliente quer acesso hoje"
  },
  "emittedAt": "2026-04-03T12:00:00.000Z"
}
```

## Fluxo recomendado no n8n

1. `Webhook`
2. `IF`
3. `Set`
4. ramos de ação, por exemplo:
   - gerar cobrança Pix
   - registrar pedido no banco
   - notificar operador
   - enviar webhook para sistema externo
   - devolver resposta para WhatsApp pelo webhook do Chico

## Regras práticas do IF

Condição:

- `{{$json.category}}` igual a `order-request`

## Mensagem pronta de operador

```text
Novo pedido no Chico
Contato: {{$json.remoteJid}}
Produto: {{$json.order.product}}
Valor: {{$json.order.amount}}
Detalhes: {{$json.order.details}}
Texto bruto: {{$json.order.rawText}}
```

## Uso prático

Esse fluxo é a base para:

- pedido -> Pix
- pedido -> entrega
- pedido -> pós-venda
- pedido -> CRM

## Resposta do n8n para o WhatsApp

Depois de gerar a cobrança Pix ou confirmar pagamento, o `n8n` pode devolver isso para o Chico usando:

```http
POST /api/webhook/chico?token=SEU_WEBHOOK_TOKEN
Content-Type: application/json
```

Exemplo para mandar cobrança Pix:

```json
{
  "remoteJid": "5511999999999@s.whatsapp.net",
  "action": "pix-charge",
  "value": "Pix gerado com sucesso.\nCopia e cola: 000201...\nValor: R$ 29,90"
}
```

Exemplo para confirmar pagamento:

```json
{
  "remoteJid": "5511999999999@s.whatsapp.net",
  "action": "payment-confirmed",
  "value": "Pagamento aprovado. Pedido liberado e em processamento."
}
```

Exemplo genérico:

```json
{
  "remoteJid": "5511999999999@s.whatsapp.net",
  "action": "send-message",
  "value": "Sua entrega foi concluída com sucesso."
}
```

## Próximo fluxo sugerido

Depois desse, o mais natural é:

- `alerta PM2`
- `pedido -> pix -> confirmação`
- `pedido -> entrega -> pós-venda`

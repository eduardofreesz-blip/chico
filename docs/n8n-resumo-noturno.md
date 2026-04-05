# Fluxo n8n: resumo noturno do Chico

Objetivo: receber no `n8n` o fechamento do dia que o Chico envia à noite.

## Variáveis do Chico

Preencha no `.env`:

```env
N8N_NIGHT_WEBHOOK_URL=https://seu-n8n/webhook/chico-resumo-noturno
```

Se `N8N_NIGHT_WEBHOOK_URL` estiver vazio, o Chico tenta usar `N8N_WEBHOOK_URL`.

## Quando dispara

O disparo usa a hora configurada em:

```env
NIGHT_REPORT_HOUR=21
```

Quando chegar essa hora, o Chico:

1. manda o fechamento no WhatsApp
2. dispara o webhook para o `n8n`

## Payload enviado ao n8n

```json
{
  "source": "chico",
  "category": "daily-briefing",
  "briefingType": "night",
  "remoteJid": "5511999999999@s.whatsapp.net",
  "summaryText": "Fechamento:\nResumo financeiro...\nResumo fitness...",
  "payload": {
    "completedTasks": 4,
    "pendingTasks": 2,
    "completedShopping": 1,
    "openFinances": 1,
    "habitsToday": 3,
    "topCompletedTasks": [
      { "id": "task_1", "text": "fechar proposta" }
    ],
    "topPendingTasks": [
      { "id": "task_2", "text": "subir landing page" }
    ],
    "topOpenFinances": [
      { "id": "fin_1", "kind": "pagar", "amount": 120, "note": "internet" }
    ]
  },
  "emittedAt": "2026-04-03T21:00:00.000Z"
}
```

## Fluxo recomendado no n8n

1. `Webhook`
2. `IF`
3. `Set`
4. destinos opcionais:
   - `Telegram`
   - `Discord`
   - `Email`
   - `Google Sheets`
   - `Notion`
   - outro webhook

## Regras práticas do IF

Condição:

- `{{$json.category}}` igual a `daily-briefing`

Opcional:

- `{{$json.briefingType}}` igual a `night`

## Mensagem pronta

```text
Resumo noturno do Chico
Contato: {{$json.remoteJid}}
Tarefas concluídas hoje: {{$json.payload.completedTasks}}
Tarefas pendentes: {{$json.payload.pendingTasks}}
Compras concluídas: {{$json.payload.completedShopping}}
Financeiro em aberto: {{$json.payload.openFinances}}
Hábitos feitos hoje: {{$json.payload.habitsToday}}

Fechamento:
{{$json.summaryText}}
```

## Uso prático

Esse fluxo serve para:

- salvar fechamento diário
- alimentar dashboard externo
- abrir pendências do dia seguinte
- mandar relatório para outro canal

## Próximo fluxo sugerido

Depois desse, o mais natural é:

- `alerta PM2`
- `pedido -> webhook -> ação`

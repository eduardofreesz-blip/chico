# Fluxo n8n: bom dia automático do Chico

Objetivo: receber no `n8n` o briefing da manhã que o Chico já monta para cada contato.

## Variáveis do Chico

Preencha no `.env`:

```env
N8N_MORNING_WEBHOOK_URL=https://seu-n8n/webhook/chico-bom-dia
```

Se `N8N_MORNING_WEBHOOK_URL` estiver vazio, o Chico tenta usar `N8N_WEBHOOK_URL`.

## Quando dispara

O disparo usa a hora configurada em:

```env
MORNING_REPORT_HOUR=8
```

Quando chegar essa hora, o Chico:

1. manda o resumo da manhã no WhatsApp
2. dispara o webhook para o `n8n`

## Payload enviado ao n8n

```json
{
  "source": "chico",
  "category": "daily-briefing",
  "briefingType": "morning",
  "remoteJid": "5511999999999@s.whatsapp.net",
  "summaryText": "Resumo de hoje:\nTarefas pendentes: 3\nCompromissos de hoje: 1",
  "payload": {
    "pendingTasks": 3,
    "todayAppointments": 1,
    "pendingReminders": 2,
    "financesOpen": 1,
    "topTasks": [
      { "id": "task_1", "text": "fechar proposta" }
    ],
    "topAppointments": [
      { "id": "apt_1", "text": "reunião", "dueAt": "2026-04-03T14:30:00.000Z" }
    ],
    "topReminders": [
      { "id": "rem_1", "text": "pagar conta", "dueAt": "2026-04-03T09:00:00.000Z" }
    ]
  },
  "emittedAt": "2026-04-03T11:00:00.000Z"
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

- `{{$json.briefingType}}` igual a `morning`

## Mensagem pronta

```text
Bom dia do Chico
Contato: {{$json.remoteJid}}
Tarefas pendentes: {{$json.payload.pendingTasks}}
Compromissos hoje: {{$json.payload.todayAppointments}}
Lembretes ativos: {{$json.payload.pendingReminders}}
Financeiro aberto: {{$json.payload.financesOpen}}

Resumo:
{{$json.summaryText}}
```

## Uso prático

Esse fluxo serve para:

- te mandar o briefing em outro canal além do WhatsApp
- salvar histórico diário
- abrir tarefas no Notion/Trello
- alimentar dashboard externo

## Próximo fluxo sugerido

Depois desse, o mais natural é:

- `resumo noturno`
- `alerta PM2`
- `pedido -> webhook -> ação`

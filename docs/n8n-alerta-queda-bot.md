# Fluxo n8n: alerta de queda do Chico

Objetivo: receber um webhook sempre que a conexão do WhatsApp cair e disparar uma ação no `n8n`.

## Variáveis do Chico

Preencha no `.env`:

```env
N8N_ALERT_WEBHOOK_URL=https://seu-n8n/webhook/chico-alerta
```

Se `N8N_ALERT_WEBHOOK_URL` estiver vazio, o Chico tenta usar `N8N_WEBHOOK_URL`.

## Quando o alerta dispara

Hoje o Chico envia alerta quando:

- a conexão do WhatsApp fecha

Evento enviado:

- `whatsapp_connection_closed`

## Payload enviado ao n8n

```json
{
  "source": "chico",
  "category": "bot-alert",
  "event": "whatsapp_connection_closed",
  "status": "reconnecting",
  "detail": "Conexão encerrada",
  "metadata": {
    "statusCode": 515,
    "shouldReconnect": true,
    "connectionState": "close"
  },
  "emittedAt": "2026-04-03T10:55:00.000Z"
}
```

`status` pode vir como:

- `reconnecting`
- `closed`

## Fluxo recomendado no n8n

1. `Webhook`
2. `IF`
3. `Set`
4. um ou mais destinos:
   - `HTTP Request`
   - `Telegram`
   - `Discord`
   - `Gmail`
   - `SMTP`
   - outro webhook

## Regras práticas do IF

Condição:

- `{{$json.category}}` igual a `bot-alert`

Opcional:

- `{{$json.event}}` igual a `whatsapp_connection_closed`

## Mensagem pronta para notificação

```text
Chico alerta
Evento: {{$json.event}}
Status: {{$json.status}}
Detalhe: {{$json.detail}}
Data: {{$json.emittedAt}}
Reconectar: {{$json.metadata.shouldReconnect}}
Status code: {{$json.metadata.statusCode}}
```

## Exemplo simples de uso

- se `status = reconnecting`, só avisa
- se `status = closed` e `shouldReconnect = false`, marca como crítico

## Próximo fluxo sugerido

Depois desse, o mais natural é criar:

- `bom dia automático`
- `resumo noturno`
- `alerta de serviço PM2`

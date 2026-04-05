# Fluxo n8n: alerta PM2 do Chico

Objetivo: receber no `n8n` alertas quando algum processo do `PM2` sair de `online`.

## Variável do Chico

Preencha no `.env`:

```env
N8N_PM2_WEBHOOK_URL=https://seu-n8n/webhook/chico-pm2
```

Se `N8N_PM2_WEBHOOK_URL` estiver vazio, o Chico tenta usar `N8N_ALERT_WEBHOOK_URL` e depois `N8N_WEBHOOK_URL`.

## Quando dispara

O Chico verifica o `PM2` no ciclo de automação.

Hoje isso roda a cada 5 minutos.

O alerta só é reenviado quando o estado ruim muda, para evitar spam.

## Payload enviado ao n8n

```json
{
  "source": "chico",
  "category": "pm2-alert",
  "status": "unhealthy",
  "detail": "Foram detectados 1 processos PM2 fora de online.",
  "processes": [
    {
      "name": "chico",
      "pm_id": 0,
      "status": "errored",
      "restarts": 12
    }
  ],
  "emittedAt": "2026-04-03T12:30:00.000Z"
}
```

## Fluxo recomendado no n8n

1. `Webhook`
2. `IF`
3. `Set`
4. destinos:
   - `Telegram`
   - `Discord`
   - `Email`
   - outro webhook

## Regras práticas do IF

Condição:

- `{{$json.category}}` igual a `pm2-alert`

## Mensagem pronta

```text
Alerta PM2 do Chico
Status: {{$json.status}}
Detalhe: {{$json.detail}}
Processos:
{{$json.processes.map(p => `${p.name} (#${p.pm_id}) - ${p.status} - restarts ${p.restarts}`).join('\n')}}
```

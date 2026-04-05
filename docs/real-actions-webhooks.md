# Acoes Reais do Chico

O Chico ja aceita acoes reais pelo WhatsApp, mas `n8n`, `banco`, `publicar` e `dispositivo` dependem de webhooks externos.

## Variaveis no `.env`

```env
N8N_ADMIN_WEBHOOK_URL=
DB_WRITE_WEBHOOK_URL=
PUBLISH_APP_WEBHOOK_URL=
DEVICE_CONTROL_WEBHOOK_URL=
```

## Fluxos no WhatsApp

```text
real n8n <acao> || <json>
real banco <acao> || <json>
real publicar <acao> || <json>
real dispositivo <acao> || <json>
real mensagem <numero> || <texto>
real servidor status <ambiente>
real servidor logs <ambiente> || <processo> || <linhas>
real servidor restart <ambiente> || <processo>
```

## Payload base

Todos os webhooks externos recebem pelo menos:

```json
{
  "action": "nome-da-acao",
  "remoteJid": "5511999999999@s.whatsapp.net"
}
```

## n8n admin

Comando:

```text
real n8n deploy-flow || {"flow":"principal","enabled":true}
```

Payload enviado:

```json
{
  "action": "deploy-flow",
  "remoteJid": "5511999999999@s.whatsapp.net",
  "flow": "principal",
  "enabled": true
}
```

Resposta esperada:

```json
{
  "ok": true,
  "message": "flow atualizado"
}
```

## banco real

Comando:

```text
real banco update-user || {"userId":"123","status":"active"}
```

Payload enviado:

```json
{
  "action": "update-user",
  "remoteJid": "5511999999999@s.whatsapp.net",
  "userId": "123",
  "status": "active"
}
```

Resposta esperada:

```json
{
  "ok": true,
  "message": "registro atualizado"
}
```

## publicar app real

Comando:

```text
real publicar release || {"app":"chico-web","env":"prod","version":"2026.04.03"}
```

Payload enviado:

```json
{
  "action": "release",
  "remoteJid": "5511999999999@s.whatsapp.net",
  "app": "chico-web",
  "env": "prod",
  "version": "2026.04.03"
}
```

Resposta esperada:

```json
{
  "ok": true,
  "message": "deploy iniciado"
}
```

## dispositivo real

Comando:

```text
real dispositivo ligar || {"device":"luz-sala"}
```

Payload enviado:

```json
{
  "action": "ligar",
  "remoteJid": "5511999999999@s.whatsapp.net",
  "device": "luz-sala"
}
```

Resposta esperada:

```json
{
  "ok": true,
  "message": "dispositivo acionado"
}
```

## governanca

Essas acoes passam pela policy do Chico.

- no nivel `assisted`, tendem a virar pendencia
- no nivel `semi-auto`, parte delas pode pedir aprovacao
- no nivel `autonomous`, podem executar direto conforme a policy atual

## primeiro teste recomendado

1. configurar um webhook
2. mandar pelo WhatsApp:

```text
real n8n ping || {"source":"chico"}
```

3. confirmar no painel se virou pendencia ou executou

## workflows prontos

- `ping`: [`docs/n8n-real-ping-workflow.json`](/home/eduardo-freesz-costa/Downloads/chico/docs/n8n-real-ping-workflow.json)
- `publicar`: [`docs/n8n-real-publish-workflow.json`](/home/eduardo-freesz-costa/Downloads/chico/docs/n8n-real-publish-workflow.json)

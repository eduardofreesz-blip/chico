# n8n Real Ping

Primeiro teste real recomendado para validar o canal `real n8n`.

## 1. `.env`

Preencha:

```env
N8N_ADMIN_WEBHOOK_URL=https://SEU-N8N/webhook/chico-real-ping
```

## 2. Comando no WhatsApp

```text
real n8n ping || {"source":"chico"}
```

## 3. Payload que o Chico envia

```json
{
  "action": "ping",
  "remoteJid": "5511999999999@s.whatsapp.net",
  "source": "chico"
}
```

## 4. Resposta esperada do n8n

```json
{
  "ok": true,
  "message": "pong do n8n"
}
```

## 5. Se a policy bloquear

No nível `assisted`, essa ação pode virar pendência no painel.  
Nesse caso:

1. abra o dashboard
2. vá em `Ações Pendentes`
3. aprove a pendência

## 6. Próximo passo depois do ping

Se o ping responder certo, o próximo fluxo bom é:

```text
real n8n deploy-flow || {"flow":"principal","enabled":true}
```

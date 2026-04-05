Workflow do `n8n` para o comando `clima <local>`.

Arquivo:
- `docs/n8n-real-weather-workflow.json`

Webhook esperado:
- `http://127.0.0.1:5678/webhook/chico-weather`

Payload enviado pelo Chico:
```json
{
  "location": "Sao Paulo",
  "remoteJid": "5511999999999@s.whatsapp.net"
}
```

Teste no WhatsApp:
```text
clima Sao Paulo
```

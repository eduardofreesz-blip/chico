Workflow do `n8n` para o comando `internet <consulta>`.

Arquivo:
- `docs/n8n-real-internet-search-workflow.json`

Webhook esperado:
- `http://127.0.0.1:5678/webhook/chico-internet-search`

Payload enviado pelo Chico:
```json
{
  "query": "novidades langgraph",
  "remoteJid": "5511999999999@s.whatsapp.net"
}
```

Teste no WhatsApp:
```text
internet novidades langgraph
```

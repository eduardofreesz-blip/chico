# Chico Operacao

## Estado atual

- `chico` sobe automaticamente no boot via `pm2` + `systemd`
- `n8n-local` sobe e mantém os webhooks locais ativos
- `chico` está conectado ao WhatsApp
- clima em tempo real funciona
- busca externa funciona
- roteamento de clima por texto foi corrigido

## Processos

Ver status:

```bash
pm2 ls
```

Reiniciar Chico:

```bash
pm2 restart chico
```

Reiniciar n8n:

```bash
pm2 restart n8n-local
```

Salvar estado atual do PM2:

```bash
pm2 save
```

## Logs

Logs do Chico:

```bash
pm2 logs chico --lines 100
```

Logs do n8n:

```bash
pm2 logs n8n-local --lines 100
```

Limpar logs:

```bash
pm2 flush chico
pm2 flush n8n-local
```

## Dashboard

Dashboard local do Chico:

```txt
http://127.0.0.1:3210/?token=SEU_TOKEN_DO_PERFIL
```

No `.env`, os tokens do painel agora podem ser separados por perfil:

- `DASHBOARD_VIEWER_TOKEN`
- `DASHBOARD_OPERATOR_TOKEN`
- `DASHBOARD_ADMIN_TOKEN`
- `DASHBOARD_TOKEN`
- `WEBHOOK_TOKEN`

Regras atuais:

- `viewer`: somente leitura
- `operator`: `pending-action`, `state-suggestion`, `operational-command`
- `admin`: todas as ações do `/api/config`

Compatibilidade:

- `DASHBOARD_TOKEN` continua funcionando como `admin` legado
- o painel registra auditoria local em `dashboard_audit_log` para ações `allowed`, `denied` e `error`

## Webhooks locais

Clima:

```txt
POST http://127.0.0.1:5678/webhook/chico-weather
```

Busca:

```txt
POST http://127.0.0.1:5678/webhook/chico-internet-search
```

Webhook interno do Chico:

```txt
POST http://127.0.0.1:3210/api/webhook/chico?token=WEBHOOK_TOKEN
```

Webhook único estável do centro de comando:

```txt
POST http://127.0.0.1:3210/api/webhook/chico/command?token=WEBHOOK_TOKEN
```

Payload base do comando central:

```json
{
  "action": "command",
  "command": "deploy",
  "scope": "release",
  "target": "chico-production",
  "idempotencyKey": "release-2026-04-04-build-42",
  "maxAttempts": 3,
  "payload": {
    "version": "2026.04.04",
    "releaseChannel": "stable"
  }
}
```

Escopos aceitos hoje:

- `release`
- `incident`
- `research`
- `integration`
- `observability`
- `whatsapp`
- `command-center`

Comportamento:

- o Chico registra tudo em `operational_queue`
- deduplica por `idempotencyKey`
- executa imediatamente quando a policy permite
- cria aprovação no painel quando a policy exigir
- em falha marca `retryable` até `maxAttempts`, depois `failed`

Playbook admin atual no `n8n`:

- `incident` retorna `status=incident_opened`, `playbook=incident-response` e `recommendedNextStep`
- `deploy` retorna `status=deploy_acknowledged` e sugere smoke test
- `rollback` retorna `status=rollback_acknowledged` e sugere validação pós-retorno
- `promote-release` retorna `status=promotion_acknowledged` e sugere monitoramento pós-promoção
- `observability` retorna `status=observability_acknowledged` e sugere coleta de métricas/tracing/alertas
- `ping` retorna `status=ping_ok`
- comandos não mapeados caem em `admin-generic`

Webhooks opcionais de engines externas:

```txt
CREWAI_WEBHOOK_URL=
OPENCLAW_WEBHOOK_URL=
OPENHANDS_WEBHOOK_URL=
```

Se essas URLs forem configuradas, o Chico tenta a engine externa primeiro e cai no modo atual se o webhook falhar.

Workflow versionado para CrewAI:

- `flows/base-n8n/chico-crewai.workflow.json`
- webhook de produção: `POST http://127.0.0.1:5678/webhook/chico-crewai`
- resposta esperada: `ok`, `engine`, `reply`, `specialists`, `objective`, `heading`, `sources`

Workflow versionado para OpenClaw:

- `flows/base-n8n/chico-openclaw.workflow.json`
- webhook de produção: `POST http://127.0.0.1:5678/webhook/chico-openclaw`
- resposta esperada: `ok`, `engine`, `reply`, `topPriority`

Workflow versionado para OpenHands:

- `flows/base-n8n/chico-openhands.workflow.json`
- webhook de produção: `POST http://127.0.0.1:5678/webhook/chico-openhands`
- resposta esperada: `ok`, `engine`, `reply`, `lane`, `commands`, `diagnosticsUsed`, `incidentMode`, `severity`

## IA economica / gratuita

O Chico agora aceita um caminho economico com fallback local e gratuito.

Variaveis relevantes no `.env`:

```txt
AI_FREE_MODE=true
AI_FALLBACK_ORDER=ollama,openrouter,gemini,chatgpt
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:7b-instruct
OPENROUTER_API_KEY=
OPENROUTER_MODEL=
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash-lite
```

Ordem pratica recomendada:

1. `Ollama` local
2. `OpenRouter` com modelo gratis configurado por voce
3. `Gemini` free tier
4. `ChatGPT` como ultimo fallback opcional

Se `AI_FREE_MODE=true`, o Chico tenta essa ordem antes de cair no provider selecionado no `AI_PROVIDER`.

Exemplo de envio de mensagem real:

```json
{
  "action": "send-message",
  "remoteJid": "18958103126184@lid",
  "value": "Teste enviado pelo Chico"
}
```

## Testes rapidos

Testar clima:

```bash
curl -sS -X POST http://127.0.0.1:5678/webhook/chico-weather \
  -H 'Content-Type: application/json' \
  -d '{"location":"Sao Paulo"}'
```

Testar busca:

```bash
curl -sS -X POST http://127.0.0.1:5678/webhook/chico-internet-search \
  -H 'Content-Type: application/json' \
  -d '{"query":"clima em sao paulo hoje"}'
```

Testar envio pelo Chico:

```bash
curl -sS -X POST 'http://127.0.0.1:3210/api/webhook/chico?token=WEBHOOK_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"action":"send-message","remoteJid":"18958103126184@lid","value":"Teste real do Chico"}'
```

Testar comando operacional unificado:

```bash
curl -sS -X POST 'http://127.0.0.1:3210/api/webhook/chico/command?token=WEBHOOK_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"command":"deploy","scope":"release","target":"chico-production","idempotencyKey":"deploy-demo-001","payload":{"version":"demo"}}'
```

## Frases que devem funcionar no WhatsApp

- `clima em sao paulo`
- `tempo em matias barbosa mg`
- `previsao do tempo em belo horizonte`
- `listar dispositivos ewelink`
- `status da luz da sala`
- `liga a tomada do quarto`
- `desliga o ventilador`

## Arquivos importantes

- `src/index.ts`
- `src/chico/engines/crewai-adapter.ts`
- `src/chico/engines/openclaw-adapter.ts`
- `src/chico/engines/openhands-adapter.ts`
- `src/chico/router/chico-router.ts`
- `.env`
- `ops/reset-and-toggle-n8n-webhooks.js`

## Payload esperado das engines externas

Os webhooks externos podem responder com texto puro ou JSON contendo um destes campos:

- `reply`
- `message`
- `output`

O Chico envia payload JSON com estes campos-base:

- `source: "chico"`
- `engine: "crewai" | "openclaw" | "openhands"`
- `remoteJid`
- `provider`
- `text`
- `preview`
- `requestedAt`

No caso do `openclaw`, também envia `personalContext`.

## Observacoes

- Se o webhook do n8n for alterado, publique o workflow e reinicie o `n8n-local`
- Se o roteamento parecer errado, reinicie o `chico` depois de `npm run build`
- O aviso de `punycode` nos logs e apenas deprecacao, nao o erro principal
- o painel agora mostra a fila do centro de comando com `retry` e `cancel`
- release, rollback, promoção, incidente e observabilidade ainda dependem dos webhooks downstream reais configurados

## Fontes de clima gratis

Hoje o Chico usa esta ordem:

1. `WeatherAPI` como fonte principal
2. `wttr.in` como fallback
3. `Open-Meteo` como fallback
4. `WEATHER_WEBHOOK_URL` no `n8n` como fallback adicional

Resumo pratico:

- `WeatherAPI`: plano gratis, melhor resposta pronta para uso no WhatsApp, suporta clima atual e previsao por hora
- `Open-Meteo`: gratis, muito bom para fallback tecnico
- `wttr.in`: gratis, rapido e simples

Configuracao atual:

- `WEATHERAPI_KEY` ativa o caminho principal
- sem essa chave, o Chico continua pelos fallbacks

## eWeLink direto no Chico

Configuracao:

- `EWELINK_BASE_URL=http://ihost.local` ou IP local do iHost
- `EWELINK_ACCESS_TOKEN=` pode ficar vazio se voce for gerar pelo comando

Fluxo inicial:

1. abrir o console web do iHost na mesma rede
2. enviar `real dispositivo token`
3. confirmar no iHost quando aparecer o pedido e rodar de novo se necessario
4. depois usar `real dispositivo listar`

Comandos:

- `real dispositivo token`
- `real dispositivo listar`
- `real dispositivo status luz da sala`
- `real dispositivo ligar luz da sala`
- `real dispositivo desligar luz da sala`
- `real dispositivo alternar luz da sala`

Observacao:

- a integracao nativa usa a `eWeLink CUBE Open API` local do iHost
- se a chamada direta falhar, o Chico ainda pode cair no `DEVICE_CONTROL_WEBHOOK_URL` como fallback

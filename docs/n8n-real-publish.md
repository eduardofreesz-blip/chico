# n8n Real Publish

Fluxo de deploy real a partir do WhatsApp via Chico.

## 1. `.env`

Preencha:

```env
PUBLISH_APP_WEBHOOK_URL=https://SEU-N8N/webhook/chico-real-publish
```

## 2. Importar workflow pronto

Importe este arquivo no `n8n`:

[`docs/n8n-real-publish-workflow.json`](/home/eduardo-freesz-costa/Downloads/chico/docs/n8n-real-publish-workflow.json)

## 3. Configurar targets de deploy

Copie:

[`ops/deploy-targets.example.json`](/home/eduardo-freesz-costa/Downloads/chico/ops/deploy-targets.example.json)

para:

[`ops/deploy-targets.json`](/home/eduardo-freesz-costa/Downloads/chico/ops/deploy-targets.json)

e ajuste os valores reais:

- `path`
- `branch`
- `preDeploy`
- `install`
- `build`
- `restart`
- `postDeploy`
- `healthUrl`

O script usado pelo workflow fica em:

[`ops/deploy-app.js`](/home/eduardo-freesz-costa/Downloads/chico/ops/deploy-app.js)

O target inicial que deixei pronto foi:

- `app: chico`
- `env: prod`

Modelos que já deixei no exemplo:

- `next-site`
- `node-api`
- `static-site`

## 4. Comando no WhatsApp

```text
real publicar release || {"app":"chico-web","env":"prod","version":"2026.04.03"}
```

## 5. Payload que o Chico envia

```json
{
  "action": "release",
  "remoteJid": "5511999999999@s.whatsapp.net",
  "app": "chico-web",
  "env": "prod",
  "version": "2026.04.03"
}
```

## 6. Resposta esperada

```json
{
  "ok": true,
  "message": "deploy ok | target=chico-web/prod | ..."
}
```

## 7. Se a policy bloquear

No nível `assisted`, essa ação tende a virar pendência.

Nesse caso:

1. abra o dashboard
2. vá em `Ações Pendentes`
3. aprove a pendência

## 8. O que o script faz

- `git fetch --all --prune`
- `git checkout <branch>`
- `git pull origin <branch>`
- `preDeploy` configurado
- `install` configurado
- `build` configurado
- `restart` configurado
- `postDeploy` configurado
- `health check` configurado

## 9. Exemplos de uso

```text
real publicar release || {"app":"chico","env":"prod"}
real publicar release || {"app":"next-site","env":"prod","branch":"main"}
real publicar release || {"app":"node-api","env":"prod"}
```

## 10. Exemplo seguinte

```text
real publicar release || {"app":"landing-recargas","env":"prod","branch":"main"}
```

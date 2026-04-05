# Chico OS Scaffold

Scaffold inicial criado no projeto:

- `apps/base-api`
- `apps/base-admin`
- `ops/base-deploy`
- `flows/base-n8n`

## Uso rápido

### 1. API

Copie `apps/base-api` para um novo app, ajuste `PORT`, rotas e nome.

### 2. Admin

Copie `apps/base-admin` e ligue aos endpoints do app.

### 3. Deploy

Use `ops/base-deploy/target.example.json` como base para um novo target.

### 4. n8n

Importe `flows/base-n8n/workflow.example.json` e troque o path e a lógica.

## Próximo passo

Transformar esse scaffold em comandos do Chico, por exemplo:

- `gera app base api <nome>`
- `gera admin base <nome>`
- `gera flow n8n base <nome>`

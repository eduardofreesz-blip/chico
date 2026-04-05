# Chico OS Base API

Template mínimo de API para novos apps operados pelo Chico.

## Estrutura

- `package.json`
- `tsconfig.json`
- `src/server.ts`
- `.env.example`

## Objetivo

Servir como base para:

- APIs internas
- webhooks
- health checks
- endpoints de status
- apps Node simples com deploy por `pm2`

## Fluxo sugerido

1. copiar esta pasta para `apps/<nome-do-app>`
2. ajustar `name`, `port` e rotas
3. configurar `.env`
4. adicionar target em `ops/deploy-targets.json`
5. publicar com o Chico

## Comando de dev

```bash
npm run dev
```


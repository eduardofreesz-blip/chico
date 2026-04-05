# Chico OS Base Deploy

Modelo para configurar deploy de novos apps no ecossistema do Chico.

## Passos

1. copiar o target exemplo para `ops/deploy-targets.json`
2. ajustar `path`, `branch`, `install`, `build`, `restart`
3. definir `health` quando existir
4. disparar pelo WhatsApp:

```text
real publicar release || {"app":"nome-do-app","env":"prod"}
```

## Arquivos

- `ecosystem.example.cjs`
- `target.example.json`


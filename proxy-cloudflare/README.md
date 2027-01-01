# Proxy Cloudflare (plano B do transporte)

Se algum navegador continuar perdendo o corpo do POST no redirect 302 do
Apps Script mesmo com o fallback XMLHttpRequest do front, este Worker
gratuito resolve de vez: ele recebe o POST e reenvia método+corpo ao
endereço final do Apps Script, devolvendo a resposta com CORS.

1. Cloudflare (conta do Reilly) > Workers & Pages > Create > Worker
   chamado `vigiai-api`; colar `worker.js` e publicar.
2. Testar `<URL-do-Worker>?action=ping` e um POST de `setupStatus`.
3. No front (`site/index.html`), trocar `API_URL` pela URL do Worker e
   republicar. Backend, BD e PINs não mudam.

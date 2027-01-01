/* Vigiai — proxy gratuito (Cloudflare Worker) para a Vigiai API.
   Motivo: o Apps Script responde 302 e alguns navegadores rebaixam
   POST para GET no redirect, perdendo o corpo. O Worker recebe o POST,
   segue o redirect MANUALMENTE reenviando o corpo com POST para o
   endereço final (googleusercontent) e devolve a resposta com CORS.
   Deploy: Cloudflare > Workers > criar "vigiai-api" > colar este código.
   Depois, no front, API_URL = URL do Worker. Nenhum segredo aqui. */
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbwYfxiIXyycbx3UHAhlYjY5zcocbitZRMMpP3TqKKRkE66wVcpxtVMz8vcnFe2pveIH/exec";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};
export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    const url = new URL(request.url);
    const destino = APPS_SCRIPT_URL + url.search;
    const corpo = request.method === "POST" ? await request.text() : undefined;
    let resp = await fetch(destino, {
      method: request.method,
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: corpo,
      redirect: "manual",
    });
    // 302 do Apps Script: reenvia o MESMO método e corpo ao endereço final.
    for (let i = 0; i < 5 && resp.status >= 300 && resp.status < 400; i++) {
      const local = resp.headers.get("location");
      if (!local) break;
      resp = await fetch(local, {
        method: request.method,
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: corpo,
        redirect: "manual",
      });
    }
    const texto = await resp.text();
    return new Response(texto, {
      status: resp.status,
      headers: { ...CORS, "Content-Type": "application/json;charset=utf-8" },
    });
  },
};

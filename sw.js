/* Vigiai — service worker mínimo para instalar Operador/Controle como app.
   Rede primeiro para páginas (nunca serve versão velha do sistema com
   internet); cache só como reserva offline do esqueleto e dos assets.
   Dados da missa continuam no cache próprio do app (localStorage). */
var CACHE = "vigiai-shell-v11";
var SHELL = ["./", "index.html", "operador.html", "controle.html",
  "secretaria.html", "telao.html", "admin.html", "cantor.html",
  "manifest-operador.webmanifest", "manifest-controle.webmanifest",
  "manifest-secretaria.webmanifest", "manifest-cantor.webmanifest",
  "assets/logo-vigiai.svg", "assets/logo-paroquia.svg",
  "assets/marca-telao.svg", "assets/icon-192.svg", "assets/icon-512.svg", "assets/logo-r2al.svg",
  "assets/icon-cantor-192.svg", "assets/icon-cantor-512.svg"];
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); })
    .then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET") return;
  var url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; /* API/fontes: direto */
  e.respondWith(fetch(e.request).then(function (resp) {
    var copia = resp.clone();
    caches.open(CACHE).then(function (c) { c.put(e.request, copia); });
    return resp;
  }).catch(function () {
    return caches.match(e.request, { ignoreSearch: true });
  }));
});

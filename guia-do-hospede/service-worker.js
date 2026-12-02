/* ══════════════════════════════════════════════════════════
   SERVICE WORKER — cache do app shell para abertura instantânea
   e uso básico offline. Só entra em ação quando o guia é
   servido por HTTPS (ou localhost); em file:// o navegador não
   registra service workers, e o app funciona normalmente sem ele.
═══════════════════════════════════════════════════════════ */
const CACHE_NAME = 'guia-hospede-v6';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/variables.css',
  './css/base.css',
  './css/components.css',
  './css/layout.css',
  './css/responsive.css',
  './css/fonts.css',
  './css/tailwind.css',
  './js/vendor/iconify-icon.min.js',
  './js/vendor/solar-icons.js',
  './js/app.js',
  './js/navigation.js',
  './js/components.js',
  './js/site-nav.js',
  './js/data.js',
  './database/guide.json',
  './assets/icons/icon.svg',
  './css/ios.css',
  './js/ios.js',
  './assets/icons/apple-touch-icon-180.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  // Fontes e fotos: o guia abre completo mesmo sem sinal na serra.
  './assets/fonts/cormorant-garamond-italic-25e30982.woff2',
  './assets/fonts/cormorant-garamond-normal-2fed1d1b.woff2',
  './assets/fonts/instrument-serif-italic-52a6c245.woff2',
  './assets/fonts/instrument-serif-normal-2d243d02.woff2',
  './assets/fonts/inter-normal-56724408.woff2',
  './assets/images/chale-interior.avif',
  './assets/images/cozinha-2.avif',
  './assets/images/piscina.avif',
  './assets/images/sala.avif',
  './assets/images/serra-hero.avif',
  './assets/images/suite.avif',
  './assets/images/trilha.avif'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // Conteúdo do guia: tenta a rede primeiro, para refletir atualizações,
  // com o cache como reserva quando estiver offline.
  if (request.url.endsWith('guide.json')) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, clone));
          return res;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // App shell e imagens: cache primeiro, para abertura instantânea.
  // O que vier da rede (mesma origem) é guardado para uso offline; sem
  // rede, aceita a versão em cache mesmo com outro ?v= na URL.
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request)
      .then((res) => {
        if (res.ok && new URL(request.url).origin === self.location.origin) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, clone));
        }
        return res;
      })
      .catch(() => caches.match(request, { ignoreSearch: true })))
  );
});

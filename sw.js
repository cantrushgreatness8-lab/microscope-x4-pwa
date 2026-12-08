/* MicroScope X4 — Offline-First Service Worker */
const CACHE_NAME = 'microscope-x4-v3.1.1';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './ai-brain.js',
  './ai-client.js',
  './lab-store.js',
  './voice-io.js',
  './ee-chat.js',
  './app.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './ee_ai_brain/knowledge_base/smd_decoder_rules.json',
  './ee_ai_brain/knowledge_base/common_ic_encyclopedia.json',
  './ee_ai_brain/sft_examples/gold_diagnoses.json',
  './ee_ai_brain/sft_examples/mistakes_memory.json',
  './ee_ai_brain/constitution/ee_constitution.md',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

function isAppShellRequest(request, url) {
  if (request.mode === 'navigate') return true;
  if (url.pathname.endsWith('/')) return true;
  return /\.(html|css|js)$/i.test(url.pathname) || /\/manifest\.json$/i.test(url.pathname);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first with cache fallback for app shell so mobile Safari & Android pick up updates immediately
  if (isAppShellRequest(request, url)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request, { ignoreSearch: true }).then((cached) => {
            if (cached) return cached;
            if (request.mode === 'navigate') {
              return caches.match('./index.html');
            }
            return new Response('Offline', { status: 503, statusText: 'Offline' });
          })
        )
    );
    return;
  }

  // Cache-first for static icons & offline EE knowledge base assets
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) {
        // Stale-while-revalidate in background if online
        fetch(request)
          .then((response) => {
            if (response && response.status === 200 && response.type === 'basic') {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
          })
          .catch(() => {});
        return cached;
      }

      return fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => new Response('Offline', { status: 503, statusText: 'Offline' }));
    })
  );
});

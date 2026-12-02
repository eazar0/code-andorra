// Mode hors-ligne.
// - Fichiers de l'application : réseau d'abord (toujours la dernière version), cache si hors-ligne.
//   Aucune version à incrémenter à la main.
// - Images : cache d'abord (elles ne changent jamais), téléchargées à la première consultation.
const SHELL_CACHE = 'shell-v1';
const IMAGE_CACHE = 'images-v1';
const SHELL_FILES = [
  './', 'index.html', 'style.css', 'app.js', 'core.js', 'config.js', 'data.js', 'explanations.js',
  'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'fiche.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  const keep = [SHELL_CACHE, IMAGE_CACHE];
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

async function imageFirst(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = async () => (await cache.match(request, { ignoreSearch: true }))
    || (request.mode === 'navigate' ? cache.match('index.html') : undefined);
  try {
    const res = await fetch(request);
    if (res.ok) {
      cache.put(request, res.clone());
      return res;
    }
    // Erreur du serveur (404, 500, portail Wi-Fi…) : la copie hors-ligne est plus sûre.
    console.warn('Réponse réseau en erreur, copie hors-ligne utilisée', request.url, res.status);
    return (await cached()) || res;
  } catch (err) {
    const hit = await cached();
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const isImage = new URL(req.url).pathname.includes('/img/');
  event.respondWith(isImage ? imageFirst(req) : networkFirst(req));
});

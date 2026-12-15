'use client';

import { useEffect } from 'react';

// Must match CACHE in public/sw.js.
const CACHE = 'checkpoint-v1';
const PAGES = ['/', '/desk', '/lead'];

/**
 * After the first online visit, store the app's pages and scripts so it opens with no signal.
 * (A service worker alone only remembers pages the browser navigated to, which is not enough on a first visit.)
 */
async function warmCache() {
  const cache = await caches.open(CACHE);
  for (const path of PAGES) {
    try {
      const res = await fetch(path, { cache: 'no-cache' });
      if (!res.ok) continue;
      await cache.put(path, res.clone());
      const html = await res.text();
      const assets = new Set<string>(html.match(/\/_next\/static\/[^"'\\\s)<>]+/g) ?? []);
      for (const m of html.matchAll(/"(static\/[^"\\]+\.(?:js|css))"/g)) assets.add('/_next/' + m[1]);
      for (const url of assets) {
        if (await cache.match(url)) continue;
        const r = await fetch(url);
        if (r.ok) await cache.put(url, r);
      }
    } catch {
      // Offline right now: the next visit will try again.
    }
  }
}

/** Registers the service worker in production so the app opens offline after its first online visit. */
export function RegisterSW() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then(() => warmCache())
      .catch(() => undefined);
  }, []);
  return null;
}

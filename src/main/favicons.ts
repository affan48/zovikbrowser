
import type { WebContents } from 'electron';
import { permitsWebsiteUrl } from './navigation';

const cache = new Map<string, { icon: string; expires: number }>();

export function clearFaviconCache() { cache.clear(); }

export async function favicon(contents: WebContents, page: string, candidates: string[], allowCache: boolean): Promise<string> {
  try {
    if (!permitsWebsiteUrl(page)) return '';
    const origin = new URL(page).origin;
    const url = candidates.find((candidate) =>
      candidate.length <= 2048 && permitsWebsiteUrl(candidate) && new URL(candidate).origin === origin);
    if (!url) return '';
    const previous = allowCache && cache.get(url);
    if (previous && previous.expires > Date.now()) return previous.icon;
    // Decode attacker-controlled images in the sandbox that already owns the page.
    const icon: unknown = await contents.executeJavaScriptInIsolatedWorld(1, [{ code: `(async () => {
      const response = await fetch(${JSON.stringify(url)}, {
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) return '';
      const blob = await response.blob();
      if (blob.size > 131072) return '';
      const bitmap = await createImageBitmap(blob, { resizeWidth: 32, resizeHeight: 32 });
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        return canvas.toDataURL('image/png');
      } finally {
        bitmap.close();
      }
    })()` }]);
    if (typeof icon === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(icon) && icon.length < 8192) {
      if (allowCache) {
        cache.delete(url);
        cache.set(url, { icon, expires: Date.now() + 120_000 });
        if (cache.size > 64) cache.delete(cache.keys().next().value!);
      }
      return icon;
    }
  } catch {
    // CSP, cross-origin redirects, missing icons, and navigations fall back to a local globe.
  }
  return '';
}

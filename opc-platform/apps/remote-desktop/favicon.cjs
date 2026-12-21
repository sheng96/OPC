const RESERVED_SUFFIXES = ['.local', '.localhost', '.internal', '.lan', '.home', '.arpa'];
const MAX_ICON_BYTES = 256 * 1024;
const REQUEST_TIMEOUT_MS = 4_500;
const POSITIVE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 12 * 60 * 60 * 1000;

function normalizeFaviconHost(rawInput) {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) return null;
  let parsed;
  try {
    parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.replace(/\.+$/, '').toLowerCase();
  if (!host || host.length > 253) return null;
  if (host.includes(':') || !/^[a-z0-9.-]+$/.test(host)) return null;
  if (!host.includes('.') || host.startsWith('.') || host.includes('..')) return null;
  if (host === 'localhost' || RESERVED_SUFFIXES.some(suffix => host.endsWith(suffix))) return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
  const tld = host.split('.').at(-1) ?? '';
  if (!/[a-z]/.test(tld)) return null;
  return host;
}

function createFaviconService({ net }) {
  const cache = new Map();

  async function fetchIcon(startUrl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      let current = startUrl;
      for (let hop = 0; hop < 4; hop += 1) {
        const response = await net.fetch(current, { signal: controller.signal, redirect: 'manual' });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location');
          if (!location) return null;
          const next = new URL(location, current);
          if (!normalizeFaviconHost(next.href)) return null;
          current = next.href;
          continue;
        }
        if (!response.ok) return null;
        const type = response.headers.get('content-type') || '';
        if (!/^image\//i.test(type)) return null;
        const length = Number(response.headers.get('content-length') || 0);
        if (length > MAX_ICON_BYTES) return null;
        const buffer = Buffer.from(await response.arrayBuffer());
        if (!buffer.length || buffer.length > MAX_ICON_BYTES) return null;
        return `data:${type.split(';')[0].trim()};base64,${buffer.toString('base64')}`;
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getFavicon(rawInput) {
    const host = normalizeFaviconHost(rawInput);
    if (!host) return null;
    const hit = cache.get(host);
    if (hit && hit.expires > Date.now()) return hit.value;
    const value =
      (await fetchIcon(`https://${host}/favicon.ico`)) ??
      (await fetchIcon(`https://${host}/apple-touch-icon.png`));
    cache.set(host, { value, expires: Date.now() + (value ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS) });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return value;
  }

  return { getFavicon };
}

module.exports = { normalizeFaviconHost, createFaviconService };

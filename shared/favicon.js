/**
 * Build a crisp favicon element for a URL.
 * Uses Chrome's built-in MV3 /_favicon/ endpoint when the favicon permission is
 * available, falling back smoothly to a clean monogram tile on load error or in preview.
 */
export function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function faviconSrc(url, size = 32) {
  if (!url || !/^https?:\/\//i.test(url)) return '';
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    try {
      const base = chrome.runtime.getURL('/_favicon/');
      return `${base}?pageUrl=${encodeURIComponent(url)}&size=${size}`;
    } catch {
      return '';
    }
  }
  return '';
}

export function createFaviconNode(url, size = 20, className = 'site-fav') {
  const wrap = document.createElement('span');
  wrap.className = className;
  wrap.setAttribute('aria-hidden', 'true');

  const letter = (domainOf(url).charAt(0) || '?').toUpperCase();
  const fallback = () => {
    wrap.replaceChildren(document.createTextNode(letter));
    wrap.classList.add('is-fallback');
  };

  const src = faviconSrc(url, size * 2);
  if (!src) {
    fallback();
    return wrap;
  }

  const img = document.createElement('img');
  img.width = size;
  img.height = size;
  img.alt = '';
  img.decoding = 'async';
  img.src = src;
  img.addEventListener('error', fallback, { once: true });
  wrap.appendChild(img);
  return wrap;
}

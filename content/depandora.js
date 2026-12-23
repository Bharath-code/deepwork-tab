const SITE_CLASSES = {
  'x.com': 'dwt-depandora-x',
  'www.reddit.com': 'dwt-depandora-reddit',
  'www.linkedin.com': 'dwt-depandora-linkedin'
};

function currentSiteClass() {
  return SITE_CLASSES[location.hostname] || '';
}

function isHomeRoute() {
  const host = location.hostname;
  const path = location.pathname;
  if (host === 'x.com') return path === '/' || path === '/home';
  if (host === 'www.reddit.com') return path === '/' || path.startsWith('/r/popular') || path.startsWith('/r/all');
  if (host === 'www.linkedin.com') return path === '/' || path.startsWith('/feed');
  return false;
}

function apply(pro) {
  const cls = currentSiteClass();
  if (!cls) return;
  document.documentElement.classList.toggle(cls, pro === true);
  document.documentElement.dataset.dwtRoute = isHomeRoute() ? 'home' : 'detail';
}

function refresh() {
  chrome.storage.local.get('pro').then(({ pro }) => apply(pro === true));
}

refresh();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.pro) apply(changes.pro.newValue === true);
});

// Track SPA route transitions without background polling timers.
let lastPath = location.pathname;
const checkRoute = () => {
  if (location.pathname !== lastPath) {
    lastPath = location.pathname;
    document.documentElement.dataset.dwtRoute = isHomeRoute() ? 'home' : 'detail';
  }
};

if (typeof window.navigation?.addEventListener === 'function') {
  window.navigation.addEventListener('navigatesuccess', checkRoute);
} else {
  // Visibility-gated fallback only on older runtimes without Navigation API.
  setInterval(() => {
    if (!document.hidden) checkRoute();
  }, 2500);
}
window.addEventListener('popstate', checkRoute);
window.addEventListener('hashchange', checkRoute);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkRoute();
});

'use strict';
// Links for the home page dropdown. The selected engine's own results page is opened out of sight, in a memory-only
// session that is emptied after every search, and only titles, addresses and short descriptions are read from it.
const { session, WebContentsView } = require('electron');

const PAGE = {
  duckduckgo: 'https://html.duckduckgo.com/html/?q=%s', brave: 'https://search.brave.com/search?q=%s',
  startpage: 'https://www.startpage.com/do/search?q=%s', google: 'https://www.google.com/search?q=%s',
  ecosia: 'https://www.ecosia.org/search?q=%s',
  youtube: 'https://www.youtube.com/results?search_query=%s', wikipedia: 'https://en.wikipedia.org/w/index.php?search=%s&fulltext=1'
};

// runs inside the results page
function read(engine) {
  const out = [], seen = new Set();
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const add = (url, title, text, site) => {
    title = clean(title); if (!title || out.length >= 20) return;
    let u; try { u = new URL(url, location.href); if (u.pathname === '/l/' && u.searchParams.get('uddg')) u = new URL(u.searchParams.get('uddg')); } catch { return; }
    if (!/^https?:$/.test(u.protocol) || seen.has(u.href)) return;
    if ((engine === 'duckduckgo' && /(^|\.)duckduckgo\.com$/.test(u.hostname)) || (engine === 'startpage' && /(^|\.)startpage\.com$/.test(u.hostname))) return;    // adverts
    let host = u.hostname;
    if (/^\/(goto|go\/v1|url)$/.test(u.pathname) && /(google|brave)\./.test(host)) {     // hidden behind a redirect: use the address the page shows
      host = (clean(site).match(/([a-z0-9-]+\.)+[a-z]{2,}/i) || [''])[0];
    }
    seen.add(u.href);
    out.push({ url: u.href, host: host.replace(/^www\./, '').toLowerCase(), title: title.slice(0, 160), text: clean(text).slice(0, 220) });
  };
  if (engine === 'youtube') {
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 24 || out.length >= 20) return;
      const v = o.videoRenderer, l = o.lockupViewModel;
      if (v && v.videoId) add('https://www.youtube.com/watch?v=' + v.videoId, v.title && v.title.runs && v.title.runs[0].text, v.ownerText && v.ownerText.runs && v.ownerText.runs[0].text);
      else if (l && l.contentId && /VIDEO/.test(l.contentType)) add('https://www.youtube.com/watch?v=' + l.contentId, l.metadata && l.metadata.lockupMetadataViewModel && l.metadata.lockupMetadataViewModel.title.content, '');
      else for (const k in o) walk(o[k], depth + 1);
    };
    walk(window.ytInitialData, 0);
    return out;
  }
  const RULES = {          // [result link, the block around it, description, shown address]
    duckduckgo: ['.result:not(.result--ad) a.result__a', '.result', '.result__snippet', ''],
    brave: ['a:has(.search-snippet-title)', '.snippet, .result-wrapper', '.generic-snippet, .snippet-content, .snippet-description', '.site-name-content, cite, .snippet-url, .netloc'],
    startpage: ['a.result-title', '.result', 'p', ''],
    google: ['a:has(h3)', '[data-hveid]', '.VwiC3b', 'cite'],
    ecosia: ['a.result__link', '.result, .mainline-result', '.result__description', ''],
    wikipedia: ['.mw-search-result-heading a', 'li', '.searchresult', '']
  };
  const [link, block, desc, shown] = RULES[engine] || ['a:has(h2), a:has(h3)', 'div', 'p', 'cite'];
  for (const a of document.querySelectorAll(link)) {
    let box = a.closest(block) || a.parentElement;
    if (engine === 'google') for (let i = 0; i < 6 && box && box.parentElement && !box.querySelector('cite'); i++) box = box.parentElement;
    const head = a.querySelector('h1, h2, h3, .search-snippet-title, .result-title__heading');
    const d = box && desc && box.querySelector(desc), s = box && shown && box.querySelector(shown);
    add(a.href, (head || a).textContent, d && d.textContent, s && s.textContent);
  }
  return out;
}

let ses = null, view = null;
const icons = new Map();

async function results({ engine, query, prepare, preload, proxy, ua, tor }) {
  if (!ses) { ses = session.fromPartition('snw-suggest'); prepare(ses); ses.on('will-download', (e) => e.preventDefault()); }
  await ses.setProxy(proxy);                       // set every time, so Tor is never bypassed
  if (view) { try { view.webContents.close(); } catch {} view = null; }
  const mine = view = new WebContentsView({ webPreferences: { session: ses, preload, sandbox: true, contextIsolation: true, nodeIntegration: false, images: false, devTools: false } });
  const wc = mine.webContents;
  mine.setBounds({ x: 0, y: 0, width: 1200, height: 900 });
  wc.setUserAgent(ua); wc.setAudioMuted(true); wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (tor) wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  wc.loadURL(PAGE[engine].replace('%s', encodeURIComponent(query))).catch(() => {});
  let found = [], before = -1;
  try {
    for (const end = Date.now() + 9000; Date.now() < end;) {       // read until the list stops growing
      await new Promise(r => setTimeout(r, 350));
      if (view !== mine || wc.isDestroyed()) return [];            // a newer search replaced this one
      let now = []; try { now = await wc.executeJavaScript(`(${read})(${JSON.stringify(engine)})`); } catch {}
      if (now.length >= found.length) found = now;
      if (now.length >= 3 && now.length === before) break;
      before = now.length;
    }
  } finally {
    if (view === mine) { view = null; try { wc.close(); } catch {} ses.clearStorageData().catch(() => {}); }
  }
  return found.filter(r => r && typeof r.url === 'string' && /^https?:\/\//.test(r.url)).slice(0, 20);
}

// small site icons, from DuckDuckGo's icon service (so the listed sites themselves are never contacted)
async function icon(host) {
  if (!ses || !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host)) return '';
  if (!icons.has(host)) {
    let data = '';
    try {
      const r = await ses.fetch(`https://icons.duckduckgo.com/ip3/${host}.ico`, { bypassCustomProtocolHandlers: true, credentials: 'omit', signal: AbortSignal.timeout(6000) });
      const type = (r.headers.get('content-type') || '').split(';')[0], buf = Buffer.from(await r.arrayBuffer());
      if (r.ok && /^image\/(png|x-icon|vnd\.microsoft\.icon|jpeg|gif|webp|svg\+xml)$/.test(type) && buf.length < 100000) data = `data:${type};base64,${buf.toString('base64')}`;
    } catch {}
    if (icons.size > 400) icons.clear();
    icons.set(host, data);
  }
  return icons.get(host);
}

module.exports = { results, icon };

// ---------------------------------------------------------------------------
//  HTML templates for every page. All text coming from content files is
//  escaped; titles may keep <i>, <sub>, <sup>, <b> tags.
//  All URLs are relative to the site root; each HTML file sets <base> so they
//  resolve correctly from any page (and keep working after client-side
//  navigation).
// ---------------------------------------------------------------------------
import { icon, logoMark } from './icons.mjs';
import { diagram, DIAGRAM_CSS } from './diagrams.mjs';

export const ROUTES = {
  home: { path: './', title: 'Home', nav: 'home' },
  research: { path: 'research/', title: 'Research', nav: 'research' },
  funding: { path: 'funding/', title: 'Funding & Facilities', tiny: 'Funding', nav: 'research' },
  people: { path: 'people/', title: 'People', nav: 'people' },
  pi: { path: 'pi/', title: 'Principal Investigator', tiny: 'PI', nav: 'people' },
  alumni: { path: 'alumni/', title: 'Alumni', nav: 'people' },
  publications: { path: 'publications/', title: 'Publications', nav: 'publications' },
  collaborators: { path: 'collaborators/', title: 'Collaborators', nav: 'collaborators' },
  gallery: { path: 'gallery/', title: 'Gallery', nav: 'gallery' },
  news: { path: 'news/', title: 'News', nav: 'news' },
  contact: { path: 'contact/', title: 'Contact', nav: 'contact' },
};

// Pages that exist only when the site is built with signing in switched on (scripts/build.mjs, SIGN_IN=on): each is a
// page of its own (not switched inside the one document like the pages above), never stored by the offline helper or
// by browsers, and kept out of search engines. Their content comes from the gatekeeper (src/js/account-ui.js).
export const ACCOUNT_PAGES = {
  profile: { path: 'profile/', title: 'Profile', nav: 'profile', desc: 'Your profile and account on the lab website.' },
  welcome: { path: 'account/welcome/', title: 'Set your password', tiny: 'Password', desc: 'Set the password for your lab website login.' },
  reset: { path: 'account/reset/', title: 'Choose a new password', tiny: 'Password', desc: 'Choose a new password for your lab website login.' },
};

// ---- helpers ---------------------------------------------------------------
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const rich = (s) => esc(s).replace(/&lt;(\/?)(i|b|em|strong|sub|sup)&gt;/gi, '<$1$2>');
export const plain = (s) => String(s ?? '').replace(/<[^>]+>/g, '');

// Justified text needs three lines or more: in a paragraph of one or two lines the gaps of the first line stretch.
// LINE is the most characters one line of each kind of paragraph holds on a computer (its widest layout, measured
// with the site's own text). A text that two such lines can hold is marked "ragged" and stays left-aligned
// (end of style.css). tests/e2e/layout.spec.js checks every paragraph of the site from 900 to 2560 px wide.
export const LINE = { lead: 78, block: 78, hero: 88, spot: 113, join: 71, theme: 90, facility: 84, prose: 88, about: 64, net: 71 };
export const textLength = (html) => plain(html).replace(/&(#\d+|[a-z]+);/gi, '_').replace(/­/g, '').replace(/\s+/g, ' ').trim().length;
export const ragged = (html, kind) => (textLength(html) <= 2 * LINE[kind] ? 'ragged' : '');
const cls = (...names) => { const s = names.filter(Boolean).join(' '); return s ? ` class="${s}"` : ''; };
const blockLead = (html) => `<p${cls('block-lead', ragged(html, 'block'))}>${html}</p>`;
const paras = (s, kind) => String(s || '').split(/\n{2,}/).map((p) => `<p${kind ? cls(ragged(rich(p.trim()), kind)) : ''}>${rich(p.trim())}</p>`).join('');

export function safeUrl(u) {
  // Browsers drop tabs, line breaks and control characters from an address ("java<tab>script:" is "javascript:"),
  // and read "\" as "/", so those are removed first and both slashes count when looking for another website.
  const s = String(u || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (/^(https?:|mailto:|tel:)/i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || /^[\\/]{2}/.test(s)) return '#';
  return s.replace(/^\.?\//, '');
}
const ext = (u) => /^https?:/i.test(u) ? ' target="_blank" rel="noopener"' : '';
// internal links are not draggable: a click whose pointer drifts a few pixels (a trackpad) would otherwise start
// dragging the link, and the browser would drop the click
const link = (key) => `href="${ROUTES[key].path}" data-link draggable="false"`;

function pic(img, { alt = '', sizes = '100vw', cls = '', eager = false, full = false, defer = false } = {}) {
  if (!img) return '';
  const im = full && img.full ? img.full : img;
  const webp = full && img.full ? (img.full.webp || '') : img.webp;
  const avif = full && img.full ? (img.full.avif || '') : img.avif;
  // defer: the files are only requested when the picture comes near the screen (app.js)
  const a = defer ? 'data-' : '';
  const src = (type, set) => (set ? `<source type="image/${type}" ${a}srcset="${esc(set)}"${set.includes(' ') ? ` sizes="${sizes}"` : ''}>` : '');
  const dims = im.width && im.height ? ` width="${im.width}" height="${im.height}"` : '';
  return `<picture${cls ? ` class="${cls}"` : ''}${defer ? ' data-defer' : ''}>${src('avif', avif)}${src('webp', webp)}<img ${a}src="${esc(im.src)}" alt="${esc(alt)}"${dims} loading="${eager ? 'eager' : 'lazy'}" decoding="async"${eager ? ' fetchpriority="high"' : ''}></picture>`;
}

function lightboxAttrs(img, caption) {
  if (!img) return '';
  const im = img.full || img;
  const big = img.full ? (img.full.webp || img.full.src) : (img.webp ? img.webp.split(',').pop().trim().split(' ')[0] : img.src);
  const bigAvif = img.full ? img.full.avif : (img.avif ? img.avif.split(',').pop().trim().split(' ')[0] : '');
  return ` data-lightbox="${esc(big)}"${bigAvif ? ` data-avif="${esc(bigAvif)}"` : ''} data-fallback="${esc(im.src)}" data-w="${im.width || ''}" data-h="${im.height || ''}" data-caption="${esc(caption || '')}"`;
}

function pageHead(eyebrow, title, lead, extra = '') {
  return `<header class="page-head reveal">
  <p class="eyebrow">${eyebrow}</p>
  <h1 class="page-title" data-page-title>${title}</h1>
  ${lead ? `<p${cls('lead', ragged(lead, 'lead'))}>${lead}</p>` : ''}${extra}
</header>`;
}

// Each tab carries a long and a short name; the stylesheet shows exactly one of them at any screen width (short on
// phones), so a screen reader reads the one on screen. Neither may be aria-hidden, or phones would get nameless links.
function subnav(items, active) {
  return `<nav class="subnav reveal" aria-label="Section">
  ${items.map(([k, label, ic, short]) => `<a ${link(k)} class="subnav-item${k === active ? ' is-active' : ''}"${k === active ? ' aria-current="page"' : ''}>${icon(ic)}<span class="sn-long">${label}</span><span class="sn-short">${short}</span></a>`).join('')}
</nav>`;
}
const RESEARCH_TABS = [['research', 'Research themes', 'atom', 'Themes'], ['funding', 'Funding &amp; facilities', 'wallet', 'Funding']];
const PEOPLE_TABS = [['people', 'Team', 'users', 'Team'], ['pi', 'Principal Investigator', 'star', 'PI'], ['alumni', 'Alumni', 'cap', 'Alumni']];

/** Where the Master's status dot may appear (build context PRES-2), "In office now" with "since 10:42": only in the
 *  copy built with signing in. app.js fills these in. */
const dotAt = (d) => (d.signIn ? ' data-dot' : '');

function avatar(m, cls = 'avatar') {
  return `<div class="${cls}" style="--h:${m.hue}" aria-hidden="true"><span>${esc(m.initials)}</span></div>`;
}

export function highlightAuthors(authors, groupNames) {
  let s = esc(authors);
  // PI name variants
  s = s.replace(/(Sivaranjana Reddy Vennapusa|Vennapusa Sivaranjana Reddy|V\. Sivaranjana Reddy|V\. S\. Reddy)(\*?)/g, '<strong class="au-pi">$1$2</strong>');
  for (const n of groupNames) {
    const re = new RegExp(`(^|[ ,(])(${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=\\*|,| and|$)`, 'g');
    s = s.replace(re, '$1<span class="au-group">$2</span>');
  }
  return s;
}

// ---- layout ----------------------------------------------------------------
const NAV = [
  ['home', 'Home', 'home'], ['research', 'Research', 'atom'], ['people', 'People', 'users'],
  ['publications', 'Publications', 'book'], ['collaborators', 'Collaborators', 'network'],
  ['gallery', 'Gallery', 'image'], ['news', 'News', 'news'], ['contact', 'Contact', 'mail'],
];
const TABS = [['home', 'Home', 'home'], ['research', 'Research', 'atom'], ['people', 'People', 'users'], ['publications', 'Papers', 'book']];
const MORE = [
  ['collaborators', 'Collaborators', 'network'], ['gallery', 'Gallery', 'image'], ['news', 'News', 'news'],
  ['pi', 'Principal Investigator', 'star'], ['alumni', 'Alumni', 'cap'], ['funding', 'Funding & Facilities', 'wallet'],
  ['contact', 'Contact', 'mail'],
];

// Signing in only: paints the avatar (initials, or the small photo) before the first frame, from what the last sign-in
// on this browser saved (vsr-who: initials, role and photo address, nothing secret), so the top bar never jumps; the
// page then asks the gatekeeper in the background whether the session is still there (src/js/app.js).
const WHO_SCRIPT = "try{var w=JSON.parse(localStorage.getItem('vsr-who'));if(w&&/^\\p{L}{1,3}$/u.test(w.i)){var s=document.documentElement;s.classList.add('who');s.style.setProperty('--who-i','\"'+w.i+'\"');if(/^\\/[\\w\\/.-]{1,200}\\.webp$/.test(w.p))s.style.setProperty('--who-p','url(\"'+w.p+'\")');}}catch(e){}";

export function layout(d, route, body, assets) {
  const own = route in ACCOUNT_PAGES;
  const r = own ? ACCOUNT_PAGES[route] : ROUTES[route];
  const base = route === 'home' ? './' : '../'.repeat(r.path.split('/').filter(Boolean).length);
  const title = route === 'home' ? `${d.lab.name} · ${d.lab.group} · ${d.lab.institute}` : `${r.title} · ${d.lab.name}`;
  const desc = own ? r.desc : d.descriptions[route] || d.lab.intro;
  const site = d.lab.siteURL ? d.lab.siteURL.replace(/\/?$/, '/') : '';
  const sign = assets.signIn;
  const og = site && !own ? `
<meta property="og:url" content="${esc(site + (route === 'home' ? '' : r.path))}">
<meta property="og:image" content="${esc(site + 'icons/og.jpg')}">
<link rel="canonical" href="${esc(site + (route === 'home' ? '' : r.path))}">` : '';
  return `<!doctype html>
<html lang="en" data-route="${route}" data-theme="dark">
<head>
<meta charset="utf-8">
<base href="${base}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(plain(desc)).slice(0, 300)}">
<meta name="build-commit" content="${esc(d.commit || 'unknown')}">${own ? '\n<meta name="robots" content="noindex">' : ''}
<meta name="theme-color" content="#070a1a">
<meta name="color-scheme" content="dark light">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="${esc(d.lab.short)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(plain(desc)).slice(0, 300)}">${og}
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icons/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="icons/icon-180.png">
${assets.preload.map((f) => `<link rel="preload" href="${f}" as="font" type="font/woff2" crossorigin>`).join('\n')}
<link rel="stylesheet" href="${assets.css}">${own ? `\n<link rel="stylesheet" href="${sign.css}">` : ''}
<script>document.documentElement.className='js';try{var t=localStorage.getItem('vsr-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t;}catch(e){}${sign ? WHO_SCRIPT : ''}</script>
<script type="module" src="${assets.js}"></script>
</head>
<body>
<a class="skip-link" href="${r.path}#main" data-skip>Skip to content</a>
<div class="backdrop" aria-hidden="true"><div class="orb orb-a"></div><div class="orb orb-b"></div><div class="orb orb-c"></div></div>
<header class="topbar" data-topbar>
  <a class="brand" ${link('home')} aria-label="${esc(d.lab.name)}, home">
    ${logoMark()}
    <span class="brand-text"><b>${esc(d.lab.short)}</b><small>${esc(d.lab.institute)}</small></span>
  </a>
  <span class="appbar-title" data-appbar-title aria-hidden="true"></span>
  <nav class="mainnav" aria-label="Main">
    ${NAV.map(([k, label]) => `<a ${link(k)} data-nav="${k}" class="mainnav-link${r.nav === k ? ' is-active' : ''}"${r.nav === k ? ' aria-current="page"' : ''}>${label}</a>`).join('\n    ')}${sign ? `
    <a href="profile/" data-nav="profile" class="mainnav-link nav-profile${r.nav === 'profile' ? ' is-active" aria-current="page' : ''}">Profile</a>` : ''}
    <span class="nav-pill" aria-hidden="true"></span>
  </nav>
  <div class="top-actions">${sign ? `
    <button class="icon-btn status-btn" type="button" data-status aria-label="My status"><span class="status-dot" aria-hidden="true"></span></button>` : ''}
    <button class="icon-btn" type="button" data-theme-toggle aria-label="Switch colour theme">${icon('sun', 'ic-sun')}${icon('moon', 'ic-moon')}</button>
    <a class="btn btn-glow btn-sm join-btn" ${link('contact')}>Join us</a>${sign ? `
    <div class="who-slot" data-who-slot data-site-key="${esc(sign.siteKey)}" data-css="${esc(sign.css)}" data-pi="${esc(sign.pi)}">
      <button class="btn btn-glow btn-sm login-btn" type="button" data-login aria-haspopup="dialog">${icon('user')}<span>Log in</span></button>
      <a class="who-btn" href="profile/" aria-label="Your profile"><span class="who-i" aria-hidden="true"></span></a>
    </div>` : ''}
  </div>
</header>

<main id="main" tabindex="-1">
${body}
</main>

${footer(d)}

<nav class="tabbar" aria-label="Sections">
  ${TABS.map(([k, label, ic]) => `<a ${link(k)} data-tab="${k}" class="tab${r.nav === k ? ' is-active' : ''}">${icon(ic)}<span>${label}</span></a>`).join('\n  ')}
  <button type="button" class="tab" data-tab="more" data-open-sheet aria-haspopup="dialog" aria-controls="more-sheet">${icon('grid')}<span>More</span></button>
  <span class="tab-indicator" aria-hidden="true"></span>
</nav>

<div class="sheet" id="more-sheet" role="dialog" aria-modal="true" aria-label="More pages" hidden>
  <div class="sheet-scrim" data-close-sheet></div>
  <div class="sheet-panel" data-sheet-panel>
    <div class="sheet-grabber" aria-hidden="true"></div>
    <div class="sheet-grid">${sign ? `
      <a href="profile/" class="sheet-link sheet-profile">${icon('user')}<span>Profile</span></a>` : ''}
      ${MORE.map(([k, label, ic]) => `<a ${link(k)} class="sheet-link" data-close-sheet-link>${icon(ic)}<span>${label}</span></a>`).join('\n      ')}
    </div>${sign ? `
    <button type="button" class="sheet-theme sheet-status" data-status><span class="status-dot" aria-hidden="true"></span><span data-status-text>My status</span></button>` : ''}
    <button type="button" class="sheet-theme" data-theme-toggle>${icon('sun', 'ic-sun')}${icon('moon', 'ic-moon')}<span>Switch light / dark theme</span></button>
  </div>
</div>

<div class="lightbox" role="dialog" aria-modal="true" aria-label="Image viewer" hidden>
  <div class="lightbox-stage" data-lb-stage></div>
  <p class="lightbox-caption" data-lb-caption></p>
  <button type="button" class="lb-btn lb-close" data-lb-close aria-label="Close">${icon('close')}</button>
  <button type="button" class="lb-btn lb-prev" data-lb-prev aria-label="Previous image">${icon('left')}</button>
  <button type="button" class="lb-btn lb-next" data-lb-next aria-label="Next image">${icon('right')}</button>
</div>

<div class="profile" role="dialog" aria-modal="true" aria-label="Profile" hidden>
  <div class="profile-scrim" data-close-profile></div>
  <div class="profile-panel" data-profile-panel>
    <button type="button" class="lb-btn profile-close" data-close-profile aria-label="Close">${icon('close')}</button>
    <div class="profile-body" data-profile-body></div>
  </div>
</div>
<div class="toast" role="status" aria-live="polite"></div>
</body>
</html>
`;
}

/** The body of a page that exists only with signing in (ACCOUNT_PAGES): a frame the page's code fills in. */
export function accountPage(key, d) {
  const r = ACCOUNT_PAGES[key];
  const noJs = '<noscript><p class="acct-note">This page needs JavaScript switched on.</p></noscript>';
  if (key === 'profile') {
    return `<section class="page acct-page" data-account-page="profile" data-short="Profile">
  <div class="container">
    <header class="page-head acct-head"><p class="eyebrow">Profile</p><h1 class="page-title acct-title" data-acct-title>Your profile</h1><p class="acct-sub" data-acct-sub></p></header>
    <div class="acct-body" data-acct-body><p class="acct-wait">Checking your sign-in…</p></div>
    ${noJs}
  </div>
</section>`;
  }
  return `<section class="page acct-page" data-account-page="${key}" data-short="${esc(r.tiny)}">
  <div class="container acct-narrow">
    <header class="page-head acct-head"><p class="eyebrow">${key === 'welcome' ? 'Welcome' : 'Forgot password'}</p><h1 class="page-title acct-title">${esc(r.title)}</h1>
    <p class="acct-sub">For your ${esc(d.lab.short)} website login. The link in the email works once, for 1 hour.</p></header>
    <div class="acct-body" data-acct-body><p class="acct-wait">Loading…</p></div>
    ${noJs}
  </div>
</section>`;
}

function footer(d) {
  const L = d.lab;
  return `<footer class="footer">
  <div class="container footer-grid">
    <div class="footer-brand">
      <a class="brand" ${link('home')}>${logoMark()}<span class="brand-text"><b>${esc(L.name)}</b><small>${esc(L.group)}</small></span></a>
      <p class="muted">${esc(L.school)}, ${esc(L.instituteFull)}</p>
      <a class="iiser-logo" href="${esc(safeUrl(L.instituteLink))}" target="_blank" rel="noopener" aria-label="IISER Thiruvananthapuram website"><img src="assets/images/iiser-logo.png" alt="IISER Thiruvananthapuram" width="223" height="113" loading="lazy"></a>
    </div>
    <div>
      <h2 class="footer-h">Explore</h2>
      <ul class="footer-links">
        ${['research', 'people', 'publications', 'collaborators', 'gallery', 'news', 'funding', 'alumni'].map((k) => `<li><a ${link(k)}>${ROUTES[k].title}</a></li>`).join('')}
      </ul>
    </div>
    <div>
      <h2 class="footer-h">Contact</h2>
      <address class="footer-address">
        <strong>${esc(d.pi.name)}</strong><br>${esc(d.pi.title)}, ${esc(L.school)}<br>${esc(L.address)}
      </address>
      <p><a class="link" href="mailto:${esc(L.email)}">${icon('mail')} ${esc(L.email)}</a></p>
      <p><a class="link" href="tel:${esc(L.phone.replace(/[^0-9+]/g, ''))}">${icon('phone')} ${esc(L.phone)}</a></p>
    </div>
  </div>
  <div class="container footer-bottom">
    <span>© ${d.year} ${esc(L.name)}, ${esc(L.institute)}</span>
    <span>Last updated ${esc(d.lastUpdated)}</span>
  </div>
</footer>`;
}

// ---- pages -----------------------------------------------------------------
let LABNAME = '';
export function docTitle(route, lab) {
  return route === 'home' ? `${lab.name} · ${lab.group} · ${lab.institute}` : `${ROUTES[route].title} · ${lab.name}`;
}
/** Every page as { key, inner, tag(state, part) } — inner is its content, tag() its <section>. */
export function pages(d) {
  LABNAME = d.lab;
  return [
    pageHome(d), pageResearch(d), pageFunding(d), pagePeople(d), pagePI(d), pageAlumni(d),
    pagePublications(d), pageCollaborators(d), pageGallery(d), pageNews(d), pageContact(d),
  ];
}

function section(id, inner, cls = '') {
  return {
    key: id,
    inner: `\n${inner}\n`,
    // active: shown in this file · part: address of the content when it is loaded later
    tag: (active, part = '') => `<section class="page${cls ? ' ' + cls : ''}" data-page="${id}" aria-label="${esc(ROUTES[id].title)}" ${active ? 'data-active' : 'hidden'}${part ? ` data-part="${esc(part)}"` : ''} data-doc-title="${esc(docTitle(id, LABNAME))}" data-short="${esc(ROUTES[id].title)}"${ROUTES[id].tiny ? ` data-tiny="${esc(ROUTES[id].tiny)}"` : ''}>`,
  };
}

// HOME ------------------------------------------------------------------------
function pageHome(d) {
  const L = d.lab;
  // every word in its own masked box so the words can rise into place one after another;
  // words between *stars* are shown in the accent colour
  let accent = false;
  const headline = String(L.headline).trim().split(/\s+/).map((w, i) => {
    const start = w.startsWith('*'), end = /\*[.,!?;:]*$/.test(w);
    if (start) accent = true;
    const word = rich(w.replace(/\*/g, ''));
    const html = accent ? `<span class="grad-text">${word}</span>` : word;
    if (end) accent = false;
    return `<span class="hw" style="--w:${i}"><span>${html}</span></span>`;
  }).join(' ');
  const stats = [
    [d.pubStats.total, 'Publications', 'book', 'publications'],
    [d.pubStats.covers, 'Journal covers', 'sparkles', 'publications'],
    [d.members.phdAlumni.length, 'PhD alumni', 'cap', 'alumni'],
    [d.members.current.length + 1, 'Current members', 'users', 'people'],
  ];
  const covers = d.pubs.filter((p) => p.cover);
  const recentPubs = d.pubs.slice(0, 4);
  return section('home', `
<div class="hero" data-hero>
  <canvas class="hero-canvas" data-hero-canvas aria-hidden="true"></canvas>
  <div class="hero-glow" aria-hidden="true"></div>
  <div class="container hero-inner">
    <div class="hero-copy">
      <p class="eyebrow hero-eyebrow">${esc(L.group)}, ${esc(L.institute)}</p>
      <h1 class="hero-title">${headline}</h1>
      <p${cls('hero-lead', ragged(rich(L.intro), 'hero'))}>${softHyphens(rich(L.intro))}</p>
      <div class="hero-cta">
        <a class="btn btn-primary" ${link('research')}>Explore our research ${icon('arrow')}</a>
        <a class="btn btn-ghost" ${link('people')}>Meet the team</a>
      </div>
      <p class="hero-hint" aria-hidden="true"><span class="hint-key">Drag</span> to spin the molecule · <span class="hint-key">Tap</span> to fire a photon</p>
    </div>
  </div>
  <div class="hero-legend" aria-hidden="true">
    <span><i class="lg lg-c"></i>C</span><span><i class="lg lg-h"></i>H</span><span class="hero-legend-name" data-hero-name>[8]Cycloparaphenylene</span>
  </div>
  <div class="scroll-cue" aria-hidden="true"><span></span></div>
</div>

<div class="container">
  <div class="stats">
    ${stats.map(([n, label, ic, to], i) => `<a class="stat reveal" style="--i:${i}" ${link(to)}>
      <span class="stat-ic">${icon(ic)}</span>
      <span class="stat-num" data-count="${n}">${n}</span>
      <span class="stat-label">${label}</span>
    </a>`).join('\n    ')}
  </div>
</div>

<section class="block container" aria-labelledby="h-glance">
  <div class="block-head reveal">
    <p class="eyebrow">Research at a glance</p>
    <h2 id="h-glance" class="block-title">What happens in the <span class="grad-text">first trillionth</span> of a second?</h2>
    ${blockLead(rich(d.descriptions.research))}
  </div>
  <div class="glance">
    ${d.research.map((t, i) => `<a class="glance-card spot reveal" style="--i:${i}" href="research/#theme-${i + 1}" data-link draggable="false">
      <span class="glance-num">0${i + 1}</span>
      <h3>${rich(t.title)}</h3>
      <p>${rich(t.short)}</p>
      <span class="glance-go">Read more ${icon('arrow')}</span>
    </a>`).join('\n    ')}
  </div>
</section>

<section class="block container" aria-labelledby="h-jab">
  <div class="block-head reveal">
    <p class="eyebrow">Excited states, explained</p>
    <h2 id="h-jab" class="block-title">The life of a molecule after it absorbs light</h2>
    ${blockLead('Tap a step to see where the energy goes. These are the processes our simulations follow, one femtosecond at a time.')}
  </div>
  <div class="jab reveal" data-jablonski>
    <div class="jab-figure" data-jab-figure></div>
    <ol class="jab-steps" data-jab-steps>
      ${JAB_STEPS.map((s, i) => `<li><button type="button" class="jab-step${i === 0 ? ' is-active' : ''}" data-step="${i}" style="--c:${s.color}">
        <span class="jab-dot" aria-hidden="true"></span>
        <span class="jab-name">${s.name}</span>
        <span class="jab-time">${s.time}</span>
        <span class="jab-text">${s.text}</span>
      </button></li>`).join('\n      ')}
    </ol>
    <p class="jab-note">Typical timescales. The actual values depend on the molecule and its surroundings.</p>
  </div>
</section>

${covers.length ? `<section class="block covers-block" aria-labelledby="h-covers">
  <div class="container"><div class="block-head reveal">
    <p class="eyebrow">On the cover</p>
    <h2 id="h-covers" class="block-title">${covers.length} journal covers and counting</h2>
    ${blockLead('Cover and supplementary cover art featuring the group\'s work. Tap a cover to view it.')}
  </div></div>
  <div class="marquee" data-marquee data-hscroll>
    <div class="marquee-track">
      ${[...covers, ...covers].map((p, i) => `<button type="button" class="cover-card"${i >= covers.length ? ' aria-hidden="true" tabindex="-1"' : ''}${lightboxAttrs(p.cover, `${plain(p.journal)} ${p.volume || ''}${p.issue ? '(' + p.issue + ')' : ''}: ${plain(p.title)}`)} data-group="covers-home">
        ${pic(p.cover, { alt: `Journal cover: ${plain(p.journal)}`, sizes: COVER_SIZES, defer: true })}${i < covers.length ? `<noscript>${pic(p.cover, { alt: `Journal cover: ${plain(p.journal)}`, sizes: COVER_SIZES })}</noscript>` : ''}
        <span class="cover-meta"><b>${esc(p.journal)}</b> ${esc(p.year)}</span>
      </button>`).join('\n      ')}
    </div>
  </div>
</section>` : ''}

<section class="block container" aria-labelledby="h-latest">
  <div class="split">
    <div>
      <div class="block-head reveal">
        <p class="eyebrow">Group updates</p>
        <h2 id="h-latest" class="block-title">Latest from the lab</h2>
      </div>
      <div class="news-mini">
        ${d.news.slice(0, 4).map((n, i) => newsCard(n, i, true)).join('\n')}
      </div>
      <a class="btn btn-ghost reveal" ${link('news')}>All updates ${icon('arrow')}</a>
    </div>
    <div>
      <div class="block-head reveal">
        <p class="eyebrow">Fresh off the press</p>
        <h2 class="block-title">Recent publications</h2>
      </div>
      <ol class="pub-mini">
        ${recentPubs.map((p, i) => `<li class="pub-mini-item reveal" style="--i:${i}">
          <a href="${p.doi ? 'https://doi.org/' + esc(p.doi) : 'publications/'}"${p.doi ? ' target="_blank" rel="noopener"' : ' data-link draggable="false"'}>
            <span class="pub-mini-journal">${esc(p.journal)} · ${esc(p.year)}</span>
            <span class="pub-mini-title">${rich(p.title)}</span>
          </a>
        </li>`).join('\n        ')}
      </ol>
      <a class="btn btn-ghost reveal" ${link('publications')}>All ${d.pubStats.total} publications ${icon('arrow')}</a>
    </div>
  </div>
</section>

<section class="block container" aria-labelledby="h-pi">
  <div class="pi-spot spot reveal">
    <div class="pi-spot-photo"${dotAt(d)}>${pic(d.pi.photo, { alt: d.pi.name, sizes: '(min-width: 900px) 320px, 70vw' })}</div>
    <div class="pi-spot-body">
      <p class="eyebrow">Principal Investigator</p>
      <h2 id="h-pi" class="block-title">${esc(d.pi.name)}</h2>
      <p class="pi-spot-role">${esc(d.pi.title)} · ${esc(d.pi.department)}</p>
      <p${cls('pi-spot-bio', ragged(rich(firstSentences(d.pi.bio, 2)), 'spot'))}>${rich(firstSentences(d.pi.bio, 2))}</p>
      <div class="btn-row">
        <a class="btn btn-primary" ${link('pi')}>Full profile ${icon('arrow')}</a>
        <a class="btn btn-ghost" href="mailto:${esc(d.pi.email)}">${icon('mail')} Email</a>
      </div>
    </div>
  </div>
</section>

<section class="block container">
  ${joinCard(d)}
</section>
`, 'page-home');
}

// the covers in the home page's moving strip are 150px wide on phones and 200px elsewhere (see style.css)
const COVER_SIZES = '(max-width: 640px) 150px, 220px';

// Soft hyphens in very long words, so justified lines can break them instead of stretching the gaps
// (browsers also hyphenate by themselves where they can; this covers the ones that can't).
const HYPHENATE = { Thiruvananthapuram: 'Thiru\u00advanan\u00adtha\u00adpuram', photoexcited: 'photo\u00adexcited', femtoseconds: 'femto\u00adseconds' };
function softHyphens(html) {
  return String(html).replace(/\b(Thiruvananthapuram|photoexcited|femtoseconds)\b/g, (w) => HYPHENATE[w]);
}

function firstSentences(s, n) {
  // protect abbreviations such as "Prof." and "Dr." so they don't end a sentence
  const ABBR = /\b(Prof|Dr|Mr|Ms|Mrs|St|Sr|Jr|vs|e\.g|i\.e|etc|al|No|Fig|Ph\.D|M\.Sc|B\.Sc)\./g;
  const guarded = String(s || '').replace(ABBR, (m) => m.replace(/\./g, '\u0000'));
  const parts = guarded.match(/[^.!?]+[.!?]+(\s|$)/g) || [guarded];
  return parts.slice(0, n).join('').replace(/\u0000/g, '.').trim();
}

function joinCard(d) {
  return `<div class="join reveal">
    <div class="join-orbit" aria-hidden="true"><span></span><span></span><span></span></div>
    <div class="join-body">
      <p class="eyebrow">Join us</p>
      <h2 class="block-title">Curious how molecules behave in their first femtoseconds?</h2>
      <p${cls(ragged(esc(d.lab.join), 'join'))}>${esc(d.lab.join)}</p>
      <div class="btn-row">
        <a class="btn btn-light" href="mailto:${esc(d.lab.email)}?subject=${encodeURIComponent('Joining the VSR group')}">${icon('mail')} ${esc(d.lab.email)}</a>
        <a class="btn btn-ghost-light" ${link('research')}>See our research</a>
      </div>
    </div>
  </div>`;
}

export const JAB_STEPS = [
  { key: 'abs', name: 'Absorption', time: '~10⁻¹⁵ s', color: '#a78bfa', text: 'A photon lifts the molecule from its ground state S₀ to an excited singlet state (S₁ or S₂).' },
  { key: 'ic', name: 'Internal conversion', time: '10⁻¹⁴ – 10⁻¹¹ s', color: '#93c5fd', text: 'Radiationless relaxation between states of the same spin, for example S₂ → S₁, often through conical intersections.' },
  { key: 'esipt', name: 'ESIPT', time: '10⁻¹⁴ – 10⁻¹³ s', color: '#2dd4bf', text: 'Excited-state intramolecular proton transfer: a proton hops across a hydrogen bond, turning the enol (E*) into the keto tautomer (K*).' },
  { key: 'isc', name: 'Intersystem crossing', time: '10⁻¹² – 10⁻⁸ s', color: '#fbbf24', text: 'Spin–orbit coupling flips an electron spin and the molecule crosses into the triplet manifold, often via a higher Tₙ state.' },
  { key: 'fl', name: 'Fluorescence', time: '10⁻⁹ – 10⁻⁷ s', color: '#22d3ee', text: 'Light emitted from the lowest excited singlet; emission from both E* and K* gives dual fluorescence.' },
  { key: 'ph', name: 'Phosphorescence', time: '10⁻⁶ – 10² s', color: '#f472b6', text: 'Slow, spin-forbidden emission from the lowest triplet state T₁.' },
];

function newsCard(n, i, mini = false) {
  const kindIcon = { cover: 'sparkles', award: 'award', paper: 'book', people: 'users', event: 'calendar' }[n.kind] || 'news';
  return `<article class="news-card${mini ? ' news-card-mini' : ''} reveal" style="--i:${i}">
  ${n.image && !mini ? `<button type="button" class="news-img"${lightboxAttrs(n.image, n.title)} data-group="news">${pic(n.image, { alt: n.title, sizes: '(min-width: 900px) 200px, 40vw' })}</button>` : ''}
  ${n.image && mini ? `<div class="news-thumb">${pic(n.image, { alt: '', sizes: '72px', defer: true })}<noscript>${pic(n.image, { alt: '', sizes: '72px' })}</noscript></div>` : `<span class="news-ic news-ic-${esc(n.kind || 'news')}">${icon(kindIcon)}</span>`}
  <div class="news-body">
    <p class="news-date">${esc(n.date)}</p>
    <h3 class="news-title">${rich(n.title)}</h3>
    ${mini ? '' : `<p class="news-text">${rich(n.text)}</p>`}
    ${!mini && n.link ? `<a class="link" href="${esc(n.link.url)}"${ext(n.link.url)}>${esc(n.link.label)} ${icon('external')}</a>` : ''}
  </div>
</article>`;
}

// RESEARCH -------------------------------------------------------------------
function pageResearch(d) {
  return section('research', `
<div class="container">
  ${pageHead('Research', 'Theoretical &amp; Computational Chemistry', rich(d.descriptions.research))}
  ${subnav(RESEARCH_TABS, 'research')}
  ${d.research.some((t) => t.figure) ? `<style>${DIAGRAM_CSS.replace(/\s*\n\s*/g, '')}</style>` : ''}
  <div class="themes">
    ${d.research.map((t, i) => `<article class="theme reveal" id="theme-${i + 1}">
      <div class="theme-text">
        <span class="theme-num">0${i + 1}</span>
        <h2 class="theme-title">${rich(t.title)}</h2>
        ${paras(t.text, 'theme')}
        ${t.tags.length ? `<ul class="tags">${t.tags.map((g) => `<li>${rich(g)}</li>`).join('')}</ul>` : ''}
      </div>
      ${t.figure ? `<figure class="theme-fig" data-dia>
        <div class="fig-dia">${diagram(t.figure)}</div>
        ${t.caption ? `<figcaption>${rich(t.caption)}</figcaption>` : ''}
      </figure>` : t.image ? `<figure class="theme-fig">
        <button type="button" class="fig-btn"${lightboxAttrs(t.image, t.caption || t.title)} data-group="research">${pic(t.image, { alt: t.caption || t.title, sizes: '(min-width: 1000px) 520px, 92vw' })}</button>
        ${t.caption ? `<figcaption>${rich(t.caption)}</figcaption>` : ''}
      </figure>` : ''}
    </article>`).join('\n    ')}
  </div>

  <section class="block" aria-labelledby="h-time">
    <div class="block-head reveal">
      <p class="eyebrow">Timescales</p>
      <h2 id="h-time" class="block-title">From femtoseconds to seconds</h2>
      ${blockLead('Photophysical events span seventeen orders of magnitude in time. Hover or tap a band to explore.')}
    </div>
    <div class="timescale reveal" data-timescale>
      <div class="ts-axis">${Array.from({ length: 18 }, (_, k) => { const e = k - 15; return `<span style="--k:${k}">10<sup>${e < 0 ? '−' + -e : e}</sup> s</span>`; }).filter((_, k) => k % 3 === 0 || k === 17).join('')}</div>
      <div class="ts-bands">
        ${JAB_STEPS.map((s) => {
          const [a, b] = TS_RANGE[s.key];
          return `<button type="button" class="ts-band${s.key === 'esipt' ? ' is-active' : ''}${b > 12 ? ' ts-band-end' : ''}" style="--a:${a};--b:${b};--c:${s.color}" data-ts="${s.key}" data-text="${esc(`${s.name} (${s.time}): ${s.text}`)}"><span>${s.name}</span></button>`;
        }).join('')}
      </div>
      <p class="ts-info" data-ts-info>${esc(`${JAB_STEPS[2].name} (${JAB_STEPS[2].time}): ${JAB_STEPS[2].text}`)}</p>
    </div>
  </section>

  <section class="block" aria-labelledby="h-methods">
    <div class="block-head reveal">
      <p class="eyebrow">Toolbox</p>
      <h2 id="h-methods" class="block-title">Methods we use</h2>
    </div>
    <ul class="method-grid">
      ${METHODS.map((m, i) => `<li class="method spot reveal" style="--i:${i}">${icon(m[2])}<h3>${m[0]}</h3><p>${m[1]}</p></li>`).join('\n      ')}
    </ul>
    <div class="btn-row reveal"><a class="btn btn-ghost" ${link('funding')}>Funding, facilities &amp; software ${icon('arrow')}</a><a class="btn btn-ghost" ${link('publications')}>Read our papers ${icon('arrow')}</a></div>
  </section>
</div>`);
}

const TS_RANGE = { abs: [0, 1], ic: [1, 4], esipt: [1, 2], isc: [3, 7], fl: [6, 8], ph: [9, 17] };
const METHODS = [
  ['Electronic structure', 'DFT and TDDFT to map excited-state potential energy surfaces, structures and reorganization energies.', 'layers'],
  ['Surface hopping dynamics', 'Nonadiabatic trajectory simulations on potentials generated on-the-fly.', 'sparkles'],
  ['Quantum wavepacket dynamics', 'Multimode quantum dynamics on computed potentials to obtain mechanisms and timescales.', 'atom'],
  ['Vibronic coupling models', 'Model Hamiltonians for coupled electronic states, Jahn–Teller and pseudo-Jahn–Teller effects.', 'network'],
  ['Spin–orbit &amp; spin-vibronic coupling', 'Pathways of intersystem crossing between singlet and triplet manifolds.', 'flask'],
  ['Conical intersections', 'Locating the funnels that steer ultrafast proton transfer and internal conversion.', 'server'],
];

function pageFunding(d) {
  const F = d.funding;
  return section('funding', `
<div class="container">
  ${pageHead('Research', 'Funding &amp; Facilities', 'The projects that support our work and the computing resources we use.')}
  ${subnav(RESEARCH_TABS, 'funding')}
  <section class="block-tight" aria-labelledby="h-proj">
    <h2 id="h-proj" class="section-h reveal">${icon('wallet')} Research projects</h2>
    <div class="cards-2">
      ${F.projects.map((p, i) => `<article class="card spot reveal" style="--i:${i}">
        <p class="card-kicker">${esc(p.year)} · ${esc(p.agency)}</p>
        <h3 class="card-title">${rich(p.title)}</h3>
        <dl class="kv">
          ${p.budget ? `<div><dt>Budget</dt><dd>${esc(p.budget)}</dd></div>` : ''}
          ${p.file ? `<div><dt>File no.</dt><dd>${esc(p.file)}</dd></div>` : ''}
          ${p.status ? `<div><dt>Status</dt><dd>${esc(p.status)}</dd></div>` : ''}
        </dl>
      </article>`).join('\n      ')}
    </div>
  </section>
  ${F.facilities.map((f) => `<section class="block-tight facility reveal" aria-label="${esc(f.title)}">
    <div class="facility-text">
      <h2 class="section-h">${icon('server')} ${rich(f.title)}</h2>
      ${paras(f.text, 'facility')}
    </div>
    ${f.image ? `<button type="button" class="facility-img"${lightboxAttrs(f.image, f.title)} data-group="facility">${pic(f.image, { alt: f.title, sizes: '(min-width: 900px) 480px, 92vw' })}</button>` : ''}
  </section>`).join('\n')}
  <section class="block-tight" aria-labelledby="h-soft">
    <h2 id="h-soft" class="section-h reveal">${icon('layers')} Software</h2>
    <div class="soft-grid">
      ${F.software.map((s, i) => `<div class="soft reveal" style="--i:${i}">
        <h3>${esc(s.category)}</h3>
        <ul class="tags tags-lg">${s.items.map((it) => `<li>${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.name)}</a>` : esc(it.name)}</li>`).join('')}</ul>
      </div>`).join('\n      ')}
    </div>
  </section>
</div>`);
}

// PEOPLE ---------------------------------------------------------------------
// "since August 2026" for a current member; "August 2026 – June 2027" for one who has left (tenure moves project
// students to the alumni, where they appear with this card)
export function memberPeriod(m) {
  if (m.alumni && m.left) return m.joined ? `${m.joined} – ${m.left}` : `until ${m.left}`;
  return m.joined ? `since ${m.joined}` : '';
}
function memberCard(m, i) {
  // the spoken name holds everything the card shows (WCAG 2.5.3, "label in name"), then what a tap does
  const label = [m.name, m.role, m.idno, memberPeriod(m), 'open profile'].filter(Boolean).join(', ');
  return `<button type="button" class="member reveal" style="--i:${i % 8}" data-member="${esc(m.id)}" data-batch="${esc(m.batch)}" aria-label="${esc(label)}">
  <span class="member-photo" style="--ph:${m.photo ? m.photo.color : 'transparent'}">${m.photo ? pic(m.photo, { alt: '', sizes: '(min-width: 1100px) 240px, (min-width: 700px) 30vw, 45vw' }) : avatar(m)}</span>
  <span class="member-body">
    <span class="member-name">${esc(m.name)}</span>
    <span class="member-role">${esc(m.role)}</span>
    <span class="member-meta">${[m.idno, memberPeriod(m)].filter(Boolean).map(esc).join(' · ')}</span>
  </span>
</button>`;
}

function memberTemplate(m) {
  const rows = [
    m.from && ['From', esc(m.from)],
    m.idno && ['ID', esc(m.idno)],
    (m.joined || m.left) && ['Period', `${esc(m.joined || '?')} – ${esc(m.left || 'present')}`],
    m.thesis && ['Thesis', `<i>${rich(m.thesis)}</i>`],
    m.now && ['Now', esc(m.now)],
  ].filter(Boolean);
  return `<template id="tpl-${esc(m.id)}">
  <div class="profile-photo">${m.photo ? pic(m.photo, { alt: m.name, sizes: '(min-width: 700px) 420px, 90vw', full: true }) : avatar(m, 'avatar avatar-xl')}</div>
  <div class="profile-info">
    <p class="eyebrow">${esc(m.role)}</p>
    <h2 class="profile-name">${esc(m.name)}</h2>
    ${m.about ? `<div class="profile-about">${paras(m.about, 'about')}</div>` : ''}
    ${rows.length ? `<dl class="kv">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}
    ${m.awards.length ? `<ul class="award-list">${m.awards.map((a) => `<li>${icon('award')}<span>${rich(a)}</span></li>`).join('')}</ul>` : ''}
    <div class="btn-row">
      ${m.email ? `<a class="btn btn-primary btn-sm" href="mailto:${esc(m.email)}">${icon('mail')} Email</a>` : ''}
      ${m.website ? `<a class="btn btn-ghost btn-sm" href="${esc(m.website)}" target="_blank" rel="noopener">${icon('link')} Website</a>` : ''}
    </div>
  </div>
</template>`;
}

const CATEGORY_TITLES = {
  postdoc: 'Postdoctoral Fellows', phd: 'PhD Scholars', project: 'Project Students',
  visiting: 'Visiting Students', other: 'Research Staff & Others',
};

function pagePeople(d) {
  const M = d.members;
  const groups = ['postdoc', 'phd', 'project', 'visiting', 'other']
    .map((c) => [c, M.current.filter((m) => m.category === c)])
    .filter(([, list]) => list.length);
  let idx = 0;
  return section('people', `
<div class="container">
  ${pageHead('People', 'Meet the team', `${M.current.length} researchers and students working with ${esc(d.pi.short)} at ${esc(d.lab.institute)}.`)}
  ${subnav(PEOPLE_TABS, 'people')}
  <a class="pi-strip spot reveal" ${link('pi')}${dotAt(d)}>
    <span class="pi-strip-photo">${pic(d.pi.photo, { alt: '', sizes: '96px' })}</span>
    <span class="pi-strip-body"><span class="eyebrow">Principal Investigator</span><b>${esc(d.pi.name)}</b><span class="muted">${esc(d.pi.title)}, ${esc(d.lab.school)}</span></span>
    <span class="pi-strip-go">${icon('arrow')}</span>
  </a>
  ${M.batches.length > 1 ? `<div class="chips reveal" role="group" aria-label="Filter by batch" data-batch-filter>
    <button type="button" class="chip is-active" data-batch="all" aria-pressed="true">Everyone</button>
    ${M.batches.map((b) => `<button type="button" class="chip" data-batch="${esc(b)}" aria-pressed="false">Batch ${esc(b)}</button>`).join('')}
  </div>` : ''}
  ${groups.map(([c, list]) => `<section class="member-group" data-member-group aria-labelledby="h-${c}">
    <h2 class="section-h reveal" id="h-${c}">${esc(CATEGORY_TITLES[c])} <span class="count">${list.length}</span></h2>
    <div class="member-grid">
      ${list.map((m) => memberCard(m, idx++)).join('\n      ')}
    </div>
  </section>`).join('\n  ')}
  ${M.current.map(memberTemplate).join('\n')}
  ${M.alumniWithProfile.map(memberTemplate).join('\n')}
  <section class="block">${joinCard(d)}</section>
</div>`);
}

function pagePI(d) {
  const P = d.pi;
  const timeline = (items, ic) => `<ol class="timeline">${items.map((t, i) => `<li class="tl-item reveal" style="--i:${i}">
    <span class="tl-dot">${icon(ic)}</span>
    <span class="tl-period">${esc(t.period)}</span>
    <span class="tl-title">${rich(t.title)}</span>
    <span class="tl-place">${rich(t.place)}</span>
  </li>`).join('')}</ol>`;
  return section('pi', `
<div class="container">
  ${subnav(PEOPLE_TABS, 'pi')}
  <div class="pi-hero">
    <figure class="pi-photo reveal"${dotAt(d)}>${pic(P.photo, { alt: P.name, sizes: '(min-width: 900px) 380px, 80vw', full: true, eager: false })}</figure>
    <div class="pi-intro reveal">
      <p class="eyebrow">Principal Investigator</p>
      <h1 class="page-title" data-page-title>${esc(P.name)}</h1>
      <p class="pi-role">${esc(P.title)}<br><span class="muted">${esc(P.department)}</span></p>
      <div class="btn-row">
        <a class="btn btn-primary" href="mailto:${esc(P.email)}">${icon('mail')} ${esc(P.email)}</a>
        ${P.orcid ? `<a class="btn btn-ghost" href="https://orcid.org/${esc(P.orcid)}" target="_blank" rel="noopener">${icon('orcid')} ORCID</a>` : ''}
        ${d.lab.facultyPage ? `<a class="btn btn-ghost" href="${esc(d.lab.facultyPage)}" target="_blank" rel="noopener">${icon('building')} IISER profile</a>` : ''}
      </div>
      <dl class="kv kv-inline">
        ${P.office ? `<div><dt>Office</dt><dd>${esc(P.office)}</dd></div>` : ''}
        ${P.phone ? `<div><dt>Phone</dt><dd><a href="tel:${esc(P.phone.replace(/[^0-9+]/g, ''))}">${esc(P.phone)}</a></dd></div>` : ''}
      </dl>
    </div>
  </div>
  <section class="block-tight reveal">
    <h2 class="section-h">${icon('quote')} Biography</h2>
    <div class="prose">${paras(P.bio, 'prose')}</div>
    ${P.interests.length ? `<ul class="tags tags-lg">${P.interests.map((x) => `<li>${rich(x)}</li>`).join('')}</ul>` : ''}
  </section>
  <div class="cards-2 pi-columns">
    <section class="block-tight"><h2 class="section-h reveal">${icon('briefcase')} Positions</h2>${timeline(P.positions, 'briefcase')}</section>
    <section class="block-tight"><h2 class="section-h reveal">${icon('cap')} Education</h2>${timeline(P.education, 'cap')}</section>
  </div>
  <div class="cards-2">
    <section class="block-tight">
      <h2 class="section-h reveal">${icon('award')} Achievements</h2>
      <ul class="award-list award-list-lg">${P.awards.map((a, i) => `<li class="reveal" style="--i:${i}">${icon('award')}<span>${rich(a)}</span></li>`).join('')}</ul>
    </section>
    <section class="block-tight">
      <h2 class="section-h reveal">${icon('book')} Teaching</h2>
      <ul class="teach-list">${P.teaching.map((t, i) => {
        const [code, ...rest] = t.split(/\s+[—–-]\s+/);
        return `<li class="reveal" style="--i:${i}">${rest.length ? `<b>${esc(code)}</b><span>${esc(rest.join(' – '))}</span>` : `<span>${esc(t)}</span>`}</li>`;
      }).join('')}</ul>
    </section>
  </div>
</div>`);
}

function pageAlumni(d) {
  const M = d.members;
  const pastCount = d.past.reduce((a, s) => a + s.lines.length, 0);
  return section('alumni', `
<div class="container">
  ${pageHead('People', 'Alumni', `Where our people went next: ${M.phdAlumni.length} PhD graduates and ${pastCount} project and visiting students since ${esc(d.lab.founded)}.`)}
  ${subnav(PEOPLE_TABS, 'alumni')}
  <section class="block-tight" aria-labelledby="h-phd-al">
    <h2 id="h-phd-al" class="section-h reveal">${icon('cap')} PhD alumni <span class="count">${M.phdAlumni.length}</span></h2>
    <div class="alumni-grid">
      ${M.phdAlumni.map((m, i) => `<article class="alum spot reveal" style="--i:${i % 6}">
        <div class="alum-head">
          ${m.photo ? `<span class="alum-photo">${pic(m.photo, { alt: '', sizes: '64px' })}</span>` : avatar(m, 'avatar avatar-md')}
          <div><h3 class="alum-name">${esc(m.name)}</h3><p class="alum-years">${esc(yearOnly(m.joined))} – ${esc(yearOnly(m.left))}${m.idno ? ' · ' + esc(m.idno) : ''}</p></div>
        </div>
        ${m.thesis ? `<p class="alum-thesis">${icon('quote')}<span>${rich(m.thesis)}</span></p>` : ''}
        ${m.now ? `<p class="alum-now">${icon('pin')}<span>${esc(m.now)}</span></p>` : ''}
        ${m.awards.length ? `<p class="alum-award">${icon('award')}<span>${rich(m.awards[0])}</span></p>` : ''}
      </article>`).join('\n      ')}
    </div>
  </section>
  ${M.otherAlumni.length ? `<section class="block-tight"><h2 class="section-h reveal">${icon('users')} Other alumni</h2><div class="member-grid">${M.otherAlumni.map((m, i) => memberCard(m, i)).join('')}</div></section>` : ''}
  <section class="block-tight" aria-labelledby="h-past">
    <div class="list-head reveal">
      <h2 id="h-past" class="section-h">${icon('users')} Project &amp; visiting students <span class="count">${pastCount}</span></h2>
      <label class="search search-sm">${icon('search')}<input type="search" placeholder="Search names…" data-past-search aria-label="Search past members"></label>
    </div>
    <div class="past-groups">
      ${d.past.map((s) => `<section class="past-group reveal" data-past-group>
        <h3>${esc(s.heading)} <span class="count">${s.lines.length}</span></h3>
        <ul>${s.lines.map((l) => `<li data-past-item>${formatPast(l)}</li>`).join('')}</ul>
      </section>`).join('\n      ')}
    </div>
    <p class="empty" data-past-empty hidden>No one matches that search.</p>
  </section>
</div>`);
}

function yearOnly(s) {
  const m = String(s || '').match(/(19|20)\d{2}/);
  return m ? m[0] : (s || 'present');
}

function formatPast(line) {
  // "Name (ID), period" -> name bold
  const m = line.match(/^([^(,]+?)\s*(\(.*)$/);
  if (m) return `<b>${esc(m[1])}</b> <span>${esc(m[2])}</span>`;
  return esc(line);
}

// PUBLICATIONS ----------------------------------------------------------------
function pagePublications(d) {
  const S = d.pubStats;
  const maxY = Math.max(...S.years.map((y) => y.count));
  const covers = d.pubs.filter((p) => p.cover);
  const eras = [
    ['IISER TVM', `At IISER Thiruvananthapuram`, `${S.iiser} publications since ${S.iiserFirstYear}`],
    ['Before IISER TVM', 'Before IISER TVM', 'PhD and postdoctoral work'],
  ];
  let html = '';
  for (const [era, title, sub] of eras) {
    const list = d.pubs.filter((p) => p.era === era);
    if (!list.length) continue;
    const years = [...new Set(list.map((p) => p.year))];
    html += `<section class="pub-era" data-era-block="${esc(era)}">
      <h2 class="era-title">${esc(title)} <span>${esc(sub)}</span></h2>
      ${years.map((y) => `<section class="pub-year" data-year-block="${esc(y)}">
        <h3 class="pub-year-h"><span>${esc(y)}</span><span class="count" data-year-count>${list.filter((p) => p.year === y).length}</span></h3>
        <ol class="pub-list">
          ${list.filter((p) => p.year === y).map((p) => pubItem(p, d)).join('\n          ')}
        </ol>
      </section>`).join('\n      ')}
    </section>`;
  }
  return section('publications', `
<div class="container">
  ${pageHead('Publications', 'Publications', `<b>${S.total}</b> publications · <b>${S.iiser}</b> from IISER TVM · <b>${S.covers}</b> journal covers`)}
  <div class="pub-chart reveal" aria-label="Publications per year">
    ${S.years.map((y) => `<button type="button" class="bar" data-year="${y.year}" style="--v:${(y.count / maxY).toFixed(3)}" aria-label="${y.year}: ${y.count} publications" title="${y.year}: ${y.count}"><span class="bar-fill"></span><span class="bar-n">${y.count}</span><span class="bar-y">${String(y.year).slice(2)}</span></button>`).join('')}
  </div>
  ${covers.length ? `<div class="cover-strip reveal" aria-label="Journal covers" data-hscroll>
    ${covers.map((p) => `<button type="button" class="cover-card cover-card-sm"${lightboxAttrs(p.cover, `${plain(p.journal)}: ${plain(p.title)}`)} data-group="covers-pubs">
      ${pic(p.cover, { alt: `Cover: ${plain(p.journal)}`, sizes: '150px', defer: true })}<noscript>${pic(p.cover, { alt: `Cover: ${plain(p.journal)}`, sizes: '150px' })}</noscript>
      <span class="cover-meta"><b>${esc(p.journal)}</b> ${esc(p.year)}</span>
    </button>`).join('\n    ')}
  </div>` : ''}
  <div class="pub-toolbar" data-pub-toolbar>
    <label class="search">${icon('search')}<input type="search" placeholder="Search title, author, journal, year…" data-pub-search aria-label="Search publications" autocomplete="off"></label>
    <div class="chips" role="group" aria-label="Filter publications" data-pub-filters>
      <button type="button" class="chip is-active" data-filter="all" aria-pressed="true">All</button>
      <button type="button" class="chip" data-filter="iiser" aria-pressed="false">IISER TVM</button>
      <button type="button" class="chip" data-filter="before" aria-pressed="false">Before IISER</button>
      <button type="button" class="chip" data-filter="cover" aria-pressed="false">${icon('sparkles')} Covers</button>
      <button type="button" class="chip" data-filter="corresponding" aria-pressed="false">Corresponding author</button>
      ${S.chapters ? `<button type="button" class="chip" data-filter="chapter" aria-pressed="false">Book chapters</button>` : ''}
    </div>
    <p class="pub-count" data-pub-count aria-live="polite">Showing all ${S.total}</p>
  </div>
  <div class="pubs" data-pubs>
    ${html}
  </div>
  <p class="empty" data-pub-empty hidden>No publications match. Try another search.</p>
</div>`);
}

// "Invited article on special topic: X" -> a short pill (Invited article) and a plain line (Special topic: X);
// any other short note is a pill, a long one a plain line, so no long sentence is squeezed into a pill
function pubNote(note) {
  if (!note || /cover art/i.test(note)) return '';
  const m = note.match(/^(invited (?:article|review|paper|contribution))\b\s*(?:,|:|\bon\b|\bfor\b|\bin\b)?\s*(.*)$/i);
  const label = m ? m[1] : note.length <= 32 ? note : '';
  let rest = (m ? m[2] : label ? '' : note).trim();
  if (rest) rest = rest[0].toUpperCase() + rest.slice(1);
  return `${label ? `<span class="tag">${rich(label)}</span>` : ''}${rest ? `<span class="pub-note">${rich(rest)}</span>` : ''}`;
}

function pubItem(p, d) {
  const venue = `<i>${esc(p.journal)}</i>${p.volume ? ` <b>${esc(p.volume)}</b>` : ''}${p.issue ? `(${esc(p.issue)})` : ''}${p.pages ? `, ${esc(p.pages)}` : ''} (${esc(p.year)})`;
  const corr = /(Vennapusa|Sivaranjana Reddy|V\. S\. Reddy)[^,]*\*/.test(p.authors);
  return `<li class="pub" id="pub-${esc(p.id)}" data-era="${p.era === 'IISER TVM' ? 'iiser' : 'before'}" data-type="${p.type === 'Book chapter' ? 'chapter' : 'article'}"${p.cover ? ' data-cover' : ''}${corr ? ' data-corr' : ''} data-year="${esc(p.year)}"${p.doi ? ` data-doi="${esc(p.doi)}"` : ''}>
  <span class="pub-num">${p.num}</span>
  <div class="pub-body">
    <h4 class="pub-title">${p.doi ? `<a href="https://doi.org/${esc(p.doi)}" target="_blank" rel="noopener">${rich(p.title)}</a>` : rich(p.title)}</h4>
    <p class="pub-authors">${highlightAuthors(p.authors, d.groupAuthorNames)}</p>
    <p class="pub-venue">${venue}</p>
    ${p.note || p.cover || p.type === 'Book chapter' ? `<p class="pub-tags">${p.cover ? `<span class="tag tag-cover">${icon('sparkles')} Cover art</span>` : ''}${p.type === 'Book chapter' ? '<span class="tag">Book chapter</span>' : ''}${pubNote(p.note)}</p>` : ''}
    <div class="pub-actions">
      ${p.doi ? `<a class="mini-btn" href="https://doi.org/${esc(p.doi)}" target="_blank" rel="noopener">${icon('external')} DOI</a>` : ''}
      <button type="button" class="mini-btn" data-cite>${icon('copy')} Cite</button>
      ${p.link ? `<a class="mini-btn" href="${esc(p.link.url)}" target="_blank" rel="noopener">${icon('link')} ${esc(p.link.label)}</a>` : ''}
    </div>
  </div>
  ${p.cover || p.image ? `<button type="button" class="pub-thumb${p.cover ? ' is-cover' : ''}"${lightboxAttrs(p.cover || p.image, plain(p.title))} data-group="pub-${esc(p.id)}" aria-label="View ${p.cover ? 'cover' : 'graphical abstract'}">${pic(p.cover || p.image, { alt: '', sizes: '110px' })}</button>` : ''}
</li>`;
}

// COLLABORATORS --------------------------------------------------------------
// a collaborator's line in the network panel: joint papers and the latest one
function netLine(c) {
  const html = c.count ? `<b>${c.count}</b> joint ${c.count === 1 ? 'publication' : 'publications'}${c.papers[0] ? ` · latest: <i>${rich(c.papers[0].title)}</i> (${esc(c.papers[0].year)})` : ''}` : 'Ongoing collaboration';
  return `<p${cls(ragged(html, 'net'))}>${html}</p>`;
}

function pageCollaborators(d) {
  const C = d.collaborators;
  return section('collaborators', `
<div class="container">
  ${pageHead('Network', 'Collaborators', `Experimental collaborations with groups across India. Joint papers are counted automatically from our publication list.`)}
  <div class="net reveal" data-net>
    <div class="net-stage" data-net-stage>
      <div class="net-center">${logoMark('net-logo')}<b>${esc(d.lab.short)}</b></div>
      ${C.map((c, i) => `<div class="net-spoke" style="--a:${((360 / C.length) * i).toFixed(2)}deg;--w:${Math.min(1, 0.2 + 0.8 * c.count / Math.max(1, ...C.map((x) => x.count))).toFixed(3)};--d:${(i * 0.37).toFixed(2)}s">
        <span class="net-line" aria-hidden="true"></span>
        <button type="button" class="net-node" data-net-node="${i}" aria-label="${esc(c.name)}, ${c.count} joint papers"><span class="net-dot">${esc(c.initials)}</span><span class="net-label">${esc(c.short)}</span></button>
      </div>`).join('')}
    </div>
    <div class="net-info" data-net-info><p class="muted">Select a collaborator to see our joint work.</p></div>
  </div>
  <div class="collab-grid">
    ${C.map((c, i) => `<article class="collab spot reveal" style="--i:${i % 6}" id="collab-${i}" data-collab="${i}">
      <div class="collab-head">
        <span class="collab-badge">${esc(c.initials)}</span>
        <div>
          <h2 class="collab-name">${c.link ? `<a href="${esc(c.link)}" target="_blank" rel="noopener">${esc(c.name)} ${icon('external')}</a>` : esc(c.name)}</h2>
          <p class="collab-aff">${icon('building')} ${esc(c.affiliation)}</p>
        </div>
      </div>
      ${c.count ? `<details class="collab-papers">
        <summary><b>${c.count}</b> joint ${c.count === 1 ? 'paper' : 'papers'}</summary>
        <ul>${c.papers.map((p) => `<li><a href="${p.doi ? 'https://doi.org/' + esc(p.doi) : 'publications/#pub-' + esc(p.id)}"${p.doi ? ' target="_blank" rel="noopener"' : ' data-link'}>${rich(p.title)}</a> <span class="muted">${esc(p.journal)} ${esc(p.year)}</span></li>`).join('')}</ul>
      </details>` : `<p class="muted collab-papers-none">Ongoing collaboration</p>`}
    </article>`).join('\n    ')}
  </div>
  <template data-net-templates>${C.map((c, i) => `<div data-net-tpl="${i}"><p class="eyebrow">${esc(c.affiliation)}</p><h3>${esc(c.name)}</h3>${netLine(c)}<a class="link" href="collaborators/#collab-${i}" data-link data-scroll-to="collab-${i}">Details ${icon('arrow')}</a></div>`).join('')}</template>
</div>`);
}

// GALLERY ---------------------------------------------------------------------
function pageGallery(d) {
  const years = [...new Set(d.gallery.map((g) => g.year).filter(Boolean))];
  return section('gallery', `
<div class="container">
  ${pageHead('Moments', 'Gallery', 'Group photos and milestones over the years.')}
  ${years.length > 1 ? `<div class="chips reveal" role="group" aria-label="Filter by year" data-gallery-filter>
    <button type="button" class="chip is-active" data-year="all" aria-pressed="true">All</button>
    ${years.map((y) => `<button type="button" class="chip" data-year="${esc(y)}" aria-pressed="false">${esc(y)}</button>`).join('')}
  </div>` : ''}
  <div class="masonry">
    ${d.gallery.map((g, i) => `<figure class="g-item reveal" style="--i:${i % 6};--ar:${g.img.width && g.img.height ? (g.img.width / g.img.height).toFixed(3) : '1.5'}" data-year="${esc(g.year)}">
      <button type="button" class="g-btn"${lightboxAttrs(g.img, [g.title, g.date].filter(Boolean).join(', ') + (g.caption ? `. ${g.caption}` : ''))} data-group="gallery" style="--ph:${g.img.color};aspect-ratio:${g.img.width || 4} / ${g.img.height || 3}">
        ${pic(g.img, { alt: g.title, sizes: '(min-width: 1100px) 360px, (min-width: 700px) 46vw, 92vw' })}
      </button>
      <figcaption><b>${esc(g.title)}</b>${g.date ? ` <span class="muted">${esc(g.date)}</span>` : ''}${g.caption ? `<span class="g-cap">${esc(g.caption)}</span>` : ''}</figcaption>
    </figure>`).join('\n    ')}
  </div>
</div>`);
}

// NEWS --------------------------------------------------------------------------
function pageNews(d) {
  return section('news', `
<div class="container">
  ${pageHead('Group updates', 'News &amp; achievements', 'Awards, cover articles and milestones from the group.')}
  <div class="news-list">
    ${d.news.map((n, i) => newsCard(n, i % 6)).join('\n    ')}
  </div>
</div>`);
}

// CONTACT ---------------------------------------------------------------------
function pageContact(d) {
  const L = d.lab;
  return section('contact', `
<div class="container">
  ${pageHead('Contact', 'Get in touch', 'Questions about our research, collaborations or joining the group? We would love to hear from you.')}
  <div class="contact-grid">
    <a class="contact-card spot reveal" style="--i:0" href="mailto:${esc(L.email)}">${icon('mail')}<span class="cc-k">Email</span><span class="cc-v">${esc(L.email)}</span></a>
    <a class="contact-card spot reveal" style="--i:1" href="tel:${esc(L.phone.replace(/[^0-9+]/g, ''))}">${icon('phone')}<span class="cc-k">Phone</span><span class="cc-v">${esc(L.phone)}</span></a>
    <a class="contact-card spot reveal" style="--i:2" href="${esc(safeUrl(L.mapLink))}" target="_blank" rel="noopener"${dotAt(d)}>${icon('pin')}<span class="cc-k">Office</span><span class="cc-v">${esc(L.office)}</span></a>
    <a class="contact-card spot reveal" style="--i:3" href="${esc(safeUrl(L.instituteLink))}" target="_blank" rel="noopener">${icon('building')}<span class="cc-k">Institute</span><span class="cc-v">${esc(L.institute)}</span></a>
  </div>
  <div class="contact-split">
    <div class="card reveal">
      <h2 class="section-h">${icon('pin')} Address</h2>
      <address class="address-lg"><strong>${esc(d.pi.name)}</strong><br>${esc(d.pi.title)}<br>${esc(L.address)}</address>
      <a class="btn btn-ghost" href="${esc(safeUrl(L.mapLink))}" target="_blank" rel="noopener">${icon('external')} Open in Maps</a>
    </div>
    ${d.campus ? `<figure class="campus reveal">
      <button type="button" class="fig-btn"${lightboxAttrs(d.campus, 'IISER Thiruvananthapuram campus, Vithura. Photo: Vimal S')} data-group="campus">${pic(d.campus, { alt: 'IISER Thiruvananthapuram campus at Vithura', sizes: '(min-width: 900px) 560px, 92vw' })}</button>
      <figcaption>IISER Thiruvananthapuram campus, Vithura · Photo: Vimal S</figcaption>
    </figure>` : ''}
  </div>
  <section class="block">${joinCard(d)}</section>
</div>`);
}

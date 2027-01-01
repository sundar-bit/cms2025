// Builds everything search engines and AI tools read, from the events list in index.html:
//   concerts/index.html, concerts/<date>/index.html  plain listings, with schema.org event labels
//   index.html                                       only the part between the "search-listing" markers
//   today/index.html                                 "Carnatic concerts in Chennai today", always at one address
//   sitemap.xml
// Run after every change to the site, before committing:  node tools/build-search.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SITE = 'https://karnatikbuzz.com/';
const HOME_DAYS = 7;   // days of full listings carried in the home page itself
const START = '<!-- search-listing:start (made by tools/build-search.mjs, do not edit by hand) -->';
const END = '<!-- search-listing:end -->';
const file = p => path.join(ROOT, p);
const home = fs.readFileSync(file('index.html'), 'utf8');

// ---- Read the events and the site's own name lookups out of index.html
function between(from, to) {
    const a = home.indexOf(from);
    const b = a < 0 ? -1 : home.indexOf(to, a);
    if (b < 0) throw new Error('Not found in index.html: ' + from.trim());
    return home.slice(a, b + to.length);
}
const fn = name => between('\n        function ' + name + '(', '\n        }');
const ctx = vm.createContext({});
vm.runInContext([
    between('window.events_all = [', '\n        ];').replace('window.events_all', 'var events'),
    ...['getVenueName', 'getVenueLocName', 'getPlaceName', 'getFestivalName', 'getGenreName'].map(fn),
    between('const NON_ARTIST_NAMES', '\n').replace('const', 'var')
].join('\n'), ctx);
const { events, getVenueName, getVenueLocName, getPlaceName, getFestivalName, getGenreName, NON_ARTIST_NAMES } = ctx;
if (events.length < 100) throw new Error('Only ' + events.length + ' events read; index.html may have changed shape');

const text = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const esc = s => text(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const longDate = (d, weekday = true) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB',
    { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', ...(weekday && { weekday: 'long' }) }).replace(/^(\w+) (\d)/, '$1, $2');
const plural = n => n + (n === 1 ? ' event' : ' events');

const days = new Map();
for (const e of events) days.set(e.date, [...(days.get(e.date) || []), e]);
const dates = [...days.keys()].sort();
for (const d of dates) days.get(d).sort((a, b) => a.time_sort - b.time_sort);

const info = e => {
    const online = e.venue_loc === 'online';
    const area = text(getPlaceName(e.venue_loc));
    const hall = text(getVenueLocName(e.venue_loc));
    return { online, area, hall, sabha: text(getVenueName(e.sabha)), festival: text(e.festival || getFestivalName(e.sabha, e.genre)),
        time: (e.time_start ? e.time_start.replace(/^0/, '') : 'Time not given') + (e.time_end ? ' to ' + e.time_end.replace(/^0/, '') : ''),
        place: (online ? 'Online, ' : '') + hall + (area && !online && !hall.includes(area) ? ', ' + area : '') };
};
const item = (e, id) => {
    const i = info(e);
    return `<li${id ? ` id="${id}"` : ''}><b>${esc(i.time)}: ${esc(e.main_artist)}</b> (${esc(getGenreName(e.genre))}${e.is_ticketed ? ', ticketed' : ''}). ` +
        `${esc(i.sabha)}${i.festival ? ', ' + esc(i.festival) : ''}. Venue: ${esc(i.place)}.` +
        `${e.accompanists ? ' With ' + esc(e.accompanists) + '.' : ''}${e.details ? ' ' + esc(e.details) : ''}</li>`;
};

// ---- schema.org labels
const iso = (date, t) => {
    if (!t) return date;   // no time given: the date alone
    const [, h, m, p] = /^(\d+):(\d+) ([AP])M$/.exec(t);
    return `${date}T${String(h % 12 + (p === 'P' ? 12 : 0)).padStart(2, '0')}:${m}:00+05:30`;
};
const endIso = e => {   // a programme that runs past midnight ends the next day
    const end = iso(e.date, e.time_end);
    return end > iso(e.date, e.time_start) ? end : iso(new Date(Date.parse(e.date) + 864e5).toISOString().slice(0, 10), e.time_end);
};
const TYPES = { dance: 'DanceEvent', drama: 'TheaterEvent', lecture: 'EducationEvent', lecdem: 'EducationEvent', upanyasam: 'Event', harikatha: 'Event', special: 'Event' };
const label = (e, url) => {
    const i = info(e), artist = text(e.main_artist), named = artist && !NON_ARTIST_NAMES.test(artist);
    const desc = [getGenreName(e.genre), i.festival, text(e.details), e.accompanists && 'With ' + text(e.accompanists)].filter(Boolean).join('. ');
    if (!text(getVenueLocName(e.venue_loc))) throw new Error('No venue name for ' + e.venue_loc);
    return {
        '@type': TYPES[e.genre] || 'MusicEvent', '@id': url, url,
        name: `${artist || getGenreName(e.genre)} at ${i.sabha}`, description: desc,
        startDate: iso(e.date, e.time_start), ...(e.time_end && { endDate: endIso(e) }),
        eventStatus: 'https://schema.org/EventScheduled',
        eventAttendanceMode: 'https://schema.org/' + (i.online ? 'OnlineEventAttendanceMode' : 'OfflineEventAttendanceMode'),
        location: i.online ? { '@type': 'VirtualLocation', url } : { '@type': 'Place', name: i.hall,
            address: { '@type': 'PostalAddress', ...(i.area && { streetAddress: i.area }), addressLocality: 'Chennai', addressCountry: 'IN' } },
        ...(named && { performer: { '@type': 'PerformingGroup', name: artist } }),
        organizer: { '@type': 'Organization', name: i.sabha },
        image: SITE + 'og-image-2026-27.png'
    };
};
const ld = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;

// ---- Pages
const CSS = `:root{--maroon:#800020;--deep:#5C0015;--gold:#D4AF37;--bright:#FFD700;--cream:#FFF8E7;--line:#E5D9BC}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Noto Sans',sans-serif;background:var(--cream);color:#333;line-height:1.6;overflow-wrap:anywhere}
h1,h2{font-family:'Cormorant Garamond',serif;line-height:1.15}
a{color:var(--maroon)}
.top{background:linear-gradient(135deg,var(--maroon),var(--deep));color:var(--cream);border-bottom:3px solid var(--gold);padding:24px 20px}
.top>*,main{max-width:800px;margin:0 auto}
.top h1{color:var(--bright);font-size:clamp(1.9rem,5vw,2.8rem)}
main{padding:24px 20px 60px}
main ul{list-style:none;margin-top:14px}
main li{padding:12px 0;border-bottom:1px solid var(--line)}
section{margin-top:28px}
h2{color:var(--maroon);font-size:1.7rem}
.days{display:flex;flex-wrap:wrap;gap:8px 20px;margin-bottom:8px}`;
const menu = between('<!-- Site menu', '</ul></nav>').replace(' aria-current="page"', '');
function page({ dir, title, desc, h1, tag, body, labels, here }) {
    const up = '../'.repeat(dir.split('/').length);
    const url = SITE + dir + '/';
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<!-- Made by tools/build-search.mjs from the events in the home page. Do not edit by hand. -->
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<link rel="icon" href="${up}favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="${up}apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="KarnatikBuzz">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${SITE}og-image-2026-27.png">
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Noto+Sans:wght@400;600;700&display=swap" rel="stylesheet">
<style>
${CSS}
</style>
${labels ? ld(labels) + '\n' : ''}</head>
<body>
${menu.replace(/href="(?:\.\/)?([^":]*)"/g, `href="${up}$1"`).replace(here ? `href="${up}${here}"` : /$^/, m => m.replace(up + here, './') + ' aria-current="page"')}
<header class="top"><h1>${esc(h1)}</h1><p>${esc(tag)}</p></header>
<main>
${body(up)}
</main>
</body>
</html>
`;
    write(dir + '/index.html', html);
}
function write(p, content) {
    fs.mkdirSync(path.dirname(file(p)), { recursive: true });
    if (!fs.existsSync(file(p)) || fs.readFileSync(file(p), 'utf8') !== content) fs.writeFileSync(file(p), content);
}

const dayLinks = base => dates.map(d => `<li><a href="${base}${d}/">${longDate(d)}</a> (${plural(days.get(d).length)})</li>`).join('\n');
dates.forEach((d, n) => {
    const list = days.get(d), url = `${SITE}concerts/${d}/`;
    const link = (x, word) => x ? `<a href="../${x}/">${word}: ${longDate(x, false)}</a>` : '';
    const names = [...new Set(list.map(e => text(e.main_artist)).filter(a => a && !NON_ARTIST_NAMES.test(a)))].slice(0, 4).join(', ');
    page({
        dir: 'concerts/' + d,
        title: `Chennai Music Season concerts, ${longDate(d, false)} | KarnatikBuzz`,
        desc: `${plural(list.length)} on ${longDate(d)} in the Chennai Music Season, with times, venues and accompanists${names ? ': ' + names + (list.length > 4 ? ' and more' : '') : ''}.`,
        h1: `Concerts on ${longDate(d)}`,
        tag: `Chennai Music Season 2026-27: ${plural(list.length)}, in order of time`,
        labels: { '@context': 'https://schema.org', '@graph': list.map((e, k) => label(e, `${url}#e${k + 1}`)) },
        body: up => `<p class="days">${link(dates[n - 1], 'Previous')} ${link(dates[n + 1], 'Next')} <a href="../">All days</a> <a href="${up}">Search and filter all concerts</a></p>
<p>For accurate timings, please verify with the respective sabhas.</p>
<ul>
${list.map((e, k) => item(e, 'e' + (k + 1))).join('\n')}
</ul>`
    });
});
page({
    dir: 'concerts',
    title: 'Chennai Music Season 2026-27 concerts, day by day | KarnatikBuzz',
    desc: `Every day of the Chennai Music Season 2026-27, from ${longDate(dates[0], false)} to ${longDate(dates.at(-1), false)}: ${events.length.toLocaleString('en-IN')} concerts, dance programmes, lectures and more.`,
    h1: 'Concerts day by day',
    tag: `Chennai Music Season 2026-27: ${events.length.toLocaleString('en-IN')} events`,
    body: up => `<p><a href="${up}">Search and filter all concerts</a></p>\n<ul>\n${dayLinks('')}\n</ul>`
});
// Drop pages of dates that no longer have events
for (const d of fs.readdirSync(file('concerts'))) if (/^\d{4}-\d\d-\d\d$/.test(d) && !days.has(d)) fs.rmSync(file('concerts/' + d), { recursive: true });

// ---- Today's page: made with the current day's list and the next one. When a visitor or Google opens it on a later
// day (India time), its script brings in the right days from concerts/<date>/, so it needs no daily update.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const section = (d, kind) => `<section id="${kind}"${d ? ` data-date="${d}"` : ''}>
<h2>${kind === 'next-day' ? 'Coming next: ' + longDate(d) : longDate(today)}</h2>
${d ? `<p><a href="../concerts/${d}/">${longDate(d, false)}: ${plural(days.get(d).length)}</a></p>
<ul>
${days.get(d).map(e => item(e)).join('\n')}
</ul>` : '<p>No concerts are listed for this day.</p>'}
</section>`;
page({
    dir: 'today', here: 'today/',
    title: 'Carnatic concerts in Chennai today | KarnatikBuzz',
    desc: "Today's Carnatic music concerts, dance programmes and lectures in Chennai, with times, artists, accompanists, sabhas and venues. Changes every day.",
    h1: 'Carnatic concerts in Chennai today',
    tag: 'Music, dance and lectures at the sabhas, in order of time',
    body: up => `<p class="days"><a href="${up}">Search and filter all concerts</a> <a href="${up}concerts/">All days</a></p>
<p>For accurate timings, please verify with the respective sabhas.</p>
<div id="lists">
${section(days.has(today) ? today : '', 'this-day')}
${dates.some(d => d > today) ? section(dates.find(d => d > today), 'next-day') : ''}
</div>
<script>
(function () {
    const dates = ${JSON.stringify(dates)};
    const box = document.getElementById('lists');
    const indiaDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const long = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(/^(\\w+) (\\d)/, '$1, $2');
    let shown = '${today}';
    async function fill(id, d, heading, none) {
        const s = document.createElement('section');
        s.id = id;
        s.appendChild(document.createElement('h2')).textContent = heading;
        const p = s.appendChild(document.createElement('p'));
        if (!d) { p.textContent = none; return s; }
        const a = p.appendChild(document.createElement('a'));
        a.href = '../concerts/' + d + '/';
        a.textContent = 'See the full list';
        try {
            const r = await fetch(a.href);
            if (!r.ok) throw new Error(r.status);
            const ul = new DOMParser().parseFromString(await r.text(), 'text/html').querySelector('main ul');
            ul.querySelectorAll('[id]').forEach(x => x.removeAttribute('id'));
            a.textContent = long(d).replace(/^\\w+, /, '') + ': ' + ul.children.length + (ul.children.length === 1 ? ' event' : ' events');
            s.appendChild(document.importNode(ul, true));
        } catch (e) { /* the link to the day's page stays */ }
        return s;
    }
    async function roll() {
        const now = indiaDate();
        if (now === shown) return;
        shown = now;
        box.style.visibility = 'hidden';   // never show an old day as today
        const next = dates.find(d => d > now);
        const parts = await Promise.all([
            fill('this-day', dates.includes(now) && now, long(now), 'No concerts are listed for today.'),
            next ? fill('next-day', next, 'Coming next: ' + long(next)) : null
        ]);
        if (shown !== now) return;
        box.replaceChildren(...parts.filter(Boolean));
        box.style.visibility = '';
    }
    roll();
    setInterval(roll, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) roll(); });
})();
</script>`
});

// ---- Home page: the coming days in plain HTML. The page's own script hides this at once and then replaces it.
const coming = dates.filter(d => d >= today).slice(0, HOME_DAYS);
const block = `${START}
<div id="search-listing">
<h2>Chennai Music Season 2026-27: concerts day by day</h2>
${coming.map(d => `<h3><a href="concerts/${d}/">${longDate(d)}</a></h3>\n<ul>\n${days.get(d).map(e => item(e)).join('\n')}\n</ul>`).join('\n')}
<h3>All days of the season</h3>
<ul>
${dayLinks('concerts/')}
</ul>
</div>
<script>document.getElementById('search-listing').hidden = true;</script>
${END}`;
const a = home.indexOf(START), b = home.indexOf(END);
let next;
if (a >= 0 && b > a) next = home.slice(0, a) + block + home.slice(b + END.length);
else {
    const slot = '<!-- Schedule will be populated by JavaScript -->';
    if (!home.includes(slot)) throw new Error('No place for the listing in index.html');
    next = home.replace(slot, () => slot + '\n' + block);
}
write('index.html', next);

// ---- Sitemap. A page's date moves only when the page has changed.
const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim();
const old = fs.existsSync(file('sitemap.xml')) ? fs.readFileSync(file('sitemap.xml'), 'utf8') : '';
const seen = new Map([...old.matchAll(/<loc>(.*?)<\/loc><lastmod>(.*?)<\/lastmod>/g)].map(m => [m[1], m[2]]));
const pages = ['', 'about/', 'quiz/', 'duos/', 'course/', 'articles/', 'articles/arts-vs-fine-arts/', 'videos/', 'sabha-videos/', 'survey/', '2025/', 'today/', 'concerts/', ...dates.map(d => `concerts/${d}/`)];
const urls = pages.map(p => {
    const f = p + 'index.html';
    if (!fs.existsSync(file(f))) throw new Error('Page in the sitemap list does not exist: ' + f);
    const mod = git('status', '--porcelain', '--', f) ? today : seen.get(SITE + p) || git('log', '-1', '--format=%cs', '--', f);
    return `<url><loc>${SITE}${p}</loc><lastmod>${mod}</lastmod></url>`;
});
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
console.log(`${events.length} events, ${dates.length} day pages, ${pages.length} addresses in sitemap.xml`);

/* Static QA: class coverage, id references, icon symbols. */
const fs = require('fs');
const path = require('path');
const DIR = path.resolve(__dirname, '..');

const read = (p) => fs.readFileSync(path.join(DIR, p), 'utf8');
const html = read('hrms-prototype-v1.html');
const jsFiles = ['js/data.js', 'js/ui.js', 'js/views.js', 'js/ai.js', 'js/app.js'];
const cssFiles = ['css/base.css', 'css/layout.css', 'css/views.css'];
const js = jsFiles.map(read).join('\n');
const css = cssFiles.map(read).join('\n');

/* 1. classes used vs defined */
const used = new Set();
for (const m of (js + '\n' + html).matchAll(/class="([^"]+)"/g)) {
  for (const tok of m[1].split(/\s+/)) {
    if (!tok || tok.includes('${') || tok.includes('}') || tok.includes('`')) continue;
    used.add(tok);
  }
}
for (const m of js.matchAll(/class="([^"]*\$?\{[^"]*)"/g)) { /* ignored: interpolated */ }
const defined = new Set();
for (const m of css.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) defined.add(m[1]);
const missing = [...used].filter((c) => !defined.has(c) && !/^(is-|has-)/.test(c)).sort();
const missingState = [...used].filter((c) => !defined.has(c) && /^(is-|has-)/.test(c)).sort();

/* 2. duplicate ids in static html */
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const dup = ids.filter((x, i) => ids.indexOf(x) !== i);

/* 3. ids referenced from JS */
const refs = new Set();
for (const m of (js + html).matchAll(/\$\('#([\w-]+)'\)/g)) refs.add(m[1]);
for (const m of (js + html).matchAll(/getElementById\('([\w-]+)'\)/g)) refs.add(m[1]);
const allIds = new Set([...ids, ...[...js.matchAll(/id="([\w-]+)"/g)].map((m) => m[1])]);
const missingIds = [...refs].filter((r) => !allIds.has(r)).sort();

/* 4. icon symbols */
const symbols = new Set([...html.matchAll(/<symbol id="(i-[\w-]+)"/g)].map((m) => m[1]));
const iconRefs = new Set([...js.matchAll(/icon\('([\w-]+)'/g)].map((m) => 'i-' + m[1]));
for (const m of js.matchAll(/href="#(i-[\w-]+)"/g)) iconRefs.add(m[1]);
const missingIcons = [...iconRefs].filter((i) => !symbols.has(i)).sort();

console.log(JSON.stringify({
  classes: { used: used.size, defined: defined.size, missing, missingState },
  duplicateIds: dup,
  missingIds,
  icons: { defined: symbols.size, missing: missingIcons }
}, null, 2));

// Builds the documentation pages of the website from the Markdown in docs/.
//   node reports/build-docs.mjs
// Writes reports/docs/<name>.html for every docs/<name>.md, an index page and a
// shared style.css (the landing page's styles plus a few for docs). No
// dependencies: the small Markdown renderer below covers what docs/ uses
// (headings, paragraphs, nested lists, fenced code, tables, blockquotes and
// inline code, links, bold and italic). The output is deterministic, so CI can
// check that the committed pages match the Markdown.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');
const OUT = path.join(ROOT, 'reports', 'docs');
const REPO = 'https://github.com/swissspidy/web-ai-evals';

/** Nav order and short labels; other pages follow alphabetically, labelled with their title. */
const ORDER = [
  ['configuration', 'Configuration'],
  ['backends', 'Backends'],
  ['scorers', 'Scorers and metrics'],
  ['cli', 'CLI'],
  ['browser-automation', 'Browser automation'],
  ['self-hosted-runner', 'Self-hosted runner'],
  ['harbor', 'Harbor'],
];

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);
const stripTags = (html) => unesc(html.replace(/<[^>]*>/g, ''));

/** GitHub's heading anchors: lower case, letters, digits, spaces, hyphens and underscores kept, spaces to hyphens. */
function slugify(text, used) {
  const base = text.toLowerCase().replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').replace(/ /g, '-');
  let slug = base;
  for (let i = 1; used.has(slug); i++) slug = `${base}-${i}`;
  used.add(slug);
  return slug;
}

/** Inline Markdown to HTML. `link(url)` rewrites link targets. */
function inline(text, ctx) {
  const held = [];
  const hold = (html) => `\u0000${held.push(html) - 1}\u0000`;
  // Code spans first: nothing inside them is Markdown.
  text = text.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, _ticks, code) => {
    const c = code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim() ? code.slice(1, -1) : code;
    return hold(`<code>${esc(c)}</code>`);
  });
  text = text.replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, (_, c) => hold(esc(c)));
  text = text.replace(/<(https?:\/\/[^\s>]+)>/g, (_, url) => hold(`<a href="${esc(url)}">${esc(url)}</a>`));
  text = esc(text);
  // Links: the text is inline Markdown itself; the target is rewritten and held.
  text = text.replace(/\[((?:[^\[\]]|\[[^\[\]]*\])+)\]\(([^()\s]+)(?:\s+&quot;[^"]*?&quot;)?\)/g, (_, label, url) => {
    const href = ctx.link(unesc(url));
    return hold(`<a href="${esc(href)}">`) + label + hold('</a>');
  });
  text = text.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__(?=\S)([\s\S]*?\S)__(?!\w)/g, '<strong>$1</strong>');
  text = text.replace(/(^|[^\w*])\*(?=[^\s*])([\s\S]*?[^\s*])\*(?![\w*])/g, '$1<em>$2</em>');
  text = text.replace(/(^|[^\w])_(?=\S)([\s\S]*?\S)_(?!\w)/g, '$1<em>$2</em>');
  // Restore held pieces; held pieces may contain other held pieces (a link label with code).
  while (/\u0000\d+\u0000/.test(text)) text = text.replace(/\u0000(\d+)\u0000/g, (_, i) => held[Number(i)]);
  return text;
}

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([\w+-]*)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const indentOf = (line) => line.match(/^ */)[0].length;
const isBlank = (line) => !line.trim();

/** Split a table row on unescaped pipes; `\|` becomes a literal pipe. */
function cells(row) {
  let s = row.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const out = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (s[i] === '|') {
      out.push(cur.trim());
      cur = '';
    } else cur += s[i];
  }
  out.push(cur.trim());
  return out;
}

/** Whether a line starts a block that ends a paragraph. */
function startsBlock(line, next) {
  return HEADING.test(line) || FENCE.test(line) || /^\s*>/.test(line) || LIST.test(line) || (line.trim().startsWith('|') && next !== undefined && TABLE_SEP.test(next));
}

/** Block Markdown to HTML. In a tight list item, paragraphs render without <p>. */
function blocks(lines, ctx, tight = false) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }
    let m;
    if ((m = FENCE.exec(line))) {
      const [, indent, fence, lang] = m;
      const body = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s*${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`).test(lines[i])) {
        body.push(lines[i].slice(Math.min(indent.length, indentOf(lines[i]))));
        i++;
      }
      i++;
      out.push(`<pre><code${lang ? ` class="language-${esc(lang)}"` : ''}>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }
    if ((m = HEADING.exec(line))) {
      const level = m[1].length;
      const html = inline(m[2], ctx);
      const id = slugify(stripTags(html), ctx.ids);
      if (level === 1 && !ctx.title) ctx.title = stripTags(html);
      out.push(`<h${level} id="${id}">${html}${level > 1 ? ` <a class="anchor" href="#${id}" aria-label="Link to this section">#</a>` : ''}</h${level}>`);
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && !isBlank(lines[i]) && (/^\s*>/.test(lines[i]) || body.length)) {
        body.push(lines[i].replace(/^\s*> ?/, ''));
        i++;
      }
      out.push(`<blockquote>\n${blocks(body, ctx)}\n</blockquote>`);
      continue;
    }
    if (line.trim().startsWith('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''));
      const attr = (j) => (align[j] ? ` style="text-align: ${align[j]}"` : '');
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(cells(lines[i++]));
      const th = head.map((c, j) => `<th${attr(j)}>${inline(c, ctx)}</th>`).join('');
      const tbody = rows.map((r) => `<tr>${head.map((_, j) => `<td${attr(j)}>${inline(r[j] ?? '', ctx)}</td>`).join('')}</tr>`).join('\n');
      out.push(`<div class="scroll">\n<table>\n<thead><tr>${th}</tr></thead>\n<tbody>\n${tbody}\n</tbody>\n</table>\n</div>`);
      continue;
    }
    if ((m = LIST.exec(line))) {
      const [html, next] = list(lines, i, ctx);
      out.push(html);
      i = next;
      continue;
    }
    const para = [];
    while (i < lines.length && !isBlank(lines[i]) && (!para.length || !startsBlock(lines[i], lines[i + 1]))) para.push(lines[i++].trim());
    const html = inline(para.join('\n'), ctx);
    out.push(tight ? html : `<p>${html}</p>`);
  }
  return out.join('\n');
}

/** A list starting at lines[start]; returns [html, index after the list]. */
function list(lines, start, ctx) {
  const first = LIST.exec(lines[start]);
  const indent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items = [];
  let loose = false;
  let i = start;
  while (i < lines.length) {
    const m = LIST.exec(lines[i]);
    if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered) break;
    const contentIndent = indent + m[2].length + Math.max(1, Math.min(m[3].length, 4));
    const body = [lines[i].slice(m[0].length)];
    i++;
    let fence = null;
    let blankBefore = false;
    while (i < lines.length) {
      const l = lines[i];
      if (fence) {
        body.push(l.slice(Math.min(contentIndent, indentOf(l))));
        if (new RegExp(`^\\s*${fence}\\s*$`).test(l)) fence = null;
        i++;
        continue;
      }
      if (isBlank(l)) {
        body.push('');
        blankBefore = true;
        i++;
        continue;
      }
      const ind = indentOf(l);
      if (ind >= contentIndent || (!blankBefore && ind > indent)) {
        if (blankBefore) loose = true;
        const f = FENCE.exec(l);
        if (f) fence = f[2][0] === '`' ? `\`{${f[2].length},}` : `~{${f[2].length},}`;
        body.push(l.slice(Math.min(contentIndent, ind)));
        blankBefore = false;
        i++;
        continue;
      }
      // A lazy continuation line of the item's paragraph.
      if (!blankBefore && !startsBlock(l, lines[i + 1])) {
        body.push(l.trim());
        i++;
        continue;
      }
      break;
    }
    while (body.length && isBlank(body.at(-1))) body.pop();
    items.push(body);
    // Items separated by a blank line make the list loose, if another item follows.
    if (blankBefore) {
      const n = LIST.exec(lines[i] ?? '');
      if (n && n[1].length === indent && /\d/.test(n[2]) === ordered) loose = true;
      else break;
    }
  }
  const startNum = ordered ? parseInt(first[2], 10) : 1;
  const tag = ordered ? 'ol' : 'ul';
  const lis = items.map((body) => `<li>${blocks(body, ctx, !loose)}</li>`).join('\n');
  return [`<${tag}${ordered && startNum !== 1 ? ` start="${startNum}"` : ''}>\n${lis}\n</${tag}>`, i];
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

const names = readdirSync(DOCS)
  .filter((f) => f.endsWith('.md'))
  .map((f) => f.slice(0, -3))
  .sort((a, b) => {
    const ia = ORDER.findIndex(([n]) => n === a);
    const ib = ORDER.findIndex(([n]) => n === b);
    return (ia < 0 ? ORDER.length : ia) - (ib < 0 ? ORDER.length : ib) || a.localeCompare(b);
  });
const pageSet = new Set(names);

/** Rewrite a link written for GitHub (relative to docs/) for the page in reports/docs/. */
function rewriteLink(url) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('#') || url.startsWith('//')) return url;
  const hashAt = url.indexOf('#');
  const target = hashAt < 0 ? url : url.slice(0, hashAt);
  const hash = hashAt < 0 ? '' : url.slice(hashAt);
  const repoPath = path.posix.normalize(path.posix.join('docs', target));
  const page = /^docs\/([^/]+)\.md$/.exec(repoPath);
  if (page && pageSet.has(page[1])) return `${page[1]}.html${hash}`;
  // Published by the Pages workflow, except the build scripts and the README it removes.
  if (repoPath.startsWith('reports/') && !/^reports\/[^/]+\.mjs$/.test(repoPath) && repoPath !== 'reports/README.md') {
    return `../${repoPath.slice('reports/'.length)}${target.endsWith('/') ? '/' : ''}${hash}`;
  }
  const abs = path.join(ROOT, repoPath);
  const kind = existsSync(abs) && statSync(abs).isDirectory() ? 'tree' : 'blob';
  return `${REPO}/${kind}/main/${repoPath === '.' ? '' : repoPath}${hash}`;
}

const pages = names.map((name) => {
  const md = readFileSync(path.join(DOCS, `${name}.md`), 'utf8').replace(/\r\n?/g, '\n');
  const ctx = { ids: new Set(), link: rewriteLink, title: '' };
  const body = blocks(md.split('\n'), ctx);
  const firstPara = /<p>([\s\S]*?)<\/p>/.exec(body);
  let description = firstPara ? stripTags(firstPara[1]).replace(/\s+/g, ' ').trim() : '';
  if (description.length > 200) description = `${description.slice(0, 200).replace(/\s+\S*$/, '')}…`;
  const label = ORDER.find(([n]) => n === name)?.[1] ?? ctx.title ?? name;
  return { name, title: ctx.title || name, label, description, body };
});

const nav = (current) =>
  `<nav class="docs-nav" aria-label="Documentation">\n${pages
    .map((p) => `  <a href="${p.name}.html"${p.name === current ? ' aria-current="page"' : ''}>${esc(p.label)}</a>`)
    .join('\n')}\n</nav>`;

const layout = ({ title, description, current, body, source }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="stylesheet" href="style.css">
</head>
<body>
<header class="site">
  <a class="home" href="../">web-ai-evals</a>
  <a href="./"${current === 'index' ? ' aria-current="page"' : ''}>Docs</a>
  <a href="${REPO}">GitHub</a>
</header>
${nav(current)}
<main class="doc">
${body}
<footer>
  ${source ? `<small>Source: <a href="${REPO}/blob/main/${source}">${source}</a>. Generated by <code>node reports/build-docs.mjs</code>.</small>` : `<small>Generated from <a href="${REPO}/tree/main/docs">docs/</a> by <code>node reports/build-docs.mjs</code>.</small>`}
</footer>
</main>
</body>
</html>
`;

// The landing page's styles, so docs look the same, plus what docs need on top.
const landing = readFileSync(path.join(ROOT, 'reports', 'index.html'), 'utf8');
const baseCss = /<style>\n?([\s\S]*?)\s*<\/style>/.exec(landing)?.[1];
if (!baseCss) throw new Error('reports/index.html has no <style> block to reuse');
const docsCss = `
  /* Docs pages (reports/build-docs.mjs) */
  header.site { max-width: 860px; margin: 0 auto; padding: 20px 16px 0; display: flex; flex-wrap: wrap; gap: 4px 20px; align-items: baseline; }
  header.site a { font-weight: 600; text-decoration: none; }
  header.site a.home { color: var(--ink); font-size: 1.1rem; margin-right: auto; }
  nav.docs-nav { max-width: 860px; margin: 12px auto 0; padding: 10px 16px; gap: 6px 18px; font-weight: 500; font-size: 0.95rem; border-bottom: 1px solid var(--rule); }
  nav.docs-nav a { text-decoration: none; }
  nav a[aria-current="page"], header.site a[aria-current="page"] { color: var(--ink); text-decoration: underline; text-underline-offset: 4px; }
  main.doc { max-width: 860px; padding-top: 28px; overflow-wrap: break-word; }
  main.doc h1 { margin-bottom: 16px; }
  main.doc h2 { margin-top: 40px; }
  main.doc h4 { font-size: 1rem; margin: 22px 0 6px; }
  main.doc :is(h1, h2, h3, h4) { scroll-margin-top: 16px; }
  main.doc :is(h1, h2, h3, h4) code { overflow-wrap: anywhere; }
  main.doc p code, main.doc li code { overflow-wrap: anywhere; }
  main.doc a.anchor { color: var(--muted); text-decoration: none; font-weight: 400; opacity: 0; }
  main.doc :is(h2, h3, h4):hover a.anchor, main.doc a.anchor:focus { opacity: 1; }
  main.doc ul, main.doc ol { padding-left: 1.4em; }
  main.doc li { margin: 4px 0; }
  main.doc li > ul, main.doc li > ol { margin: 4px 0; }
  main.doc .scroll { margin: 8px 0 20px; }
  main.doc td code, main.doc th code { white-space: nowrap; }
  main.doc td { color: var(--ink-2); }
  main.doc blockquote { margin: 12px 0; padding: 2px 16px; border-left: 3px solid var(--rule); }
  main.doc footer { margin-top: 56px; padding-top: 12px; border-top: 1px solid var(--rule); }
  ul.docs-index { list-style: none; padding: 0; }
  ul.docs-index li { padding: 12px 0; border-bottom: 1px solid var(--rule); display: grid; gap: 2px; }
  ul.docs-index a { font-weight: 600; }
`;

mkdirSync(OUT, { recursive: true });
const written = new Set(['style.css']);
const write = (file, content) => {
  writeFileSync(path.join(OUT, file), content);
  written.add(file);
};
write('style.css', `/* Generated by reports/build-docs.mjs from the styles of reports/index.html. Do not edit. */\n${baseCss.replace(/^ {2}/gm, '')}\n${docsCss.replace(/^ {2}/gm, '').trim()}\n`);
for (const p of pages) {
  write(`${p.name}.html`, layout({ title: `${p.title} · web-ai-evals`, description: p.description, current: p.name, body: p.body, source: `docs/${p.name}.md` }));
}
const index = `<h1 id="documentation">Documentation</h1>
<p class="lede">How to configure, run and read web-ai-evals.</p>
<p>These pages are built from the Markdown in <a href="${REPO}/tree/main/docs">docs/</a>, which you can also read on GitHub. The <a href="${REPO}#readme">README</a> has the overview and getting started.</p>
<ul class="docs-index">
${pages.map((p) => `<li><a href="${p.name}.html">${esc(p.title)}</a><small>${esc(p.description)}</small></li>`).join('\n')}
</ul>`;
write('index.html', layout({ title: 'Documentation · web-ai-evals', description: 'Reference documentation for web-ai-evals: configuration, backends, scorers and metrics, the CLI and guides.', current: 'index', body: index }));

// Remove pages whose Markdown is gone.
for (const f of readdirSync(OUT)) if (!written.has(f)) rmSync(path.join(OUT, f));
console.error(`docs: wrote ${pages.length} pages to ${path.relative(process.cwd(), OUT) || '.'}`);

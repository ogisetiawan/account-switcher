#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const MARKER = '<!-- changelog-release-note -->';
const SECTION_ORDER = ['Added', 'Changed', 'Removed', 'Fixed', 'Security', 'Other'];
const SECTION_BY_TYPE = {
  feat: 'Added',
  fix: 'Fixed',
  perf: 'Changed',
  revert: 'Removed',
  security: 'Security',
};
const OMITTED_UNLESS_BREAKING = new Set([
  'docs', 'style', 'refactor', 'test', 'chore', 'build', 'ci',
]);
const HEADER_RE = /^(\w+)(?:\(([^)]*)\))?(!)?:\s+(.+)$/;
const INTRO = `${MARKER}
# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/).
`;

function git(repo, args) {
  return execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' },
  });
}

function isOwned(text) {
  return text.replace(/^\uFEFF/, '').trimStart().startsWith(MARKER);
}

function isH2(line) {
  return /^## [^#]/.test(line);
}

function parseConventional(subject) {
  const match = subject.match(HEADER_RE);
  if (!match) return null;
  return {
    type: match[1].toLowerCase(),
    scope: match[2] || '',
    breaking: Boolean(match[3]),
    subject: match[4].trim(),
  };
}

function breakingNote(body) {
  const match = String(body || '').replace(/\r\n/g, '\n').match(/^BREAKING[ -]CHANGE:\s*([\s\S]*)$/im);
  if (!match) return '';
  return match[1].split(/\n(?:[A-Za-z0-9-]+:\s)/)[0].replace(/\s+/g, ' ').trim();
}

function classify(commit) {
  const parsed = parseConventional(commit.subject);
  if (!parsed) {
    return {
      section: 'Other',
      scope: '',
      subject: commit.subject,
      breaking: false,
      note: '',
    };
  }
  const note = breakingNote(commit.body);
  const breaking = parsed.breaking || Boolean(note);
  if (OMITTED_UNLESS_BREAKING.has(parsed.type) && !breaking) {
    return { skip: true };
  }
  let section = SECTION_BY_TYPE[parsed.type];
  let subject = parsed.subject;
  if (!section) {
    if (breaking && OMITTED_UNLESS_BREAKING.has(parsed.type)) {
      section = 'Changed';
    } else {
      section = 'Other';
      subject = commit.subject;
    }
  }
  return { section, scope: parsed.subject === subject ? parsed.scope : '', subject, breaking, note };
}

function formatBullet(commit, entry) {
  const title = entry.scope ? `**${entry.scope}:** ${entry.subject}` : entry.subject;
  const breaking = entry.breaking
    ? `. Breaking change${entry.note ? `: ${entry.note}` : ''}`
    : '';
  return `- ${title}${breaking} (\`${commit.short}\`)`;
}

function semverKey(name) {
  const match = name.match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] || ''];
}

function cmpSemver(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  if (a[3] && !b[3]) return -1;
  if (!a[3] && b[3]) return 1;
  if (a[3] === b[3]) return 0;
  return a[3] < b[3] ? -1 : 1;
}

function displayVersion(name) {
  return name.replace(/^v/, '');
}

function parseLog(raw) {
  const commits = [];
  for (const record of String(raw || '').split('\x1e')) {
    const text = record.replace(/^\r?\n/, '');
    if (!text.trim()) continue;
    const [hash, short, subject, body = ''] = text.split('\x1f');
    if (!hash?.trim() || !short?.trim()) continue;
    commits.push({
      hash: hash.trim(),
      short: short.trim(),
      subject: (subject || '').replace(/\r/g, '').trim(),
      body,
    });
  }
  return commits;
}

function logRange(repo, range) {
  try {
    const raw = git(repo, [
      'log', '--no-merges', `--pretty=format:%H%x1f%h%x1f%s%x1f%b%x1e`, range,
    ]);
    return parseLog(raw);
  } catch (err) {
    const message = `${err.stderr || ''}${err.message || ''}`;
    if (message.includes('does not have any commits')) return [];
    throw err;
  }
}

function hasHead(repo) {
  try {
    git(repo, ['rev-parse', '--verify', 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

function loadTags(repo) {
  const raw = git(repo, [
    'for-each-ref', 'refs/tags',
    '--format=%(refname:short)\t%(creatordate:short)\t%(*objectname)\t%(objectname)',
  ]);
  const tags = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [name, date, peeled, objectName] = line.split('\t');
    const commit = peeled || objectName;
    const key = semverKey(name);
    if (!key || !commit) continue;
    try {
      git(repo, ['merge-base', '--is-ancestor', commit, 'HEAD']);
    } catch {
      continue;
    }
    tags.push({
      name: displayVersion(name),
      date: date || git(repo, ['log', '-1', '--format=%cs', commit]).trim(),
      commit,
      key,
    });
  }
  tags.sort((a, b) => cmpSemver(a.key, b.key));
  const byCommit = new Map();
  for (const tag of tags) {
    const prev = byCommit.get(tag.commit);
    if (!prev || cmpSemver(tag.key, prev.key) > 0) byCommit.set(tag.commit, tag);
  }
  return [...byCommit.values()].sort((a, b) => cmpSemver(a.key, b.key));
}

function collectEntries(commits) {
  const sections = Object.fromEntries(SECTION_ORDER.map((name) => [name, []]));
  let skipped = 0;
  let added = 0;
  for (const commit of commits) {
    const entry = classify(commit);
    if (entry.skip) {
      skipped += 1;
      continue;
    }
    sections[entry.section].push(formatBullet(commit, entry));
    added += 1;
  }
  return { sections, skipped, added };
}

function renderSections(sections) {
  const parts = [];
  for (const name of SECTION_ORDER) {
    const bullets = sections[name];
    if (!bullets?.length) continue;
    parts.push('', `### ${name}`, '', ...bullets);
  }
  return parts;
}

function renderBlock(name, date, sections) {
  const heading = name === 'Unreleased' ? '## [Unreleased]' : `## [${name}] - ${date}`;
  return [heading, ...renderSections(sections)].join('\n');
}

function sectionCounts(sections) {
  const counts = {};
  for (const name of SECTION_ORDER) {
    if (sections[name]?.length) counts[name] = sections[name].length;
  }
  return counts;
}

function createMarkdown(repo) {
  const totals = emptyTotals();
  if (!hasHead(repo)) {
    return { markdown: `${INTRO}\n## [Unreleased]\n`, ...totals };
  }
  const tags = loadTags(repo);
  const released = [];
  let prev = null;
  for (const tag of tags) {
    const range = prev ? `${prev}..${tag.commit}` : tag.commit;
    const collected = collectEntries(logRange(repo, range));
    addTotals(totals, collected);
    if (collected.added > 0) {
      released.push(renderBlock(tag.name, tag.date, collected.sections));
    }
    prev = tag.commit;
  }
  const unreleased = collectEntries(logRange(repo, prev ? `${prev}..HEAD` : 'HEAD'));
  addTotals(totals, unreleased);
  const blocks = [];
  if (unreleased.added > 0 || released.length === 0) {
    blocks.push(renderBlock('Unreleased', null, unreleased.sections));
  }
  blocks.push(...released.reverse());
  return { markdown: `${INTRO}\n${blocks.join('\n\n')}\n`, ...totals };
}

function emptyTotals() {
  return { added: 0, skipped: 0, sections: {} };
}

function addTotals(totals, collected) {
  totals.added += collected.added;
  totals.skipped += collected.skipped;
  for (const [name, count] of Object.entries(sectionCounts(collected.sections))) {
    totals.sections[name] = (totals.sections[name] || 0) + count;
  }
}

function hashesIn(markdown) {
  return new Set([...markdown.matchAll(/\(`([0-9a-f]{7,40})`\)/g)].map((match) => match[1]));
}

// shortcut: duplicate detection uses the stored hash prefix, upgrade if a repo uses abbreviated hashes shorter than 7
function alreadyListed(known, commit) {
  if (known.has(commit.short) || known.has(commit.hash)) return true;
  for (const hash of known) {
    if (commit.hash.startsWith(hash) || hash.startsWith(commit.hash)) return true;
  }
  return false;
}

function indexForNewSection(body, name) {
  const rank = SECTION_ORDER.indexOf(name);
  for (let i = 0; i < body.length; i += 1) {
    const match = body[i].match(/^### (.+)$/);
    if (!match) continue;
    const other = SECTION_ORDER.indexOf(match[1]);
    if (other > rank) return i;
  }
  return body.length;
}

function insertBullets(markdown, sections) {
  const lines = markdown.split(/\r?\n/);
  let unreleasedIdx = lines.findIndex((line) => line.startsWith('## [Unreleased]'));
  const chunks = [];
  for (const name of SECTION_ORDER) {
    if (sections[name]?.length) chunks.push({ name, bullets: sections[name] });
  }
  if (unreleasedIdx === -1) {
    const block = ['## [Unreleased]'];
    for (const chunk of chunks) block.push('', `### ${chunk.name}`, '', ...chunk.bullets);
    const firstH2 = lines.findIndex((line) => isH2(line));
    const merged = firstH2 === -1
      ? [...lines, '', ...block]
      : [...lines.slice(0, firstH2), ...block, '', ...lines.slice(firstH2)];
    return `${merged.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
  }
  let end = lines.length;
  for (let i = unreleasedIdx + 1; i < lines.length; i += 1) {
    if (isH2(lines[i])) {
      end = i;
      break;
    }
  }
  const body = lines.slice(unreleasedIdx + 1, end);
  for (const chunk of chunks) {
    const heading = `### ${chunk.name}`;
    const idx = body.findIndex((line) => line.trim() === heading);
    if (idx === -1) {
      const at = indexForNewSection(body, chunk.name);
      const insert = ['', heading, '', ...chunk.bullets];
      if (at === 0) insert.shift();
      body.splice(at, 0, ...insert);
    } else {
      let at = idx + 1;
      if (body[at] === '') at += 1;
      body.splice(at, 0, ...chunk.bullets);
    }
  }
  if (end < lines.length && isH2(lines[end]) && body[body.length - 1] !== '') body.push('');
  return `${[...lines.slice(0, unreleasedIdx + 1), ...body, ...lines.slice(end)].join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

function updateMarkdown(repo, existing) {
  const totals = emptyTotals();
  if (!hasHead(repo)) return { markdown: existing.endsWith('\n') ? existing : `${existing}\n`, ...totals };
  const known = hashesIn(existing);
  const fresh = [];
  for (const commit of logRange(repo, 'HEAD')) {
    if (alreadyListed(known, commit)) continue;
    const entry = classify(commit);
    if (entry.skip) {
      totals.skipped += 1;
      continue;
    }
    fresh.push({ commit, entry });
  }
  if (fresh.length === 0) {
    return { markdown: existing.endsWith('\n') ? existing : `${existing}\n`, ...totals };
  }
  const sections = Object.fromEntries(SECTION_ORDER.map((name) => [name, []]));
  for (const item of fresh.reverse()) {
    sections[item.entry.section].unshift(formatBullet(item.commit, item.entry));
    totals.added += 1;
  }
  totals.sections = sectionCounts(sections);
  return { markdown: insertBullets(existing, sections), ...totals };
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function inline(text) {
  let html = escapeHtml(text);
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  return html;
}

function renderHtml(markdown) {
  const body = [];
  let list = [];
  const flushList = () => {
    if (!list.length) return;
    body.push(`<ul>${list.map((item) => `<li>${item}</li>`).join('')}</ul>`);
    list = [];
  };
  for (const line of markdown.split(/\r?\n/)) {
    if (line.trimStart().startsWith('<!--')) continue;
    if (!line.trim()) {
      flushList();
      continue;
    }
    if (line.startsWith('### ')) {
      flushList();
      body.push(`<h3>${inline(line.slice(4))}</h3>`);
    } else if (line.startsWith('## ')) {
      flushList();
      body.push(`<h2>${inline(line.slice(3))}</h2>`);
    } else if (line.startsWith('# ')) {
      flushList();
      body.push(`<h1>${inline(line.slice(2))}</h1>`);
    } else if (line.startsWith('- ')) {
      list.push(inline(line.slice(2)));
    } else if (line.startsWith('  ') && list.length) {
      list[list.length - 1] += `<br>${inline(line.trim())}`;
    } else {
      flushList();
      body.push(`<p>${inline(line.trim())}</p>`);
    }
  }
  flushList();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Changelog</title>
<style>
  body { font-family: system-ui, sans-serif; line-height: 1.5; max-width: 42rem; margin: 2rem auto; padding: 0 1rem; color: #1a1a1a; }
  code { font-family: ui-monospace, monospace; font-size: 0.9em; }
  a { color: #0b57d0; }
</style>
</head>
<body>
<article>
${body.join('\n')}
</article>
</body>
</html>
`;
}

function repoRoot(start) {
  try {
    return git(start, ['rev-parse', '--show-toplevel']).trim();
  } catch {
    throw new Error(`Not a git repository: ${start}`);
  }
}

function report(mode, mdPath, htmlPath, result) {
  console.log(`mode: ${mode}`);
  console.log(`wrote: ${mdPath}`);
  console.log(`wrote: ${htmlPath}`);
  console.log(`added: ${result.added}`);
  console.log(`skipped: ${result.skipped}`);
  for (const name of SECTION_ORDER) {
    if (result.sections[name]) console.log(`${name}: ${result.sections[name]}`);
  }
}

function writeOutputs(root, result) {
  const mdPath = path.join(root, 'CHANGELOG.md');
  const htmlPath = path.join(root, 'CHANGELOG.html');
  writeFileSync(mdPath, result.markdown);
  const fromDisk = readFileSync(mdPath, 'utf8');
  writeFileSync(htmlPath, renderHtml(fromDisk));
  return { mdPath, htmlPath };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function selfCheck() {
  const feat = classify({ subject: 'feat(auth): add session refresh', body: '' });
  assert(feat.section === 'Added' && feat.scope === 'auth' && feat.subject === 'add session refresh', 'feat');
  assert(classify({ subject: 'fix: correct date parsing', body: '' }).section === 'Fixed', 'fix');
  assert(classify({ subject: 'perf(api): speed up list', body: '' }).section === 'Changed', 'perf');
  assert(classify({ subject: 'revert: undo bad migration', body: '' }).section === 'Removed', 'revert');
  assert(classify({ subject: 'security: patch xss', body: '' }).section === 'Security', 'security');
  assert(classify({ subject: 'chore: bump deps', body: '' }).skip, 'chore skipped');
  assert(classify({ subject: 'docs: update readme', body: '' }).skip, 'docs skipped');

  const breaking = classify({
    subject: 'feat!: drop legacy login',
    body: 'BREAKING CHANGE: send refresh tokens\n',
  });
  assert(breaking.section === 'Added' && breaking.breaking && breaking.note === 'send refresh tokens', 'breaking feat');
  const refactor = classify({
    subject: 'refactor!: change signature',
    body: 'BREAKING CHANGE: call the new function',
  });
  assert(refactor.section === 'Changed' && refactor.breaking, 'breaking refactor');

  const other = classify({ subject: 'tweak logging without a type', body: '' });
  assert(other.section === 'Other' && other.subject === 'tweak logging without a type', 'other');

  const bullet = formatBullet(
    { short: 'a1b2c3d' },
    { scope: 'auth', subject: 'add session refresh', breaking: false, note: '' },
  );
  assert(bullet === '- **auth:** add session refresh (`a1b2c3d`)', 'bullet');
  const breakingBullet = formatBullet(
    { short: 'abc1234' },
    { scope: '', subject: 'drop legacy login', breaking: true, note: 'send refresh tokens' },
  );
  assert(
    breakingBullet === '- drop legacy login. Breaking change: send refresh tokens (`abc1234`)',
    'breaking bullet',
  );
  const breakingHtml = renderHtml(`${breakingBullet}\n- next (\`abc1235\`)`);
  assert(!breakingHtml.includes('<p>Breaking'), 'breaking stays in the list');
  assert((breakingHtml.match(/<ul>/g) || []).length === 1, 'one list');

  const existing = `${MARKER}
# Changelog

Intro stays.

## [1.0.0] - 2026-01-01

### Fixed

- old fix (\`bbbbbbb\`)
`;
  const merged = insertBullets(existing, {
    Added: ['- **auth:** new (`ccccccc`)'],
    Fixed: ['- new fix (`ddddddd`)'],
  });
  assert(merged.includes('## [Unreleased]'), 'unreleased created');
  assert(merged.indexOf('## [Unreleased]') < merged.indexOf('## [1.0.0]'), 'unreleased on top');
  assert(merged.indexOf('ccccccc') < merged.indexOf('ddddddd'), 'section order');
  assert(merged.includes('Intro stays.'), 'intro preserved');
  assert(merged.includes('old fix (`bbbbbbb`)'), 'old version preserved');
  assert(merged.split('ccccccc').length === 2, 'one new hash');
  const withUnreleased = `${MARKER}
# Changelog

## [Unreleased]

### Changed

- **api:** speed up list (\`bbbbbbb\`)

## [1.0.0] - 2026-01-01

### Fixed

- old fix (\`aaaaaaa\`)
`;
  const updated = insertBullets(withUnreleased, {
    Fixed: ['- **ui:** stop double submit (`ddddddd`)'],
  });
  assert(updated.includes('stop double submit (`ddddddd`)\n\n## [1.0.0]'), 'blank line before next version');
  assert(updated.indexOf('speed up list') < updated.indexOf('stop double submit'), 'new section after changed');
  assert(updated.indexOf('stop double submit') < updated.indexOf('old fix'), 'new fix stays in unreleased');
  assert(updated.split('aaaaaaa').length === 2, 'old fix once');
  assert(!isOwned('# Manual\n'), 'foreign rejected');
  assert(isOwned(existing), 'owned accepted');
  assert(alreadyListed(hashesIn(merged), { short: 'ccccccc', hash: 'cccccccdeadbeef' }), 'hash listed');
  assert(!alreadyListed(hashesIn(merged), { short: 'eeeeeee', hash: 'eeeeeeeffffff' }), 'hash new');

  const html = renderHtml(merged);
  assert(html.includes('<article>') && html.includes('</article>'), 'article');
  assert(html.includes('<strong>auth:</strong>'), 'bold scope');
  assert(html.includes('<code>ccccccc</code>'), 'hash code');
  assert(!html.includes(MARKER), 'marker hidden');
  const hostile = renderHtml('- feat subject <script>alert(1)</script> (`abc1234`)');
  assert(hostile.includes('&lt;script&gt;') && !hostile.includes('<script>'), 'escaped');
  assert(cmpSemver(semverKey('v1.2.0'), semverKey('v1.10.0')) < 0, 'semver order');
  assert(cmpSemver(semverKey('1.0.0-beta.1'), semverKey('1.0.0')) < 0, 'prerelease order');
  assert(semverKey('not-a-version') === null, 'ignore non-semver');
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-check')) {
    selfCheck();
    console.log('self-check ok');
    return;
  }
  const repoFlag = args.indexOf('--repo');
  if (repoFlag !== -1 && !args[repoFlag + 1]) {
    console.error('--repo requires a path');
    process.exit(1);
  }
  const unknown = args.filter((arg, index) => arg !== '--repo' && index !== repoFlag + 1);
  if (unknown.length) {
    console.error(`Unknown argument: ${unknown[0]}`);
    process.exit(1);
  }
  let root;
  try {
    root = repoRoot(repoFlag === -1 ? process.cwd() : path.resolve(args[repoFlag + 1]));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const mdPath = path.join(root, 'CHANGELOG.md');
  const existing = existsSync(mdPath) ? readFileSync(mdPath, 'utf8') : null;
  if (existing !== null && !isOwned(existing)) {
    console.error('CHANGELOG.md exists but was not created by changelog-release-note. Refusing to overwrite.');
    process.exit(1);
  }
  let result;
  let mode;
  try {
    if (existing === null) {
      mode = 'create';
      result = createMarkdown(root);
    } else {
      mode = 'update';
      result = updateMarkdown(root, existing);
    }
  } catch (err) {
    console.error(err.stderr?.toString() || err.message);
    process.exit(1);
  }
  const written = writeOutputs(root, result);
  report(mode, written.mdPath, written.htmlPath, result);
}

main();

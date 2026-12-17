// Local, explicit refresh; normal builds verify committed artifacts offline.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const digest = value => createHash('sha256').update(value).digest('hex');
const files = ['src/lib/home-seo.json', 'public/sitemap.xml'];
const lockPath = path.join(root, 'seo.lock.json');

if (process.argv.includes('--refresh')) {
  const source = process.env.SEO_LOCAL_DIR;
  const ref = process.env.SEO_REF;
  if (!source || !/^[a-f0-9]{40}$/.test(ref || '')) throw Error('Refresh requires a local SEO checkout and an exact full commit SHA');
  if (execFileSync('git', ['rev-parse', `${ref}^{commit}`], { cwd: source, encoding: 'utf8' }).trim() !== ref) throw Error('SEO commit mismatch');
  const stage = mkdtempSync(path.join(tmpdir(), 'patefona-home-seo-'));
  try {
    const entries = execFileSync('git', ['ls-tree', '-r', '--name-only', ref, '--', 'generators', 'v1'], { cwd: source, encoding: 'utf8' }).trim().split('\n');
    for (const name of entries) {
      if (!/^(?:generators|v1)\/[a-zA-Z0-9_./-]+$/.test(name) || name.includes('..')) throw Error('Unexpected SEO source path');
      const target = path.join(stage, name);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, execFileSync('git', ['show', `${ref}:${name}`], { cwd: source }));
    }
    const { buildSiteBundle } = await import(pathToFileURL(path.join(stage, 'generators/index.mjs')));
    const bundle = buildSiteBundle('patefona.com', { seoRoot: stage });
    const passportSha256 = digest(readFileSync(path.join(stage, 'v1/sites/patefona.com.json')));
    writeFileSync(path.join(root, files[0]), JSON.stringify({ ref, passportSha256, origin: bundle.site.origin, localePaths: bundle.site.localePaths }, null, 2) + '\n');
    writeFileSync(path.join(root, files[1]), bundle.sitemapXml);
    writeFileSync(lockPath, JSON.stringify({
      schemaVersion: 1, source: 'sipyourdrink-ltd/seo', ref,
      passportSha256,
      files: Object.fromEntries(files.map(name => [name, digest(readFileSync(path.join(root, name)))])),
    }, null, 2) + '\n');
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
if (lock.schemaVersion !== 1 || lock.source !== 'sipyourdrink-ltd/seo' || !/^[a-f0-9]{40}$/.test(lock.ref)
  || !/^[a-f0-9]{64}$/.test(lock.passportSha256) || JSON.stringify(Object.keys(lock.files)) !== JSON.stringify(files)) throw Error('Invalid SEO lock');
for (const name of files) if (digest(readFileSync(path.join(root, name))) !== lock.files[name]) throw Error(`SEO artifact drift: ${name}`);
const shared = JSON.parse(readFileSync(path.join(root, files[0]), 'utf8'));
const locales = JSON.parse(readFileSync(path.join(root, 'src/lib/home-locales.json'), 'utf8'));
if (shared.ref !== lock.ref || shared.passportSha256 !== lock.passportSha256 || shared.origin !== 'https://patefona.com' || JSON.stringify(Object.keys(shared.localePaths).sort()) !== JSON.stringify([...Object.keys(locales), 'x-default'].sort())
  || shared.localePaths['x-default'] !== '/') throw Error('Unexpected homepage SEO contract');
for (const [lang, copy] of Object.entries(locales)) if (shared.localePaths[lang] !== copy.href) throw Error(`Homepage URL differs from pinned SEO: ${lang}`);
console.log(`Home SEO verified offline at ${lock.ref}`);

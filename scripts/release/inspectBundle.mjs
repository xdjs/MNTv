import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Text that only the Stories review reader or the internal server switch
// can put into a bundle. See src/lib/stories/buildKind.ts.
const review = [
  ['the staging Music Nerd API', 'musicnerd-api-staging'],
  ['the staging TV host', 'staging.mntv.musicnerd.net'],
  ['a staging catalog binding', '1347421223:1460045044:QZARB1844151'],
];
const internal = [
  ['the server switch setting', 'mntv:stories-environment'],
  ['the server switch control', 'API environment'],
];
const rules = {
  public: { forbidden: [...review, ...internal], required: [
    ['the production Music Nerd API', 'https://api.musicnerd.net'],
    ['the Stories reader', 'Unexpected Stories artist'],
    ['recording credit resolution', 'recording-artists'],
  ] },
  review: { forbidden: internal, required: [] },
  internal: { forbidden: [], required: [review[0], ...internal] },
};

/** Mirrors the app: public unless Vite's mode or Vercel's target says otherwise. */
export function bundleKind(mode = 'production', env = process.env) {
  const target = env.VERCEL_TARGET_ENV || env.VERCEL_ENV;
  if (mode === 'internal') return 'internal';
  return mode === 'staging' || target === 'staging' || target === 'preview' ? 'review' : 'public';
}

/** Lists what a built bundle embeds that its kind forbids, or lacks that its kind needs. */
export function inspectBundle(dir, kind) {
  const rule = rules[kind];
  if (!rule) throw new Error(`Unknown bundle kind ${kind}`);
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name)).sort();
  const found = new Set();
  const problems = [];
  for (const file of files) {
    const text = readFileSync(file, 'latin1');
    for (const [name, marker] of [...rule.forbidden, ...rule.required]) {
      if (!text.includes(marker)) continue;
      found.add(marker);
      if (rule.forbidden.some(row => row[1] === marker))
        problems.push(`${file.slice(dir.length + 1)} contains ${name} (${marker})`);
    }
  }
  for (const [name, marker] of rule.required)
    if (!found.has(marker)) problems.push(`missing ${name} (${marker})`);
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir = 'dist', mode] = process.argv.slice(2);
  const kind = bundleKind(mode);
  const problems = inspectBundle(dir, kind);
  if (problems.length) {
    console.error(`${dir} is not a valid ${kind} bundle:\n` + problems.join('\n'));
    process.exit(1);
  }
  console.log(`${dir} passed the ${kind} bundle check`);
}

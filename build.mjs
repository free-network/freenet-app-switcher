// Writes dist/chrome and dist/firefox. They differ only in manifest.background:
// Chrome MV3 rejects background.scripts, Firefox MV3 has no service workers.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FILES = ['background.js', 'content.js', 'sites.js', 'switcher.js', 'options.html', 'options.js', 'popup.html', 'popup.js', 'icons'];

export async function build() {
  const manifest = JSON.parse(await readFile(path.join(ROOT, 'manifest.json'), 'utf8'));
  const variants = {
    chrome: { ...manifest },
    firefox: { ...manifest, background: { scripts: ['sites.js', 'background.js'] } },
  };
  delete variants.chrome.browser_specific_settings;
  const out = {};
  for (const [name, m] of Object.entries(variants)) {
    const dir = path.join(ROOT, 'dist', name);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    await Promise.all(FILES.map((f) => cp(path.join(ROOT, f), path.join(dir, f), { recursive: true })));
    await writeFile(path.join(dir, 'manifest.json'), `${JSON.stringify(m, null, 2)}\n`);
    out[name] = dir;
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [name, dir] of Object.entries(await build())) console.log(`${name}: ${dir}`);
}

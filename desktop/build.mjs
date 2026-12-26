// Zostaví dist/Lyrics Generator.app (Apple Silicon). Spustenie: npm run app
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
execFileSync('python3', ['build.py'], { cwd: ROOT, stdio: 'inherit' });

const tmp = mkdtempSync(path.join(tmpdir(), 'lyrics-')), src = path.join(tmp, 'src');
mkdirSync(src);
for (const f of ['LyricsGenerator.html', 'server.py', 'requirements-mac.txt']) cpSync(path.join(ROOT, f), path.join(src, f));
cpSync(path.join(ROOT, 'desktop', 'main.js'), path.join(src, 'main.js'));
writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'lyrics-generator', productName: 'Lyrics Generator', version: pkg.version, main: 'main.js' }));

const [out] = await packager({
  dir: src, out: path.join(tmp, 'out'), name: 'Lyrics Generator', platform: 'darwin', arch: 'arm64', asar: false, prune: false,
  electronVersion: JSON.parse(readFileSync(path.join(ROOT, 'node_modules/electron/package.json'), 'utf8')).version,
  icon: path.join(ROOT, 'desktop', 'icon.icns'), appBundleId: 'sk.dejvold.lyricsgenerator', appCategoryType: 'public.app-category.video',
  appCopyright: `Made by DejvoLD © ${new Date().getFullYear()}`,
});
const appPath = path.join(ROOT, 'dist', 'Lyrics Generator.app');
rmSync(appPath, { recursive: true, force: true });
mkdirSync(path.dirname(appPath), { recursive: true });
const built = path.join(out, 'Lyrics Generator.app');
execFileSync('codesign', ['--force', '--deep', '--sign', '-', built]); // lokálny podpis, bez neho by appka na Apple Silicon nešla
execFileSync('ditto', [built, appPath]);
rmSync(tmp, { recursive: true, force: true });
execFileSync('codesign', ['--verify', '--deep', '--strict', appPath]);
console.log('Hotovo:', path.relative(ROOT, appPath), pkg.version);

// Test zostavenej appky (dist/Lyrics Generator.app): node tests/app.mjs export | ai
// Beží skryto a s vlastnými dočasnými dátami. „ai“ nainštaluje AI od nuly (balíky ide z cache pip).
import { _electron } from 'playwright-core';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROOT } from './env.mjs';

const mode = process.argv[2] || 'export', OUT = path.join(ROOT, 'tests', 'out');
const data = mkdtempSync(path.join(tmpdir(), 'lyrics-test-'));
if (mode === 'ai') { mkdirSync(path.join(data, 'ai', 'models', 'whisper'), { recursive: true }); cpSync(path.join(ROOT, 'models/whisper/small.pt'), path.join(data, 'ai/models/whisper/small.pt')); }
const app = await _electron.launch({ executablePath: path.join(ROOT, 'dist/Lyrics Generator.app/Contents/MacOS/Lyrics Generator'), env: { ...process.env, LYRICS_USERDATA: data, LYRICS_HIDDEN: '1' } });
const errs = [];
try {
  const page = await app.firstWindow();
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('dialog', d => { console.log('otázka:', d.message()); d.accept(); });
  await page.waitForFunction(() => window.LyricsGen && document.fonts.status === 'loaded');
  console.log('adresa', page.url(), '| secure', await page.evaluate(() => isSecureContext), '| výber priečinka', await page.evaluate(() => !!window.showDirectoryPicker && !!window.showSaveFilePicker), '| banner', await page.isVisible('#banner'));
  if (mode === 'export') {
    await page.evaluate(() => LyricsGen.setText('TAKE ME\nHIGHER\n\nI JUST WANNA\n*FEEL* ALIVE\n\nWE\'LL BE\nTOGETHER\n\nNEVER\nLET GO'));
    await page.setInputFiles('#songFile', path.join(OUT, 'test120.wav'));
    await page.waitForFunction(() => LyricsGen.song && LyricsGen.clips.length > 0);
    await page.evaluate(() => { LyricsGen.set('auto', true); LyricsGen.setT(9); });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, 'app.png') });
    const r = await page.evaluate(async () => {
      LyricsGen.set('w', 1920); LyricsGen.set('h', 1080); LyricsGen.set('fps', 30);
      const t = performance.now(), b = await LyricsGen.exportSongBlob(), v = document.createElement('video');
      v.src = URL.createObjectURL(b); await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = no; });
      return { s: ((performance.now() - t) / 1000).toFixed(1), MB: (b.size / 1e6).toFixed(1), video: [v.videoWidth, v.videoHeight, v.duration] };
    });
    console.log('export 1080p:', JSON.stringify(r), '|', await page.textContent('#status'));
    // stiahnutie klipu; cieľ presmerovaný do dočasného priečinka
    await app.evaluate(({ app: a }, d) => a.setPath('downloads', d), data);
    await page.evaluate(() => { LyricsGen.setMode('clips'); LyricsGen.set('scope', 'current'); LyricsGen.set('duration', 2); });
    for (let i = 0; i < 2; i++) { await page.click('#exportBtn'); await page.waitForFunction(() => !document.getElementById('exportBtn').disabled); await page.waitForTimeout(800); }
    const { readdirSync } = await import('node:fs');
    console.log('stiahnuté:', readdirSync(data).filter(f => f.endsWith('.mp4')));
    console.log('pamätá si text po obnovení:', await (async () => { await page.reload(); await page.waitForFunction(() => window.LyricsGen); return page.evaluate(() => LyricsGen.state.text.includes('ALIVE')); })());
  } else {
    await page.evaluate(() => LyricsGen.setText(['Lights are shining over the city tonight', 'We keep on dancing till the morning comes', 'Hands up high and never let it go', 'Feel the music moving through your soul', 'This is the night we will remember'].join('\n\n')));
    await page.setInputFiles('#songFile', path.join(OUT, 'vocal_test.wav'));
    await page.waitForFunction(() => LyricsGen.song);
    await page.selectOption('#alignModel', 'small'); await page.selectOption('#alignLang', 'en');
    const t0 = Date.now(); let last = '';
    const watch = setInterval(async () => { const s = await page.textContent('#status').catch(() => ''); if (s !== last) { last = s; if (!/Sťahujem/.test(s)) console.log('  ' + s); } }, 1500);
    await page.click('#alignBtn');
    await page.waitForFunction(() => /Hotovo|zlyhal|nie je/.test(document.getElementById('status').textContent), null, { timeout: 170000 });
    clearInterval(watch);
    console.log(((Date.now() - t0) / 1000).toFixed(0) + ' s:', await page.textContent('#status'));
    const got = await page.evaluate(() => LyricsGen.slides.filter(s => !s.gap).map(s => +s.time.toFixed(2)));
    console.log('nájdené', got, 'skutočnosť', JSON.parse(readFileSync(path.join(OUT, 'vocal_truth.json'), 'utf8')));
  }
} finally {
  console.log(errs.length ? 'CHYBY: ' + errs.join(' | ') : 'bez chýb v konzole');
  await app.close(); rmSync(data, { recursive: true, force: true });
}

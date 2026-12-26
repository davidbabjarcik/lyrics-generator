// Spoločné pre testy: Python z .venv a nainštalovaný Chromium prehliadač (Mac aj Windows).
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const win = process.platform === 'win32';
export const PYTHON = win ? path.join(ROOT, '.venv', 'Scripts', 'python.exe') : path.join(ROOT, '.venv', 'bin', 'python');

// BROWSER = kanál Playwrightu (chrome, msedge) alebo cesta k prehliadaču
export function launchBrowser() {
  const want = process.env.BROWSER;
  if (want) return chromium.launch(want.includes('/') || want.includes('\\') ? { executablePath: want } : { channel: want });
  const mac = ['Google Chrome', 'Brave Browser', 'Microsoft Edge'].map(n => `/Applications/${n}.app/Contents/MacOS/${n}`).find(p => existsSync(p));
  return chromium.launch(mac ? { executablePath: mac } : { channel: 'msedge' });
}

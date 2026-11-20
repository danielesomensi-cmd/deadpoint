// Shared test helpers: Chromium launch (real GPU on demand), an in-process Vite dev server for the
// dev/ harness pages, a static server for one built file, and the two reference viewports.
//   GPU=1  -> ANGLE/Metal (real GPU on macOS, 60 fps): use it for every screenshot run
//   default -> SwiftShader (software, works everywhere incl. CI; 2-3 fps with bloom)
//   CHROME_PATH -> browser binary; otherwise the pinned Playwright build, otherwise any cached
//                  chrome-headless-shell (this repo pins Playwright 1.56, whose browser may be missing)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  try { const p = chromium.executablePath(); if (p && fs.existsSync(p)) return undefined; } catch (e) { /* not installed */ }
  const cache = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  try {
    const dirs = fs.readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse();
    for (const d of dirs) for (const sub of fs.readdirSync(path.join(cache, d))) {
      const exe = path.join(cache, d, sub, 'chrome-headless-shell');
      if (fs.existsSync(exe)) return exe;
    }
  } catch (e) { /* no cache */ }
  return undefined;
}

export const GPU_ARGS = ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu'];
export const SOFT_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

export async function launch({ gpu = !!process.env.GPU, args = [] } = {}) {
  const exe = chromePath();
  return chromium.launch({
    ...(exe ? { executablePath: exe } : {}),
    args: [...(gpu ? GPU_ARGS : SOFT_ARGS), '--autoplay-policy=no-user-gesture-required', ...args],
  });
}

// Vite dev server for dev/*.html pages (they import /src/* directly; nothing is written to dist/).
// `key` keeps each caller's dependency cache apart so several agents can run at once.
export async function startVite(port, key = 'dev') {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'error',
    cacheDir: path.join(ROOT, 'node_modules', '.vite-' + key),
    server: { port, strictPort: true, host: '127.0.0.1' },
  });
  await server.listen();
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
}

// Serves one self-contained HTML file (the built game) on a random port.
export async function serveFile(file) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    fs.createReadStream(file).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

export const VIEWS = {
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
};

// Collects console errors and page errors of a page into an array.
export function watchErrors(page, errors = []) {
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  return errors;
}

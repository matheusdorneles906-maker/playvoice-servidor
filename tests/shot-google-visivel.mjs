import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = '/home/hatch/workspace/playvoice';
let html = fs.readFileSync(path.join(ROOT, 'dist/index.html'), 'utf8');
html = html.replace(/<link[^>]+href="\/assets\/([^"]+\.css)"[^>]*>/, (m, f) => '<style>' + fs.readFileSync(path.join(ROOT, 'dist/assets', f), 'utf8') + '</style>');
html = html.replace(/<script[^>]+src="\/assets\/([^"]+\.js)"[^>]*><\/script>/, (m, f) => '<script type="module">' + fs.readFileSync(path.join(ROOT, 'dist/assets', f), 'utf8').replace(/<\/script>/g, '<\\/script>') + '</script>');
fs.writeFileSync('/home/hatch/workspace/playvoice/.test-google-visivel.html', html);

const browser = await puppeteer.launch({
  executablePath: '/opt/hatch/bin/hatch-chromium-sandbox', pipe: true, headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--window-size=412,915'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;

async function checkButton(page, label) {
  const box = await page.evaluate(() => {
    const el = [...document.querySelectorAll('button')].find((e) => e.innerText.includes('Entrar com o Google'));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: window.innerHeight, vw: window.innerWidth, scrollY: window.scrollY };
  });
  const ok = box && box.top >= 0 && box.bottom <= box.vh && box.left >= 0 && box.right <= box.vw && box.scrollY === 0;
  console.log(`${ok ? '  ok  ' : 'FAIL  '}${label} :: ${JSON.stringify(box)}`);
  if (!ok) failures++;
}

// ---- RS Discord: Criar conta + Entrar, escuro e claro, sem rolar
for (const theme of ['dark', 'light']) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 200)));
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.evaluateOnNewDocument((t) => {
    try {
      localStorage.setItem('playvoice_personalization_v2', JSON.stringify({ appearance: t }));
      Object.defineProperty(navigator, 'onLine', { get: () => true });
    } catch (e) {}
    const f = window.fetch.bind(window);
    window.fetch = async (url, opts) => String(url).includes('/api/')
      ? new Response(JSON.stringify({ ok: true, configured: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      : f(url, opts);
  }, theme);
  await page.goto('file:///home/hatch/workspace/playvoice/.test-google-visivel.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.innerText.includes('Entrar com o Google'), { timeout: 20000 });
  await sleep(700);
  await checkButton(page, `RS Discord Criar conta (${theme})`);
  if (theme === 'dark') await page.screenshot({ path: '/home/hatch/workspace/your_files/playvoice/prints/30-google-visivel-criar-conta.png' });
  else await page.screenshot({ path: '/home/hatch/workspace/your_files/playvoice/prints/31-google-visivel-claro.png' });
  // aba Entrar
  await page.evaluate(() => [...document.querySelectorAll('button')].find((e) => e.innerText.trim() === 'Entrar')?.click());
  await sleep(400);
  await checkButton(page, `RS Discord Entrar (${theme})`);
  if (theme === 'dark') await page.screenshot({ path: '/home/hatch/workspace/your_files/playvoice/prints/32-google-visivel-entrar.png' });
  await page.close();
}

// ---- Admin: entrada com Google, escuro e claro
for (const theme of ['dark', 'light']) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR admin', String(e).slice(0, 200)));
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.evaluateOnNewDocument((t) => {
    try { localStorage.setItem('playvoice_admin_appearance', t); } catch (e) {}
    const f = window.fetch.bind(window);
    window.fetch = async (url, opts) => String(url).includes('/api/')
      ? new Response(JSON.stringify({ ok: true, configured: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      : f(url, opts);
  }, theme);
  await page.goto('file:///home/hatch/workspace/playvoice-admin/www/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.innerText.includes('Entrar com o Google'), { timeout: 20000 });
  await sleep(600);
  await checkButton(page, `Admin entrada (${theme})`);
  await page.screenshot({
    path: theme === 'dark'
      ? '/home/hatch/workspace/your_files/playvoice-admin/prints/12-entrar-com-google.png'
      : '/home/hatch/workspace/your_files/playvoice-admin/prints/13-entrar-com-google-claro.png',
  });
  await page.close();
}

await browser.close();
console.log(failures ? `FALHAS: ${failures}` : 'prints ok, botão visível sem rolar em todas');
process.exit(failures ? 1 : 0);

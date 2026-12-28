// Prints: chamada de vídeo (câmera falsa) + compartilhar tela (ponte nativa simulada)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const ROOT = '/home/hatch/workspace/playvoice';
const PRINTS = '/home/hatch/workspace/your_files/playvoice/prints';
const PORT = 3207;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync('/tmp/playvoice-video-data', { recursive: true, force: true });
const server = spawn('node', ['--import', 'tsx', 'server.ts'], {
  cwd: ROOT,
  env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: '/tmp/playvoice-video-data' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const reg = await (await fetch(`http://127.0.0.1:${PORT}/api/account/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Matheus', handle: 'theus', email: 'theus@teste.com', password: 'senha123' }),
  })).json();
  const verified = await (await fetch(`http://127.0.0.1:${PORT}/api/account/verify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId: reg.challengeId, code: reg.mailCode }),
  })).json();
  const snapshot = await (await fetch(`http://127.0.0.1:${PORT}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${verified.token}` },
  })).json();
  const voiceChan = snapshot.servers?.[0]?.channels?.find((c) => c.type === 'voice');
  console.log('canal de voz:', voiceChan?.name, voiceChan?.id);
  const me = verified.user;
  const inject = `
    try { Object.defineProperty(navigator, 'onLine', { get: () => true }); } catch (e) {}
    try { localStorage.setItem('pulso_session_token', ${JSON.stringify(verified.token)}); } catch (e) {}
    const __snapshot = ${JSON.stringify(snapshot)};
    const __me = ${JSON.stringify(me.id)};
    const __chan = ${JSON.stringify(voiceChan?.id || '')};
    const __fetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
      const u = String(url);
      const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (u.includes('/api/account/session')) return json({ token: ${JSON.stringify(verified.token)}, email: 'theus@teste.com', user: __snapshot.users.find(u2 => u2.id === __me), preferences: {} });
      if (u.includes('/api/bootstrap')) return json(__snapshot);
      if (u.includes('/api/')) return json({ ok: true });
      return __fetch(url, opts);
    };
    // Ponte nativa simulada: gera quadros JPEG como o MediaProjection faria
    window.PlayVoiceNative = new Proxy({
      startScreenShare() {
        const c = document.createElement('canvas'); c.width = 720; c.height = 1280;
        const x = c.getContext('2d');
        let n = 0;
        window.__screenTimer = setInterval(() => {
          const g = x.createLinearGradient(0, 0, 720, 1280);
          g.addColorStop(0, '#27272A'); g.addColorStop(1, '#000000');
          x.fillStyle = g; x.fillRect(0, 0, 720, 1280);
          x.fillStyle = '#fff'; x.font = 'bold 54px sans-serif'; x.textAlign = 'center';
          x.fillText('TELA DO JOGO', 360, 560);
          x.font = '40px sans-serif'; x.fillText('compartilhando 🎮 ' + (++n), 360, 640);
          const b64 = c.toDataURL('image/jpeg', 0.6).split(',')[1];
          console.log('mock frame', typeof window.__pvScreenFrame, b64.length); window.__pvScreenFrame && window.__pvScreenFrame(b64, 720, 1280);
        }, 120);
      },
      stopScreenShare() { clearInterval(window.__screenTimer); window.__pvScreenStopped && window.__pvScreenStopped(); },
    }, { get: (t, k) => k in t ? t[k] : () => {} });
    window.WebSocket = class {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      constructor() {
        this.readyState = 0;
        setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 50);
      }
      send(raw) {
        const pkt = JSON.parse(raw);
        const emit = (event, payload) => setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify({ event, payload }) }), 30);
        if (pkt.event === 'auth:identify') emit('sync:snapshot', __snapshot);
        if (pkt.event === 'voice:join') {
          emit('voice:peers', { channelId: pkt.payload.channelId, peerIds: [] });
          emit('voice:updated', { channelId: pkt.payload.channelId, participants: [{
            userId: __me, name: 'Matheus', avatarColor: '#3F3F46', muted: false, deafened: false,
            screenSharing: false, cameraOn: false, speaking: false, joinedAt: Date.now(),
          }] });
        }
        if (pkt.event === 'voice:state') {
          window.__vstate = Object.assign({}, window.__vstate, pkt.payload);
          emit('voice:updated', { channelId: __chan, participants: [{
            userId: __me, name: 'Matheus', avatarColor: '#3F3F46',
            muted: Boolean(window.__vstate.muted), deafened: false,
            screenSharing: Boolean(window.__vstate.screenSharing), cameraOn: Boolean(window.__vstate.cameraOn),
            speaking: false, joinedAt: Date.now(),
          }] });
        }
      }
      close() { this.readyState = 3; this.onclose && this.onclose(); }
    };
  `;
  let html = fs.readFileSync(path.join(ROOT, 'dist/index.html'), 'utf8');
  html = html.replace(/<link[^>]+href="\/assets\/([^"]+\.css)"[^>]*>/, (m, f) =>
    '<style>' + fs.readFileSync(path.join(ROOT, 'dist/assets', f), 'utf8') + '</style>');
  html = html.replace(/<script[^>]+src="\/assets\/([^"]+\.js)"[^>]*><\/script>/, (m, f) =>
    '<script type="module">' + fs.readFileSync(path.join(ROOT, 'dist/assets', f), 'utf8').replace(/<\/script>/g, '<\\/script>') + '</script>');
  fs.writeFileSync(path.join(ROOT, '.test-video.html'), html);
  const browser = await puppeteer.launch({
    executablePath: '/opt/hatch/bin/hatch-chromium-sandbox', pipe: true, headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required', '--window-size=412,915'],
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e)));
  page.on('console', (m) => console.log('CONSOLE', m.type(), m.text()));
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.evaluateOnNewDocument(inject);
  await page.goto('file://' + path.join(ROOT, '.test-video.html'), { waitUntil: 'domcontentloaded' });
  await sleep(2200);
  const click = async (txt) => page.evaluate((txt) => {
    const el = [...document.querySelectorAll('button, a')].find((e) => e.innerText && e.innerText.includes(txt))
      || [...document.querySelectorAll('div, span')].filter((e) => e.innerText && e.innerText.trim() === txt).pop()
      || [...document.querySelectorAll('button')].find((e) => (e.title || '').includes(txt) || (e.getAttribute('aria-label') || '').includes(txt));
    if (!el) return false;
    el.scrollIntoView({ block: 'center' }); el.click(); return true;
  }, txt);
  console.log('abrir canal voz', await click(voiceChan?.name || 'Squad Principal'));
  await sleep(1200);
  console.log('entrar', await click('Entrar na chamada') || await click('Entrar em'));
  await sleep(1500);
  console.log('ligar camera', await click('Ligar câmera'));
  await sleep(2000);
  console.log('video na tela?', await page.evaluate(() => document.querySelectorAll('video').length));
  await page.screenshot({ path: path.join(PRINTS, '21-chamada-video.png') });
  console.log('compartilhar tela', await click('Compartilhar tela'));
  await sleep(3500);
  await page.evaluate(() => { document.querySelectorAll('div').forEach(d => { d.scrollTop = 0; }); window.scrollTo(0,0); });
  await sleep(600);
  console.log('tela na tela?', await page.evaluate(() => document.body.innerText.includes('Compartilhando a tela')));
  console.log('videos', await page.evaluate(() => document.querySelectorAll('video').length));
  console.log('captureStream', await page.evaluate(() => typeof document.createElement('canvas').captureStream));
  console.log('texto', (await page.evaluate(() => document.body.innerText)).slice(0, 400));
  await page.screenshot({ path: path.join(PRINTS, '22-compartilhar-tela.png') });
  await browser.close();
  console.log('prints ok');
} finally {
  server.kill('SIGTERM');
}

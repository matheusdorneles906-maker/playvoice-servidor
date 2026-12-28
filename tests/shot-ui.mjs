// Prints interface nova preto/branco: entrada/início claro+escuro,
// ADM banindo dentro do RS Discord, Admin (promover ADM, ocorrência, salas).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import WebSocket from 'ws';
import http from 'node:http';

const ROOT = '/home/hatch/workspace/playvoice';
const ADMIN = '/home/hatch/workspace/playvoice-admin';
const PRINTS = '/home/hatch/workspace/your_files/playvoice/prints';
const APRINTS = '/home/hatch/workspace/your_files/playvoice-admin/prints';
const PORT = 3213;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync('/tmp/playvoice-ui-data', { recursive: true, force: true });
const server = spawn('node', ['--import', 'tsx', 'server.ts'], {
  cwd: ROOT,
  env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: '/tmp/playvoice-ui-data' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write('[server] ' + d));

async function api(p, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function register(name, handle, email) {
  const r1 = await api('/api/account/register', { method: 'POST', body: { name, handle, email, password: 'senha123' } });
  const r2 = await api('/api/account/verify', { method: 'POST', body: { challengeId: r1.data.challengeId, code: r1.data.mailCode } });
  return r2.data;
}

try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const dono = await register('Matheus', 'theus', 'theus@teste.com');
  await api('/api/owner/claim', { method: 'POST', token: dono.token, body: { name: 'Matheus', handle: 'theus' } });
  await api('/api/owner/verified', { method: 'POST', token: dono.token, body: { userId: dono.user.id, verified: true } });
  const adm = await register('Rafael', 'rafa', 'rafa@teste.com');
  const ana = await register('Ana Clara', 'aninha', 'ana@teste.com');
  await api('/api/owner/admin', { method: 'POST', token: dono.token, body: { handle: 'rafa', isAdmin: true } });

  // Snapshot do ADM com todo mundo no mesmo servidor + mensagens no chat
  const snapAdm = (await api('/api/bootstrap', { token: adm.token })).data;
  const srv = snapAdm.servers[0];
  for (const u of snapAdm.users) {
    if (!srv.memberRoleIds[u.id]) srv.memberRoleIds[u.id] = srv.roles[1] ? [srv.roles[1].id] : [];
  }
  snapAdm.onlineUserIds = snapAdm.users.map((u) => u.id);
  const textChan = srv.channels.find((c) => c.type === 'text');
  const now = Date.now();
  snapAdm.messagesByChannel = snapAdm.messagesByChannel || {};
  snapAdm.messagesByChannel[textChan.id] = [
    { id: 'm1', channelId: textChan.id, authorId: dono.user.id, authorName: 'Matheus', content: 'Fala squad! Hoje tem partida às 20h 🎮', createdAt: now - 600000, reactions: [] },
    { id: 'm2', channelId: textChan.id, authorId: ana.user.id, authorName: 'Ana Clara', content: 'Bora! Já tô pronta 😄', createdAt: now - 300000, reactions: [] },
    { id: 'm3', channelId: textChan.id, authorId: adm.user.id, authorName: 'Rafael', content: 'Entro na sala de voz já já', createdAt: now - 120000, reactions: [] },
  ];

  // Guardião + palavrão de verdade p/ ocorrência no Admin
  await api('/api/owner/guard', { method: 'POST', token: dono.token, body: { serverId: srv.id, channelId: textChan.id, enabled: true, guardAction: 'delete_warn' } })
    .catch(() => {});
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  await new Promise((resolve) => {
    ws.on('open', () => ws.send(JSON.stringify({ event: 'auth:identify', payload: { token: ana.token } })));
    ws.on('message', (raw) => { if (JSON.parse(raw.toString()).event === 'sync:snapshot') resolve(); });
  });
  ws.send(JSON.stringify({ event: 'message:create', payload: { channelId: textChan.id, content: 'que merda foi essa' } }));
  await sleep(1200);
  ws.close();
  const inc = await api('/api/owner/incidents', { token: dono.token });
  console.log('ocorrências:', inc.data.incidents?.length);

  // HTML do app com assets embutidos (igual shot-video)
  let html = fs.readFileSync(path.join(ROOT, 'dist/index.html'), 'utf8');
  html = html.replace(/<link[^>]+href="\/assets\/([^"]+\.css)"[^>]*>/, (m, f) =>
    '<style>' + fs.readFileSync(path.join(ROOT, 'dist/assets', f), 'utf8') + '</style>');
  html = html.replace(/<script[^>]+src="\/assets\/([^"]+\.js)"[^>]*><\/script>/, (m, f) =>
    '<script type="module">' + fs.readFileSync(path.join(ROOT, 'dist/assets', f), 'utf8').replace(/<\/script>/g, '<\\/script>') + '</script>');
  fs.writeFileSync(path.join(ROOT, '.test-ui.html'), html);

  const browser = await puppeteer.launch({
    executablePath: '/opt/hatch/bin/hatch-chromium-sandbox', pipe: true, headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--window-size=412,915'],
  });
  const newPage = async () => {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 200)));
    await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    return page;
  };
  const click = (page, txt) => page.evaluate((txt) => {
    const el = [...document.querySelectorAll('button, a')].find((e) => e.innerText && e.innerText.includes(txt))
      || [...document.querySelectorAll('button')].find((e) => (e.title || '').includes(txt) || (e.getAttribute('aria-label') || '').includes(txt));
    if (!el) return false;
    el.scrollIntoView({ block: 'center' }); el.click(); return true;
  }, txt);

  // 23/24 entrada escuro/claro
  for (const [mode, file] of [['dark', '23-entrada-escuro.png'], ['light', '24-entrada-claro.png']]) {
    const page = await newPage();
    await page.evaluateOnNewDocument((mode) => {
      try { Object.defineProperty(navigator, 'onLine', { get: () => true }); } catch (e) {}
      try { localStorage.setItem('playvoice_personalization_v2', JSON.stringify({ appearance: mode })); } catch (e) {}
      const __f = window.fetch.bind(window);
      window.fetch = async (url, opts) => String(url).includes('/api/')
        ? new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        : __f(url, opts);
    }, mode);
    await page.goto('file://' + path.join(ROOT, '.test-ui.html'), { waitUntil: 'domcontentloaded' });
    await sleep(2000);
    console.log(file, (await page.evaluate(() => document.body.innerText)).includes('RS DISCORD'));
    await page.screenshot({ path: path.join(PRINTS, file) });
    await page.close();
  }

  // 25/26 início/chat escuro/claro + 27 ADM banindo no perfil (logado como ADM)
  const injectAdm = (mode) => `
    try { Object.defineProperty(navigator, 'onLine', { get: () => true }); } catch (e) {}
    try {
      localStorage.setItem('pulso_session_token', ${JSON.stringify(adm.token)});
      localStorage.setItem('playvoice_personalization_v2', JSON.stringify({ appearance: '${mode}' }));
    } catch (e) {}
    const __snapshot = ${JSON.stringify(snapAdm)};
    const __fetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
      const u = String(url);
      const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (u.includes('/api/account/session')) return json({ token: ${JSON.stringify(adm.token)}, email: 'rafa@teste.com', user: __snapshot.users.find(u2 => u2.id === ${JSON.stringify(adm.user.id)}), preferences: {} });
      if (u.includes('/api/bootstrap')) return json(__snapshot);
      if (u.includes('/api/')) return json({ ok: true });
      return __fetch(url, opts);
    };
    window.WebSocket = class {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 50); }
      send(raw) {
        const pkt = JSON.parse(raw);
        if (pkt.event === 'auth:identify') setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify({ event: 'sync:snapshot', payload: __snapshot }) }), 30);
      }
      close() { this.readyState = 3; this.onclose && this.onclose(); }
    };
  `;
  for (const [mode, file] of [['dark', '25-inicio-chat-escuro.png'], ['light', '26-inicio-chat-claro.png']]) {
    const page = await newPage();
    await page.evaluateOnNewDocument(injectAdm(mode));
    await page.goto('file://' + path.join(ROOT, '.test-ui.html'), { waitUntil: 'domcontentloaded' });
    await sleep(2500);
    console.log(file, 'chat?', (await page.evaluate(() => document.body.innerText)).includes('Fala squad'));
    await page.screenshot({ path: path.join(PRINTS, file) });
    if (mode === 'dark') {
      console.log('abrir membros', await click(page, 'Membros e cargos'));
      await sleep(1200);
      console.log('abrir perfil Ana', await click(page, 'Ana Clara'));
      await sleep(1000);
      const txt = await page.evaluate(() => document.body.innerText);
      console.log('botão banir visível p/ ADM?', txt.includes('Banir esta conta'), '| promover ADM no app?', txt.includes('Colocar ADM'));
      await page.screenshot({ path: path.join(PRINTS, '27-adm-banir-no-rs-discord.png') });
    }
    await page.close();
  }

  // Admin: respostas reais do servidor local injetadas (Chromium sandbox
  // não alcança 127.0.0.1); dados vieram das rotas de verdade acima.
  const adminUsers = (await api('/api/owner/users', { token: dono.token })).data;
  const adminInc = (await api('/api/owner/incidents', { token: dono.token })).data;
  const adminRooms = (await api('/api/owner/rooms', { token: dono.token })).data;
  const adminStatus = (await api('/api/admin/status', { token: dono.token })).data;
  const adminSession = (await api('/api/account/session', { token: dono.token })).data;
  const adminPage = await newPage();
  await adminPage.evaluateOnNewDocument((token, data) => {
    try {
      localStorage.setItem('playvoice_admin_token', token);
      localStorage.setItem('playvoice_admin_appearance', 'dark');
    } catch (e) {}
    window.fetch = async (url) => {
      const u = String(url);
      const json = (d) => new Response(JSON.stringify(d), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (u.includes('/api/account/session')) return json(data.session);
      if (u.includes('/api/admin/status')) return json(data.status);
      if (u.includes('/api/owner/users')) return json(data.users);
      if (u.includes('/api/owner/incidents')) return json(data.incidents);
      if (u.includes('/api/owner/rooms')) return json(data.rooms);
      return json({ ok: true });
    };
    window.WebSocket = class {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      constructor() { this.readyState = 1; setTimeout(() => this.onopen && this.onopen(), 30); }
      send() {}
      close() { this.readyState = 3; }
    };
  }, dono.token, { session: adminSession, status: adminStatus, users: adminUsers, incidents: adminInc, rooms: adminRooms });
  await adminPage.goto('file://' + path.join(ADMIN, 'www/index.html'), { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  console.log('admin painel?', (await adminPage.evaluate(() => document.body.innerText)).includes('Painel do Criador'));
  console.log('abrir Ana no Admin', await click(adminPage, 'Ana Clara'));
  await sleep(1200);
  const atxt = await adminPage.evaluate(() => document.body.innerText);
  console.log('promover ADM no Admin?', atxt.includes('Colocar ADM nesta pessoa'));
  await adminPage.screenshot({ path: path.join(APRINTS, '07-promover-adm.png') });
  await click(adminPage, 'Fechar');
  await sleep(600);
  console.log('aba ocorrências', await click(adminPage, 'Ocorrências'));
  await sleep(1500);
  console.log('ocorrência na tela?', (await adminPage.evaluate(() => document.body.innerText)).includes('merda'));
  await adminPage.screenshot({ path: path.join(APRINTS, '08-ocorrencia-guardiao.png') });
  console.log('aba salas', await click(adminPage, 'Salas'));
  await sleep(1500);
  console.log('entrar invisível na tela?', (await adminPage.evaluate(() => document.body.innerText)).includes('Entrar invisível'));
  await adminPage.screenshot({ path: path.join(APRINTS, '09-salas-invisivel.png') });
  await browser.close();
  console.log('prints ui ok');
} finally {
  server.kill('SIGTERM');
}

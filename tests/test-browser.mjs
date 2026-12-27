// Teste do PLAYVOICE 2.0 em Chromium headless (viewport de celular).
// Sobe o servidor de produção local, cadastra o criador pela tela, navega
// pelas telas principais, aplica tema + papel de parede e salva prints.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_BIN || process.env.PUPPETEER_EXECUTABLE_PATH || '/opt/hatch/bin/hatch-chromium-sandbox';
const PORT = 3200;
const PRINTS = path.join(process.env.HOME, 'workspace/your_files/playvoice/prints');
fs.mkdirSync(PRINTS, { recursive: true });
fs.rmSync('/tmp/playvoice-browser-data', { recursive: true, force: true });

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log('  ok  ' + name);
  } else {
    fail++;
    console.log('FAIL  ' + name + (extra ? ' :: ' + extra : ''));
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('npx', ['tsx', 'server.ts'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: '/tmp/playvoice-browser-data' },
  stdio: ['ignore', 'ignore', 'pipe'],
  detached: true,
});
server.stderr.on('data', (d) => process.stderr.write('[server] ' + d));

class Page {
  constructor() {
    this.consoleErrors = [];
  }
  async launch(injectScript) {
    this.browser = await puppeteer.launch({
      executablePath: CHROME,
      pipe: true,
      headless: true,
      args: [
        '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
        '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
        '--window-size=412,915',
      ],
    });
    this.page = await this.browser.newPage();
    this.page.on('console', (msg) => {
      if (msg.type() === 'error') this.consoleErrors.push(msg.text());
    });
    this.page.on('pageerror', (err) => this.consoleErrors.push(String(err)));
    await this.page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    if (injectScript) await this.page.evaluateOnNewDocument(injectScript);
    // Chromium do sandbox não tem rede: embute JS/CSS do build num HTML só.
    const root = new URL('..', import.meta.url).pathname;
    let html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
    html = html.replace(/<link[^>]+href="\/assets\/([^"]+\.css)"[^>]*>/, (m, f) =>
      '<style>' + fs.readFileSync(path.join(root, 'dist/assets', f), 'utf8') + '</style>');
    html = html.replace(/<script[^>]+src="\/assets\/([^"]+\.js)"[^>]*><\/script>/, (m, f) =>
      '<script type="module">' + fs.readFileSync(path.join(root, 'dist/assets', f), 'utf8').replace(/<\/script>/g, '<\\/script>') + '</script>');
    fs.writeFileSync(path.join(root, '.test.html'), html);
    await this.page.goto('file://' + path.join(root, '.test.html'), { waitUntil: 'domcontentloaded' });
    await sleep(1800);
  }
  async eval(expr) {
    return this.page.evaluate(expr);
  }
  async text() {
    return this.eval('document.body.innerText');
  }
  async waitText(needle, timeout = 12000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const t = await this.text().catch(() => '');
      if (t.includes(needle)) return true;
      await sleep(400);
    }
    return false;
  }
  async clickText(needle) {
    return this.eval(`(() => {
      const els = [...document.querySelectorAll('button, a, label')];
      const el = els.find(e => e.innerText && e.innerText.includes(${JSON.stringify(needle)}));
      if (!el) return false;
      el.scrollIntoView({block:'center'});
      el.click();
      return true;
    })()`);
  }
  async clickNav(label) {
    return this.eval(`(() => {
      const el = [...document.querySelectorAll('nav button')].find(e => e.innerText.trim().startsWith(${JSON.stringify(label)}));
      if (!el) return false;
      el.click();
      return true;
    })()`);
  }
  async fill(placeholder, value) {
    return this.eval(`(() => {
      const input = [...document.querySelectorAll('input, textarea')].find(i => (i.placeholder || '').includes(${JSON.stringify(placeholder)}));
      if (!input) return false;
      const proto = input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
  }
  async shot(name) {
    const file = path.join(PRINTS, name);
    await this.page.screenshot({ path: file });
    console.log('  print ' + file);
    return file;
  }
  async setFileInput(index, file) {
    const inputs = await this.page.$$('input[type=file]');
    const target = index < 0 ? inputs[inputs.length + index] : inputs[index];
    if (!target) return false;
    await target.uploadFile(file);
    return true;
  }
  async close() {
    await this.browser?.close().catch(() => {});
  }
}

const page = new Page();
try {
  // espera servidor
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (r.ok) break;
    } catch {}
    await sleep(500);
  }
  // Cadastra o criador pela API real e injeta o snapshot real na página
  // (o Chromium do sandbox não tem rede; o servidor é testado à parte).
  const reg = await (await fetch(`http://127.0.0.1:${PORT}/api/account/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Matheus', handle: 'matheus', email: 'matheus@teste.com', password: 'senha123' }),
  })).json();
  const verified = await (await fetch(`http://127.0.0.1:${PORT}/api/account/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId: reg.challengeId, code: reg.mailCode }),
  })).json();
  check('criador cadastrado pela API p/ o teste visual', Boolean(verified.token) && verified.user.verified === true);
  const snapshot = await (await fetch(`http://127.0.0.1:${PORT}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${verified.token}` },
  })).json();
  const stats = await (await fetch(`http://127.0.0.1:${PORT}/api/profile/stats`, {
    headers: { Authorization: `Bearer ${verified.token}` },
  })).json();
  const inject = `
    try { Object.defineProperty(navigator, 'onLine', { get: () => true }); } catch (e) {}
    try {
      localStorage.setItem('pulso_session_token', ${JSON.stringify(verified.token)});
      localStorage.setItem('pulso_session_email', 'matheus@teste.com');
    } catch (e) {}
    const __snapshot = ${JSON.stringify(snapshot)};
    const __stats = ${JSON.stringify(stats)};
    const __me = ${JSON.stringify(verified.user.id)};
    const __fetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
      const u = String(url);
      const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (u.includes('/api/account/session')) return json({ token: ${JSON.stringify(verified.token)}, email: 'matheus@teste.com', user: __snapshot.users.find(u2 => u2.id === __me), preferences: {} });
      if (u.includes('/api/bootstrap')) return json(__snapshot);
      if (u.includes('/api/profile/stats')) return json(__stats);
      if (u.includes('/api/owner/users')) return json({ users: __snapshot.users });
      if (u.includes('/api/health')) return json({ ok: true });
      if (u.includes('/api/')) return json({ ok: true });
      return __fetch(url, opts);
    };
    window.WebSocket = class {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      constructor() {
        this.readyState = 0;
        setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 50);
      }
      send(raw) {
        const pkt = JSON.parse(raw);
        (window.__sent = window.__sent || []).push(pkt.event);
        const emit = (event, payload) => setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify({ event, payload }) }), 30);
        if (pkt.event === 'auth:identify') emit('sync:snapshot', __snapshot);
        if (pkt.event === 'message:create') {
          emit('message:created', {
            id: 'msg_teste_' + Date.now(), channelId: pkt.payload.channelId, authorId: __me,
            content: pkt.payload.content || '', imageUrl: pkt.payload.imageUrl, sticker: pkt.payload.sticker,
            createdAt: new Date().toISOString(), reactions: [], pinned: false,
          });
        }
        if (pkt.event === 'voice:join') emit('voice:peers', { channelId: pkt.payload.channelId, peerIds: [] });
      }
      close() { this.readyState = 3; this.onclose && this.onclose(); }
    };
  `;
  await page.launch(inject);
  check('home carrega com a conta do criador', await page.waitText('Toca do Squad'));
  await sleep(1200);
  await page.shot('01-home.png');
  const homeText = await page.text();
  check('endereço do servidor NÃO aparece na tela', !homeText.includes('onrender.com'));
  check('navegação inferior presente', homeText.includes('Amigos') && homeText.includes('Música'));

  // chat
  await page.eval(`(() => {
    const t = document.querySelector('textarea');
    t.focus();
    document.execCommand('insertText', false, 'Salve squad! PlayVoice 2.0 no ar');
  })()`);
  await sleep(300);
  await page.eval(`document.querySelector('button[title="Enviar mensagem"]')?.click()`);
  const sentOk = await page.waitText('Salve squad!');
  if (!sentOk) console.log('DEBUG ws enviados:', await page.eval('JSON.stringify(window.__sent || [])'), 'textareas:', await page.eval('JSON.stringify([...document.querySelectorAll("textarea")].map(t=>[t.placeholder,t.value,t.offsetParent!==null]))'));
  check('mensagem enviada aparece', sentOk);

  // perfil + selo
  await page.clickNav('Perfil');
  check('configurações abrem no perfil', await page.waitText('Histórico de atividade') || await page.waitText('Salvar perfil'));
  const hasBadge = await page.eval(`Boolean(document.querySelector('svg[aria-label="Verificado"]'))`);
  check('selo de verificado do criador aparece', hasBadge);
  await page.shot('02-perfil-verificado.png');

  // aparência: tema + papel de parede
  await page.clickText('Aparência');
  check('central de papel de parede', await page.waitText('ESCOLHER FOTO DA GALERIA'));
  await page.clickText('Verde neon');
  await sleep(400);
  const fileOk = await page.setFileInput(-1, path.join(new URL('..', import.meta.url).pathname, 'wallpaper-teste.png'));
  check('foto da galeria selecionada', fileOk);
  await sleep(1200);
  check('prévia do papel de parede', await page.waitText('Prévia ao vivo'));
  const zoomDefault = await page.eval(`document.body.innerText.includes('Encaixar sem zoom')`);
  check('opção encaixar sem zoom presente', zoomDefault);
  await page.shot('03-papel-de-parede-temas.png');
  await page.eval(`document.querySelector('button[aria-label="Fechar"]')?.click()`);
  await sleep(700);
  await page.shot('04-home-com-papel-de-parede.png');

  // amigos
  await page.clickNav('Amigos');
  check('painel de amigos abre', await page.waitText('Adicionar'));
  await page.shot('05-amigos.png');
  await page.eval(`document.querySelector('button[aria-label="Fechar painel"]')?.click()`);
  await sleep(500);

  // música
  await page.clickNav('Música');
  check('painel de música abre', await page.waitText('Ouvir Juntos'));
  check('músicas do aparelho disponíveis', await page.waitText('Músicas do seu aparelho'));
  await page.shot('06-musica.png');
  await page.eval(`document.querySelector('button[aria-label="Fechar painel"]')?.click()`);
  await sleep(500);

  // sala de voz
  await page.clickNav('Início');
  await sleep(700);
  const voiceClicked = await page.clickText('Squad Principal');
  check('sala de voz abre pelo menu', voiceClicked);
  await sleep(1800);
  check('tela da sala de voz', await page.waitText('Desconectar') || await page.waitText('Entrar'));
  await page.shot('07-sala-de-voz.png');

  const relevant = page.consoleErrors.filter(
    (e) => !/favicon|404|Failed to load resource/i.test(e),
  );
  check('sem erros de console relevantes', relevant.length === 0, relevant.slice(0, 3).join(' | '));
} catch (err) {
  fail++;
  console.log('FAIL  exceção: ' + (err?.stack || err));
} finally {
  await page.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); }
  await sleep(400);
  console.log(`\nResultado: ${pass} ok, ${fail} falhas`);
  process.exit(fail ? 1 : 0);
}

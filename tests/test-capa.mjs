// Teste do PLAYVOICE 2.0 em Chromium headless (viewport de celular).
// Sobe o servidor de produção local, cadastra o criador pela tela, navega
// pelas telas principais, aplica tema + papel de parede e salva prints.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_BIN || process.env.PUPPETEER_EXECUTABLE_PATH || '/opt/hatch/bin/hatch-chromium-sandbox';
const PORT = 3201;
const PRINTS = path.join(process.env.HOME, 'workspace/your_files/playvoice/prints');
fs.mkdirSync(PRINTS, { recursive: true });
fs.rmSync('/tmp/playvoice-capa-data', { recursive: true, force: true });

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
  env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: '/tmp/playvoice-capa-data' },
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
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const api = async (path, opts={}) => {
    const r = await fetch(`http://127.0.0.1:${PORT}`+path, {method: opts.method||'GET', headers:{'Content-Type':'application/json', ...(opts.token?{Authorization:`Bearer ${opts.token}`}:{})}, body: opts.body?JSON.stringify(opts.body):undefined});
    return r.json();
  };
  const reg = await api('/api/account/register',{method:'POST',body:{name:'Matheus',handle:'theus',email:'theus@teste.com',password:'senha123'}});
  const verified = await api('/api/account/verify',{method:'POST',body:{challengeId:reg.challengeId,code:reg.mailCode}});
  const token = verified.token;
  await api('/api/owner/claim',{method:'POST',token,body:{name:'Matheus',handle:'theus'}});
  await api('/api/owner/verified',{method:'POST',token,body:{userId:verified.user.id,verified:true}});
  const snapshot = await api('/api/bootstrap',{token});
  const stats = await api('/api/profile/stats',{token});
  const inject = `
    try { Object.defineProperty(navigator, 'onLine', { get: () => true }); } catch (e) {}
    try { localStorage.setItem('pulso_session_token', ${JSON.stringify(token)}); localStorage.setItem('pulso_session_email','theus@teste.com'); } catch(e){}
    const __snapshot = ${JSON.stringify(snapshot)};
    const __stats = ${JSON.stringify(stats)};
    const __me = ${JSON.stringify(verified.user.id)};
    const __fetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
      const u = String(url);
      const json = (data) => new Response(JSON.stringify(data), {status:200,headers:{'Content-Type':'application/json'}});
      if (u.includes('/api/account/session')) return json({token:${JSON.stringify(token)},email:'theus@teste.com',user:__snapshot.users.find(u2=>u2.id===__me),preferences:{}});
      if (u.includes('/api/bootstrap')) return json(__snapshot);
      if (u.includes('/api/profile/stats')) return json(__stats);
      if (u.includes('/api/health')) return json({ok:true});
      if (u.includes('/api/')) return json({ok:true});
      return __fetch(url, opts);
    };
    window.WebSocket = class { static CONNECTING=0; static OPEN=1; static CLOSING=2; static CLOSED=3;
      constructor(){ this.readyState=0; setTimeout(()=>{this.readyState=1; this.onopen&&this.onopen();},50); }
      send(raw){ const pkt=JSON.parse(raw); const emit=(event,payload)=>setTimeout(()=>this.onmessage&&this.onmessage({data:JSON.stringify({event,payload})}),30);
        if(pkt.event==='auth:identify') emit('sync:snapshot',__snapshot); }
      close(){ this.readyState=3; this.onclose&&this.onclose(); } };
  `;
  await page.launch(inject);
  check('home carrega', await page.waitText('Amigos'));
  await page.clickNav('Perfil');
  check('editar perfil abre', await page.waitText('Salvar perfil'));
  await sleep(600);
  const txt = await page.text();
  check('sem histórico de atividade', !txt.includes('Histórico de atividade'));
  check('sem cor do avatar', !txt.includes('Cor do avatar'));
  check('sem cor da capa', !txt.includes('Cor da capa'));
  check('sem campo status', !txt.includes('🟢 Online') && !/\nStatus\n/.test(txt));
  check('sem atividade/jogo atual', !txt.includes('jogo atual'));
  check('tem foto de capa da galeria', txt.includes('Foto de capa da galeria'));
  check('tem foto de perfil da galeria', txt.includes('Foto de perfil da galeria'));
  await page.shot('16-perfil-limpo.png');
  // escolhe foto de capa (primeiro input file = capa)
  const coverInput = await page.page.$('input[aria-label="Foto de capa da galeria"]');
  const ok = Boolean(coverInput);
  if (coverInput) await coverInput.uploadFile(path.join(new URL('..', import.meta.url).pathname, 'wallpaper-teste.png'));
  check('foto de capa selecionada da galeria', ok);
  await sleep(1200);
  const txt2 = await page.text();
  check('capa aplicada com opção trocar/remover', txt2.includes('Trocar foto de capa') && txt2.includes('Remover capa'));
  await page.shot('17-perfil-com-capa.png');
  const relevant = page.consoleErrors.filter(e=>!/favicon|404|Failed to load resource/i.test(e));
  check('sem erros de console relevantes', relevant.length===0, relevant.slice(0,3).join(' | '));
} catch (err) { fail++; console.log('FAIL exceção: '+(err?.stack||err)); }
finally { await page.close(); try{process.kill(-server.pid,'SIGTERM');}catch{server.kill('SIGTERM');} await sleep(400);
  console.log(`\nResultado: ${pass} ok, ${fail} falhas`); process.exit(fail?1:0); }

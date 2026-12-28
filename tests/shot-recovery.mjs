import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const ROOT='/home/hatch/workspace/playvoice';
const PRINTS='/home/hatch/workspace/your_files/playvoice/prints';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let html=fs.readFileSync(path.join(ROOT,'dist/index.html'),'utf8');
html=html.replace(/<link[^>]+href="\/assets\/([^"]+\.css)"[^>]*>/,(m,f)=>'<style>'+fs.readFileSync(path.join(ROOT,'dist/assets',f),'utf8')+'</style>');
html=html.replace(/<script[^>]+src="\/assets\/([^"]+\.js)"[^>]*><\/script>/,(m,f)=>'<script type="module">'+fs.readFileSync(path.join(ROOT,'dist/assets',f),'utf8').replace(/<\/script>/g,'<\\/script>')+'</script>');
html=html.replace(/\/assets\/playvoice-logo-[^"']+\.png/g,'data:image/png;base64,'+fs.readFileSync(path.join(ROOT,'src/assets/images/playvoice-logo.png')).toString('base64'));
fs.writeFileSync(path.join(ROOT,'.test-recovery.html'),html);
const browser=await puppeteer.launch({executablePath:'/opt/hatch/bin/hatch-chromium-sandbox',pipe:true,headless:true,args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--window-size=412,915']});
const page=await browser.newPage();
page.on('pageerror',e=>console.log('PAGEERROR',String(e)));
await page.setViewport({width:412,height:915,deviceScaleFactor:2,isMobile:true,hasTouch:true});
await page.evaluateOnNewDocument(()=>{
  try{Object.defineProperty(navigator,'onLine',{get:()=>true});}catch(e){}
  const json=d=>new Response(JSON.stringify(d),{status:200,headers:{'Content-Type':'application/json'}});
  window.fetch=async(url)=>{
    const u=String(url);
    if(u.includes('/api/account/register'))return json({challengeId:'otp_teste',email:'ana@teste.com',purpose:'register',mailCode:'1234',expiresAt:Date.now()+300000});
    if(u.includes('/api/account/verify'))return json({token:'tok_teste',email:'ana@teste.com',preferences:{},recoveryCode:'K7QX-4MNP',user:{id:'usr_ana',name:'Ana Clara',handle:'aninha',avatarColor:'#8B5CF6',status:'online',verified:false,isOwner:false,createdAt:Date.now()}});
    if(u.includes('/api/account/recover-password'))return json({ok:true,recoveryCode:'P3WD-8KXM'});
    if(u.includes('/api/health'))return json({ok:true});
    return json({ok:true});
  };
});
await page.goto('file://'+path.join(ROOT,'.test-recovery.html'),{waitUntil:'domcontentloaded'});
await sleep(1800);
const fill=async(ph,val)=>page.evaluate((ph,val)=>{
  const i=[...document.querySelectorAll('input')].find(x=>(x.placeholder||'').includes(ph));
  if(!i)return false;
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(i,val);
  i.dispatchEvent(new Event('input',{bubbles:true}));return true;
},ph,val);
const click=async(txt)=>page.evaluate(txt=>{
  const el=[...document.querySelectorAll('button')].find(e=>e.innerText&&e.innerText.includes(txt));
  if(!el)return false; el.scrollIntoView({block:'center'}); el.click(); return true;
},txt);
console.log('nome',await fill('Seu nome','Ana Clara'));
console.log('handle',await fill('ex.: matheus','aninha'));
console.log('email',await fill('voce@exemplo.com','ana@teste.com'));
console.log('senha',await fill('Mínimo 6','senha123'));
console.log('criar',await click('Criar conta e receber código'));
await sleep(1200);
// dígitos da cartinha
await page.evaluate(()=>{
  const inputs=[...document.querySelectorAll('input[inputmode="numeric"]')];
  const set=(i,v)=>{Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(i,v);i.dispatchEvent(new Event('input',{bubbles:true}));};
  if(inputs[0])set(inputs[0],'1234');
});
await sleep(600);
console.log('confirmar',await click('Confirmar e entrar'));
await sleep(1200);
console.log('texto codigo?',(await page.evaluate(()=>document.body.innerText)).includes('Tira print'));
await page.screenshot({path:path.join(PRINTS,'18-codigo-recuperacao.png')});
// volta ao login via nova página (sem sessão salva? token não foi salvo pois pending)
await page.goto('file://'+path.join(ROOT,'.test-recovery.html'),{waitUntil:'domcontentloaded'});
await sleep(1500);
console.log('aba entrar',await click('Entrar'));
await sleep(500);
console.log('esqueci',await click('Esqueci minha senha'));
await sleep(800);
await fill('voce@exemplo.com','ana@teste.com');
await fill('XXXX-XXXX','K7QX-4MNP');
await fill('Mínimo 6','novaSenha1');
console.log('texto esqueci?',(await page.evaluate(()=>document.body.innerText)).includes('3 passos'));
await page.screenshot({path:path.join(PRINTS,'19-esqueci-minha-senha.png')});
console.log('trocar',await click('Trocar minha senha'));
await sleep(1000);
console.log('codigo novo?',(await page.evaluate(()=>document.body.innerText)).includes('P3WD-8KXM'));
await page.screenshot({path:path.join(PRINTS,'20-senha-recuperada.png')});
await browser.close();
console.log('prints ok');

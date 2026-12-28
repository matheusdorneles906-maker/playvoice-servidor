import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const ROOT='/home/hatch/workspace/playvoice';
let html=fs.readFileSync(path.join(ROOT,'dist/index.html'),'utf8');
html=html.replace(/<link[^>]+href="\/assets\/([^"]+\.css)"[^>]*>/,(m,f)=>'<style>'+fs.readFileSync(path.join(ROOT,'dist/assets',f),'utf8')+'</style>');
html=html.replace(/<script[^>]+src="\/assets\/([^"]+\.js)"[^>]*><\/script>/,(m,f)=>'<script type="module">'+fs.readFileSync(path.join(ROOT,'dist/assets',f),'utf8').replace(/<\/script>/g,'<\\/script>')+'</script>');
fs.writeFileSync(path.join(ROOT,'.test-google.html'),html);
const browser=await puppeteer.launch({executablePath:'/opt/hatch/bin/hatch-chromium-sandbox',pipe:true,headless:true,args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--window-size=412,915']});
const page=await browser.newPage();
page.on('pageerror',e=>console.log('PAGEERROR',String(e).slice(0,200)));
await page.setViewport({width:412,height:915,deviceScaleFactor:2,isMobile:true,hasTouch:true});
await page.evaluateOnNewDocument(()=>{
  try{Object.defineProperty(navigator,'onLine',{get:()=>true});}catch(e){}
  const f=window.fetch.bind(window);
  window.fetch=async(url,opts)=>String(url).includes('/api/')
    ? new Response(JSON.stringify({ok:true,configured:false}),{status:200,headers:{'Content-Type':'application/json'}})
    : f(url,opts);
});
await page.goto('file://'+path.join(ROOT,'.test-google.html'),{waitUntil:'domcontentloaded'});
await page.waitForFunction(()=>document.body.innerText.includes('Entrar com o Google'),{timeout:20000});
await new Promise(r=>setTimeout(r,800));
await page.evaluate(()=>{const el=[...document.querySelectorAll('button')].find(e=>e.innerText.includes('Entrar com o Google'));el?.scrollIntoView({block:'center'});});
await new Promise(r=>setTimeout(r,400));
await page.screenshot({path:'/home/hatch/workspace/your_files/playvoice/prints/29-entrar-com-google.png'});
console.log('print ok');
await browser.close();

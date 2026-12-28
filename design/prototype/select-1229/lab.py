from playwright.sync_api import sync_playwright
import tempfile, base64, re, json, psutil, os, shutil
from pathlib import Path
from urllib.parse import urlparse
D=Path(__file__).resolve().parent
out=D/'shots'
out.mkdir(exist_ok=True)
profile=tempfile.mkdtemp(prefix="select-",dir=D.parents[2]/'node_modules')
pw=sync_playwright().start()
ctx=pw.chromium.launch_persistent_context(profile,headless=True,executable_path='/usr/bin/chromium',device_scale_factor=2,locale='zh-CN',viewport={'width':1280,'height':800},args=['--disable-background-networking','--no-first-run','--disable-sync'])
p=ctx.pages[0]
p.set_default_timeout(15000)
def log(*args):
 print(*args,flush=True)
 with (D/'run.log').open('a') as f: print(*args,file=f)
log('browser',p.evaluate('navigator.userAgent'),[(ch.pid,ch.name()) for ch in psutil.Process().children(recursive=True) if profile in ' '.join(ch.cmdline())],profile)
p.on('console',lambda m:log(m.type,m.text[:350]) if m.type not in ['debug'] else None)
p.on('pageerror',lambda e:log('PAGE_ERROR',str(e)))
images=[base64.b64decode(p.evaluate((D/'art.js').read_text(),i)) for i in range(1,25)]
origin='http://127.0.0.1:14629'
def route(r):
 u=r.request.url
 if not u.startswith(origin+'/'):
  log('BLOCK',urlparse(u).hostname)
  return r.abort()
 if '/__thumb/' in u:
  n=re.search(r'p(\d+)-',u)
  if not n: log('no art',u)
  return r.fulfill(content_type='image/png',body=images[int(n[1])-1 if n else 0])
 r.continue_()
ctx.route(re.compile('^(?!http://127[.]0[.]0[.]1:14629/)|^http://127[.]0[.]0[.]1:14629/__thumb/'),route)
L=p.locator
def settle():
 p.evaluate("""async()=>{await document.fonts.ready; for(let n=0;n<10;n++)await new Promise(requestAnimationFrame)}""")
def away(): p.mouse.move(2,2);settle()
def go(q='',w=1280,h=800):
 p.set_viewport_size(dict(width=w,height=h))
 p.mouse.move(2,2)
 p.goto(origin+'/design/prototype/select-1229/?variant=now&bar=0&'+q)
 L('.card').first.wait_for()
 settle()
def state():
 print(p.locator('body').inner_text()[:500])
 print(p.evaluate("""[...document.querySelectorAll('[data-wall-item]')].slice(0,7).map(e=>[e.dataset.wallItem,e.getAttribute('aria-selected'),...['x','y','width','height'].map(k=>Math.round(e.getBoundingClientRect()[k]))])"""))
def shot(name,clip=None):
 settle()
 p.screenshot(path=out/(name+'.png'),clip=clip,scale='device',animations='disabled')
 log(name,p.viewport_size,p.evaluate("""[...document.querySelectorAll('[aria-selected=true][data-wall-item]')].map(e=>e.dataset.wallItem)"""),p.evaluate("""[...document.querySelectorAll('*')].filter(e=>e.scrollTop).map(e=>[e.className,e.scrollTop])"""))
def stop():
 ctx.close()
 pw.stop()
 shutil.rmtree(profile)
 log('closed',not os.path.exists(profile))
def sub():
 p.get_by_role('button',name='订阅',exact=True).click()
 L('.pw-card').first.wait_for()
 away()
def tray():
 L('.card-count').first.click()
 L('.wall-tray').first.wait_for()
 away()
def check(i):
 L('[data-wall-item]:visible').nth(i).hover()
 L('.card-check:visible').nth(i).click()
 away()
def brief():
 print(L('[data-wall-item]:visible').evaluate_all("els=>els.slice(0,6).map(e=>[e.dataset.wallItem,e.getAttribute('aria-selected'),e.getBoundingClientRect().x,e.getBoundingClientRect().y])"))
 print(L('body').inner_text()[-180:]);print(L('button:visible').evaluate_all("a=>a.slice(-10).map(e=>e.ariaLabel||e.innerText)"))
def keys(s): p.keyboard.press(s);settle()
def calls():log('IPC',p.evaluate('window.calls'))
if __name__=='__main__' and not __import__('sys').flags.interactive:
 try: exec((D/'flows.py').read_text())
 finally: stop()

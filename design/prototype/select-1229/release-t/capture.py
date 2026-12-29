"""Run on Linux with the shipped Vite app. Read README.md before reproducing."""
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import build_opener, ProxyHandler
import base64, ctypes, hashlib, json, os, re, shutil, sys, tempfile
import psutil
from playwright.sync_api import sync_playwright

D = Path(__file__).resolve().parent
OUT = Path(sys.argv[1]).resolve()
OUT.mkdir(exist_ok=True, parents=True)
port = int(sys.argv[2]) if len(sys.argv)>2 else 14630
host = f'http://127.0.0.1:{port}'
entry = '/design/prototype/main-window-material/'
phase = 'setup'
def event(kind, **data):
    with (OUT/'run.jsonl').open('a') as f:
        print(json.dumps(dict(phase=phase, kind=kind, **data),ensure_ascii=False),file=f)
    if kind not in ['metrics','console','navigation','image']:
        print(kind,str(data)[:380],flush=True)

# Use the exact same artwork, IPC and Vite event module as the running checkout.
backend = build_opener(ProxyHandler({})).open(host+entry+'backend.ts').read().decode()
events = re.search(r'import \{ emit \} from "([^"]+)"',backend)[1]
extra = (D/'extra.js').read_text().replace('__VITE_EVENTS__',events)
fixture = (D.parent/'fixture.js').read_text()
fixture = fixture.replace('../main-window-material/backend',entry+'backend.ts')
fixture = fixture.replace("await import('../main-window-material/main.tsx')",extra+"\nawait import('"+entry+"main.tsx?release-app')")
assert 'window.commandLog' in fixture
# Reap browser descendants in this process, including the Linux zygote.
assert ctypes.CDLL(None).prctl(36,1,0,0,0)==0
tmp=Path(tempfile.mkdtemp(prefix='release-t-'))
profile=tmp/'chromium'
env={k:v for k,v in os.environ.items() if k in ['PATH','LANG','LC_ALL','TZ','LD_LIBRARY_PATH']}
env.update(HOME=str(tmp),XDG_CACHE_HOME=str(tmp/'cache'),XDG_CONFIG_HOME=str(tmp/'config'),TMPDIR=str(tmp))
owner=psutil.Process()
pw=sync_playwright().start()
ctx=pw.chromium.launch_persistent_context(str(profile),executable_path='/usr/bin/chromium',
    headless=True,env=env,locale='zh-CN',timezone_id='UTC',device_scale_factor=2,
    viewport={'width':1280,'height':800},service_workers='block',
    args=['--disable-background-networking','--no-first-run','--disable-sync','--disable-breakpad',
          '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
p=ctx.pages[0]
p.set_default_timeout(10000)
p.set_default_navigation_timeout(60000)
L=p.locator
owned = [ch for ch in owner.children(recursive=True) if ch.name()=='chromium']
main = [ch for ch in owned if '--user-data-dir='+str(profile) in ch.cmdline() and not any(a.startswith('--type=') for a in ch.cmdline())]
assert len(main)==1
event('start',driver=owner.pid,browser=main[0].pid,chromium=ctx.browser.version,
      children=[ch.pid for ch in owned],profile=str(profile),port=port)
def stop():
    tracked=owner.children(recursive=True)
    try:
        ctx.close()
    finally:
        pw.stop()
        # All remaining children, if any, are orphaned descendants of this browser.
        for child in owner.children():
            child.wait(timeout=10)
        left=[ch.pid for ch in tracked if ch.is_running()]
        if not left:
            shutil.rmtree(tmp)
        event('stop',remaining=left,profileExists=profile.exists(),tempExists=tmp.exists(),
              tracked=[ch.pid for ch in tracked])

def scrub(s):
    return re.sub(r"(?i)token=[^\s'\"&]*","token=[redacted]",s)
def console(m):
    if m.type not in ('debug','info') or 'no reply' in m.text:
        event('console',level=m.type,text=scrub(m.text)[:420])
        if m.type in ('warning','error'): print(m.type,scrub(m.text)[:170],flush=True)
p.on('console',console)
p.on('pageerror',lambda err:event('pageerror',error=scrub(str(err))[:450]))
p.on('response',lambda r:event('http',status=r.status,path=urlsplit(r.url).path) if r.status>=400 else None)
images=[base64.b64decode(p.evaluate((D.parent/'art.js').read_text(),i)) for i in range(1,25)]
event('image',sha256=[hashlib.sha256(b).hexdigest() for b in images])
def route(r):
    u=r.request.url
    if not u.startswith(host+'/'):
        event('blocked',host=urlsplit(u).hostname)
        return r.abort()
    if u.startswith(host+'/__thumb/'):
        i=re.search(r'p(\d+)-',u)
        if not i or not 1<=int(i[1])<=len(images):
            event('noArt',path=urlsplit(u).path)
            return r.abort()
        return r.fulfill(content_type='image/png',body=images[int(i[1])-1])
    if urlsplit(u).path==entry+'main.tsx' and not urlsplit(u).query.startswith('release-app'):
        return r.fulfill(content_type='application/javascript',body=fixture)
    return r.continue_()
local=re.escape(host+'/')
ctx.route(re.compile('^(?!'+local+')|^'+local+r'(?:__thumb/|design/prototype/main-window-material/main\.tsx(?:\?t=\d+)?$)'),route)
def settle(frames=14):
    p.evaluate('async n=>{await document.fonts.ready;for(let i=0;i<n;i++)await new Promise(requestAnimationFrame)}',frames)
def away():
    p.mouse.move(2,2)
    settle()
def choose(stage):
    global phase
    assert stage in ('before','after')
    phase=stage
    (OUT/stage).mkdir(exist_ok=True)
def go(q='',w=1280,h=800):
    p.set_viewport_size(dict(width=w,height=h))
    p.mouse.move(2,2)
    p.goto(host+entry+'?variant=now&bar=0&'+q,wait_until='domcontentloaded')
    L('.card:visible').first.wait_for(timeout=60000)
    assert p.evaluate("Array.isArray(window.commandLog) && Array.isArray(window.calls)"), 'fixture missing'
    settle(20)
    assert p.evaluate('document.documentElement.dataset.variant')=='now'
    event('navigation',size=[w,h],query=q)
def btn(label):
    p.get_by_role('button',name=label,exact=True).click()
    away()
def sub():
    btn('订阅')
    L('.pw-card:visible').first.wait_for()
    away()
def tray():
    L('.card-count:visible').first.click()
    L('.wall-tray:visible').first.wait_for()
    away()
def check(idx):
    items.nth(idx).hover()
    checks.nth(idx).click()
    away()
def keys(key):
    p.keyboard.press(key)
    settle()
def scroll(y=0,sub=False):
    L('.pw-wall:visible' if sub else '.wall:visible').first.evaluate('(e,y)=>e.scrollTop=y',y)
    settle()
def brief():
    print(items.evaluate_all("a=>a.slice(0,6).map(e=>[e.dataset.wallItem,e.ariaSelected,...['x','y','width','height'].map(k=>Math.round(e.getBoundingClientRect()[k]))])"))
    print(L('body').inner_text()[-190:])
    print(L('button:visible').evaluate_all("a=>a.map(e=>e.ariaLabel||e.innerText).filter(Boolean).slice(-13)"))
def selected():
    return L('[data-wall-item][aria-selected=true]:visible').evaluate_all('a=>a.map(e=>e.dataset.wallItem)')
def note(step):
    d=p.evaluate("""()=>({focus:document.activeElement?.dataset.wallItem||document.activeElement?.ariaLabel,
        focusVisible:document.activeElement?.matches(':focus-visible'),
        scope:window.lastScope,commands:[...new Set(commandLog)],actions:calls})""")
    event('action',step=step,selected=selected(),**d)
    print('actions',d['actions'][-3:])
    return d
def shot(name,clip=None):
    settle()
    target=OUT/phase/(name+'.png')
    assert not target.exists(), target
    data=p.evaluate((D/'metrics.js').read_text())
    assert data['dpr']==2
    assert data['variant']=='now'
    assert data['marks'] or name in ('empty','loading')
    for m in data['marks']:
        assert m['icon']==('check' if phase=='before' or m['checked']=='true' else 'circle'),m
    raw=p.screenshot(path=target,clip=clip,scale='device',animations='disabled',timeout=30000)
    px=[int.from_bytes(raw[n:n+4],'big') for n in (16,20)]
    event('metrics',file=name,clip=clip,png=px,sha256=hashlib.sha256(raw).hexdigest(),**data)
    print(name,px,selected()[:6],data['scroll'],data['focus'],flush=True)
items=L('[data-wall-item]:visible')
checks=L('.card-check:visible')
def suite(stage):
    exec((D/'flows.py').read_text(),globals())
    choose(stage)
    run()
if __name__=='__main__' and not sys.flags.interactive:
    try:
        suite(sys.argv[3])
    finally:
        stop()

p.set_default_timeout(15000)
def box(x,y,w,h):return dict(x=x,y=y,width=w,height=h)
items=L('[data-wall-item]')
def info():
 log('focus',p.evaluate("letFocus=>[document.activeElement.outerHTML.slice(0,160),document.activeElement.matches(':focus-visible')]"))
 log('selected',L('[data-wall-item][aria-selected=true]').evaluate_all('a=>a.map(e=>e.dataset.wallItem)'))
def buttons():print(L('button:visible').evaluate_all("a=>a.map(e=>e.getAttribute('aria-label')||e.innerText).filter(Boolean).slice(-26)"))
def early():
 away();shot('rest',box(316,68,484,246))
 items.nth(1).hover();shot('hover',box(316,68,484,246))
 check(0);shot('first',box(316,68,484,246));info()
 keys('Tab');info()

def pair():
 check(0);check(2)
def pin():
 p.get_by_role('button',name=re.compile('^钉住 2 张')).click();away();calls()
def result():
 info();print(L('body').inner_text()[-180:]);buttons()

def inspectmarks():
 log('marks',L('.card-check:visible').evaluate_all("""els=>els.slice(0,4).map(e=>{let s=getComputedStyle(e),r=e.getBoundingClientRect(),b=e.parentElement.parentElement.getBoundingClientRect();return [e.dataset.wallControl,e.ariaChecked,r.width,r.height,b.right-r.right,r.top-b.top,s.backgroundColor,s.color,e.innerHTML.slice(0,40)]})"""))
def study(code):
 go('theme=dark');sub();settle()
 if code=='M': shot('cover',box(56,62,494,316))
 tray();pair();L('.pw-wall:visible').first.evaluate('e=>e.scrollTop=14');settle();inspectmarks();brief()
 shot(code+'-feed');shot(code+'-detail',box(64,58,988,263))
def gray(code):
 cd=p.context.new_cdp_session(p)
 cd.send('Emulation.setEmulatedVisionDeficiency',{'type':'achromatopsia'})
 shot(code+'-gray',box(64,58,988,96))
 cd.send('Emulation.setEmulatedVisionDeficiency',{'type':'none'});cd.detach()

def btn(label):p.get_by_role('button',name=label,exact=True).click();away()
def collect():
 btn('收进图库');calls();print(L('body').inner_text()[-250:])
def kbcollect():
 b=p.get_by_role('button',name='收进图库',exact=True)
 b.focus();keys('Enter');calls();brief()
def events():
 go('theme=dark');sub();tray();pair()
 p.evaluate("""()=>{window.trace=[];for(const k of ['pointerdown','pointerup','click','focusin','keydown'])document.addEventListener(k,e=>trace.push([k,e.target.closest('button')?.ariaLabel,!!e.target.closest('.pw-dock'),document.querySelectorAll('.pw-card.is-tray-page').length]),true)}""")
 btn('收进图库');log('pointer',p.evaluate('trace'),L('.pw-card.is-tray-page').count());calls()
 tray();check(2);info();p.evaluate('trace=[]')
 kbcollect();log('keyboard',p.evaluate('trace'),L('.pw-card.is-tray-page').count());calls()
def menu():
 L('.pw-card.is-tray-page').nth(2).click(button='right');settle();log('menu',L('body').inner_text()[-250:])
def mc():
 p.get_by_role('menuitem',name='收进图库',exact=True).click()
 settle();settle();calls();log('after menu',L('body').inner_text()[-240:])
def save():
 d=L('[role=dialog]')
 if d.get_by_text('选择图库…').count():
  d.get_by_text('选择图库…').click();settle()
  p.get_by_text('工作参考',exact=True).filter(visible=True).first.click(timeout=2000);settle()
 d.get_by_role('button',name='收进图库',exact=True).click();settle();settle();calls();log('save',L('body').inner_text()[-240:])
def top():
 L('.wall:visible').first.evaluate('e=>e.scrollTop=0');settle()
def desktop(code):
 go();top();check(0);keys('Tab');top();info();shot(code+'-tab',box(316,68,484,90))
 check(2);top();inspectmarks();shot(code+'-wall');pin()
def local(code):
 desktop(code)
 go('set&theme=dark',640,480);tray();pair();L('.wall:visible').first.evaluate('e=>e.scrollTop=498');settle();brief();inspectmarks();shot(code+'-small');pin()
def series(code):
 study(code);gray(code);menu();mc()
 if code=='M':shot('destination',box(348,104,584,592))
 save()
 assert p.evaluate("calls.find(c=>c.id==='701').selection.pages")==[0,2]
 local(code)
 assert p.evaluate("calls.filter(c=>c.name==='pin_reference').map(c=>c.args.imageId)")==['p1-900x900','p3-900x900']
 log('completed',code)
def extra():
 go('hold&empty',640,480);btn('订阅')
 L('.pw-dock').first.wait_for();settle();log('pending',p.evaluate('typeof release'),L('body').inner_text()[-130:]);shot('pending')
 p.evaluate('release()');settle()
 go('',900,580);sub();tray();pair();check(2);info();check(2);info()
 p.evaluate('window.failNext=true')
 menu();mc();save();shot('failure');brief()
def recovery():
 menu();mc()
 if L('[role=dialog]').count():save()
 settle();calls();shot('recovered',box(68,64,804,281))
 go('empty',640,480);btn('订阅');p.get_by_text('关注的画师还没有新作',exact=False).first.wait_for(timeout=5000);shot('empty')
def modifiers():
 go('set',1100,620)
 items.nth(0).click();items.nth(1).click(modifiers=['Control']);info();keys('p');calls()
 btn('取消选择');info()
 tray();items.nth(0).click();items.nth(2).click(modifiers=['Shift']);info()
 items.nth(1).click(modifiers=['Control']);info();keys('p');calls()
 keys('Control+a');info();keys('Escape');info()
def focuscase():
 go('set',1100,620);tray();pair()
 items.nth(1).click(modifiers=['Control']);items.nth(1).click(modifiers=['Control'])
 info();away();shot('key-target',box(320,64,756,247));keys('p');calls()
 assert p.evaluate("calls.filter(c=>c.name==='pin_reference').map(c=>c.args.imageId)")==['p2-900x900']
def plates():
 for page,w,h in [('blind',1060,864),('overview',1260,906)]:
  p.set_viewport_size(dict(width=w,height=h))
  p.goto(origin+'/design/prototype/select-1229/'+page+'.html')
  p.evaluate("Promise.all([...document.images].map(i=>i.decode()))")
  settle()
  log(page,p.evaluate("[document.documentElement.scrollWidth,document.documentElement.scrollHeight]"))
  p.screenshot(path=out/(page+'.png'),scale='device',full_page=True)
# One source per replay. No edits to the checkout by this script.
import sys
code=sys.argv[1] if len(sys.argv)>1 else 'T'
assert code in ['M','Q','T','plates']
if code=='plates':
 plates()
else:
 assert (D.parents[2]/'src/ui/CardMarks.tsx').read_bytes()==(D/code/'CardMarks.tsx').read_bytes(), 'Choose matching source first'
 if code=='M':
  go();top();early();shot('focus',box(316,68,484,246));keys('Space');info();keys('Space');info()
  events()
 series(code)
 if code=='T':
  modifiers();focuscase();extra();recovery()

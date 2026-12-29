"""Deterministic serial inputs for the Cloud run. No app code is replaced."""
import re

def clip(x,y,w,h):
    return dict(x=x,y=y,width=w,height=h)

def early():
    go();scroll()
    crop=clip(316,68,478,246)
    away();shot('rest',crop)
    items.nth(1).hover();shot('hover',crop)
    checks.nth(1).hover();shot('hover-mark',crop)
    check(0);scroll();shot('first',crop)
    keys('Tab');scroll();shot('keyboard',crop)
    d=note('real Tab onto second card')
    assert d['focus']=='p2-900x900' and d['focusVisible']
    keys('Space');note('Space on 2')
    keys('Space');note('second Space on 2')
    assert selected()==['p2-900x900']

def pair():
    check(0);check(2)

def pin():
    p.get_by_role('button',name=re.compile('^钉住 2 张')).click()
    away()
    pins=[c['args']['imageId'] for c in note('Dock pin')['actions'] if c.get('name')=='pin_reference']
    assert pins==['p1-900x900','p3-900x900'],pins

def localwall(kind,w,theme):
    go(('set&' if kind=='set' else '')+('theme=dark' if theme=='dark' else ''),w,800 if w==1280 else 480)
    if kind=='set':tray()
    pair();scroll(498 if w==640 and kind=='set' else 0)
    assert selected()==['p1-900x900','p3-900x900'],selected()
    shot(f'{kind}-{w}-{theme}')
    if w==640 and kind=='set':
        scroll(560)
        shot('set-rows-640-'+theme)
    pin()

def feed(w,theme):
    go('theme=dark' if theme=='dark' else '',w,800 if w==1280 else 480)
    sub();tray();pair();scroll(14,True)
    assert selected()==['following:701','following:701:p2']
    shot(f'feed-{w}-{theme}')
    if w==1280 and theme=='dark':
        shot('pages',clip(64,58,988,263))
    note('feed 1+3')

def menu_collect():
    L('.pw-card.is-tray-page:visible').nth(2).click(button='right')
    p.get_by_role('menuitem',name='收进图库',exact=True).click()
    settle(28)

def save_dialog():
    d=L('[role=dialog]:visible')
    if d.get_by_text('选择图库…').count():
        d.get_by_text('选择图库…').click()
        settle()
        p.get_by_text('工作参考',exact=True).filter(visible=True).first.click()
        settle()
    d.get_by_role('button',name='收进图库',exact=True).click()
    settle(28)

def collect_calls():
    return p.evaluate("window.calls.filter(c=>c.id==='701')")

def failures():
    # Continues from feed(1280,'dark'), with p2 already in the library.
    check(2);note('remove page 3')
    assert selected()==['following:701']
    check(2);note('restore page 3')
    assert selected()==['following:701','following:701:p2']
    menu_collect()
    L('[role=dialog]:visible').wait_for()
    keys('Escape');note('dismiss destination')
    assert collect_calls()==[]
    p.evaluate('window.failNext=true')
    menu_collect();save_dialog()
    note('mock failed on both pages')
    assert collect_calls()[0]['failed'] and collect_calls()[0]['selection']['pages']==[0,2]
    event('feedback',stage='failed',text=L('body').inner_text()[-160:])
    menu_collect()
    if L('[role=dialog]:visible').count():save_dialog()
    note('repeat same action from page context menu')
    receipts=collect_calls()
    assert len(receipts)==2 and receipts[1]['fresh']==[0,2]
    assert receipts[0]['destination']==receipts[1]['destination']==dict(libraryId='L1',folderId=None)
    assert receipts[0]['selection']==receipts[1]['selection']
    event('feedback',stage='again',text=L('body').inner_text()[-160:])

def dock():
    go('theme=dark');sub();tray();pair()
    p.evaluate("""()=>{
      window.trace=[];
      for(const k of ['pointerdown','pointerup','click','focusin','keydown']){
        document.addEventListener(k,e=>trace.push([k,e.target.closest('button')?.ariaLabel,
          !!e.target.closest('.pw-dock'),document.querySelectorAll('.pw-card.is-tray-page').length]),true)
      }
    }""")
    btn('收进图库')
    event('dock',trace=p.evaluate('trace'),tray=L('.pw-card.is-tray-page').count(),
          dialogs=L('[role=dialog]:visible').count(),sent=collect_calls())
    note('pointer on subscription Dock')

def shortcuts():
    go('set');tray();items.nth(0).click()
    items.nth(2).click(modifiers=['Shift']);away()
    note('Shift click through page 3')
    assert selected()==['p1-900x900','p2-900x900','p3-900x900']
    items.nth(1).click(modifiers=['Control']);away()
    d=note('Ctrl click removes 2 and holds focus there')
    assert selected()==['p1-900x900','p3-900x900']
    assert d['focus']=='p2-900x900'
    keys('p')
    d=note('P after Ctrl click')
    assert [c['args']['imageId'] for c in d['actions'] if c.get('name')=='pin_reference']==['p2-900x900']
    keys('Control+a');note('select tray')
    keys('Escape');note('clear tray')

def other_entries():
    go('set');scroll()
    items.first.hover()
    shot('set-cover',clip(316,68,480,247))
    check(0)
    note('selected local stack cover')
    check(0);note('deselected local stack cover')
    go('theme=dark');sub()
    items.first.hover()
    shot('work-cover',clip(56,62,498,296))
    pair();scroll(0,True)
    shot('works',clip(56,62,994,290))
    note('work selection, separate from pages')
    go()
    p.get_by_role('button',name=re.compile('^回收站（')).click()
    away()
    assert p.evaluate('lastScope.kind')=='trash'
    pair();scroll()
    shot('trash',clip(316,68,948,248))
    note('trash, no data operation')
    go('theme=dark');scroll()
    btn('截图')
    tiles=L('.capture-tile:visible')
    tiles.first.wait_for()
    tiles.first.hover()
    tiles.first.locator('.card-check').click();away()

def capture_undo():
    tiles=L('.capture-tile:visible')
    def ids():
        return tiles.evaluate_all('a=>a.map(e=>e.dataset.id)')
    original=ids()
    tiles.nth(2).locator('.card-check').click();away()
    shot('captures',clip(54,8,254,784))
    assert L('.capture-tile .card-check[aria-checked=true]').count()==2
    p.get_by_role('button',name='删除，Delete',exact=True).click()
    undo=p.get_by_role('button',name='撤销',exact=True)
    undo.wait_for()
    settle()
    gone=ids()
    undo.click();away()
    L('.capture-tile[data-id="p1-900x900"]').wait_for()
    event('undo',original=original,remaining=gone,restored=ids(),actions=p.evaluate("calls.filter(c=>c.name?.includes('captures'))"))
    assert gone==['p2-900x900','p4-900x900'] and ids()==original

def english():
    go('lang=en&theme=dark')
    check(0);keys('Tab');scroll()
    event('locale',roleLabel=checks.nth(1).get_attribute('aria-label'),ui=L('body').inner_text()[:110])
    shot('english-keyboard',clip(56,8,746,306))

def verify_existing(name,clip=None):
    # Compare the resumed baseline against each already reviewed PNG, without replacing it.
    settle()
    existing=OUT/'before'/(name+'.png')
    assert phase=='before' and existing.is_file()
    data=p.evaluate((D/'metrics.js').read_text())
    assert all(g['icon']=='check' for g in data['marks'])
    raw=p.screenshot(clip=clip,scale='device',animations='disabled',timeout=30000)
    same=raw==existing.read_bytes()
    if not same:
        extra=OUT/'repeat'
        extra.mkdir(exist_ok=True)
        with (extra/existing.name).open('xb') as f:
            f.write(raw)
    event('baselineReplay',file=name,same=same,sha256=hashlib.sha256(raw).hexdigest(),
          selected=data['selected'],focus=data['focus'],scroll=data['scroll'],theme=data['theme'])

def primary():
    early()
    for kind in ('library','set'):
        for w in (1280,640):
            for theme in ('light','dark'):
                localwall(kind,w,theme)
    for w in (640,1280):
        for theme in ('light','dark'):
            feed(w,theme)
    failures()

def resume_baseline():
    global shot
    original=shot
    try:
        shot=verify_existing
        primary()
    finally:
        shot=original

def retry_marks():
    go('theme=dark');sub();tray();pair();scroll(14,True)
    p.evaluate('window.failNext=true')
    menu_collect()
    if L('[role=dialog]:visible').count():save_dialog()
    away()
    def observe(stage):
        scroll(14,True)
        event('collectView',stage=stage,receipts=collect_calls(),
              badges=L('.pw-card.is-tray-page').evaluate_all("""els=>els.map(e=>[e.dataset.wallItem,
              e.getAttribute('aria-selected'),!!e.querySelector('.kubai-icon-library')])"""),
              shown=L('.k-toast:visible').all_inner_texts())
    observe('failed')
    shot('failed-pages',clip(64,58,988,263))
    menu_collect()
    if L('[role=dialog]:visible').count():save_dialog()
    away()
    observe('recovered')
    shot('retried-pages',clip(64,58,988,263))
    assert [r['fresh'] for r in collect_calls()]==[[],[0,2]]

def run():
    other_entries()
    capture_undo()
    english()
    dock()
    shortcuts()
    primary()
    retry_marks()
    p.goto('about:blank')
    event('finished',stage=phase)

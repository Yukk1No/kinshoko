"""Read-only comparison of the two raw browser screenshots, without saving or editing images."""
from pathlib import Path
from collections import Counter
import hashlib,json,sys
import numpy as np
from PIL import Image
root=Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parent
rows=[json.loads(l) for l in (root/'run.jsonl').read_text().splitlines()]
metadata={(r['phase'],r['file']):r for r in rows if r['kind']=='metrics'}
pairs=sorted(f.stem for f in (root/'before').glob('*.png'))
assert len(pairs)==28 and pairs==sorted(f.stem for f in (root/'after').glob('*.png'))
painted=Counter()
totals=Counter()

def pixels(data):
    file=root/data['phase']/(data['file']+'.png')
    assert hashlib.sha256(file.read_bytes()).hexdigest()==data['sha256']
    pic=Image.open(file)
    assert list(pic.size)==data['png']
    return np.asarray(pic.convert('RGB'))

print("scene\twidth_px\theight_px\tall_changed_px\toutside_unchecked_glyphs_px\ton_selected_buttons_px\tgeometry_or_style_delta")
for k in pairs:
    a,b=(metadata[p,k] for p in ('before','after'))
    for field in ('variant','theme','lang','dpr','window','clip','png','selected','scroll','focus','hover','photos'):
        assert a[field]==b[field],(k,field,a[field],b[field])
    assert all(width>0 for _,width in a['photos'])
    assert a['dpr']==2 and a['variant']=='now'
    assert len(a['marks'])==len(b['marks'])
    diff=np.any(pixels(a)!=pixels(b),axis=2)
    area=np.zeros_like(diff); chosen=np.zeros_like(diff)
    offset=a['clip'] or {'x':0,'y':0}
    def cover(dest,bounds,margin):
        x,y,w,h=bounds
        x=round((x-offset['x'])*2);y=round((y-offset['y'])*2)
        dest[max(0,y-margin):max(0,y+round(h*2)+margin),max(0,x-margin):max(0,x+round(w*2)+margin)]=True
    mismatches=set()
    for old,new in zip(a['marks'],b['marks']):
        assert old['icon']=='check'
        assert new['icon']==('check' if new['checked']=='true' else 'circle')
        mismatches.update(f for f in old if f!='icon' and old[f]!=new.get(f))
        assert new['tab']==-1 and new['hidden']=='true' and new['role']=='checkbox'
        assert new['insets']==[8,8]
        assert new['bounds'][2:]==[22,22] and new['glyph'][2:]==[12,12] and new['stroke']=='2'
        if new['checked']=='true':cover(chosen,new['bounds'],0)
        elif new['opacity']!='0':cover(area,new['glyph'],0)
        painted[(new['checked'],new['opacity'],new['pointer'],new['hit'])]+=1
    outside=int((diff & ~area).sum())
    if outside:
        y,x=np.where(diff & ~area)
        # Report any outlying pixels, including occlusions and transient scrollbars.
        # Split at the rightmost 16 CSS pixels for these 2x PNGs.
        for where,mask in [('content',x<diff.shape[1]-32),('right edge',x>=diff.shape[1]-32)]:
            if mask.any():
                print(k,where,int(mask.sum()),'xy bounds inclusive',
                      int(x[mask].min()),int(y[mask].min()),int(x[mask].max()),int(y[mask].max()),file=sys.stderr)
    selected=int((diff & chosen).sum())
    totals.update(pairs=1,changed=int(diff.sum()),outside=outside,checked=selected,delta=len(mismatches))
    print(k,*a['png'],int(diff.sum()),outside,selected,','.join(sorted(mismatches)) or '-',sep='\t')
def detail(*args):
    print(*args,file=sys.stderr)
detail('summary',dict(totals))
detail('all viewport mark observations including hidden and repeated',dict(painted))
detail('baseline repeat',Counter(r['same'] for r in rows if r['kind']=='baselineReplay'))
detail('console',Counter((r['phase'],r.get('level')) for r in rows if r['kind']=='console'))
detail('page / http / blocked / missing art',Counter(r['kind'] for r in rows if r['kind'] in ['pageerror','http','blocked','noArt']))
detail('missing IPC',sum('no reply for' in r.get('text','') for r in rows))
assert not totals['checked'] and not totals['delta']

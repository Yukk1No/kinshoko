"""Read-only comparison of browser captures and unscaled excerpts."""
from pathlib import Path
from PIL import Image, ImageChops
import json, base64, re

root=Path(__file__).resolve().parent
def rgb(p):
    im=Image.open(p)
    assert im.format=='PNG'
    return im.convert('RGB')
for p in sorted((root/'trial').rglob('*.png')):
    other=root/'base'/p.relative_to(root/'trial')
    a,b=rgb(other),rgb(p)
    step=next(s for s in json.loads((p.parent/'steps.json').read_text()) if isinstance(s,dict) and s['label']==p.stem)
    assert a.size==b.size==tuple(2*x for x in step['size'])
    bounds=ImageChops.difference(a,b).getbbox()
    assert bounds and bounds[1]>=116
    print(p.stem,a.size,bounds)
html=(root/'blind.html').read_text()
assert 'trial/' not in html and 'base/' not in html
for line in (root/'mapping.md').read_text().splitlines()[2:]:
    _,num,name,rect=line.split()
    w,h,x,y=map(int,re.split('[x+]',rect))
    p=root/'blind'/(num+'.png')
    assert base64.b64encode(p.read_bytes()).decode() in html
    assert ImageChops.difference(rgb(root/name).crop((x,y,x+w,y+h)),rgb(p)).getbbox() is None
print('14 excerpts verified')

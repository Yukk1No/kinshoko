from pathlib import Path
import base64, subprocess, difflib
root=Path(__file__).resolve().parent
blind=root/'blind'
blind.mkdir(exist_ok=True)
pairs=[
 ('mixed','四个条件','760x498+0+0',True),
 ('desktop','桌面','1330x338+628+0',False),
 ('exactOpen','桌面切换后','1330x338+628+0',True),
 ('excludedOpen','排除后','1330x354+628+0',False),
 ('pair','两项','540x228+54+0',False),
 ('night','英文夜间','850x548+52+0',True),
 ('dark','中文夜间','842x338+58+0',False)]
overview=['# 展开查找条件','左侧是现行界面，右侧是隔离原型。点局部查看完整窗口。','']
plain=['# 读图','请逐组看图，记下你认为会找到哪些图，以及再操作一次会发生什么。无法判断的地方也请记下。','']
mapping=['# 编号对照','']
html=['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>读图</title><style>body{max-width:1320px;margin:32px auto;padding:0 16px;background:#f7f6f3;color:#232236;font:16px/1.6 system-ui}section{display:grid;grid-template-columns:1fr 1fr;gap:16px;border-top:1px solid #ccc;margin:26px 0}figure{margin:14px 0}img{max-width:100%;display:block;margin-top:6px}summary{cursor:pointer}details[open]{grid-column:1/-1}@media(max-width:760px){section{grid-template-columns:1fr}}</style><h1>读图</h1><p>'+plain[1]+'</p>']
for i,(name,title,clip,swap) in enumerate(pairs):
 ids=[str(i*2+j+1).zfill(2) for j in range(2)]
 html.append('<section>')
 for j,n in enumerate(ids):
  side='trial' if j!=swap else 'base'
  dst=blind/(n+'.png')
  subprocess.run(['magick',str(root/side/(name+'.png')),'-crop',clip,'+repage','-strip',str(dst)],check=True)
  html.append('<figure><figcaption>'+n+'</figcaption><img alt="'+n+'" src="data:image/png;base64,'+base64.b64encode(dst.read_bytes()).decode()+'"></figure>')
  mapping.append('- '+n+'  '+side+'/'+name+'.png  '+clip)
 html.append('</section>')
 plain+=['| '+ids[0]+' | '+ids[1]+' |','|---|---|','| '+' | '.join('!['+n+']('+n+'.png)' for n in ids)+' |','']
 if swap:ids.reverse()
 overview+=['## '+title,'','| 现行 | 原型 |','|---|---|','| '+' | '.join('[!['+side+'](blind/'+n+'.png)]('+side+'/'+name+'.png)' for n,side in zip(ids,['base','trial']))+' |','']
for file,lines in [('overview.md',overview),('mapping.md',mapping),('blind/README.md',plain),('blind.html',html+['</html>'])]:
 (root/file).write_text('\n'.join(lines).rstrip()+'\n')
with (root/'prototype.diff').open('w') as f:
 for p in sorted((root/'source').rglob('*')):
  if p.is_file():
   path='src/'+p.relative_to(root/'source').as_posix()
   f.writelines(difflib.unified_diff((root.parent/path).read_text().splitlines(True),p.read_text().splitlines(True),'a/'+path,'b/'+path))

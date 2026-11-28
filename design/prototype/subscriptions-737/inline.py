# 把 vite build 的产物合成一个 HTML（脚本与样式内联；字体另作附带文件，放在 fonts/ 下）。
# 用法：python3 inline.py  →  dist/subscriptions-737.html
import glob, os, re
here = os.path.dirname(os.path.abspath(__file__))
dist = os.path.join(here, "dist")
js = open(glob.glob(f"{dist}/assets/*.js")[0], encoding="utf-8").read()
css = open(glob.glob(f"{dist}/assets/*.css")[0], encoding="utf-8").read()
css = css.replace("url(../fonts/", "url(fonts/")
js = js.replace("</script", "<\\/script")
html = open(f"{dist}/design/prototype/subscriptions-737/index.html", encoding="utf-8").read()
html = re.sub(r'\s*<script type="module" crossorigin src="[^"]+"></script>', "", html)
html = re.sub(r'\s*<link rel="stylesheet" crossorigin href="[^"]+">', "", html)
html = html.replace("</head>", f"<style>\n{css}\n</style>\n</head>")
html = html.replace("</body>", f'<script type="module">\n{js}\n</script>\n</body>')
# 发布时外面会套上 doctype/html/head/body，这里只留内容。
for tag in ["<!doctype html>", '<html lang="zh-CN">', "</html>", "<head>", "</head>", "<body>", "</body>"]:
    html = html.replace(tag, "")
html = re.sub(r'<meta[^>]*>', "", html)
open(f"{dist}/subscriptions-737.html", "w", encoding="utf-8").write(html.strip() + "\n")
print(len(html))

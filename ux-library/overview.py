"""Optional offline reading copy. Each page embeds a single unaltered browser capture."""
from pathlib import Path
import fitz
root=Path(__file__).resolve().parent
pages=[
(36,"先让画师分清要撤销哪一次","900 × 520   /   日间","同两张图，先后选择街景、树林下面的逆光。两次提交都发生在第一次返回之前。","右下两条提示写着相同的名称和张数。左栏两处逆光都从 1 变成 3。展开后仍看不出每个撤销按钮对应哪一支。","优先保留能区分目标的路径，再控制同一批图的重复提交。模拟慢响应，未测真机并发。"),
(1,"先看图，再缩小范围","1280 × 800   /   日间","初始详情收起。两库共 24 张，画面由合成图填充。","左栏的总数和分库数排成一列，主墙四列，画面之间的窄缝比工具条轻。日落、树影和电线先被看见。","新手能从左上定位全部图片。高频画师可以先看构图，不必先读文件名。"),
(6,"从选中的图读到色卡和位置","1280 × 800   /   日间","工作参考 → 天空与云 → 选中紫色竖图 → 右上显示详情。","图墙变成三列。色卡延续了墙上的蓝紫色。右下方同时列出傍晚、夜景两条路径，暖色备注单独成块。","单击只选图。收起时右上图标靠近窗口按钮，悬停才写明用途。快捷键 I 也能打开。"),
(8,"选了哪两张，能一眼复核","1280 × 800   /   日间","先点绿色横图，再点紫色竖图的右上勾。","红色外圈和勾标出两张。右栏并排预览，再分共同、部分标签。下方位置显示各自占比，能判断原有归属。","操作条靠下，两个相邻的文件夹图标需要悬停辨认。移动会离开这一支，移出只看直属。"),
(10,"短名称的筛选值得保留","1280 × 800   /   日间局部","输入逆光，直接回车没有写入。按两次方向下键。","候选后面写着街景或树林，数量都是 1。高亮保持在第二行，输入框仍有焦点。","再按回车，实际目标为 wa。两张离开天空与云，另一支的夜景保留。"),
(15,"真正有用的冷暖尾字被省略","900 × 520   /   夜间","输入海岸线，两项只有末尾的暖色、冷色不同。","浮层中两行可见的名称和张数完全相同。焦点框指出第几行，无法据此知道冷暖。宽窗右键入口也一样。","只在需要时为候选保留差异部分。完整名称继续供悬停和读屏使用。"),
(26,"窄窗仍能核对短路径","640 × 480   /   日间","按 I 打开详情，Ctrl+B 查看临时侧栏，Esc 收回，再按 Shift 和向下键。","左下浮条缩成图标，数量仍在。浮层避开操作条，第一行高亮街景。选择后左栏已收起，回执尤其重要。","同一批图选择第一项写 ca，第二项写 wa。短路径能区分两者，应贯穿到撤销。"),
(18,"重试成功后仍能看到旧失败","900 × 520   /   夜间","第一次模拟只读拒绝，保留两张选择。重新打开，重新输入，再选相同目标。","前一次错误与本次成功同时出现。悬停可见两条，点撤销后旧错误仍留在墙上。","按同一批来源、去处和动作关联提示。成功后只清理本次解决的失败，保留其他错误。"),
(43,"没有撤销，还是没有移动","640 × 480   /   夜间","先移动成功，再单独拒绝撤销请求。","轻提示仍写没有整理完，撤销按钮已经消失。正在看天空与云，张数仍是 12。","明确说明撤销未完成，保留可核对的目标。不要在归属可能已变化后自动重放旧记录。"),
(40,"加入时可以从右侧复核","1280 × 800   /   夜间局部","从全部图片加入树林下的逆光。","两张仍选中，右栏显示树林 / 逆光，下面保留三条原有归属。相比之下，移动清掉选择后只剩轻提示。","本次仅审查真实前端。查找策略、原图色准和真实持久化不在结论内。")
]
doc=fitz.open()
toc=[]
for i,(n,title,mode,intro,read,decision) in enumerate(pages,1):
 file=next((root/'png').glob(f'{n:02}-*.png'))
 page=doc.new_page(width=1120,height=700)
 page.draw_rect(page.rect,fill=(.992,.987,.967),color=None)
 def box(rect,body,size=16,color='#302b44',bold=False):
  style=f'*{{font-family:sans-serif;font-size:{size}px;line-height:1.55;color:{color};font-weight:{"bold" if bold else "normal"};margin:0;padding:0}}'
  rem,scale=page.insert_htmlbox(fitz.Rect(*rect),body,css=style,scale_low=1)
  assert rem>=0,(n,body)
 page.draw_line((34,60),(1086,60),color=(.78,.74,.7),width=.7)
 box((34,22,600,54),'KINSHOKO    /    UX LIBRARY     +     41a40afc     /     真实 App 与合成样本',13,'#85324e',True)
 box((924,22,1100,54),f'图 {n:02}      /      {i:02}  of  {len(pages)}',13,'#85324e',True)
 box((34,74,1086,138),title,30,'#28253c',True)
 page.insert_image(fitz.Rect(34,149,792,636),filename=str(file),keep_proportion=True)
 box((822,152,1093,190),mode,15,'#993657',True)
 box((822,201,1090,319),intro)
 box((822,328,1090,480),read)
 page.draw_line((822,490),(1086,490),color=(.78,.74,.7),width=.7)
 box((822,505,1090,645),decision,16,'#82344f')
 box((34,657,1086,696),f'{file.name}    /    Chromium 156    /    2× PNG     •     24 张合成图，样例 IPC，完整步骤与代码行见 README.md',12,'#605e70')
 toc.append([1,title,i])
doc.set_toc(toc)
doc.set_metadata({'title':'Kinshoko 图库整理体验核查','subject':'ux-library 41a40afc'})
doc.subset_fonts()
doc.save(root/'overview.pdf',garbage=4,deflate=True)
with fitz.open(root/'overview.pdf') as check:
 for p in check:
  assert len(p.get_images())==1 and len(p.get_text())>100
 print('pages',len(check))

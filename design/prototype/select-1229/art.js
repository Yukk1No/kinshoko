i=>{
// Four seasonal palettes. Deterministic brushwork in a 720 unit square.
const canvas=document.createElement('canvas'), c=canvas.getContext('2d')
canvas.height=canvas.width=720
let seed=i*717+15
function r(){seed=(seed*16807)%2147483647;return seed/2147483647}
const palettes=[
['#ebf5ff','#fffdec','#f4bb81','#dbdfe2','#9db4be','#658395','#2b414b','#fbfaf4'],
['#05061a','#262754','#fff3b6','#343860','#222444','#101832','#04091b','#8995bb'],
['#006178','#ff9140','#ffed8b','#f5503a','#be384e','#64274f','#251f41','#ffb95c'],
['#b3ece1','#fdf0c4','#ff7955','#70c6b6','#2d9393','#11536a','#102d43','#fbdbb0'],
['#413062','#fc9e85','#fff8de','#c27488','#833f69','#472951','#23193a','#f3b499'],
['#cab197','#ffe5bc','#fff8ec','#ba8652','#87583a','#483536','#221f26','#f9cf7f']]
const p=palettes[(i-1)%6], horizon=444+r()*80, sx=160+r()*400,sy=130+r()*150
function grad(start,end,a,b){let g=c.createLinearGradient(0,start,0,end);g.addColorStop(0,a);g.addColorStop(1,b);return g}
function box(x,y,w,h,color,a=1){c.globalAlpha=a;c.fillStyle=color;c.fillRect(x,y,w,h)}
function path(points,color,a=1){c.globalAlpha=a;c.fillStyle=color;c.beginPath();for(const [x,y] of points)c.lineTo(x,y);c.fill()}
box(0,0,720,720,grad(0,horizon,p[0],p[1]))
for(let j=0;j<450;j++)box(720*r(),horizon*r(),1.8,1.8,p[7],r()*.85)
c.globalAlpha=1;c.fillStyle=p[2];c.beginPath();c.arc(sx,sy,40+r()*53,0,7);c.fill()
for(let j=0;j<15;j++){
 const x=r()*820-100,y=r()*340
 for(let k=0;k<45;k++)box(x+110*r(),y+15*r(),160*r(),r()*3,p[7],r()*.18)
}
for(let level=0;level<3;level++){
 const phase=6*r(),freq=40+60*r()
 let n=0
 for(let x=0;x<720;x++){
 n=.96*n+(r()-.5)*7
 const y=horizon-200+level*71+n+42*Math.sin(x/freq+phase)+12*Math.cos(x/25+phase)+5*Math.sin(x/7)
 box(x,y,1,horizon-y+1,p[3+level])
 if(level>0&&r()<.22)path([[x-4,y+9],[x,y-25*r()],[x+4,y+10]],p[3+level])
 }}
box(0,horizon,720,300,grad(horizon,720,p[4],p[5]))
for(let k=0;k<3400;k++){
 const x=720*r(),y=300*r()
 box(x,horizon+y,3+r()*(8+y/6),.5+r()*2,Math.abs(x-sx)<r()*(55+y/3)?p[2]:r()<.55?p[6]:p[7],r()*.72)
}
function fir(x,y,h){
 box(x-h*.012,y-h,h*.024,h,p[6])
 for(let j=1;j<45;j++){
 let t=j/50, w=h*t*(.06+.16*r()),v=y-h+h*t
 path([[x,v-h*.08],[x+w,v+h*.12],[x,v+h*.065],[x-w*r(),v+h*.11]],p[6])
 }}
const left=i%2
for(let x=0;x<720;x+=2){
 let d=left?x:720-x,y=540+Math.min(d*.51,200)+10*Math.sin(x/32)
 box(x,y,2,220,p[6]);if(d<380&&r()<.18)fir(x,y+5,(390-d)*(.1+r()*.99))
}
const x=left?490:234,y=horizon+64
path([[x-39,y],[x+39,y],[x+27,y+11],[x-22,y+11]],p[6])
box(x,y-92,2,92,p[6])
path([[x-3,y-92],[x-3,y-8],[x-34,y-8]],p[7])
path([[x+5,y-82],[x+5,y-8],[x+29,y-8]],p[2])
for(let j=0;j<8;j++){
 let x=r()*250+230,y=r()*150+60,t=3+r()*10
 path([[x-t,y],[x,y+t*.25],[x+t,y-2],[x,y+t*.56]],p[6])}
return canvas.toDataURL('image/png').split(',')[1]
}

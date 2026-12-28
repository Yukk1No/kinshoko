// Original deterministic SVG landscape studies, only served as thumbnails.
module.exports=(n,w,h)=>{
const colors=['182454 bd698b ffc88d 543667 301d48 181633 fba483','3163a6 bcd9ec fffbde 628299 355270 142e47 f3b17d','833a45 d6665e ffd192 9b463c 532945 271e34 f9ac65','276958 87b28c fff9ba 508670 1e5b52 173640 b3d87b','573d74 c6a4cc fdf9e8 8e789a 515175 22213c d5e4eb','0b253a 21608c 8ecbc5 22657c 164559 0c2039 ffc978','d9a26d f0c887 fff7c1 a96946 6e4b4d 382737 e99246','8f9eae d2d6d8 fbf6ee aba798 626262 262528 f5d68f']
let seed=n*79;const r=()=>((seed=(seed*16807)%2147483647)/2147483647)
const [sky,air,sun,far,mid,ink,lamp]=colors[(n*3+5)%8].split(' ').map(c=>'#'+c)
const H=Math.round(500*h/w),k=H*.67,X=Math.round(110+r()*280),Y=Math.round(k*(.35+r()*.49))
const many=(a,f)=>Array.from({length:a},(_,i)=>f(i)).join('')
const hill=(y,c)=>'<path fill="'+c+'" d="M-10 '+H+' '+many(21,i=>'L'+(i*26-10)+' '+(y-r()*45+20*Math.sin(i*.52+n)))+' L520 '+H+'Z"/>'
const tower=(x,y,b,c)=>'<g fill="'+c+'"><rect x="'+x+'" y="'+y+'" width="'+b+'" height="'+H+'"/><path d="M'+x+' '+y+'l'+b/2+' -14 '+b/2+' 14Z"/>'+many(3,i=>'<rect x="'+(x+5)+'" y="'+(y+9+i*13)+'" width="'+b*.44+'" height="5" fill="'+lamp+'" opacity="'+(r()*.9)+'"/>')+'</g>'
const tree=(x,y,s,c)=>'<g fill="'+c+'" transform="translate('+x+' '+y+') scale('+s+')"><path d="M-2 0L-1 -104L3 0Z"/>'+many(5,i=>'<path d="M0 '+(-120+i*15)+'l'+(10+i*3)+' '+(26+i*3)+' q-10 2 -'+(20+i*3)+' 0Z"/>')+'</g>'
return '<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 500 '+H+'"><defs><linearGradient id="a" x2="0" y2="1"><stop stop-color="'+sky+'"/><stop offset=".64" stop-color="'+air+'"/><stop offset="1" stop-color="'+mid+'"/></linearGradient><radialGradient id="b"><stop stop-color="'+sun+'"/><stop offset="1" stop-color="'+sun+'" stop-opacity="0"/></radialGradient></defs><rect width="500" height="'+H+'" fill="url(#a)"/><circle cx="'+X+'" cy="'+Y+'" r="145" opacity=".62" fill="url(#b)"/><circle cx="'+X+'" cy="'+Y+'" r="'+(18+n%5*10)+'" fill="'+sun+'"/>'+
 many(34,()=>'<ellipse cx="'+r()*500+'" cy="'+r()*k+'" rx="'+(4+r()*120)+'" ry="'+(1+r()*5)+'" fill="'+sun+'" opacity="'+r()*.23+'"/>')+
 many(5,i=>'<path d="M'+(X-90+i*13)+' '+(Y+33*r())+'q5 -1 7 4q2 -6 8 -5" fill="none" stroke="'+ink+'" stroke-width="1.3"/>')+
 hill(k,far)+many(23,i=>n%3===1?tree(i*24,k+50,r()*.8+.3,mid):tower(i*23,k-r()*66,16+r()*22,mid))+
 (n%4?'<rect y="'+k+'" width="500" height="'+H+'" fill="url(#a)" opacity=".8"/>'+many(68,i=>'<rect x="'+(X+(r()-.5)*(40+i*2))+'" y="'+(k+i*(H-k)/68)+'" width="'+(r()*45)+'" height="2.3" opacity="'+r()*.7+'" fill="'+sun+'"/>'):hill(k+42,mid))+
 hill(H*.99,ink)+many(12,i=>tree((n%2?500:0)+(n%2?-1:1)*r()*160,H,r()*H/215+.4,ink))+
 (n%3===0?'<g stroke="'+ink+'" fill="none"><path d="M390 '+H+'V'+(H*.33)+'m-29 12h57" stroke-width="8"/><path d="M-20 44 Q184 '+(H*.57)+' 388 '+(H*.33+10)+'L520 40M-20 70 Q184 '+H*.64+' 390 '+(H*.33+13)+'L540 72" stroke-width="2"/></g>':'')+'</svg>'
}

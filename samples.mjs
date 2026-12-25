// 自制样例：同一个人物换底色；另有插画式复杂图与单色图。
const W=480,H=680;
const girl=({hair="#e9eff7",shade="#a9b9d2",shirt="#ffffff",fold="#c4c6e2",skirt="#2f3348",tie="#2b8fd6",tie2="#1f5cb0",eye="#7a5ac8",skin="#fbe7df",line="#2a2c3a"}={})=>`
<g stroke="${line}" stroke-width="2.2" stroke-linejoin="round">
<path d="M150 180 C120 330 95 520 70 690 L200 690 L200 300Z M330 180 C360 330 385 520 410 690 L285 690 L285 300Z" fill="${shade}"/>
<path d="M205 470 L200 690 L238 690 L242 470Z M246 470 L250 690 L290 690 L284 470Z" fill="${skin}"/>
<path d="M172 255 C130 275 112 350 104 455 L150 470 L176 380Z M308 255 C350 275 368 350 376 455 L330 470 L304 380Z" fill="${shirt}"/>
<path d="M172 250 L308 250 L312 400 L168 400Z" fill="${shirt}"/>
<path d="M170 392 L310 392 L336 505 L144 505Z" fill="${skirt}"/>
<path d="M214 215 L266 215 L262 262 L240 280 L218 262Z" fill="${skin}"/>
<path d="M232 262 L248 262 L262 372 L240 398 L218 372Z" fill="${tie}"/>
<path d="M158 160 C158 60 322 60 322 160 C330 220 318 262 306 300 C300 240 300 200 292 175 L188 175 C180 200 180 240 174 300 C162 262 150 220 158 160Z" fill="${hair}"/>
<path d="M186 165 C186 240 220 250 240 250 C260 250 294 240 294 165Z" fill="${skin}"/>
<path d="M172 172 C190 90 290 90 308 172 L286 188 L270 140 L262 186 L240 138 L218 186 L210 140 L194 188Z" fill="${hair}"/></g>
<path d="M232 330 L262 372 L240 398 L218 372Z" fill="${tie2}"/>
<path d="M174 262 L190 262 L182 398 L168 398Z M292 262 L308 262 L312 398 L298 398Z M112 400 L150 390 L150 468 L106 454Z M368 400 L330 390 L330 468 L374 454Z M200 380 L225 340 L222 398Z" fill="${fold}"/>
<path d="M168 165 L186 175 L178 270 L166 240Z M312 165 L294 175 L302 270 L314 240Z" fill="${shade}"/>
<path d="M180 400 L172 503 M208 400 L204 503 M240 400 L240 503 M272 400 L276 503 M300 400 L308 503" stroke="#14161f" stroke-width="3"/>
<ellipse cx="216" cy="203" rx="8" ry="10" fill="${eye}"/><ellipse cx="264" cy="203" rx="8" ry="10" fill="${eye}"/>`;
const svg=(bg,body,defs="")=>`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs><rect width="${W}" height="${H}" fill="${bg}"/>${body}</svg>`;
let s=7; const rnd=()=>(s=(s*16807)%2147483647)/2147483647;
const blobs=(cols,n)=>Array.from({length:n},()=>`<ellipse cx="${rnd()*W}" cy="${rnd()*H}" rx="${20+rnd()*70}" ry="${15+rnd()*50}" fill="${cols[rnd()*cols.length|0]}" transform="rotate(${rnd()*180} ${W/2} ${H/2})"/>`).join("");
const grad='<linearGradient id="g" x2="0" y2="1"><stop stop-color="#ffd9b0"/><stop offset="1" stop-color="#6c8fd8"/></linearGradient>';
const dark={hair:"#5b2f33",shade:"#3a1c22",shirt:"#d9443f",fold:"#9c2a30",skirt:"#2b2430",tie:"#f0c040",tie2:"#c89020",eye:"#3aa060"};
export const samples={
 white:["白底，白发白衣蓝领带",svg("#ffffff",girl())],
 black:["黑底，同一人物",svg("#000000",girl())],
 pink:["粉底，同一人物",svg("#f4a9bd",girl())],
 darksub:["白底，画里没有白",svg("#ffffff",girl(dark))],
 blackblack:["黑底，黑发黑衣",svg("#101014",girl({hair:"#17171d",shade:"#0c0c10",shirt:"#101014",fold:"#1d1d26",skirt:"#101014",line:"#4a4a58",tie:"#d02c3c",tie2:"#8a1420"}))],
 lineart:["白纸线稿",svg("#ffffff",girl({hair:"#fff",shade:"#fff",shirt:"#fff",fold:"#fff",skirt:"#fff",tie:"#fff",tie2:"#fff",eye:"#444",skin:"#fff"}))],
 gradient:["渐变底，同一人物",svg("url(#g)",girl(),grad)],
 scene:["铺满的复杂场景",svg("#6d8f6a",blobs(["#2f4d3a","#8fb071","#d9c48a","#b65a3c","#3b5f7d","#e8e2cf","#51392e"],110))],
 nearsolid:["近纯色，角上一个小签名",svg("#f7f7f5",`<path d="M400 640 q10 -30 20 0 t20 0 t20 0" stroke="#30506f" stroke-width="5" fill="none"/>`)],
 solid:["单色",svg("#3f6fb5","")],
};
samples.same=["白底，白猫没有勾线",svg("#ffffff",`<ellipse cx="215" cy="330" rx="9" ry="13" fill="#3a3f55"/><ellipse cx="275" cy="330" rx="9" ry="13" fill="#3a3f55"/><path d="M237 356 h16 l-8 9z" fill="#e58a96"/><rect x="170" y="420" width="150" height="34" rx="8" fill="#c8434c"/><circle cx="245" cy="462" r="20" fill="#e9b93c"/><path d="M120 620 h250 v26 h-250z" fill="#8f9bb3"/>`)];
samples.bust=["白底半身，两边露出的底较少",svg("#ffffff",`<g transform="translate(-240 -60) scale(2)">${girl()}</g>`)];

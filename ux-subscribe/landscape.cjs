module.exports=(i,p)=>{
 const [w,h]=[[900,1150],[1280,860],[960,960],[840,1210],[1350,900],[800,1100]][i%6],j=i+p*7;
 const [a,b,c,d,e]=["526aa4 e1ccde fce9c1 706393 1a2653","e68861 f7d79f fffeeb ca695b 4d3850","a9c8bf ebebc6 fffaca 648f86 245361","282346 c36074 ffdd9a 7e3b62 17172d","2e749a efd7b0 ffeed6 77a4b4 1b405c","926e97 fbe9d1 fbcc87 b28488 55425a","111e32 458292 c1f5ec 256273 132735","d3dcdf faf2e8 eb9853 c3b6a1 655149"][j%8].split(" ");
 let seed=8841+j*23,rand=()=>((seed=seed*16807%2147483647)/2147483647);
 const x=Math.round(w*(0.25+rand()*0.5)), y=Math.round(h*(0.22+0.18*rand())),r=55+rand()*105;
 let s='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+h+'" width="'+w+'" height="'+h+'"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#'+a+'"/><stop offset=".57" stop-color="#'+b+'"/><stop offset="1" stop-color="#'+d+'"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#sky)"/><circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="#'+c+'"/>';
 for(let k=0;k<15;k++)s+='<ellipse fill="#'+b+'" opacity=".46" cx="'+rand()*w+'" cy="'+(0.1+0.4*rand())*h+'" rx="'+rand()*250+'" ry="'+(3+rand()*9)+'"/>';
 for(let k=0;k<4;k++){
 let y0=(.37+.085*k)*h;let path='M-10 '+y0;
 for(let m=0;m<=40;m++)path+=' L'+(m*w/40)+' '+(y0+Math.sin(m*.18+j+k)*h*.066+rand()*42);
 s+='<path fill="#'+(k<2?d:e)+'" opacity="'+[.42,.72,.43,.87][k]+'" d="'+path+' V'+(.68*h)+' H-10Z"/>'}
 for(let n=0;n<90;n++)s+='<path stroke="#'+c+'" stroke-opacity=".56" stroke-width="'+(1+rand()*5)+'" d="M'+(x+rand()*160-120)+' '+((.69+.31*rand())*h)+'h'+rand()*80+'"/>';
 for(let k=0;k<14;k++){let u=rand()*w*.24,t=h*(.06+rand()*.29);s+='<path fill="#'+e+'" d="M'+u+' '+(h-t)+'l'+t*.25+' '+t+' h-'+t*.5+'Z"/>'}
 return s+'</svg>'}

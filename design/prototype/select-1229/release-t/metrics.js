()=>{
  const all=q=>[...document.querySelectorAll(q)].filter(e=>e.getClientRects().length)
  const root=document.documentElement, a=document.activeElement
  const rect=e=>['x','y','width','height'].map(k=>Math.round(e.getBoundingClientRect()[k]*100)/100)
  const marks=all('.card-check').filter(e=>{
    const r=e.getBoundingClientRect()
    return r.bottom>0 && r.top<innerHeight && r.right>0 && r.left<innerWidth
  }).map(e=>{
    const s=getComputedStyle(e), svg=e.querySelector('svg')
    const cover=e.closest('.k-marks,.capture-tile')
    const r=e.getBoundingClientRect(), b=cover.getBoundingClientRect()
    const px=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
    return {
      id:e.dataset.wallControl || e.closest('.capture-tile')?.dataset.id,
      role:e.getAttribute('role'),name:e.ariaLabel,checked:e.ariaChecked,tab:e.tabIndex,
      bounds:rect(e),insets:[b.right-r.right,r.y-b.y].map(x=>Math.round(100*x)/100),
      icon:svg.classList.contains('kubai-icon-check')?'check':svg.classList.contains('kubai-icon-circle')?'circle':'other',
      glyph:rect(svg),stroke:svg.querySelector('path')?.getAttribute('stroke-width'),hidden:svg.ariaHidden,
      hover:e.matches(':hover'),hit:e.contains(px),opacity:s.opacity,pointer:s.pointerEvents,
      fill:s.backgroundColor,ink:s.color,edge:s.boxShadow,radius:s.borderRadius
    }
  })
  return {
    variant:root.dataset.variant,theme:root.dataset.theme||'light',lang:root.lang,
    dpr:devicePixelRatio,window:[innerWidth,innerHeight],marks,
    focus:[a?.dataset.wallItem||a?.ariaLabel||a?.tagName,a?.matches(':focus-visible')],
    hover:all('[data-wall-item]:hover').map(e=>e.dataset.wallItem),
    selected:all('[data-wall-item][aria-selected=true]').map(e=>e.dataset.wallItem),
    scroll:all('*').filter(e=>e.scrollTop||e.scrollLeft).map(e=>[e.className,e.scrollTop,e.scrollLeft]),
    photos:all('img').filter(e=>e.src.includes('/__thumb/')).map(e=>[new URL(e.src).pathname,e.naturalWidth]),
  }
}

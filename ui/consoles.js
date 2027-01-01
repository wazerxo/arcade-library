// A console dropdown with tick boxes, used by the library and the Stats page. What's unticked is saved,
// so a console added later shows up ticked. Loaded first; it uses app.js globals (games, platforms, esc)
// only when it runs.
//   override: returns the one console being shown for now (the sidebar's SHOW button), or null
//   onChange: redraws the page after the ticks change
function consoleFilter(host,storageKey,{override=()=>null,onChange}){
  let hidden;try{hidden=new Set(JSON.parse(localStorage.getItem(storageKey))||[])}catch{hidden=new Set()}
  const chevron='<svg viewBox="0 0 10 6" width="9" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  host.classList.add('fancy-select');
  host.innerHTML='<button type="button" class="fancy-button" aria-haspopup="true" aria-expanded="false"></button><div class="fancy-menu cf-menu hidden"></div>';
  const button=host.firstElementChild,menu=host.lastElementChild;

  const available=()=>{const have=new Set(games.flatMap(gameConsoles));return platforms.filter(p=>have.has(p))};
  const shows=p=>{const one=override();return one?p===one:!hidden.has(p)};
  const ticked=p=>!hidden.has(p); // the menu's own ticks: one console shown for now leaves them as they are

  function refresh(){
    const list=available(),on=list.filter(shows);
    const text=on.length===list.length?'All consoles':!on.length?'No console':on.length<=2?on.join(', '):`${on.length} consoles`;
    button.innerHTML=`<span>${esc(text)}</span>${chevron}`;
    if(menu.classList.contains('hidden'))return;
    // Drawn like Arcade's other dropdowns: ticked consoles bright with a check, the others dimmed.
    const row=(value,name,checked)=>`<button type="button" role="menuitemcheckbox" aria-checked="${checked}" data-tick="${esc(value)}" class="${checked?'on':''}"><span>${esc(name)}</span>${checked?'<i>✓</i>':''}</button>`;
    const keep=menu.contains(document.activeElement)?document.activeElement.dataset.tick:null,top=menu.scrollTop;
    menu.innerHTML=row('','All consoles',list.every(ticked))+'<hr class="cf-sep">'+list.map(p=>row(p,p,ticked(p))).join('');
    menu.scrollTop=top;
    if(keep!==null)[...menu.querySelectorAll('[data-tick]')].find(b=>b.dataset.tick===keep)?.focus({preventScroll:true});
  }
  // Ticks the given consoles and unticks the other ones in the list.
  function choose(picked){
    for(const p of available())picked.includes(p)?hidden.delete(p):hidden.add(p);
    try{localStorage.setItem(storageKey,JSON.stringify([...hidden]))}catch{}
    onChange();refresh();
  }
  function close(){menu.classList.add('hidden');button.setAttribute('aria-expanded','false')}
  function open(){
    menu.classList.remove('hidden');button.setAttribute('aria-expanded','true');refresh();
    // Below the button, or above it when there's no room
    const r=button.getBoundingClientRect(),h=menu.offsetHeight;
    menu.style.minWidth=`${Math.max(r.width,132)}px`;
    menu.style.left=`${Math.max(6,Math.min(r.left,innerWidth-menu.offsetWidth-6))}px`;
    menu.style.top=`${r.bottom+4+h>innerHeight?Math.max(6,r.top-h-4):r.bottom+4}px`;
  }
  button.addEventListener('click',()=>menu.classList.contains('hidden')?open():close());
  menu.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    const list=available(),on=list.filter(ticked);
    if(!b.dataset.tick)choose(on.length===list.length?[]:list);
    else choose(on.includes(b.dataset.tick)?on.filter(p=>p!==b.dataset.tick):[...on,b.dataset.tick]);
  });
  host.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.classList.contains('hidden')){e.preventDefault();e.stopPropagation();close();button.focus()}});
  document.addEventListener('pointerdown',e=>{if(!host.contains(e.target))close()},true);
  addEventListener('resize',close);
  addEventListener('scroll',e=>{if(e.target!==menu)close()},true);
  return{shows,refresh,close,all:()=>available().every(shows),none:()=>!available().some(shows)};
}

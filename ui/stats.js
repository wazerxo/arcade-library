// Stats page: playtime by month, year or all time, from the sessions Arcade records when it
// launches a game. Emulator totals have no dates, so that time only counts in "All time".
// Loaded before app.js; it uses app.js globals (games, $, esc, coverHTML, playSeconds, openGame) only when it runs.
const STAT_COLORS={'3DS':'#4cc38a','DS':'#8fd16a','Switch 2':'#ffb224','Switch':'#ff6369','GameCube / Wii':'#9b8afb','GameCube':'#9b8afb','Wii':'#c7cbd0','Wii U':'#1a9fff','PS2':'#3dd6d0','PS3':'#5b8def','Xbox':'#5fc35f','Xbox 360':'#a3d65c','Recomp':'#f97316','Steam':'#66c0f4','Epic Games':'#d6d6d6','RetroArch':'#e879c6','Other':'#858a8f'};
// Consoles without a colour of their own take their maker's (home.js)
const statColor=p=>STAT_COLORS[p]||`oklch(.68 .13 ${makerHue(p)})`;
const MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],MONL=['January','February','March','April','May','June','July','August','September','October','November','December'],DOW=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const statPeriod=(()=>{const now=new Date(),p={mode:'year',y:now.getFullYear(),m:now.getMonth()};try{Object.assign(p,JSON.parse(localStorage.getItem('arcade.statsPeriod'))||{})}catch{}return p})();
let statChosen=false; // true once a view is picked this run
let statConsoles; // the Stats page's console dropdown, made on the first render
function fh(s){return s<60?(s>0?'<1 min':'0 min'):s<3600?Math.floor(s/60)+' min':(s>=360000?Math.round(s/3600):(s/3600).toFixed(1).replace(/\.0$/,''))+' h'}
const dayKey=d=>`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const shortDate=d=>`${MON[d.getMonth()]} ${d.getDate()}${d.getFullYear()!==new Date().getFullYear()?`, ${d.getFullYear()}`:''}`;

function statSessions(){const out=[];for(const g of games)for(const s of g.sessions||[]){const t=new Date(s.start),sec=Number(s.seconds)||0;if(sec>0&&!isNaN(t))out.push({t,s:sec,g})}return out}
function statBounds(ss){const now=new Date(),first=ss.reduce((m,x)=>x.t<m?x.t:m,now);return{first:new Date(first.getFullYear(),first.getMonth(),1),now}}
function statRange(p){return p.mode==='month'?[new Date(p.y,p.m,1),new Date(p.y,p.m+1,1)]:p.mode==='year'?[new Date(p.y,0,1),new Date(p.y+1,0,1)]:[new Date(0),new Date(8.64e15)]}
function statLabel(p){return p.mode==='month'?`${MONL[p.m]} ${p.y}`:p.mode==='year'?String(p.y):'All time'}
function statPrev(p){return p.mode==='month'?{mode:'month',y:p.m?p.y:p.y-1,m:(p.m+11)%12}:p.mode==='year'?{mode:'year',y:p.y-1}:null}

// Totals for one period. In "All time" each game's time is its full playtime, dated or not.
function statSummary(ss,[a,b],all){
  const by=new Map(),days=new Map(),plat=new Map();let count=0,dated=0;
  for(const x of ss){if(x.t<a||x.t>=b)continue;count++;dated+=x.s;const o=by.get(x.g)||{g:x.g,s:0,n:0,last:x.t};o.s+=x.s;o.n++;if(x.t>o.last)o.last=x.t;by.set(x.g,o);const k=dayKey(x.t);days.set(k,(days.get(k)||0)+x.s)}
  let undated=0;
  if(all)for(const g of games){if(!gameConsoles(g).some(statConsoles.shows))continue;const full=playSeconds(g);if(full<=0)continue;const o=by.get(g)||{g,s:0,n:0,last:g.lastPlayed?new Date(g.lastPlayed):null};if(full>o.s){undated+=full-o.s;o.s=full}const lp=new Date(g.lastPlayed||NaN);if(!isNaN(lp)&&(!o.last||lp>o.last))o.last=lp;/* an emulator or recomp may have played it after Arcade's last session */by.set(g,o)}
  const list=[...by.values()].filter(o=>o.s>0).sort((p,q)=>q.s-p.s);
  for(const o of list)plat.set(o.g.platform,(plat.get(o.g.platform)||0)+o.s);
  return{list,days,count,dated,undated,total:dated+undated,plat:[...plat].sort((p,q)=>q[1]-p[1])};
}

function statBuckets(p,bounds){
  if(p.mode==='month'){const n=new Date(p.y,p.m+1,0).getDate();return Array.from({length:n},(_,i)=>({l:String(i+1),a:new Date(p.y,p.m,i+1),b:new Date(p.y,p.m,i+2),tick:i%5===0||i===n-1}))}
  if(p.mode==='year')return MON.map((l,i)=>({l,a:new Date(p.y,i,1),b:new Date(p.y,i+1,1),tick:true,go:{mode:'month',y:p.y,m:i}}));
  const out=[],{first,now}=bounds,months=(now.getFullYear()-first.getFullYear())*12+now.getMonth()-first.getMonth()+1;
  if(months>36){for(let y=first.getFullYear();y<=now.getFullYear();y++)out.push({l:String(y),a:new Date(y,0,1),b:new Date(y+1,0,1),tick:true,go:{mode:'year',y}});return out}
  for(let i=0;i<Math.max(months,1);i++){const a=new Date(first.getFullYear(),first.getMonth()+i,1),m=a.getMonth();out.push({l:m===0||i===0?`${MON[m]} ${String(a.getFullYear()).slice(2)}`:MON[m],a,b:new Date(a.getFullYear(),m+1,1),tick:months<=12||m%3===0||i===0,go:{mode:'month',y:a.getFullYear(),m}})}
  return out;
}
function statChart(ss,bs,h=170){
  for(const b of bs)b.s=ss.reduce((t,x)=>x.t>=b.a&&x.t<b.b?t+x.s:t,0);
  const W=720,L=34,B=22,T=8,mx=Math.max(3600,...bs.map(b=>b.s))/3600,st=[1,2,5,10,20,25,50,100,200,500].find(s=>mx/s<=4)||1000,top=Math.ceil(mx/st)*st;
  const y=v=>T+(h-T-B)*(1-v/top),bw=(W-L)/bs.length,best=Math.max(...bs.map(b=>b.s));let g='';
  for(let v=0;v<=top;v+=st)g+=`<line class="st-gridl" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${L-6}" y="${y(v)+3}" text-anchor="end">${v}h</text>`;
  bs.forEach((b,i)=>{const x=L+i*bw+bw*.18,w=bw*.64,hh=Math.max(b.s?2:0,h-B-y(b.s/3600));
    g+=`<rect class="st-bar${b.s&&b.s===best?' hi':''}${b.go&&b.s?' click':''}" x="${x}" y="${h-B-hh}" width="${w}" height="${hh}" rx="2"${b.go&&b.s?` data-stat-go='${JSON.stringify(b.go)}'`:''}><title>${esc(b.l)}: ${fh(b.s)}</title></rect>`;
    if(b.tick)g+=`<text x="${x+w/2}" y="${h-6}" text-anchor="middle">${esc(b.l)}</text>`});
  return `<svg viewBox="0 0 ${W} ${h}" width="100%" role="img" aria-label="Playtime chart">${g}</svg>`;
}
const heatColor=s=>{const p=s<=0?0:s<1800?20:s<5400?40:s<10800?67:100;return p?`color-mix(in srgb, var(--accent) ${p}%, transparent)`:'var(--panel2)'};
function statHeat(p,ss,sum,bounds){
  const leg=`<div class="st-legend">Less ${[0,1000,4000,8000,20000].map(s=>`<span style="background:${heatColor(s)}"></span>`).join('')} More</div>`;
  if(p.mode==='month'){const first=(new Date(p.y,p.m,1).getDay()+6)%7,n=new Date(p.y,p.m+1,0).getDate();let c=DOW.map(d=>`<div class="st-dh">${d}</div>`).join('')+'<div class="st-d blank"></div>'.repeat(first);
    for(let d=1;d<=n;d++){const s=sum.days.get(dayKey(new Date(p.y,p.m,d)))||0;c+=`<div class="st-d" style="background:${heatColor(s)}" title="${fh(s)}"><span>${d}</span>${s?`<b>${fh(s)}</b>`:''}</div>`}
    return `<div class="st-cal">${c}</div>${leg}`}
  const years=[];if(p.mode==='year')years.push(p.y);else for(let y=bounds.now.getFullYear();y>=bounds.first.getFullYear();y--)years.push(y);
  return years.map(y=>{const days=p.mode==='year'?sum.days:statSummary(ss,[new Date(y,0,1),new Date(y+1,0,1)]).days,c=12,gp=3,start=new Date(y,0,1);start.setDate(1-((start.getDay()+6)%7));let r='',wk=0;
    for(const d=new Date(start);d.getFullYear()<=y;d.setDate(d.getDate()+7),wk++){for(let i=0;i<7;i++){const dd=new Date(d);dd.setDate(d.getDate()+i);if(dd.getFullYear()!==y)continue;const s=days.get(dayKey(dd))||0;r+=`<rect x="${28+wk*(c+gp)}" y="${16+i*(c+gp)}" width="${c}" height="${c}" rx="2" style="fill:${heatColor(s)}"><title>${shortDate(dd)}: ${fh(s)}</title></rect>`}
      if(d.getDate()<=7&&d.getFullYear()===y)r+=`<text x="${28+wk*(c+gp)}" y="10">${MON[d.getMonth()]}</text>`}
    [0,2,4].forEach(i=>r+=`<text x="0" y="${26+i*(c+gp)}">${DOW[i]}</text>`);
    return `${years.length>1?`<div class="eyebrow st-year">${y}</div>`:''}<div class="st-scroll"><svg viewBox="0 0 ${28+54*(c+gp)} ${16+7*(c+gp)}" class="st-heat" width="100%">${r}</svg></div>`}).join('')+leg;
}

// The ranking table shows the most played games; the rest are counted below it
const STAT_ROWS=200;
function renderStats(){
  statConsoles||=consoleFilter($('#stats-consoles'),'arcade.statsHiddenConsoles',{onChange:renderStats});
  statConsoles.refresh();
  // The period limits come from every session, so ticking consoles doesn't move the month or year shown.
  const every=statSessions(),bounds=statBounds(every),ss=every.filter(x=>gameConsoles(x.g).some(statConsoles.shows));
  // With no dated sessions yet, month and year would be empty: open on All time until a view is picked.
  const p=!every.length&&!statChosen?{...statPeriod,mode:'all'}:statPeriod,all=p.mode==='all';
  // Keep the period inside the months that have data (or the current one).
  const cur=new Date();if(!all){const max=p.mode==='year'?cur.getFullYear()*12:cur.getFullYear()*12+cur.getMonth(),min=p.mode==='year'?bounds.first.getFullYear()*12:bounds.first.getFullYear()*12+bounds.first.getMonth(),v=Math.min(max,Math.max(min,p.y*12+(p.mode==='year'?0:p.m)));p.y=Math.floor(v/12);if(p.mode==='month')p.m=v%12}
  try{localStorage.setItem('arcade.statsPeriod',JSON.stringify(statPeriod))}catch{}
  document.querySelectorAll('#stats-seg button').forEach(b=>b.classList.toggle('on',b.dataset.period===p.mode));
  $('#stats-label').textContent=statLabel(p);
  const at=p.y*12+(p.mode==='month'?p.m:0);
  $('#stats-prev').disabled=all||at<=(p.mode==='year'?bounds.first.getFullYear()*12:bounds.first.getFullYear()*12+bounds.first.getMonth());
  $('#stats-next').disabled=all||at>=(p.mode==='year'?cur.getFullYear()*12:cur.getFullYear()*12+cur.getMonth());
  const sum=statSummary(ss,statRange(p),all);
  if(statConsoles.none()&&games.length){$('#stats-body').innerHTML='<div class="st-card st-empty">No console is ticked. Tick one or more to see their stats.</div>';return}
  if(!sum.total){$('#stats-body').innerHTML=`<div class="st-card st-empty">${ss.length||games.some(g=>gameConsoles(g).some(statConsoles.shows)&&playSeconds(g)>0)?`<p>Nothing recorded in ${statLabel(p)}. Month and year views count the games you launch from Arcade.</p><button type="button" class="primary" data-stat-go='{"mode":"all"}'>Show all time</button>`:statConsoles.all()?'No playtime yet. Launch a game from Arcade and your stats will appear here.':'No playtime yet on the ticked consoles.'}</div>`;return}
  const pp=statPrev(p),ps=pp&&statSummary(ss,statRange(pp),false),vs=p.mode==='month'?`vs ${MONL[pp.m]}`:`vs ${p.y-1}`;
  const delta=(a,b)=>{if(!ps)return !ss.length?'':`<span class="st-delta">Since ${MON[bounds.first.getMonth()]} ${bounds.first.getFullYear()}</span>`;if(!b)return `<span class="st-delta">${a?'New':'—'}</span>`;const d=Math.round((a-b)/b*100);return `<span class="st-delta ${d>0?'up':d<0?'down':''}">${d>0?'▲':d<0?'▼':'■'} ${Math.abs(d)}% ${vs}</span>`};
  const avg=sum.days.size?sum.dated/sum.days.size:0,pavg=ps?.days.size?ps.dated/ps.days.size:0,top=sum.list[0].s;
  $('#stats-body').innerHTML=`
  <div class="st-kpis"><div class="st-kpi"><span class="eyebrow">Playtime</span><b>${fh(sum.total)}</b>${delta(sum.total,ps?.total)}</div><div class="st-kpi"><span class="eyebrow">Days played</span><b>${sum.days.size}</b>${delta(sum.days.size,ps?.days.size)}</div><div class="st-kpi"><span class="eyebrow">Average per day played</span><b>${sum.days.size?fh(avg):'—'}</b>${delta(avg,pavg)}</div><div class="st-kpi"><span class="eyebrow">Sessions</span><b>${sum.count}</b>${delta(sum.count,ps?.count)}</div></div>
  <div class="st-card"><h2>${p.mode==='month'?'Calendar':'Every day you played'}<small>${statLabel(p)}</small></h2>${statHeat(p,ss,sum,bounds)}</div>
  <div class="st-grid"><div class="st-card"><h2>Games<small>${sum.list.length} played</small></h2><div class="st-scroll"><table class="st-table"><thead><tr><th>#</th><th>Game</th><th></th><th class="r">Time</th><th class="r">Sessions</th><th class="r">Last</th></tr></thead><tbody>
    ${sum.list.slice(0,STAT_ROWS).map((o,i)=>`<tr data-stat-game="${esc(o.g.title)}" tabindex="0"><td class="st-rank">${String(i+1).padStart(2,'0')}</td><td class="st-name"><div class="st-gcell"><div class="st-thumb">${coverHTML(o.g)}</div><div>${esc(sideKey(o.g))}<br><span class="st-ctag" style="--pc:${statColor(o.g.platform)}">${esc(String(o.g.platform||'Other'))}</span></div></div></td><td class="st-barcell"><div class="st-ib"><div style="width:${o.s/top*100}%"></div></div></td><td class="r">${fh(o.s)}</td><td class="r">${o.n||'—'}</td><td class="r st-dim">${o.last&&!isNaN(o.last)?shortDate(o.last):'—'}</td></tr>`).join('')+(sum.list.length>STAT_ROWS?`<tr><td colspan="9" class="st-note">and ${(sum.list.length-STAT_ROWS).toLocaleString()} more games</td></tr>`:'')}
    </tbody></table></div>${all&&sum.undated>=60?`<p class="st-note">${fh(sum.undated)} of this has no date: it comes from emulator records or older sessions, so it only counts here in All time.</p>`:''}</div>
  <div class="st-card"><h2>By console</h2><div class="st-stack">${sum.plat.map(([pl,s])=>`<div style="--pc:${statColor(pl)};flex:${s}" title="${esc(pl)}"></div>`).join('')}</div><div class="st-plist">${sum.plat.map(([pl,s])=>`<div><span class="st-dot" style="--pc:${statColor(pl)}"></span><span>${esc(pl)}</span><span>${fh(s)} · ${Math.round(s/sum.total*100)}%</span></div>`).join('')}</div>
    <h2 class="st-chart-title">${p.mode==='month'?'Playtime by day':all&&statBuckets(p,bounds)[0]?.go?.mode==='year'?'Playtime by year':'Playtime by month'}</h2>${statChart(ss,statBuckets(p,bounds))}</div></div>`;
}

document.addEventListener('click',e=>{
  const seg=e.target.closest('#stats-seg button');if(seg){statChosen=true;statPeriod.mode=seg.dataset.period;renderStats();return}
  const step=e.target.closest('#stats-prev,#stats-next');if(step){statChosen=true;const d=step.id==='stats-next'?1:-1;if(statPeriod.mode==='year')statPeriod.y+=d;else{const v=statPeriod.y*12+statPeriod.m+d;statPeriod.y=Math.floor(v/12);statPeriod.m=v%12}renderStats();return}
  const go=e.target.closest('[data-stat-go]');if(go){statChosen=true;Object.assign(statPeriod,JSON.parse(go.dataset.statGo));renderStats();$('#stats-page').scrollIntoView({block:'start'});return}
  const row=e.target.closest('[data-stat-game]');if(row)openGame(row.dataset.statGame);
});
document.addEventListener('keydown',e=>{const row=e.target.closest?.('[data-stat-game]');if(row&&e.key==='Enter')openGame(row.dataset.statGame)});

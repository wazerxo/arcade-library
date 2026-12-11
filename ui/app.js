const platforms=['3DS','DS','Switch 2','Switch','GameCube / Wii','GameCube','Wii','Wii U','PS2','PS3','Xbox','Xbox 360',
 // Installed through their stores (src-tauri/src/stores.rs)
 'Steam','Epic Games',
 // Played through RetroArch (src-tauri/src/retro.rs)
 'NES','Famicom Disk System','SNES','Satellaview','N64','Game Boy','Game Boy Color','Game Boy Advance','Virtual Boy','Pokémon Mini','Game & Watch','PS1','Genesis','Master System','Game Gear','SG-1000','Sega 32X','PC Engine','Neo Geo Pocket','Neo Geo Pocket Color','WonderSwan','WonderSwan Color','Atari 2600','Atari 5200','Atari 7800','Atari Jaguar','Atari Lynx','Atari ST','Amstrad CPC','Commodore 64','Amiga','ColecoVision','Intellivision','Odyssey 2','Channel F','Vectrex','Mega Duck','Supervision','TIC-80','Uzebox','Arcade','Neo Geo','Naomi','Naomi 2','Atomiswave',
 'Recomp','RetroArch','Other'];
const sample=[
 {title:'The Legend of Zelda: Breath of the Wild',platform:'Wii U',hours:42.6},
 {title:'Metroid Prime',platform:'GameCube',hours:18.2},{title:'Mario Kart: Double Dash!!',platform:'GameCube',hours:12.8},
 {title:'Super Mario Galaxy',platform:'Wii',hours:26.4},{title:'The Legend of Zelda: Twilight Princess',platform:'Wii',hours:9.1},
 {title:'Pokémon X',platform:'3DS',hours:33.5},{title:'Animal Crossing: New Leaf',platform:'3DS',hours:15.2},
 {title:'Super Smash Bros. for Nintendo 3DS',platform:'3DS',hours:8.7},{title:'Mario Kart 8 Deluxe',platform:'Switch',hours:21.3},
 {title:'Super Mario Odyssey',platform:'Switch',hours:16.5},{title:'Hades',platform:'Switch',hours:11.8},
 {title:'Super Mario Party Jamboree',platform:'Switch 2',hours:4.2},{title:'Donkey Kong Bananza',platform:'Switch 2',hours:7.6},
 {title:'Sonic the Hedgehog 2',platform:'RetroArch',hours:5.3},{title:'Castlevania: Symphony of the Night',platform:'RetroArch',hours:13.4},
 {title:'Chrono Trigger',platform:'RetroArch',hours:19.1},{title:'Street Fighter II Turbo',platform:'RetroArch',hours:3.2},
 {title:'Pikmin 2',platform:'GameCube',hours:6.5},{title:'Wii Sports',platform:'Wii',hours:2.1}
];
const palettes=[['#2b3d55','#141b26'],['#58392e','#221613'],['#35395c','#17192a'],['#474b50','#1d1f22'],['#4a3452','#201724'],['#574628','#231d10']];
const getSaved=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}};
const desktopData=window.arcade?.getInitialData?.();
const imported=(window.arcade?desktopData?.games||[]:window.ROM_MANIFEST||[]).map(g=>({...g,cover:g.cover||''}));
let games=window.arcade?[...imported]:getSaved('arcade.games',imported.length?imported:sample),favorites=new Set(desktopData?.favorites||getSaved('arcade.favorites',[])),recent=desktopData?.recent||getSaved('arcade.recent',[]),collections=desktopData?.collections||getSaved('arcade.collections',[]),expandedGroups=getSaved('arcade.expandedGroups',{}),activeCollection='',activePlatform='all',listMode=false,favAZ=true,appSettings=desktopData?.settings||{},recentClearedAt='';
window.arcadeTheme?.adopt(appSettings.theme);
// Browser preview only: merge the ROM manifest into the saved list (the desktop app's list is already the library)
if(imported.length&&!window.arcade){const demoTitles=new Set(sample.map(g=>g.title));games=games.filter(g=>g.path||!demoTitles.has(g.title));const byPath=new Map(games.map(x=>[x.path,x])),names=new Set(games.map(x=>x.title.toLowerCase()+'|'+x.platform));for(const g of imported){const old=byPath.get(g.path);if(old){old.platform=g.platform;old.title=g.title;continue}if(!names.has(g.title.toLowerCase()+'|'+g.platform))games.push(g)}try{localStorage.setItem('arcade.games',JSON.stringify(games))}catch{}}
// The desktop app keeps the games in library.json; a copy left in browser storage only takes up its small space
if(window.arcade)localStorage.removeItem('arcade.games');
const $=s=>document.querySelector(s);
// Hide images that fail to load. (Inline onerror handlers are blocked by the page security policy.)
document.addEventListener('error',e=>{if(e.target?.matches?.('img[data-hide-broken]'))e.target.remove()},true);
// In the desktop app the library lives in its file; the browser's storage only keeps it when there is no app
// (with thousands of games it would be several MB, written again on every change).
function save(){if(!window.arcade)try{localStorage.setItem('arcade.games',JSON.stringify(games))}catch{}try{localStorage.setItem('arcade.favorites',JSON.stringify([...favorites]));localStorage.setItem('arcade.recent',JSON.stringify(recent));localStorage.setItem('arcade.collections',JSON.stringify(collections))}catch{}window.arcade?.saveLibrary?.({games:games.map(g=>({...g,favorite:favorites.has(g.title)})),favorites:[...favorites],recent,collections,recentClearedAt})}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
// Arcade's own timer and the emulator's record count the same sessions, so take the larger one.
function playSeconds(g){const tracked=Number(g.playSeconds)>0?Number(g.playSeconds):Number(g.hours||0)*3600;return Math.max(tracked,Number(g.emulatorSeconds)||0)+(Number(g.recompSeconds)||0)}
// Recomp Launcher times the recomps it starts, so their time adds to the emulator's. A game with a recomp also
// shows on the Recomp console.
function gameConsoles(g){return g.recomps?.length&&g.platform!=='Recomp'?[g.platform,'Recomp']:[g.platform]}
function hrs(n,seconds=Number(n||0)*3600){if(seconds>0&&seconds<60)return '<1 min';if(seconds>=60&&seconds<3600)return `${Math.floor(seconds/60)} min`;const h=Number((seconds/3600).toFixed(1));return h===1?'1 hour':`${h} hours`}
function coverHTML(g){const p=palettes[Math.abs([...g.title].reduce((a,c)=>a+c.charCodeAt(0),0))%palettes.length];return g.cover?`<img src="${esc(g.cover)}" alt="" data-hide-broken>`:`<div class="cover-fallback" style="--c1:${p[0]};--c2:${p[1]}">${esc(g.title)}</div>`}
function playedLabel(date){const d=new Date(date||NaN);if(Number.isNaN(d.getTime()))return '';const day=x=>new Date(x.getFullYear(),x.getMonth(),x.getDate()).getTime(),now=new Date(),days=Math.round((day(now)-day(d))/864e5);if(days<=0)return 'Today';if(days===1)return 'Yesterday';if(days<7)return 'This week';if(days<14)return '1 week ago';if(days<28)return `${Math.floor(days/7)} weeks ago`;return d.toLocaleDateString('en-US',d.getFullYear()===now.getFullYear()?{month:'long'}:{month:'long',year:'numeric'})}
// Steam-style "Last played" text: Today, Yesterday, Nov 20 (adds the year when it isn't this year).
function lastPlayedText(date){const d=new Date(date||NaN);if(Number.isNaN(d.getTime()))return 'Never';const label=playedLabel(date);if(label==='Today'||label==='Yesterday')return label;return d.toLocaleDateString('en-US',d.getFullYear()===new Date().getFullYear()?{month:'short',day:'numeric'}:{month:'short',day:'numeric',year:'numeric'})}
const playedTime=g=>new Date(g.lastPlayed||0).getTime()||0;
// One collator compares names far faster than localeCompare, which matters when sorting 50,000 games
const titleOrder=new Intl.Collator().compare;
// Replaces an element's HTML only when it changed, so a redraw doesn't make the browser lay out a big sidebar again
function setHTML(selector,html){const box=$(selector);if(box._html!==html||box.innerHTML===''&&html){box._html=html;box.innerHTML=html}}
const byLastPlayed=(a,b)=>playedTime(b)-playedTime(a)||titleOrder(a.title,b.title);
// Games by title, for code that looks up many titles at once (favorites, collections, recent). Built at most once
// per run of code, then dropped, so it never goes stale.
let titleIndex=null;function byTitle(){if(!titleIndex){titleIndex=new Map();for(const g of games)if(!titleIndex.has(g.title))titleIndex.set(g.title,g);queueMicrotask(()=>{titleIndex=null})}return titleIndex}
function recentHTML(list){let previous='';return list.map((g,i)=>{const label=playedLabel(g.lastPlayed),shown=label===previous?'':label;previous=label;const art=i===0&&g.hero?`<img class="wide" src="${esc(g.hero)}" alt="">`:i===0&&g.cover?`<img class="backdrop" src="${esc(g.cover)}" alt=""><img class="front" src="${esc(g.cover)}" alt="">`:coverHTML(g);const info=i===0?`<div class="featured-info"><span class="play-button">▶</span><div><b>TIME PLAYED</b><span>Total: ${hrs(g.hours,playSeconds(g))}</span><span>Last played: ${lastPlayedText(g.lastPlayed)}</span></div></div>`:'';return `<div class="recent-item"><span class="recent-label">${shown}</span><article class="recent-card${i===0?' featured':''}" data-title="${esc(g.title)}" title="${esc(g.title)} · ${esc(g.platform)} · ${hrs(g.hours,playSeconds(g))} · Last played: ${lastPlayedText(g.lastPlayed)}"><div class="recent-cover">${art}</div>${info}</article></div>`}).join('')}
const libraryConsoles=consoleFilter($('#library-consoles'),'arcade.hiddenConsoles',{override:()=>activePlatform==='all'?null:activePlatform,onChange:()=>{activePlatform='all';render()}});
function updateShelfArrows(){const shelf=$('#recent');$('#recent-prev').disabled=shelf.scrollLeft<=0;$('#recent-next').disabled=shelf.scrollLeft+shelf.clientWidth>=shelf.scrollWidth-1}
 // The grid is drawn 240 cards at a time, the next ones as the end comes into view.
const CARD_BATCH=240,cardHTML=g=>`<article class="game-card" data-title="${esc(g.title)}" title="${esc(g.title)} · ${esc(g.platform)} · Last played: ${lastPlayedText(g.lastPlayed)}"><div class="cover">${coverHTML(g)}<button class="favorite-toggle ${favorites.has(g.title)?'on':''}" title="Toggle favorite">♥</button><span class="console-badge">${esc(g.platform.toUpperCase())}</span>${playSeconds(g)>0?`<span class="playtime">${hrs(g.hours,playSeconds(g))}</span>`:''}</div><div class="game-meta"><strong>${esc(g.title)}</strong><span>${esc(g.platform)}</span><span class="list-only">${playSeconds(g)>0?hrs(g.hours,playSeconds(g)):'Not played'}</span><span class="list-only">Last played: ${lastPlayedText(g.lastPlayed)}</span></div></article>`;let cardList=[],cardShown=0;
const cardMore=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting))moreCards()},{rootMargin:'1200px'});
function moreCards(){const box=$('#games'),next=cardList.slice(cardShown,cardShown+CARD_BATCH);cardShown+=next.length;box.querySelector('.cards-more')?.remove();box.insertAdjacentHTML('beforeend',next.map(cardHTML).join('')+(cardShown<cardList.length?'<i class="cards-more"></i>':''));const more=box.querySelector('.cards-more');if(more)cardMore.observe(more)}
function showCards(list){cardList=list;cardShown=0;$('#games').innerHTML='';moreCards()}
function render(){const q=$('#search').value.toLowerCase().trim(),inCollection=activeCollection?new Set(collections.find(c=>c.name===activeCollection)?.games||[]):null;let filtered=games.filter(g=>gameConsoles(g).some(libraryConsoles.shows)&&(!inCollection||inCollection.has(g.title))&&g.title.toLowerCase().includes(q));const sort=$('#sort').value;filtered.sort(sort==='name'?(a,b)=>titleOrder(a.title,b.title):sort==='platform'?(a,b)=>titleOrder(a.platform,b.platform)||titleOrder(a.title,b.title):sort==='recent'?byLastPlayed:(a,b)=>playSeconds(b)-playSeconds(a));
 $('#game-count').textContent=games.length;$('#visible-count').textContent=`(${filtered.length})`;$('#recent-count').textContent=`(${recent.length})`;
 $('#games').classList.toggle('list-view',listMode);showCards(filtered);
  $('#empty').classList.toggle('hidden',filtered.length>0);$('#empty p').textContent=games.length?(libraryConsoles.all()?'Try another search.':'Try another search, or tick more consoles.'):'Open Settings, choose your game folder and emulators, then press Scan for games.';$('#favorite-count').textContent=`(${[...favorites].filter(n=>byTitle().has(n)).length})`;setHTML('#favorites',[...favorites].map(n=>byTitle().get(n)).filter(Boolean).sort((a,b)=>favAZ?bySideName(a,b):playSeconds(b)-playSeconds(a)).map(sideRow).join('')||'<li class="side-hint">Star games to pin them here</li>');
 renderSidebar();
 libraryConsoles.refresh();
 const r=recent.map(n=>byTitle().get(n)).filter(Boolean).sort((a,b)=>playedTime(b)-playedTime(a));$('#recent').innerHTML=r.length?recentHTML(r):'<div style="color:var(--muted);font-size:12px;padding:25px 2px">Games you launch will appear here.</div>';
 // The Stats page is only worked out while it is shown (it goes through every game)
 if(currentPage==='stats')renderStats();updateShelfArrows();if(currentPage==='game')renderGame();
}
// renderStats lives in stats.js.
// Into Recent games once it has really started (not when the choice is cancelled or the launch fails)
// A scan's answer: the library, and Recent, favourites and collections as the scan left them (a renamed game keeps its place)
function takeScan(r){games=r.games;if(r.recent)recent=r.recent;if(r.favorites)favorites=new Set(r.favorites);if(r.collections)collections=r.collections}
function markPlayed(title){const g=games.find(x=>x.title===title);if(!g)return;recent=[title,...recent.filter(n=>n!==title)].slice(0,12);g.lastPlayed=new Date().toISOString();save();render();window.bigPicture?.refresh(title,true)}
async function launchWithEmulator(title,emulator){if(!window.arcade){alert('Game launching is available in the installed desktop app.');return}try{const result=await window.arcade.launch(title,emulator);markPlayed(title);$('#scan-status').textContent=isStore(result.emulator)?`Started in ${result.emulator}.`:`Launched with ${result.emulator}. Playtime will be saved when the emulator closes.`}catch(error){alert(error.message||String(error))}}
function launch(title){const g=games.find(x=>x.title===title);if(!g)return;const choices=playChoices(g);if(choices.length>1){showPlayChoices(g,choices);return}launchWithEmulator(title,choices[0]?.value||undefined)}
// Steam and Epic games start through their store, which keeps their playtime
const isStore=p=>p==='Steam'||p==='Epic Games';
// How a game can be played: its emulator (Fritchii or Lichii for Switch 2), and each of its recomps.
function playChoices(g){const c=[];
 if(isStore(g.platform))c.push({value:'',name:g.platform.toUpperCase(),text:`Launch through ${g.platform}`});
 else if(g.platform==='Switch 2')c.push({value:'Fritchii',name:'FRITCHII',text:'Launch with Fritchii'},{value:'Lichii',name:'LICHII',text:'Launch with Lichii'});
 else if(g.platform!=='Recomp'){const key=emulatorKeys.includes(g.platform)?g.platform:'RetroArch',file=((appSettings.emulators||{})[key]||'').split(/[\\/]/).pop().replace(/\.(exe|appimage)$/i,'');c.push({value:'',name:(file||(key==='RetroArch'?'RetroArch':'Emulator')).toUpperCase(),text:'Launch with the emulator'})}
 for(const r of g.recomps||[])c.push({value:'recomp:'+r.id,name:(r.name||'Recomp').toUpperCase(),text:'Play the PC recomp',recomp:true});
 return c}
function showPlayChoices(g,choices){const d=$('#switch-dialog'),recomp=choices.some(c=>c.recomp);d.dataset.title=g.title;
 d.querySelector('.eyebrow').textContent=`${g.platform.toUpperCase()} GAME`;d.querySelector('h2').textContent=recomp?'Choose how to play':'Choose your emulator';
 d.querySelector('.switch-hint').textContent=recomp?'Play it in an emulator, or as its PC recomp.':'Pick which emulator to use for this launch.';
 d.querySelector('.emulator-options').innerHTML=choices.map(c=>`<button data-emulator="${esc(c.value)}"${c.recomp?' class="is-recomp"':''}><b>${esc(c.name)}</b><span>${esc(c.text)}</span></button>`).join('');
 d.showModal();d.querySelector('.emulator-options button')?.focus()}
let searchTimer=0;$('#search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(render,games.length>2000?180:0)});$('#sort').addEventListener('change',render);$('#favorite-sort').onclick=()=>{favAZ=!favAZ;render()};$('#view-toggle').onclick=()=>{listMode=!listMode;render()};$('#clear-recent').onclick=()=>{recent=[];recentClearedAt=new Date().toISOString();save();render()};
// Sidebar: Steam-style sections, each a heading ("− 3DS (21)") over its games, listed by their proper names.
// Clicking a heading folds it; its SHOW button filters the library to it.
function sideName(g){return g.info?.name||g.title.replace(/^(.+?), (The|A|An)\b/i,'$2 $1').replace(/\s+-\s+/g,': ').replace(/[™®]/g,'').trim()}
// Sorting by name is the hot spot of a big library: the cleaned-up name is kept per game (worked out again only
// when the title or IGDB name changes), and one Intl.Collator compares them, far faster than localeCompare.
const sideCollator=new Intl.Collator(undefined,{sensitivity:'base'}),sideNames=new WeakMap();
function sideKey(g){const raw=g.title+'\u0000'+(g.info?.name||'');let k=sideNames.get(g);if(!k||k.raw!==raw){k={raw,name:sideName(g)};sideNames.set(g,k)}return k.name}
function bySideName(a,b){return sideCollator.compare(sideKey(a),sideKey(b))}
function sideRow(g){let now=false;try{now=currentPage==='game'&&currentGame===g.title}catch{}const name=sideName(g);return `<li><button class="side-game${now?' current':''}" data-game-select="${esc(g.title)}" title="${esc(name)}"><span class="side-icon">${g.cover?`<img src="${esc(g.cover)}" alt="" loading="lazy" data-hide-broken>`:esc(name.slice(0,1).toUpperCase())}</span><span class="side-name">${esc(name)}</span></button></li>`}
function sideSection(key,label,list,filter){const open=expandedGroups[key]??list.length<=150;return `<section class="side-section" data-key="${esc(key)}"><div class="side-heading" data-expand="${esc(key)}" role="button" aria-expanded="${open}"><span class="side-dash">${open?'−':'+'}</span><span>${esc(label)}</span><span class="heading-count">(${list.length})</span>${filter}</div>${open?`<ul class="side-games">${list.slice().sort(bySideName).map(sideRow).join('')}</ul>`:''}</section>`}
function renderSidebar(){
 // Consoles and collections share one list, in the order the player dragged them into (Favorites stays on top).
 const byPlatform={};for(const g of games)for(const p of gameConsoles(g))(byPlatform[p]||=[]).push(g);
 const sections=[...platforms.filter(p=>!hiddenConsoles.has(p)).map(p=>[p,byPlatform[p]||[]]).filter(x=>x[1].length).map(([p,list])=>({key:'console:'+p,html:sideSection('console:'+p,p,list,`<button type="button" class="side-filter${activePlatform===p?' on':''}" data-console="${esc(p)}" title="${activePlatform===p?'Show every game':`Show only ${esc(p)} games`}">${activePlatform===p?'SHOWN':'SHOW'}</button>`)})),
  ...collections.map((c,i)=>({key:'collection:'+c.name,html:sideSection('collection:'+c.name,c.name,c.games.map(n=>byTitle().get(n)).filter(Boolean).sort(bySideName),`<button type="button" class="side-filter${activeCollection===c.name?' on':''}" data-collection="${i}" title="${activeCollection===c.name?'Show every game':'Show only this collection'}">${activeCollection===c.name?'SHOWN':'SHOW'}</button>`)}))];
 const order=sideOrder||[],rank=k=>{const i=order.indexOf(k);return i<0?order.length:i};
 setHTML('#consoles',sections.map((s,i)=>[s,i]).sort((a,b)=>rank(a[0].key)-rank(b[0].key)||a[1]-b[1]).map(([s])=>s.html).join(''));
 $('#collections').innerHTML=''}
var sideOrder=getSaved('arcade.sideOrder',[]);
// Console sections removed from the sidebar (right-click › Remove from sidebar). New collection › Console brings them back.
var hiddenConsoles=new Set(getSaved('arcade.sidebarHiddenConsoles',[]));
function saveHiddenConsoles(){localStorage.setItem('arcade.sidebarHiddenConsoles',JSON.stringify([...hiddenConsoles]))}
// Hold the left button on a section's heading and drag it up or down to move it.
(()=>{const box=$('#consoles'),bar=document.querySelector('.sidebar');let drag=null,swallowClick=false;
 const clear=()=>box.querySelectorAll('.drop-before').forEach(s=>s.classList.remove('drop-before'));
 box.addEventListener('pointerdown',e=>{const head=e.target.closest('.side-heading');if(e.button!==0||!head||e.target.closest('button'))return;drag={sec:head.closest('.side-section'),y:e.clientY,scroll:bar.scrollTop,id:e.pointerId,moved:false,before:null}});
 box.addEventListener('pointermove',e=>{if(!drag)return;if(!drag.moved){if(Math.abs(e.clientY-drag.y)<6)return;drag.moved=true;try{box.setPointerCapture(drag.id)}catch{}drag.sec.classList.add('dragging');document.body.classList.add('side-dragging')}
  const r=bar.getBoundingClientRect();if(e.clientY<r.top+40)bar.scrollTop-=10;else if(e.clientY>r.bottom-40)bar.scrollTop+=10;
  // The heading follows the pointer (the list scrolling under it included).
  drag.sec.style.transform=`translateY(${e.clientY-drag.y+bar.scrollTop-drag.scroll}px)`;
  const others=[...box.querySelectorAll('.side-section')].filter(s=>s!==drag.sec);
  drag.before=others.find(s=>{const h=s.querySelector('.side-heading').getBoundingClientRect();return e.clientY<h.top+h.height/2})||null;
  clear();if(drag.before)drag.before.classList.add('drop-before');box.classList.toggle('drop-end',!drag.before)});
 // A cancelled drag (pointercancel) puts the heading back where it was; a release anywhere ends it
 const end=(commit=true)=>{if(!drag)return;const d=drag;drag=null;clear();box.classList.remove('drop-end');document.body.classList.remove('side-dragging');d.sec.classList.remove('dragging');d.sec.style.transform='';if(!d.moved||!commit)return;
  swallowClick=true;setTimeout(()=>{swallowClick=false},0);
  const keys=[...box.querySelectorAll('.side-section')].map(s=>s.dataset.key).filter(k=>k!==d.sec.dataset.key);
  const at=d.before?keys.indexOf(d.before.dataset.key):keys.length;keys.splice(at,0,d.sec.dataset.key);
  sideOrder=keys;localStorage.setItem('arcade.sideOrder',JSON.stringify(sideOrder));renderSidebar()};
 addEventListener('pointerup',()=>end());box.addEventListener('pointercancel',()=>end(false));
 box.addEventListener('click',e=>{if(swallowClick){e.stopPropagation();e.preventDefault()}},true)})();
function treeClick(e){const game=e.target.closest('[data-game-select]');if(game){openGame(game.dataset.gameSelect);return}const consoleButton=e.target.closest('[data-console]');if(consoleButton){activeCollection='';activePlatform=activePlatform===consoleButton.dataset.console?'all':consoleButton.dataset.console;setPage('library');render();return}const collectionButton=e.target.closest('[data-collection]');if(collectionButton){const name=collections[Number(collectionButton.dataset.collection)].name;activeCollection=activeCollection===name?'':name;activePlatform='all';setPage('library');render();return}const toggle=e.target.closest('[data-expand]');if(toggle){const key=toggle.dataset.expand;expandedGroups[key]=toggle.getAttribute("aria-expanded")!=="true";localStorage.setItem('arcade.expandedGroups',JSON.stringify(expandedGroups));renderSidebar()}}$('#consoles').addEventListener('click',treeClick);$('#collections').addEventListener('click',treeClick);
$('#favorites').addEventListener('click',treeClick);
$('#games').addEventListener('click',e=>{const card=e.target.closest('.game-card');if(!card)return;const title=card.dataset.title;if(e.target.closest('.favorite-toggle')){favorites.has(title)?favorites.delete(title):favorites.add(title);save();render()}else openGame(title)});
$('#recent').addEventListener('click',e=>{const card=e.target.closest('.recent-card');if(!card)return;if(e.target.closest('.play-button'))launch(card.dataset.title);else openGame(card.dataset.title)});
const collectionDialog=$('#collection-dialog');let editingCollection=null;
// One window for both: a new collection (title = a game to start it with), or adding games to an existing one (edit = its index).
// New collection can also bring back a console section removed from the sidebar
let collectionKind='collection';
function setCollectionKind(kind){collectionKind=kind;const consoles=kind==='console';
 document.querySelectorAll('#collection-kind [data-kind]').forEach(b=>b.classList.toggle('on',b.dataset.kind===kind));
 $('#collection-name-field').classList.toggle('hidden',consoles||!!editingCollection);$('#collection-form').elements.name.required=!consoles&&!editingCollection;
 $('#collection-filter').classList.toggle('hidden',consoles);$('#collection-games').classList.toggle('hidden',consoles);$('#collection-consoles').classList.toggle('hidden',!consoles);
 $('#collection-heading').textContent=editingCollection?`Add games to ${editingCollection.name}`:consoles?'Bring back a console':'New collection';
 $('#collection-help').textContent=editingCollection?'Tick the games to keep in this collection.':consoles?'Tick the consoles to show in the sidebar again.':'Choose the games to include. You can change this later.';
 $('#collection-submit').textContent=editingCollection?'SAVE':consoles?'BRING BACK':'CREATE COLLECTION'}
document.getElementById('collection-kind')?.addEventListener('click',e=>{const b=e.target.closest('[data-kind]');if(b)setCollectionKind(b.dataset.kind)});
function openCollectionDialog(title='',edit=-1){const c=collections[edit]||null;editingCollection=c;const form=$('#collection-form');form.reset();
 $('#collection-eyebrow').textContent=c?'COLLECTION':'MAKE IT YOURS';$('#collection-heading').textContent=c?`Add games to ${c.name}`:'New collection';
 $('#collection-name-field').classList.toggle('hidden',!!c);form.elements.name.required=!c;
 $('#collection-help').textContent=c?'Tick the games to keep in this collection.':'Choose the games to include. You can change this later.';
 $('#collection-submit').textContent=c?'SAVE':'CREATE COLLECTION';
 const removed=[...hiddenConsoles].filter(p=>games.some(g=>gameConsoles(g).includes(p))).sort((a,b)=>platforms.indexOf(a)-platforms.indexOf(b));
 $('#collection-kind').classList.toggle('hidden',!!c||!removed.length);
 $('#collection-consoles').innerHTML=removed.map(p=>`<label><input type="checkbox" name="console" value="${esc(p)}"><span>${esc(p)}</span><small>${games.filter(g=>gameConsoles(g).includes(p)).length} games</small></label>`).join('');
 setCollectionKind('collection');
 const order=games.map((g,i)=>[g,i]).sort((a,b)=>titleOrder(a[0].platform,b[0].platform)||bySideName(a[0],b[0]));
 const members=new Set(c?.games||[]);$('#collection-games').innerHTML=order.map(([g,i])=>`<label data-find="${esc((sideName(g)+' '+g.platform).toLowerCase())}"><input type="checkbox" name="member" value="${i}" ${(c?members.has(g.title):title===g.title)?'checked':''}><span>${esc(sideName(g))}</span><small>${esc(g.platform)}</small></label>`).join('');
 collectionDialog.showModal();(c?$('#collection-filter'):form.elements.name).focus()}
$('#collection-filter').addEventListener('input',e=>{const q=e.target.value.toLowerCase().trim();document.querySelectorAll('#collection-games label').forEach(l=>{l.classList.toggle('hidden',!!q&&!l.dataset.find.includes(q))})});
$('#close-collection').onclick=$('#cancel-collection').onclick=()=>collectionDialog.close();
$('#collection-form').addEventListener('submit',e=>{e.preventDefault();const d=new FormData(e.target);
 if(collectionKind==='console'){const back=d.getAll('console');if(!back.length)return;back.forEach(p=>hiddenConsoles.delete(p));saveHiddenConsoles();collectionDialog.close();e.target.reset();renderSidebar();render();return}const members=d.getAll('member').map(Number).map(i=>games[i]?.title).filter(Boolean);
 if(editingCollection){editingCollection.games=members;collectionDialog.close();save();render();return}
 const name=d.get('name').trim();if(collections.some(c=>c.name.toLowerCase()===name.toLowerCase())){alert('A collection with that name already exists.');return}collections.push({name,games:members});activeCollection=name;activePlatform='all';collectionDialog.close();e.target.reset();save();render()});
const contextMenu=$('#context-menu');function closeContext(){contextMenu.classList.add('hidden');contextMenu.innerHTML=''}function showContext(x,y,title='',collection=-1,consoleName=''){const c=collections[collection];contextMenu.dataset.collection=c?String(collection):'';contextMenu.dataset.console=consoleName;
 // Steam style: a blue Play button on top, short items, and collections in a submenu.
 const newItem='<button data-action="new-collection">New collection…</button>';
 contextMenu.innerHTML=consoleName?`<button data-action="show-console">Show only ${esc(consoleName)}</button><button data-action="remove-console" class="danger-item">Remove from sidebar</button>`:c?`<button data-action="add-games">Add games…</button><button data-action="show-collection">Show in library</button><button data-action="delete-collection" class="danger-item">Delete collection</button>`
  :title?`<button data-action="play" class="context-play"><svg viewBox="0 0 10 12" width="9" height="11" aria-hidden="true"><path d="M0 0l10 6-10 6z" fill="currentColor"/></svg>PLAY</button><button data-action="favorite">${favorites.has(title)?'Remove from Favorites':'Add to Favorites'}</button><div class="context-sub"><button type="button" class="context-more">Add to collection<span>›</span></button><div class="context-submenu">${collections.map((c,i)=>`<button data-action="collection" data-index="${i}">${esc(c.name)}${c.games.includes(title)?'<span class="context-check">✓</span>':''}</button>`).join('')}${collections.length?'<div class="context-line"></div>':''}${newItem}</div></div>${window.arcade?.deleteGame?'<div class="context-line"></div><button data-action="delete-game" class="danger-item">Delete game</button>':''}`
  :newItem;
 contextMenu.classList.remove('hidden','flip');
 const w=contextMenu.offsetWidth,h=contextMenu.offsetHeight;
 contextMenu.style.left=`${Math.max(4,Math.min(x,innerWidth-w-4))}px`;contextMenu.style.top=`${Math.max(4,Math.min(y,innerHeight-h-4))}px`;
 // Open the submenu to the left when there's no room on the right.
 contextMenu.classList.toggle('flip',Math.min(x,innerWidth-w-4)+w*2+8>innerWidth)}document.addEventListener('click',e=>{const b=e.target.closest('#context-menu [data-action]');if(!b){if(!e.target.closest('#context-menu'))closeContext();return}const title=contextMenu.dataset.title,action=b.dataset.action;if(action==='play')launch(title);else if(action==='details')openGame(title);else if(action==='delete-game')deleteGame(title);else if(action==='favorite'){favorites.has(title)?favorites.delete(title):favorites.add(title);save();render()}else if(action==='collection'){const c=collections[Number(b.dataset.index)];c.games.includes(title)?c.games=c.games.filter(g=>g!==title):c.games.push(title);save();render()}else if(action==='new-collection')openCollectionDialog(title);else if(action==='add-games')openCollectionDialog('',Number(contextMenu.dataset.collection));else if(action==='show-console'){activeCollection='';activePlatform=contextMenu.dataset.console;setPage('library');render()}else if(action==='remove-console'){const p=contextMenu.dataset.console;hiddenConsoles.add(p);saveHiddenConsoles();if(activePlatform===p)activePlatform='all';renderSidebar();render()}else if(action==='show-collection'||action==='delete-collection'){const c=collections[Number(contextMenu.dataset.collection)];if(c&&action==='show-collection'){activeCollection=c.name;activePlatform='all';setPage('library');render()}else if(c&&confirm(`Delete the collection "${c.name}"? Its games stay in your library.`)){collections.splice(collections.indexOf(c),1);if(activeCollection===c.name)activeCollection='';delete expandedGroups['collection:'+c.name];localStorage.setItem('arcade.expandedGroups',JSON.stringify(expandedGroups));save();render()}}closeContext()});$('#games').addEventListener('contextmenu',e=>{const card=e.target.closest('.game-card');if(!card)return;e.preventDefault();contextMenu.dataset.title=card.dataset.title;showContext(e.clientX,e.clientY,card.dataset.title)});// Right-click in the sidebar: a game's menu on a game, a collection's menu (show, delete) on its heading, and
// "New collection" anywhere else.
document.querySelector('.sidebar').addEventListener('contextmenu',e=>{if(e.target.closest('input'))return;e.preventDefault();const row=e.target.closest('[data-game-select]'),head=e.target.closest('[data-expand^="collection:"]'),consoleHead=e.target.closest('[data-expand^="console:"]');contextMenu.dataset.title=row?row.dataset.gameSelect:'';if(row)showContext(e.clientX,e.clientY,row.dataset.gameSelect);else if(head)showContext(e.clientX,e.clientY,'',collections.findIndex(c=>'collection:'+c.name===head.dataset.expand));else if(consoleHead)showContext(e.clientX,e.clientY,'',-1,consoleHead.dataset.expand.slice(8));else showContext(e.clientX,e.clientY)});
const switchDialog=$('#switch-dialog');$('#close-switch').onclick=()=>switchDialog.close();switchDialog.addEventListener('click',e=>{const button=e.target.closest('[data-emulator]');if(!button)return;const title=switchDialog.dataset.title;switchDialog.close();launchWithEmulator(title,button.dataset.emulator||undefined)});
// Asks first, like a torrent client: the game leaves the library (Favorites, Recent, collections too), and its
// files go to the Recycle Bin only when the box is ticked. Kept files are skipped by later scans.
let removedCount=desktopData?.removed||0;
const removeDialog=$('#remove-dialog');
function updateRemovedNote(){$('#removed-note').classList.toggle('hidden',!removedCount);$('#removed-note span').textContent=`${removedCount} removed ${removedCount===1?'game is':'games are'} skipped when scanning.`}
function deleteGame(title){if(!games.some(x=>x.title===title))return;removeDialog.dataset.title=title;$('#remove-title').textContent=title;$('#remove-files').checked=false;$('#confirm-remove').textContent='REMOVE';removeDialog.showModal();$('#cancel-remove').focus()}
$('#remove-files').onchange=e=>{$('#confirm-remove').textContent=e.target.checked?'DELETE':'REMOVE'};
$('#close-remove').onclick=$('#cancel-remove').onclick=()=>removeDialog.close();
$('#remove-form').addEventListener('submit',async e=>{e.preventDefault();const title=removeDialog.dataset.title,files=$('#remove-files').checked,button=$('#confirm-remove');button.disabled=true;
 try{removedCount=await window.arcade.deleteGame(title,files)}catch(err){alert(String(err));return}finally{button.disabled=false}
 removeDialog.close();const g=games.find(x=>x.title===title);if(g)games.splice(games.indexOf(g),1);favorites.delete(title);recent=recent.filter(t=>t!==title);for(const c of collections)c.games=c.games.filter(t=>t!==title);if(currentPage==='game'&&currentGame===title)setPage('library');updateRemovedNote();save();render()});
$('#restore-removed').onclick=async()=>{$('#scan-status').textContent='Bringing back removed games…';try{const back=await window.arcade.restoreRemoved();takeScan(back);if(back.pending?.length)window.pickGames?.(back.pending,'scan');removedCount=0;updateRemovedNote();render();$('#scan-status').textContent=`Scan complete · ${games.length} games in your library.`}catch(error){$('#scan-status').textContent=error.message||String(error)}};
updateRemovedNote();
function setPage(page){currentPage=page;document.querySelectorAll('[data-page]').forEach(x=>x.classList.toggle('active',x.dataset.page===(page==='game'?'library':page)));const library=page==='library',stats=page==='stats',settings=page==='settings';$('#game-page').classList.toggle('hidden',page!=='game');if(page!=='game')currentGame='';document.querySelector('.recent-section').classList.toggle('hidden',!library);document.querySelector('.library-section').classList.toggle('hidden',!library);$('#stats-page').classList.toggle('hidden',!stats);$('#settings-page').classList.toggle('hidden',!settings);document.getElementById('storage-page')?.classList.toggle('hidden',page!=='storage');if(page==='storage')window.renderStorage?.();if(settings)renderSettings();if(stats)renderStats?.();renderSidebar()}document.querySelectorAll('[data-page]').forEach(a=>a.addEventListener('click',()=>setPage(a.dataset.page)));
const collapsed=getSaved('arcade.collapsed',{});function updateCollapsed(){for(const key of ['favorites']){const heading=document.querySelector(`[data-collapse="${key}"]`),list=$(`#${key}`),closed=!!collapsed[key];list.classList.toggle('collapsed-list',closed);heading.querySelector(':scope > span:first-child').textContent=closed?'+':'−';heading.setAttribute('aria-expanded',String(!closed))}}document.querySelectorAll('[data-collapse]').forEach(h=>h.addEventListener('click',e=>{if(e.target.closest('button'))return;const k=h.dataset.collapse;collapsed[k]=!collapsed[k];localStorage.setItem('arcade.collapsed',JSON.stringify(collapsed));updateCollapsed()}));updateCollapsed();
$('#home-button').onclick=()=>{activePlatform='all';activeCollection='';$('#search').value='';setPage('library');render()};
const emulatorKeys=['3DS','DS','GameCube','Wii','Wii U','Switch','Switch 2 · Fritchii','Switch 2 · Lichii','PS2','PS3','Xbox','Xbox 360','RetroArch','RetroArch core','Recomp Launcher'];
function renderSettings(){renderIgdbSettings();const emulators=appSettings.emulators||{};$('#rom-root').value=appSettings.romRoot||'';$('#emulator-settings').innerHTML=emulatorKeys.map((key,i)=>`<label class="settings-field">${esc(key.toUpperCase())}<div class="path-picker"><input data-emulator-path="${esc(key)}" value="${esc(emulators[key]||'')}" placeholder="${key==='Recomp Launcher'?'Found by itself when installed':key==='RetroArch core'?(ARCADE_LINUX?'Select a core .so':'Select a core .dll'):(ARCADE_LINUX?'Path to emulator':'Path to emulator .exe')}"><button type="button" data-browse="${esc(key)}">BROWSE</button></div><small class="path-missing hidden">Not found on this PC. Browse to where it is now.</small></label>`).join('');markMissingPaths()}
// Saved emulator paths whose file isn't there any more (moved or uninstalled) are marked, never emptied
async function markMissingPaths(){if(!window.arcade?.pathsExist)return;const inputs=[...document.querySelectorAll('[data-emulator-path]')];
 try{const found=await window.arcade.pathsExist(inputs.map(i=>i.value));inputs.forEach((i,n)=>{const missing=!!i.value.trim()&&!found[n];i.classList.toggle('missing',missing);i.closest('.settings-field')?.querySelector('.path-missing')?.classList.toggle('hidden',!missing)})}catch{}}
document.getElementById('emulator-settings')?.addEventListener('change',e=>{if(e.target.matches('[data-emulator-path]'))markMissingPaths()});
$('#emulator-settings').addEventListener('click',async e=>{const button=e.target.closest('[data-browse]');if(!button||!window.arcade)return;const selected=await window.arcade.browseExecutable();if(selected){$(`[data-emulator-path="${CSS.escape(button.dataset.browse)}"]`).value=selected;markMissingPaths()}});
$('#browse-rom-root').onclick=async()=>{if(!window.arcade)return;const selected=await window.arcade.browseFolder();if(selected)$('#rom-root').value=selected};
$('#save-settings').onclick=async()=>{appSettings.romRoot=$('#rom-root').value.trim();appSettings.emulators=appSettings.emulators||{};document.querySelectorAll('[data-emulator-path]').forEach(input=>appSettings.emulators[input.dataset.emulatorPath]=input.value.trim());if(window.arcade)appSettings=await window.arcade.saveSettings(appSettings);for(const k in gameDetails)delete gameDetails[k];// the emulator a game page shows may have changed
$('#scan-status').textContent='Settings saved on this PC.'};
$('#scan-games').onclick=async()=>{if(!window.arcade){$('#scan-status').textContent='Scanning is available in the desktop app.';return}await $('#save-settings').onclick();$('#scan-status').textContent='Scanning game folders, Steam and Epic Games…';try{const found=await window.arcade.scan();takeScan(found);render();if(found.pending?.length)window.pickGames?.(found.pending,'scan');$('#scan-status').textContent=`Scan complete · ${games.length} games in your library.`}catch(error){$('#scan-status').textContent=error.message||String(error)}};
window.arcade?.onPlaytime?.(update=>{const g=games.find(x=>x.title===update.title);if(g){g.hours=update.hours;g.playSeconds=update.seconds??Math.round(update.hours*3600);g.emulatorSeconds=update.emulatorSeconds||0;g.recompSeconds=update.recompSeconds||0;g.lastPlayed=update.lastPlayed||new Date().toISOString();if(update.sessions)g.sessions=update.sessions}recent=update.recent||recent;save();render();window.bigPicture?.refresh(update.title,true)});
// ---------- Game page ----------
let currentPage='library',currentGame='',saveTimer=0;const gameDetails={};
const LANGUAGES={En:'English',Fr:'French',De:'German',Es:'Spanish',It:'Italian',Nl:'Dutch',Pt:'Portuguese',Ru:'Russian',Ja:'Japanese',Ko:'Korean',Zh:'Chinese','Zh-Hans':'Chinese (Simplified)','Zh-Hant':'Chinese (Traditional)',Sv:'Swedish',Da:'Danish',No:'Norwegian',Fi:'Finnish',Pl:'Polish'};
const REGION=/^(Europe|USA|Japan|World|Australia|Asia|Korea|China|France|Germany|Spain|Italy|UK|Canada|Brazil)(,\s*(Europe|USA|Japan|World|Australia|Asia|Korea|China|France|Germany|Spain|Italy|UK|Canada|Brazil))*$/;
// Facts written in the ROM file name, e.g. "Game (Europe) (En,Fr,De) (Rev 1).cci" or "Game + Update 3.2.0 + DLC.nup".
function fileFacts(g){if(isStore(g.platform))return {region:'',languages:[],revision:'',update:'',dlc:false,format:'PC game'};const name=(g.path||'').split(/[\\/]/).pop()||'',groups=[...name.matchAll(/\(([^)]*)\)/g)].map(m=>m[1]);
 const region=groups.find(x=>REGION.test(x))||({US:'USA',USA:'USA',EU:'Europe',EUR:'Europe',JP:'Japan',JPN:'Japan'})[(name.match(/\[(US|USA|EU|EUR|JP|JPN)\]/i)||[])[1]?.toUpperCase()]||'';
 const langs=groups.find(x=>!REGION.test(x)&&/^[A-Z][a-z](-[A-Z][a-z]+)?(,[A-Z][a-z](-[A-Z][a-z]+)?)*$/.test(x));
 const ext=(name.match(/\.([a-z0-9]{2,5})$/i)||[])[1];
 return {region,languages:langs?langs.split(',').map(c=>LANGUAGES[c]||c):[],revision:groups.find(x=>/^Rev \d+$/i.test(x))||'',update:(name.match(/\+\s*Update\s+([\d.]+)/i)||[])[1]||'',dlc:/\+\s*DLC\b/i.test(name),format:ext?ext.toUpperCase():(g.path?'Game folder':'')}}
function paletteFor(g){return palettes[Math.abs([...g.title].reduce((a,c)=>a+c.charCodeAt(0),0))%palettes.length]}
function formatSize(bytes){if(!(bytes>0))return '';const units=['B','KB','MB','GB','TB'];let i=0,n=bytes;while(n>=1024&&i<units.length-1){n/=1024;i++}return `${n.toFixed(n<10&&i>0?1:0)} ${units[i]}`}
function idLabel(g){return g.platform==='Steam'?'Steam app ID':g.platform==='Epic Games'?'Epic app':['GameCube','Wii'].includes(g.platform)?'Disc ID':g.platform==='PS2'?'Disc serial':g.platform==='DS'?'Game code':'Title ID'}
// Games arrive without their description and with one screenshot (startup stays quick with huge libraries);
// the rest is fetched when the game is opened. Resolves true when something was filled in.
async function gameExtras(g){if(!g?.slim||!window.arcade?.gameExtras)return false;if(!g.extrasLoading)g.extrasLoading=window.arcade.gameExtras(g.title).then(x=>{if(x){if(x.summary&&g.info)g.info.summary=x.summary;if(Array.isArray(x.screenshots))g.screenshots=x.screenshots}delete g.slim;return true}).catch(()=>false).finally(()=>{delete g.extrasLoading});return g.extrasLoading}
function openGame(title){const game=games.find(g=>g.title===title);if(!game)return;currentGame=title;addonsOpen=false;setPage('game');window.scrollTo(0,0);renderGame();gameExtras(game).then(filled=>{if(filled&&currentGame===title)renderGame()});
 loadCompat(title);loadAddons(title);if(window.arcade?.gameDetails&&!gameDetails[title])window.arcade.gameDetails(title).then(d=>{gameDetails[title]=d||{};if(currentGame===title)renderGame()}).catch(()=>{gameDetails[title]={}})}
function saveSoon(){clearTimeout(saveTimer);saveTimer=setTimeout(save,500)}
function renderGame(){const g=games.find(x=>x.title===currentGame);if(!g)return;const f=fileFacts(g),d=gameDetails[g.title],desktop=!!window.arcade,p=paletteFor(g);
 const hero=$('#game-hero');hero.style.setProperty('--c1',p[0]);hero.style.setProperty('--c2',p[1]);hero.querySelector('.hero-art')?.remove();hero.classList.toggle('has-banner',!!g.hero);if(g.hero||g.cover)hero.insertAdjacentHTML('afterbegin',`<img class="hero-art${g.hero?' banner':''}" src="${esc(g.hero||g.cover)}" alt="" data-hide-broken>`);
 $('#game-poster').innerHTML=coverHTML(g);$('#game-console').textContent=g.platform.toUpperCase();$('#game-title').textContent=g.info?.name||g.title;
 const a=gameAddons[g.title];
 $('#game-chips').innerHTML=[f.region,f.languages.length>1?`${f.languages.length} languages`:f.languages[0],...(a?[versionLabel(a.version),a.count&&(a.uncounted?'+ DLC':`+${a.count} DLC`)]:[f.revision,f.update&&`Update ${f.update}`,f.dlc&&'DLC included']),f.format].filter(Boolean).map(x=>`<span>${esc(x)}</span>`).join('');
 renderAddons(g,f,d);
 const seconds=playSeconds(g);$('#game-last').textContent=lastPlayedText(g.lastPlayed);$('#game-time').textContent=seconds>0?hrs(g.hours,seconds):'Not played yet';$('#game-emulator').previousElementSibling.textContent=isStore(g.platform)?'LAUNCHER':'EMULATOR';$('#game-emulator').textContent=d?(d.emulator||'Not set'):(desktop?'…':'—');
 $('#game-favorite').classList.toggle('on',favorites.has(g.title));$('#game-favorite').title=favorites.has(g.title)?'Remove from Favorites':'Add to Favorites';$('#game-folder').disabled=!desktop||!g.path;$('#game-banner').classList.toggle('hidden',!desktop||!igdbState.hasSgdbKey);
 const info=g.info||{};$('#game-summary').textContent=info.summary||'';
 const about=[['Released',info.released?new Date(info.released+'T00:00:00').toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric'}):''],['Genres',(info.genres||[]).join(', ')],['Developer',info.developer],['Publisher',info.publisher],['Rating',info.rating?`${info.rating} / 100`:''],['Console',g.platform],['Region',f.region],['Languages',f.languages.join(', ')],['Format',f.format||'—'],['Size',d?formatSize(d.size)||'—':(desktop?'Checking…':'Desktop app only')],[idLabel(g),d?d.titleId||'—':(desktop?'Checking…':'Desktop app only'),'mono'],['File',g.path||'No file saved','mono wide']];
 $('#game-about').innerHTML=about.filter(([,v])=>v).map(([k,v,cls=''])=>`<div class="${cls.includes('wide')?'wide':''}"><dt>${esc(k)}</dt><dd class="${cls.includes('mono')?'mono':''}">${esc(v)}</dd></div>`).join('');
 $('#game-source').innerHTML=desktop?`${info.igdbId?`<span>Game info from <button type="button" class="link-button" data-external="${esc(info.url||'https://www.igdb.com')}">IGDB</button></span>`:'<span>No game info yet. Add your IGDB keys in Settings, then press Get game info.</span>'}<button type="button" class="link-button" data-fix-match>${info.igdbId?'Wrong game?':'Find it on IGDB'}</button>`:'';
 const shots=g.screenshots||[];$('#shots-panel').classList.toggle('hidden',!shots.length);$('#game-shots').innerHTML=shots.map(s=>`<button type="button" data-shot="${esc(s)}"><img src="${esc(s)}" alt="" loading="lazy"></button>`).join('');
 const sessions=[...(g.sessions||[])].reverse(),arcadeSeconds=Number(g.playSeconds)||0,emuSeconds=Number(g.emulatorSeconds)||0,recompSeconds=Number(g.recompSeconds)||0;
 let activity=`<div class="activity-summary"><div><b>${arcadeSeconds?hrs(0,arcadeSeconds):'—'}</b><span>Launched from Arcade</span></div>${g.platform==='Recomp'?'':`<div><b>${emuSeconds?hrs(0,emuSeconds):'—'}</b><span>${isStore(g.platform)?`${esc(g.platform)}'s own record`:"Emulator's own record"}</span></div>`}${g.recomps?.length?`<div><b>${recompSeconds?hrs(0,recompSeconds):'—'}</b><span>Played as the recomp</span></div>`:''}<div><b>${sessions.length}</b><span>Arcade sessions</span></div></div>`;
 if(sessions.length){let previous='';for(const s of sessions.slice(0,40)){const t=new Date(s.start),day=t.toLocaleDateString('en-US',t.getFullYear()===new Date().getFullYear()?{month:'long',day:'numeric'}:{month:'long',day:'numeric',year:'numeric'}).toUpperCase();if(day!==previous){activity+=`<div class="activity-day">${esc(day)}</div>`;previous=day}
  activity+=`<div class="activity-row"><span class="activity-icon">▶</span><div><strong>Played for ${hrs(0,s.seconds)}</strong><span>Started ${t.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'})}${s.emulator?` · ${esc(s.emulator)}`:''}</span></div></div>`}}
 else activity+=`<p class="empty-note">No sessions logged yet. Each time you launch this game from Arcade, the session and how long it lasted appear here.${emuSeconds?' Time played outside Arcade is included in the total above.':''}</p>`;
 $('#game-activity').innerHTML=activity;
 const ready=[['Game file',!desktop?null:d?d.exists:undefined,d?.exists?(d.isFolder?'Folder found':'Found'):'Not found at its saved location'],[isStore(g.platform)?'Launcher':'Emulator',!desktop?null:d?d.emulatorFound:undefined,d?.emulatorFound?`${d.emulator} found`:d?.emulator?`${d.emulator} not found`:'Not set']];
 $('#game-ready').innerHTML=ready.map(([label,ok,text])=>`<div class="ready-row"><div><strong>${label}</strong><span>${ok===null?'Desktop app only':ok===undefined?'Checking…':esc(text)}</span></div>${label==='Emulator'&&ok===false?'<button type="button" class="link-button" data-open-settings>Settings</button>':''}<span class="ready-mark ${ok?'ok':ok===false?'bad':'wait'}">${ok?'<svg viewBox="0 0 16 16" width="12" height="12"><path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>':ok===false?'!':''}</span></div>`).join('');
 renderCompat(g);
 document.querySelectorAll('#runs-options [data-runs]').forEach(b=>b.classList.toggle('selected',b.dataset.runs===g.runsRating));
 if(document.activeElement!==$('#runs-note'))$('#runs-note').value=g.runsNote||'';if(document.activeElement!==$('#game-notes'))$('#game-notes').value=g.notes||'';
 $('#game-collections').innerHTML=collections.map((c,i)=>`<button type="button" class="${c.games.includes(g.title)?'in':''}" data-toggle-collection="${i}">${c.games.includes(g.title)?'✓ ':''}${esc(c.name)}</button>`).join('')+'<button type="button" data-new-collection>＋ New collection</button>'}
// ---------- Version, updates and DLC ----------
const gameAddons={};let addonsOpen=false;
const versionLabel=v=>/^Update /.test(v)?v:`Version ${v}`;
// Looked up again each time the page opens, since files and emulator installs change
function loadAddons(title){window.arcade?.gameAddons?.(title).then(a=>{if(!a)return;gameAddons[title]=a;if(currentGame===title)renderGame()}).catch(console.error)}
function renderAddons(g,f,d){const a=gameAddons[g.title],panel=$('#addons-panel'),button=$('#game-addons-button');
 $('#game-version').textContent=a?a.version:(window.arcade?'…':'—');
 const count=a?(a.uncounted?'DLC':`${a.count} DLC`):'';
 button.classList.toggle('hidden',!a||!a.hasDlc);button.disabled=!a?.dlc.length;button.setAttribute('aria-expanded',String(addonsOpen&&!!a?.dlc.length));
 $('#game-addons-count').textContent=a?.dlc.length?count:'No DLC found';
 panel.classList.toggle('hidden',!a);if(!a){$('#game-addons').innerHTML='';delete $('#game-addons').dataset.html;return}
 const row=(name,detail,status,ready)=>`<div class="addon-row"><div><b>${esc(name)}</b><span>${esc(detail)}</span></div><em class="${ready?'ok':''}">${esc(status)}</em></div>`;
 const base=[a.base&&(/^\d/.test(a.base)?`v${a.base}`:a.base),f.format,d?formatSize(d.size):''].filter(Boolean).join(' · ');
 const total=a.uncounted?'You have DLC':`You have ${a.count} DLC${a.count===1?'':'s'}`;
 const html=row('Base game',base,d&&!d.exists?'Not found':'Found',!d||d.exists)+a.updates.map(u=>row(u.name,u.detail,u.status,u.ready)).join('')+
  (a.dlc.length?`<details class="addon-dlc"${addonsOpen?' open':''}><summary><i>›</i><div><b>${total}</b><span>Click to ${addonsOpen?'hide':'see'} ${!a.uncounted&&a.count===1?'it':'them'}</span></div></summary>${a.dlc.map(x=>row(x.name,x.detail,x.status,x.ready)).join('')}</details>`
  :`<p class="addon-none">${a.hasDlc?'No DLC found for this game.':g.platform==='Xbox'?'Arcade can\'t see updates or DLC inside xemu\'s virtual hard disk.':'This console has no updates or DLC.'}</p>`)+
  (a.note?`<p class="addon-none">${esc(a.note)}</p>`:'');
 const box=$('#game-addons');if(box.dataset.html!==html){box.dataset.html=html;box.innerHTML=html}}
function setAddonsOpen(open){if(open===addonsOpen)return;addonsOpen=open;if(currentGame)renderGame()}
$('#game-addons-button').onclick=()=>{setAddonsOpen(!addonsOpen);if(addonsOpen)$('#addons-panel').scrollIntoView({behavior:'smooth',block:'nearest'})};
$('#game-addons').addEventListener('click',e=>{if(!e.target.closest('summary'))return;e.preventDefault();setAddonsOpen(!addonsOpen)});
$('#game-back').onclick=()=>setPage('library');
$('#game-play').onclick=()=>launch(currentGame);
$('#game-favorite').onclick=()=>{favorites.has(currentGame)?favorites.delete(currentGame):favorites.add(currentGame);save();render()};
$('#game-folder').onclick=async()=>{if(!(await window.arcade?.showInFolder?.(currentGame)))alert('The game file could not be found at its saved location.')};
$('#runs-options').addEventListener('click',e=>{const b=e.target.closest('[data-runs]'),g=games.find(x=>x.title===currentGame);if(!b||!g)return;g.runsRating=g.runsRating===b.dataset.runs?'':b.dataset.runs;save();renderGame()});
for(const [id,key] of [['#runs-note','runsNote'],['#game-notes','notes']])$(id).addEventListener('input',e=>{const g=games.find(x=>x.title===currentGame);if(g){g[key]=e.target.value;saveSoon()}});
$('#game-collections').addEventListener('click',e=>{const g=games.find(x=>x.title===currentGame);if(!g)return;if(e.target.closest('[data-new-collection]')){openCollectionDialog(g.title);return}const b=e.target.closest('[data-toggle-collection]');if(!b)return;const c=collections[Number(b.dataset.toggleCollection)];c.games=c.games.includes(g.title)?c.games.filter(t=>t!==g.title):[...c.games,g.title];save();render()});
$('#game-ready').addEventListener('click',e=>{if(e.target.closest('[data-open-settings]'))setPage('settings')});
// Escape or the mouse's back button returns to the library, like a browser.
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&currentPage==='game'&&!document.querySelector('dialog[open]')&&!['TEXTAREA','INPUT'].includes(document.activeElement?.tagName))setPage('library')});
document.addEventListener('mouseup',e=>{if(e.button===3&&currentPage==='game'&&!document.querySelector('dialog[open]')&&!document.body.classList.contains('bp-on')){e.preventDefault();setPage('library')}});
window.addEventListener('beforeunload',()=>{clearTimeout(saveTimer);save()});
// ---------- Compatibility (from the emulator projects' public lists) ----------
const compatState={};
// Each request gets a number, so an older answer that arrives late can't replace a newer one.
function loadCompat(title,refresh=false){if(!window.arcade?.compatibility)return;const token=(compatState[title]?.token||0)+1;compatState[title]={loading:true,data:compatState[title]?.data,token};if(currentGame===title)renderCompat(games.find(g=>g.title===title));
 window.arcade.compatibility(title,refresh).then(d=>{if(compatState[title]?.token===token)compatState[title]={data:d,token}}).catch(e=>{if(compatState[title]?.token===token)compatState[title]={error:String(e.message||e).replace(/^Error invoking remote method '[^']+': (Error: )?/,''),data:compatState[title]?.data,token}}).finally(()=>{if(currentGame===title&&compatState[title]?.token===token)renderCompat(games.find(g=>g.title===title))})}
function renderCompat(g){const box=$('#game-compat');if(!g||!window.arcade){box.innerHTML='';return}const s=compatState[g.title]||{},d=s.data;
 if(g.platform==='Switch'){box.innerHTML='<p class="compat-note">Eden has no public compatibility list, so only your own rating below is shown.</p>';return}
 if(g.platform==='DS'){box.innerHTML='<p class="compat-note">melonDS has no public compatibility list. It runs nearly every DS game, so only your own rating below is shown.</p>';return}
 if(!d){box.innerHTML=s.error?`<p class="compat-note">Could not check the compatibility list: ${esc(s.error)} <button type="button" class="link-button" data-compat-refresh>Try again</button></p>`:'<p class="compat-note">Checking the emulator\'s compatibility list…</p>';return}
 if(d.none){box.innerHTML='<p class="compat-note">No compatibility list is available for this console.</p>';return}
 const checked=new Date(d.checkedAt).toLocaleDateString('en-US',{month:'short',day:'numeric'});
 // Only mention the listed name when it really differs, not just by accents, ™ or punctuation.
 const plainName=t=>String(t||'').normalize('NFD').replace(/[^\p{L}\p{N}]/gu,'').toLowerCase();
 box.innerHTML=`<div class="compat-head"><span class="compat-badge"><i class="dot ${esc(d.level)}"></i>${esc(d.label)}</span><span class="compat-source">${esc(d.source)}${d.listedAs&&plainName(d.listedAs)!==plainName(g.info?.name||g.title)?` · listed as ${esc(d.listedAs)}`:''}</span></div>`+
  (d.summary||d.best?`<p class="compat-note">${[d.summary,d.best].filter(Boolean).map(esc).join('<br>')}</p>`:'')+
  (d.problems?.length?`<h5>Known problems</h5>${d.problems.map(p=>`<div class="compat-problem"><strong>${esc(p.title)}</strong>${p.detail?`<span>${esc(p.detail)}</span>`:''}</div>`).join('')}`:'')+
  (d.lastTest?`<h5>Latest test report</h5><div class="compat-test"><b>${esc([d.lastTest.version,d.lastTest.system].filter(Boolean).join(' · '))}</b>${esc(d.lastTest.result||'No notes.')}</div>`:'')+
  `<div class="compat-foot">${d.url?`<button type="button" class="link-button" data-external="${esc(d.url)}">Open on ${esc(d.source)}</button>`:''}<span>Checked ${checked}${d.stale?' · offline, showing the last result':''}</span><button type="button" class="link-button" data-compat-refresh>${s.loading?'Checking…':'Check again'}</button></div>`}
document.addEventListener('click',e=>{if(e.target.closest('[data-compat-refresh]')&&currentGame)loadCompat(currentGame,true)});
// ---------- IGDB ----------
let igdbState=desktopData?.igdb||{clientId:'',hasSecret:false};
function igdbStatus(text){$('#igdb-status').textContent=text}
function renderIgdbSettings(){$('#sgdb-key').placeholder=igdbState.hasSgdbKey?'Saved (hidden) · type a new one to replace it':'Paste your SteamGridDB API key';$('#igdb-client-id').value=igdbState.clientId||'';$('#igdb-client-secret').placeholder=igdbState.hasSecret?'Saved (hidden) · type a new one to replace it':'Paste your Client Secret'}
document.addEventListener('click',e=>{const link=e.target.closest('[data-external]');if(link){e.preventDefault();window.arcade?.openExternal?.(link.dataset.external)}});
$('#igdb-save').onclick=async()=>{if(!window.arcade){igdbStatus('Available in the desktop app.');return}const id=$('#igdb-client-id').value.trim(),secret=$('#igdb-client-secret').value,key=$('#sgdb-key').value.trim(),messages=[];igdbStatus('Checking your keys…');
 if(id!==(igdbState.clientId||'')||secret){const r=await window.arcade.igdbSetKeys({clientId:id,clientSecret:secret});igdbState={...igdbState,...r};messages.push(r.ok?'IGDB keys work.':r.error)}
 if(key){const r=await window.arcade.sgdbSetKey(key);igdbState={...igdbState,...r};messages.push(r.ok?'SteamGridDB key works.':r.error)}
 $('#igdb-client-secret').value='';$('#sgdb-key').value='';renderIgdbSettings();igdbStatus(messages.length?messages.join(' ')+(messages.every(m=>/works\.$/.test(m))?' Press Get game info.':''):'Nothing new to save.')};
window.arcade?.onGameUpdated?.(u=>{const g=games.find(x=>x.title===u.title);if(!g)return;Object.assign(g,{cover:u.cover,hero:u.hero,heroSource:u.heroSource,heroPinned:u.heroPinned,screenshots:u.screenshots,info:u.info,infoMiss:u.infoMiss,heroMiss:u.heroMiss,slim:undefined});renderSoon();window.bigPicture?.refresh(u.title,false)});
// Game info arrives game by game: the page is redrawn at most every 2 seconds, not after each one
let renderTimer=0;function renderSoon(){if(renderTimer)return;renderTimer=setTimeout(()=>{renderTimer=0;render();if(currentPage==='game'&&currentGame)renderGame?.()},2000)}
// Fixing a wrong match by hand.
const matchDialog=$('#match-dialog');
async function searchMatches(){const results=$('#match-results');results.innerHTML='<p>Searching IGDB…</p>';try{const list=await window.arcade.igdbCandidates($('#match-query').value.trim(),matchDialog.dataset.title);
 results.innerHTML=list.length?list.map(c=>`<button type="button" data-igdb-id="${c.id}">${c.thumb?`<img src="${esc(c.thumb)}" alt="">`:'<span class="no-thumb"></span>'}<div><strong>${esc(c.name)}</strong><span>${[c.year,c.onPlatform?'Same console':'Other console'].filter(Boolean).join(' · ')}</span></div></button>`).join(''):'<p>Nothing found. Try a shorter or different name.</p>'}
 catch(error){results.innerHTML=`<p>${esc(String(error.message||error).replace(/^Error invoking remote method '[^']+': (Error: )?/,''))}</p>`}}
function openMatch(title){const g=games.find(x=>x.title===title);if(!g)return;matchDialog.dataset.title=g.title;$('#match-query').value=g.info?.name||g.title;$('#match-results').innerHTML='';matchDialog.showModal();searchMatches()}
document.addEventListener('click',e=>{if(e.target.closest('[data-fix-match]'))openMatch(currentGame)
 const shot=e.target.closest('[data-shot]');if(shot){const list=(games.find(g=>g.title===currentGame)?.screenshots)||[shot.dataset.shot];showShot(list,Math.max(0,list.indexOf(shot.dataset.shot)));$('#shot-dialog').showModal()}});
// Screenshot viewer: arrows (or ← → and the mouse wheel) go through the game's screenshots, the strip below jumps to one,
// and a click anywhere else or Esc closes it.
let shotList=[],shotIndex=0;
function showShot(list,i){shotList=list;shotIndex=(i+list.length)%list.length;$('#shot-image').src=list[shotIndex];$('#shot-count').textContent=`${shotIndex+1} / ${list.length}`;
 const many=list.length>1;$('#shot-prev').classList.toggle('hidden',!many);$('#shot-next').classList.toggle('hidden',!many);$('#shot-count').classList.toggle('hidden',!many);
 $('#shot-strip').innerHTML=many?list.map((s,n)=>`<button type="button" class="${n===shotIndex?'on':''}" data-shot-go="${n}"><img src="${esc(s)}" alt=""></button>`).join(''):'';
 $('#shot-strip').querySelector('.on')?.scrollIntoView({block:'nearest',inline:'center'})}
$('#shot-dialog').addEventListener('click',e=>{const go=e.target.closest('[data-shot-go]');if(go){showShot(shotList,Number(go.dataset.shotGo));return}if(e.target.closest('#shot-prev')){showShot(shotList,shotIndex-1);return}if(e.target.closest('#shot-next')){showShot(shotList,shotIndex+1);return}$('#shot-dialog').close()});
$('#shot-dialog').addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();showShot(shotList,shotIndex+(e.key==='ArrowRight'?1:-1))}});
$('#shot-dialog').addEventListener('wheel',e=>{if(shotList.length<2)return;e.preventDefault();showShot(shotList,shotIndex+(e.deltaY>0?1:-1))},{passive:false});
$('#close-match').onclick=()=>matchDialog.close();
// Choosing a banner by hand.
const bannerDialog=$('#banner-dialog');
$('#game-banner').onclick=async()=>{if(!window.arcade)return;const g=games.find(x=>x.title===currentGame);if(!g)return;bannerDialog.dataset.title=g.title;const box=$('#banner-results');box.innerHTML='<p>Loading banners from SteamGridDB…</p>';bannerDialog.showModal();
 try{const list=await window.arcade.sgdbChoices(g.title);box.innerHTML=(list.length?'':'<p>SteamGridDB has no banners for this game yet.</p>')+list.map(b=>`<button type="button" class="${b.current?'current':''}" data-hero-id="${b.id}" title="${b.width}×${b.height}"><img src="${esc(b.thumb)}" alt="" loading="lazy"></button>`).join('')+`<button type="button" data-hero-id="none" class="${!g.hero?'current':''}">No banner · blurred cover</button>`}
 catch(error){box.innerHTML=`<p>${esc(String(error.message||error).replace(/^Error invoking remote method '[^']+': (Error: )?/,''))}</p>`}};
$('#close-banner').onclick=()=>bannerDialog.close();
$('#banner-results').addEventListener('click',async e=>{const b=e.target.closest('[data-hero-id]');if(!b)return;$('#banner-results').innerHTML='<p>Downloading banner…</p>';try{const u=await window.arcade.sgdbPick(bannerDialog.dataset.title,b.dataset.heroId==='none'?'none':Number(b.dataset.heroId));const g=games.find(x=>x.title===u.title);if(g)Object.assign(g,{hero:u.hero,heroSource:u.heroSource,heroPinned:u.heroPinned,heroMiss:u.heroMiss});window.bannerFixed?.(u.title);bannerDialog.close();render()}catch(error){$('#banner-results').innerHTML=`<p>${esc(String(error.message||error).replace(/^Error invoking remote method '[^']+': (Error: )?/,''))}</p>`}});
$('#match-form').addEventListener('submit',e=>{e.preventDefault();searchMatches()});
$('#match-results').addEventListener('click',async e=>{const b=e.target.closest('[data-igdb-id]');if(!b)return;$('#match-results').innerHTML='<p>Downloading art and details…</p>';try{const u=await window.arcade.igdbApply(matchDialog.dataset.title,Number(b.dataset.igdbId));const g=games.find(x=>x.title===u.title);if(g)Object.assign(g,{cover:u.cover,hero:u.hero,heroSource:u.heroSource,heroPinned:u.heroPinned,screenshots:u.screenshots,info:u.info,infoMiss:u.infoMiss,heroMiss:u.heroMiss,slim:undefined});save();window.infoFixed?.(u.title);matchDialog.close();render();if(currentPage==='game'&&currentGame===u.title)renderGame()}catch(error){$('#match-results').innerHTML=`<p>${esc(String(error.message||error))}</p>`}});
for(const [id,direction] of [['#recent-prev',-1],['#recent-next',1]])$(id).onclick=()=>$('#recent').scrollBy({left:direction*$('#recent').clientWidth*.8,behavior:'smooth'});
$('#recent').addEventListener('scroll',updateShelfArrows);new ResizeObserver(updateShelfArrows).observe($('#recent'));
render();
// The right-click menu also closes with Escape, and when the page scrolls or the window resizes
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!contextMenu.classList.contains('hidden'))closeContext()});addEventListener('resize',closeContext);document.addEventListener('scroll',e=>{if(!contextMenu.contains(e.target))closeContext()},true);
// A submenu near the bottom of the window moves up so it isn't cut off
for(const type of ['mouseover','focusin'])contextMenu.addEventListener(type,e=>{const m=e.target.closest('.context-sub')?.querySelector('.context-submenu');if(!m)return;m.style.top='';const r=m.getBoundingClientRect(),over=r.bottom-(innerHeight-8);if(over>0)m.style.top=`${-5-Math.min(over,r.top-8)}px`});

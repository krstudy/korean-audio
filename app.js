
const BASE_WORDS=window.__D.words;
const BASE_THEMES=window.__D.themes;
const AUD={};
// Data: BASE_* come from the project files (decrypted data.enc); edits live in edits.enc on the repo's "edits" branch as overrides,
// a map of the same paths the artifact db used:
//   words/<id>   {data: <whole word>} or {deleted: true}
//   meta/themes  {themes: [{name, ko, subs}]}
//   meta/known   {ids: {<id>: 1}}
// A localStorage copy gives instant paint and a fallback when db is unavailable.
const LS="kr-notebook-v1";
let OV={}, THEMES_OV=null, KNOWN={}, ORDER={}, pend={}, dbState="loading";
try{const c=JSON.parse(localStorage.getItem(LS)||"null");if(c){OV=c.ov||{};THEMES_OV=c.themes||null;KNOWN=c.known||{};ORDER=c.order||{};pend=c.pend||{}}}catch(e){}
function cacheLocal(){try{localStorage.setItem(LS,JSON.stringify({ov:OV,themes:THEMES_OV,known:KNOWN,order:ORDER,pend}))}catch(e){}}

const clone=o=>JSON.parse(JSON.stringify(o));
const arr=a=>Array.isArray(a)?a:[];
function normalize(w){
  w.pos=arr(w.pos);w.meanings=arr(w.meanings);w.synonyms=arr(w.synonyms);w.antonyms=arr(w.antonyms);w.examples=arr(w.examples);w.phrases=arr(w.phrases);
  w.meanings.forEach(m=>{m.topics=arr(m.topics);m.example_ids=arr(m.example_ids);m.phrase_ids=arr(m.phrase_ids)});
  w.examples.forEach(e=>e.hl=arr(e.hl));
  [...w.synonyms,...w.antonyms].forEach(r=>{r.examples=arr(r.examples);r.examples.forEach(e=>e.hl=arr(e.hl))});
  w.phrases.forEach(p=>{p.examples=arr(p.examples);p.similar=arr(p.similar);p.opposite=arr(p.opposite);
    p.examples.forEach(e=>e.hl=arr(e.hl));[...p.similar,...p.opposite].forEach(s=>{s.example=s.example||{ko:"",zh:"",hl:[]};s.example.hl=arr(s.example.hl)})});
  w.inflections=w.inflections||{};w.inflections.forms=arr(w.inflections.forms);
  const seen=new Set();w.tags={...(w.tags||{}),topics:w.meanings.flatMap(m=>m.topics).filter(t=>{const k=t.theme+"|"+t.sub;if(seen.has(k))return false;seen.add(k);return true})};
  return w;
}
let WORDS=[],THEMES=[],TNAMES=new Set();
/* custom order (meta/order {words:[ids], phrases:["<word id>:<phrase id>"]}); anything not listed keeps its place after the listed ones */
function rankOf(list){const m=new Map((list||[]).map((k,i)=>[k,i]));return (k,i)=>m.has(k)?m.get(k):1e6+i}
function rebuild(){
  const map=new Map(BASE_WORDS.map(w=>[w.id,w]));
  for(const [id,o] of Object.entries(OV)){if(!o)continue;if(o.deleted)map.delete(id);else if(o.data){const b=map.get(id);map.set(id,b&&b.added&&!o.data.added?{...o.data,added:b.added}:o.data)}}
  WORDS=[...map.values()].map(w=>normalize(clone(w)));
  const wi=rankOf(ORDER.words);WORDS=WORDS.map((w,i)=>[w,i]).sort((a,b)=>wi(a[0].id,a[1])-wi(b[0].id,b[1])).map(x=>x[0]);
  const ths=THEMES_OV||BASE_THEMES;TNAMES=new Set(ths.map(t=>t.name));
  THEMES=ths.map(t=>({...t,subs:arr(t.subs),key:t.name,words:WORDS.filter(w=>w.meanings.some(m=>m.topics.some(x=>x.theme===t.name)))}));
  const orphan=WORDS.filter(w=>!w.meanings.some(m=>m.topics.some(x=>TNAMES.has(x.theme))));
  THEMES.push({name:"未分類",ko:"",subs:[],key:"__none",words:orphan,virtual:true});
  try{rcBadge();if(!npanel.hidden)rcPanel()}catch(e){} /* defined further down; not ready on the very first call */
}
const inT=(m,t)=>!t||(t==="__none"?!m.topics.some(x=>TNAMES.has(x.theme)):m.topics.some(x=>x.theme===t));
const subOf=(w,t)=>{for(const m of w.meanings)for(const x of m.topics)if(x.theme===t&&x.sub)return x.sub;return null};
const POS0=["名詞","動詞","形容詞"];
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

/* ---------- audio: embedded mp3s, browser voice for anything without one ---------- */
const canSpeak="speechSynthesis" in window;
const ico='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/></svg>';
const sa=(t,a)=>` data-say="${esc(t)}"${a?` data-audio="${esc(a)}"`:""} role="button" tabindex="0"`;
const say=(t,a)=>`<button class="say" type="button" data-say="${esc(t)}"${a?` data-audio="${esc(a)}"`:""} aria-label="播放 ${esc(t)}">${ico}</button>`;
const player=new Audio();player.preload="auto";player.setAttribute("playsinline","");
const ready={};
const b64url=b=>{const bin=atob(b),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);return URL.createObjectURL(new Blob([u8],{type:"audio/mpeg"}))};
function inl(a){if(ready[a])return ready[a];const b=AUD[a];if(!b)return null;return ready[a]=b64url(b)}
/* Each mp3 is an encrypted file a/<name>; __D.amap maps "audio/<word id>/<file>" to its name. Fetched when a word is opened. */
const fetching={};
function fetchAud(a){if(ready[a]||inl(a))return Promise.resolve(ready[a]);if(fetching[a])return fetching[a];
  const name=window.__D.amap[a];if(!name)return Promise.resolve(null);
  const p=window.__S.file("a/"+name).then(u8=>{if(u8)return ready[a]=URL.createObjectURL(new Blob([u8],{type:"audio/mpeg"}));delete fetching[a];return null})
    .catch(()=>{delete fetching[a];return null});
  return fetching[a]=p}
function prefetch(root){const q=[...new Set([...root.querySelectorAll("[data-audio]")].map(e=>e.dataset.audio))].filter(a=>!ready[a]&&!fetching[a]);
  const next=()=>{const a=q.shift();if(a)fetchAud(a).then(next)};for(let i=0;i<6;i++)next()}
const SIL="data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";
let seq=0;
function play(t,a){if(AP.on)apStop();const n=++seq;let u=a&&(ready[a]||inl(a));
  try{player.pause();
    if(u){player.src=u;player.play().catch(()=>speak(t));return}
    if(!a){speak(t);return}
    player.src=SIL;player.play().catch(()=>{}); /* unlock playback inside the tap, then swap in the real audio */
    fetchAud(a).then(u2=>{if(n!==seq)return;if(!u2){speak(t);return}player.src=u2;player.play().catch(()=>speak(t))})
  }catch(e){speak(t)}}
function speak(t){if(!canSpeak)return;try{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(t);u.lang="ko-KR";u.rate=.9;
  const v=speechSynthesis.getVoices().find(v=>(v.lang||"").startsWith("ko"));if(v)u.voice=v;speechSynthesis.speak(u)}catch(e){}}
document.addEventListener("keydown",e=>{const b=e.target.closest&&e.target.closest("[data-say]:not(.say)");if(b&&(e.key==="Enter"||e.key===" ")){e.preventDefault();e.stopPropagation();play(b.dataset.say,b.dataset.audio)}},true);
document.addEventListener("click",e=>{if(e.target.closest("#ed"))return;const b=e.target.closest("[data-say]");if(b&&!b.matches(".cdls.cover-ko .cv.cko:not(.shown)")){e.preventDefault();e.stopPropagation();play(b.dataset.say,b.dataset.audio)}},true);

/* ---------- 連續播放 (2026-12-13): play the list on screen top to bottom, word audio in 單字 mode, 요-form audio in 片語 mode, 1.5 s apart.
   Stops on: tapping 暫停, a speaker, a card, or anything that changes theme/sub/mode/filter/search. ---------- */
const AP={on:false,loop:false,items:[],i:0,ctx:"",n:0,tm:0,cur:null,sel:"#out .w"};
try{AP.loop=!!JSON.parse(localStorage.getItem(LS+"-ap")||"{}").loop}catch(e){}
const AP_GAP=1500;
const apCtx=()=>AP.sel!=="#out .w"?"media:"+(typeof MD!=="undefined"?MD.cur:""):JSON.stringify([st.theme,st.sub,st.view,st.pos,st.kf,st.q.trim(),st.org]);
const apIcoPlay='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z"/></svg>',apIcoPause='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
const apIcoLoop='<svg viewBox="0 0 24 24" aria-hidden="true" style="fill:none;stroke:currentColor"><path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/></svg>';
function apBtnsH(){return `<button class="tbtn apbtn" type="button" data-ap="1" aria-pressed="${AP.on}">${AP.on?apIcoPause+"暫停":apIcoPlay+"連續播放"}</button><button class="tbtn aploop" type="button" data-aploop="1" aria-pressed="${AP.loop}" aria-label="循環播放">${apIcoLoop}循環</button>`}
function apBtns(){const mb=document.querySelector("#media [data-mdap]");if(mb){const on=AP.on&&AP.sel!=="#out .w";mb.setAttribute("aria-pressed",on);mb.innerHTML=on?apIcoPause+"暫停":apIcoPlay+"連續播放"}
  const b=document.querySelector("#themes [data-ap]"),l=document.querySelector("#themes [data-aploop]");
  if(b){const on=AP.on&&AP.sel==="#out .w";b.setAttribute("aria-pressed",on);b.innerHTML=on?apIcoPause+"暫停":apIcoPlay+"連續播放";b.disabled=!AP.on&&!document.querySelector("#out .w")}
  if(l)l.setAttribute("aria-pressed",AP.loop)}
function apMark(scroll){document.querySelectorAll("#out .w.playing,#media .cdr.playing").forEach(e=>e.classList.remove("playing"));if(!AP.on||!AP.cur)return;
  const el=[...document.querySelectorAll(AP.sel)].find(e=>e.dataset.k===AP.cur);if(!el)return;el.classList.add("playing");
  if(scroll){const r=el.getBoundingClientRect();if(r.top<90||r.bottom>innerHeight-70)el.scrollIntoView({block:"center",behavior:"smooth"})}}
function apStart(sel){AP.sel=sel||"#out .w";const rows=[...document.querySelectorAll(AP.sel)];
  AP.items=rows.map(r=>{const s=r.querySelector(".say");return s?{k:r.dataset.k,t:s.dataset.say,a:s.dataset.audio||null}:null}).filter(Boolean);
  if(!AP.items.length)return;
  seq++;try{player.pause();player.src=SIL;player.play().catch(()=>{})}catch(e){} /* unlock playback inside the tap */
  if(canSpeak)try{speechSynthesis.cancel()}catch(e){}
  AP.on=true;AP.i=0;AP.ctx=apCtx();AP.n++;apBtns();prefetch(document.querySelector(AP.sel==="#out .w"?"#out":"#media"));apNext()}
function apStop(){AP.on=false;AP.n++;clearTimeout(AP.tm);AP.cur=null;player.onended=player.onerror=null;try{player.pause()}catch(e){}
  if(canSpeak)try{speechSynthesis.cancel()}catch(e){}apBtns();apMark()}
function apNext(){if(!AP.on)return;
  if(AP.i>=AP.items.length){if(AP.loop)AP.i=0;else{apStop();return}}
  const it=AP.items[AP.i],n=AP.n;AP.cur=it.k;apMark(true);
  let fin=false,guard=0;
  const done=()=>{if(fin||n!==AP.n)return;fin=true;clearTimeout(guard);player.onended=player.onerror=null;AP.i++;AP.tm=setTimeout(apNext,AP_GAP)};
  const sp=()=>{if(n!==AP.n)return;if(!canSpeak){done();return}
    try{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(it.t);u.lang="ko-KR";u.rate=.9;
      const v=speechSynthesis.getVoices().find(v=>(v.lang||"").startsWith("ko"));if(v)u.voice=v;u.onend=u.onerror=done;speechSynthesis.speak(u)}catch(e){done();return}
    clearTimeout(guard);guard=setTimeout(done,8000)};
  const go=u=>{if(n!==AP.n)return;if(!u){sp();return}
    player.onended=done;player.onerror=()=>{player.onended=player.onerror=null;sp()};
    try{player.src=u;player.play().catch(()=>{if(n===AP.n&&!fin){player.onended=player.onerror=null;sp()}})}catch(e){sp();return}
    clearTimeout(guard);guard=setTimeout(done,20000)};
  if(!it.a){go(null);return}
  const u=ready[it.a]||inl(it.a);if(u)go(u);else fetchAud(it.a).then(go)}
function apAfterDraw(){if(!AP.on){apBtns();return}if(AP.sel!=="#out .w"||apCtx()!==AP.ctx)apStop();else{apBtns();apMark(false)}}

/* ---------- reading view (same layout as the preview) ---------- */
function mark(ko,hl){let s=esc(ko);(hl||[]).filter(Boolean).slice().sort((a,b)=>b.length-a.length).forEach(h=>{const e=esc(h);if(e)s=s.split(e).join(`\u0000${e}\u0001`)});
  return s.replace(/\u0000/g,'<span class="hl">').replace(/\u0001/g,'</span>');}
const ex=e=>`<div class="ex"><div class="t"><div class="k"${sa(e.ko,e.audio)}>${mark(e.ko,e.hl)}</div><div class="z">${esc(e.zh)}</div>${e.note?noteH(e.note):""}</div>${say(e.ko,e.audio)}</div>`;
function noteH(n){const ps=String(n).split("；").map(x=>x.trim()).filter(Boolean);if(ps.length&&ps.every(x=>{const i=x.indexOf("＝");return i>0&&i<20}))return `<div class="wchips">${ps.map(x=>{const i=x.indexOf("＝");return `<span class="wchip"><b>${esc(x.slice(0,i))}</b>${esc(x.slice(i+1))}</span>`}).join("")}</div>`;return `<div class="note">${esc(n)}</div>`}
/* phrases show the 요 form first, dictionary form of the verb only in brackets: 물을 마셔요（마시다）, and play the 요-form audio (audio_yo). */
const yo=p=>{if(!p.yo)return "";const n=p.yo.trim().split(/\s+/).length,w=p.phrase.trim().split(/\s+/);return `<span class="yo">（${esc(w.slice(Math.max(0,w.length-n)).join(" "))}）</span>`};
/* p.yo holds only the conjugated ending ("못 들어요" for "알람을 못 듣다"): swap it in for the same number of words at the end */
const yoFull=p=>{if(!p.yo)return p.phrase;const y=p.yo.trim().split(/\s+/),w=p.phrase.trim().split(/\s+/);return w.length>y.length?[...w.slice(0,w.length-y.length),...y].join(" "):p.yo};
const pAud=p=>p.yo?(p.audio_yo||null):p.audio; /* 요-form audio; browser voice reads the 요 form until it is made */
const relBox=(k,lab,s)=>`<div class="relbox ${k}"><div class="alt"><span class="rtag">${lab}</span><span class="rph">${phx(s)}<span class="az">${esc(s.zh)}</span></span>${say(yoFull(s),pAud(s))}</div>${s.example&&s.example.ko?ex(s.example):""}</div>`;
const phx=p=>`<b${sa(yoFull(p),pAud(p))}>${esc(yoFull(p))}</b>${yo(p)}`;
const rel=(lab,a,cls)=>a.length?`<section class="rsec ${cls}"><h3 class="rh"><span>${lab}</span><small>${a.length}</small></h3><ul class="rlist">${a.map(r=>`<li><div class="rrow"><b class="rw"${sa(r.word,r.audio)}>${esc(r.word)}</b><span class="rz">${esc(r.zh)}</span>${say(r.word,r.audio)}</div>${r.note?`<div class="rn">${esc(r.note)}</div>`:""}${r.examples&&r.examples.length?`<details class="fm sm"><summary>例句（${r.examples.length}）</summary>${r.examples.map(ex).join("")}</details>`:""}</li>`).join("")}</ul></section>`:"";
const spoken=f=>String(f||"").replace(/[()]/g," ").replace(/\//g,",").replace(/\s+/g," ").replace(/^[ ,]+|[ ,]+$/g,"");
const topicName=x=>x.theme+(x.sub?"／"+x.sub:"");
/* category tags (2026-11-11): current theme/sub = plain green tag; other categories = golink */
const tTags=(ts,tk)=>{const seen=new Set();ts=(ts||[]).filter(x=>{const k=x.theme+"|"+(x.sub||"");if(seen.has(k))return false;seen.add(k);return true});
  return ts.length?ts.map(x=>TNAMES.has(x.theme)?(x.theme===tk&&(!st.sub||!x.sub||x.sub===st.sub)?`<span class="tg cur">${esc(topicName(x))}</span>`:`<button type="button" class="tg o golink" data-go-theme="${esc(x.theme)}" data-go-sub="${esc(x.sub||"")}">${esc(topicName(x))} ›</button>`):`<span class="tg o">${esc(topicName(x))}</span>`).join(" "):`<span class="tg o">未分類</span>`};
const phTopics=(w,ph)=>w.meanings.filter(m=>m.phrase_ids.includes(ph.id)).flatMap(m=>m.topics);
function parts(w,tk){
  const mine=w.meanings.filter(m=>inT(m,tk)), rest=w.meanings.filter(m=>!inT(m,tk));
  const linked=e=>w.meanings.some(m=>m.example_ids.includes(e.id));
  const exIds=new Set(mine.flatMap(m=>m.example_ids));
  const exs=[...w.examples.filter(e=>exIds.has(e.id)||!linked(e)),...w.examples.filter(e=>!exIds.has(e.id)&&linked(e))];
  const pids=new Set(mine.flatMap(m=>m.phrase_ids));
  const phs=[...w.phrases.filter(p=>pids.has(p.id)),...w.phrases.filter(p=>!pids.has(p.id))];
  const f=w.inflections, rels=rel("近義",w.synonyms,"syn")+rel("反義",w.antonyms,"ant");
  const meta=[w.origin_type?esc(w.origin_type)+(w.hanja?"・"+esc(w.hanja):""):"",w.level?esc(w.level):""].filter(Boolean);
  return [
    {k:"mean",n:"意思",html:`<div class="dhead"><span class="big"${sa(w.word,w.audio)}>${esc(w.word)}</span>${w.pronunciation?`<span class="pr">${esc(w.pronunciation)}</span>`:""}${say(w.word,w.audio)}</div>
      <div class="tags">${w.pos.map(p=>`<span class="tg">${esc(p)}</span>`).join("")}${meta.map(m=>`<span class="tg o">${m}</span>`).join("")}</div>
      <h3>意思</h3><ol class="mean">${mine.map(m=>`<li>${esc(m.zh)} ${tTags(m.topics,tk)}</li>`).join("")}</ol>
      ${srcBox(w)}${rest.length?`<div class="other"><div class="lab">其他意思</div><ul>${rest.map(m=>`<li>${esc(m.zh)} ${tTags(m.topics,tk)}</li>`).join("")}</ul></div>`:""}
      ${exs.length?`<details class="fm" open><summary>例句（${exs.length}）</summary>${exs.map(ex).join("")}</details>`:""}`},
    {k:"ph",n:"片語",c:phs.length,html:(phs.length?`<p class="sthint2">點 ☆ 選背單字時要背的片語（沒選的字用第一個）</p>`:"")+phs.map(ph=>`<div class="phc" id="ph-${esc(ph.id)}"><div class="pt"><div class="ptx">${phx(ph)}<span>${esc(ph.zh)}</span></div><span class="pact">${say(yoFull(ph),pAud(ph))}${starBtn(w,ph,tk)}</span></div>${phTopics(w,ph).length?`<div class="ptag">${tTags(phTopics(w,ph),tk)}</div>`:""}
      ${ph.explanation?`<p style="margin:4px 0 6px;font-size:.88rem">${esc(ph.explanation)}</p>`:""}${ph.examples.length+ph.similar.length+ph.opposite.length?`<details class="fm sm"><summary>例句${ph.similar.length+ph.opposite.length?"・相似相反":""}</summary>${ph.examples.length&&ph.similar.length+ph.opposite.length?`<div class="sublab">例句</div>`:""}${ph.examples.map(ex).join("")}
      ${ph.similar.map(s=>relBox("sim","相似",s)).join("")}${ph.opposite.map(s=>relBox("opp","相反",s)).join("")}</details>`:""}</div>`).join("")||`<p class="note" style="padding-top:12px">還沒有片語</p>`},
    {k:"rel",n:"近反義",c:w.synonyms.length+w.antonyms.length,html:rels?`<div class="rels">${rels}</div>`:`<p class="note" style="padding-top:12px">還沒有近義詞或反義詞</p>`},
    {k:"form",n:w.pos.includes("名詞")&&!f.stem?"助詞":"變化",c:f.forms.length,html:`${f.irregular?`<p class="note" style="margin-top:14px">${esc(f.irregular)}</p>`:""}${f.forms.length?`<div class="forms" style="margin-top:10px">${f.forms.map(x=>`<div><small>${esc(x.label)}</small><span class="fv"><b>${esc(x.form)}</b>${x.pron?` <i>${esc(x.pron)}</i>`:""}</span></div>`).join("")}</div>`:`<p class="note" style="padding-top:12px">還沒有型態變化</p>`}`}
  ];
}
var RCST=[],RCRV=false; /* 最近新增: bell-jump return stack (see that block) */
let st={recent:false,theme:null,sub:null,pos:null,q:"",cur:null,tab:"mean",visible:[],view:"word",kf:null,org:false,sel:new Set()};
try{const h=JSON.parse(localStorage.getItem(LS+"-ui")||"{}");if(h.hide)document.body.classList.add("hidezh")}catch(e){}
const isK=w=>false; /* 會了／還不會 removed (2026-10-25); KNOWN is still loaded and kept */
const kOK=w=>!st.kf||(st.kf==="k"?isK(w):!isK(w));
function match(w){const q=st.q.trim().toLowerCase();
  return (!st.pos||w.pos.includes(st.pos))&&kOK(w)&&(!q||w.word.includes(q)||w.id.includes(q)||w.meanings.some(m=>m.zh.includes(q)));}
const ORG=()=>st.org&&!st.q.trim();
const ck=k=>ORG()&&st.view==="word"?`<span class="ck${st.sel.has(k)?" on":""}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg></span>`:"";
const grip=()=>ORG()?`<span class="grip" data-grip="1" aria-label="按住拖拉排順序"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14"/></svg></span>`:"";
function rowHTML(tk,w){st.visible.push([tk,w.id]);const z=w.meanings.filter(m=>inT(m,tk)).map(m=>m.zh).join("；")||w.meanings.map(m=>m.zh).join("；");
  return `<div class="w${isK(w)?" isknown":""}${ORG()?" org":""}${ORG()&&st.sel.has(w.id)?" picked":""}" role="button" tabindex="0" data-id="${esc(w.id)}" data-t="${esc(tk)}" data-k="${esc(w.id)}">${ck(w.id)}<span class="hw">${esc(w.word)}</span>${w.pronunciation?`<span class="rp">${esc(w.pronunciation)}</span>`:""}${say(w.word,w.audio)}<span class="zh">${esc(z)}</span>${isK(w)?`<span class="known-b">會了</span>`:""}<span class="pos">${esc(w.pos.join("・"))}</span>${ORG()?grip():`<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`}</div>`}
function themePhrases(w,tk){const ids=new Set(w.meanings.filter(m=>inT(m,tk)).flatMap(m=>m.phrase_ids));const linked=new Set(w.meanings.flatMap(m=>m.phrase_ids));
  return w.phrases.filter(p=>ids.has(p.id)||!linked.has(p.id));}
function sortPh(a,off){const r=rankOf(ORDER.phrases),k=x=>x[off?1:0].id+":"+x[off?2:1].id;return a.map((x,i)=>[x,r(k(x),i)]).sort((x,y)=>x[1]-y[1]).map(x=>x[0])}
const pmatch=(p,q)=>p.phrase.includes(q)||(p.zh||"").includes(q)||(p.yo||"").includes(q);
function phRow(tk,w,p){if(!st.visible.some(v=>v[0]===tk&&v[1]===w.id))st.visible.push([tk,w.id]);
  return `<div class="w pr${ORG()?" org":""}" role="button" tabindex="0" data-id="${esc(w.id)}" data-t="${esc(tk)}" data-ph="${esc(p.id)}" data-k="${esc(w.id+":"+p.id)}"><span class="pw"><span class="hw">${esc(yoFull(p))}</span>${yo(p)}${say(yoFull(p),pAud(p))}<span class="zh">${esc(p.zh)}</span></span><span class="from">${esc(w.word)}</span>${ORG()?grip():`<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`}</div>`}
function viewTabs(nw,np){const V=document.getElementById("view");V.hidden=false;
  V.innerHTML=[["word","單字",nw],["phrase","片語",np]].map(([k,n,c])=>`<button type="button" data-v="${k}" aria-pressed="${st.view===k}">${n}<small>${c}</small></button>`).join("")}
function posTabs(pool){const P=document.getElementById("pos");P.hidden=false;const extra=[...new Set(WORDS.flatMap(w=>w.pos))].filter(p=>!POS0.includes(p));
  P.innerHTML=[null,...POS0,...extra].map(p=>`<button type="button" data-p="${esc(p??"")}" aria-pressed="${st.pos===p}">${esc(p??"全部")}<small>${pool.filter(w=>!p||w.pos.includes(p)).length}</small></button>`).join("")}
function kTabs(pool){const K=document.getElementById("kf");K.hidden=false;
  K.innerHTML=[[null,"全部"],["u","還不會"],["k","會了"]].map(([k,n])=>`<button type="button" data-k="${k??""}" aria-pressed="${st.kf===k}">${n}<small>${pool.filter(w=>!k||(k==="k"?isK(w):!isK(w))).length}</small></button>`).join("")}
function draw(){const p0=st.pos,ph=st.view==="phrase";if(ph)st.pos=null;try{draw0()}finally{st.pos=p0}if(ph)document.getElementById("pos").hidden=true;apAfterDraw();syncHist()}
function draw0(){
  const q=st.q.trim(), T=document.getElementById("themes"), out=document.getElementById("out");
  st.visible=[];
  const loose=w=>{const p=st.pos,k=st.kf;st.pos=null;st.kf=null;const m=match(w);st.pos=p;st.kf=k;return m};
  if(q){
    T.innerHTML=`<span class="crumb">搜尋全部主題</span>`;
    const hits=[];THEMES.forEach(t=>t.words.forEach(w=>{if(!hits.some(h=>h[1]===w))hits.push([t.key,w])}));
    const pool=hits.filter(h=>loose(h[1])).map(h=>h[1]);posTabs(pool);
    const ws=hits.filter(h=>match(h[1]));
    const ql=q.toLowerCase(), ps=[];hits.forEach(([tk,w])=>{if((!st.pos||w.pos.includes(st.pos))&&kOK(w))w.phrases.forEach(p=>{if(pmatch(p,ql))ps.push([tk,w,p])})});
    const psS=sortPh(ps,1);ps.length=0;ps.push(...psS);viewTabs(ws.length,ps.length);
    const list=st.view==="phrase"?ps.map(([tk,w,p])=>phRow(tk,w,p)):ws.map(([tk,w])=>rowHTML(tk,w));
    out.innerHTML=list.length?`<div class="list" style="margin-top:14px">${list.join("")}</div>`:`<div class="empty">沒有符合的${st.view==="phrase"?"片語":"單字"}</div>`;markQ(out);return;
  }
  if(st.recent){st.theme=null;st.org=false;orgBar();["pos","view","kf"].forEach(i=>document.getElementById(i).hidden=true);rcPage(T,out);return}
  const th=THEMES.find(x=>x.key===st.theme&&(x.words.length||!x.virtual));
  if(!th){
    st.theme=null;st.org=false;orgBar();T.innerHTML=`<button class="crumbback" type="button" data-hub="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>首頁</button><span class="crumb"><b>單字・片語</b></span>`;["pos","view","kf"].forEach(i=>document.getElementById(i).hidden=true);
    const cards=THEMES.filter(t=>!t.virtual||t.words.length);
    out.innerHTML=stBanner()+`<div class="tgrid">${cards.map(t=>`<button class="tcard${t.virtual?" none":""}" type="button" data-open="${esc(t.key)}"><span class="tn">${esc(t.name)}</span><span class="tc">${t.words.length}</span>${t.ko?`<span class="tko">${esc(t.ko)}</span>`:""}${t.subs.length?`<span class="ts">${t.subs.map(esc).join("・")}</span>`:""}</button>`).join("")}</div>
`;return;
  }
  const subs=th.subs;
  const unc=th.words.some(w=>!subs.includes(subOf(w,th.key)));
  const opts=subs.length?[null,...subs,...(unc?["未分類"]:[])]:[];
  if(st.sub&&!opts.includes(st.sub))st.sub=null;
  const inSub=w=>!st.sub||(st.sub==="未分類"?!subs.includes(subOf(w,th.key)):subOf(w,th.key)===st.sub);
  T.innerHTML=rcRetBtn()+(RET?`<button class="retbtn" type="button" data-ret="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14l-5-5 5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>回到「${esc(RET.word)}」</button>`:"")+`<button class="crumbback" type="button" data-home="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>主題</button><span class="crumb"><b>${esc(th.name)}</b> <span class="tko">${esc(th.ko)}</span></span>${st.org?"":apBtnsH()}${st.org?`<button class="tbtn orgbtn" type="button" data-org="1" aria-pressed="true">完成</button>`:""}`+
    (opts.length?`<div class="subchips">${opts.map(s=>`<button class="tchip" type="button" data-sub="${esc(s??"")}" aria-pressed="${st.sub===s}">${esc(s??"全部")}<small>${th.words.filter(w=>s===null||(s==="未分類"?!subs.includes(subOf(w,th.key)):subOf(w,th.key)===s)).length}</small></button>`).join("")}</div>`:"");
  const pool=th.words.filter(w=>inSub(w)&&loose(w));posTabs(pool);
  const ws=th.words.filter(w=>inSub(w)&&match(w));
  const ps=sortPh(ws.flatMap(w=>themePhrases(w,th.key).map(p=>[w,p])));
  viewTabs(ws.length,ps.length);
  const list=st.view==="phrase"?ps.map(([w,p])=>phRow(th.key,w,p)):ws.map(w=>rowHTML(th.key,w));
  queueMicrotask(()=>markQ(out));
  out.innerHTML=(list.length?`<div class="list" style="margin-top:14px">${ORG()?`<p class="orghint">${st.view==="word"?"點字勾選，可以一次搬到別的主題或小分類。":""}按住右邊的 ≡ 上下拖，可以調整順序。</p>`:""}${list.join("")}</div>`:`<div class="empty">沒有符合的${st.view==="phrase"?"片語":"單字"}</div>`);
  orgBar();
}
const sheet=document.getElementById("sheet");
function openWord(tk,id,ph){if(AP.on)apStop();st.cur=[tk,id];st.tab=ph?"ph":"mean";renderSheet();sheet.hidden=false;document.body.classList.add("locked");sheet.scrollTop=0;syncHist();
  if(ph){const el=document.getElementById("ph-"+ph);if(el){el.classList.add("focus");const top=el.getBoundingClientRect().top-document.querySelector(".shead").getBoundingClientRect().bottom-8;sheet.scrollTop+=top}}}
function renderSheet(){
  const [tk,id]=st.cur, w=WORDS.find(x=>x.id===id);if(!w){closeSheet();return}
  rcSeen(id);
  const tabs=parts(w,tk);
  if(!tabs.some(x=>x.k===st.tab))st.tab="mean";
  document.getElementById("tabs").innerHTML=tabs.map(x=>`<button type="button" role="tab" data-tab="${x.k}" aria-selected="${st.tab===x.k}">${x.n}${x.c!=null?`<small>${x.c}</small>`:""}</button>`).join("");
  document.getElementById("sbody").innerHTML=tabs.find(x=>x.k===st.tab).html;markQ(document.getElementById("sbody"));
  prefetch(document.getElementById("sbody"));{const all=document.createElement("div");all.innerHTML=tabs.map(x=>x.html).join("");prefetch(all)}

  const i=st.visible.findIndex(v=>v[0]===tk&&v[1]===id);
  document.getElementById("prev").disabled=i<=0; document.getElementById("next").disabled=i<0||i>=st.visible.length-1;
}
function closeSheet(){sheet.hidden=true;if(document.getElementById("stc").hidden)document.body.classList.remove("locked");if(typeof RCRV!=="undefined"&&RCRV){RCRV=false;setSect("rv")}syncHist()}
document.getElementById("back").onclick=closeSheet;
document.addEventListener("keydown",e=>{if(e.key==="Escape"){if(!ed.hidden)return;if(!sheet.hidden)closeSheet()}});
document.getElementById("tabs").onclick=e=>{const b=e.target.closest("[data-tab]");if(!b)return;st.tab=b.dataset.tab;renderSheet();sheet.scrollTop=0};
const step=d=>{const i=st.visible.findIndex(v=>v[0]===st.cur[0]&&v[1]===st.cur[1]);const n=st.visible[i+d];if(n){st.cur=n;renderSheet();sheet.scrollTop=0}};
document.getElementById("prev").onclick=()=>step(-1);document.getElementById("next").onclick=()=>step(1);
/* jump from a word's other meaning to that theme/subcategory, with a way back to the word */
let RET=null;
document.getElementById("sbody").addEventListener("click",e=>{const g=e.target.closest(".golink");if(!g)return;e.stopPropagation();
  const w=WORDS.find(x=>x.id===st.cur[1]);
  RET={word:w?w.word:"",recent:st.recent,theme:st.theme,sub:st.sub,pos:st.pos,kf:st.kf,view:st.view,q:st.q,cur:st.cur,tab:st.tab,y:scrollY,sy:sheet.scrollTop};
  closeSheet();st.q="";document.getElementById("q").value="";st.recent=false;st.theme=g.dataset.goTheme;st.sub=g.dataset.goSub||null;st.pos=null;st.kf=null;st.view="word";draw();scrollTo(0,0)},true);
function goBack(){const r=RET;if(!r)return;RET=null;Object.assign(st,{recent:!!r.recent,theme:r.theme,sub:r.sub,pos:r.pos,kf:r.kf,view:r.view,q:r.q});document.getElementById("q").value=r.q;draw();scrollTo(0,r.y);
  openWord(r.cur[0],r.cur[1]);st.tab=r.tab;renderSheet();sheet.scrollTop=r.sy}
document.getElementById("sbody").addEventListener("click",e=>{if(!document.body.classList.contains("hidezh"))return;const li=e.target.closest(".mean li,.ex .z,.other li");if(li)li.classList.toggle("shown")});
document.getElementById("hidebtn").onclick=e=>{const on=document.body.classList.toggle("hidezh");e.currentTarget.setAttribute("aria-pressed",on);try{localStorage.setItem(LS+"-ui",JSON.stringify({hide:on}))}catch(x){}};
document.getElementById("hidebtn").setAttribute("aria-pressed",document.body.classList.contains("hidezh"));
document.getElementById("themes").onclick=e=>{if(e.target.closest("[data-ret]")){goBack();return}
  if(e.target.closest("[data-ap]")){AP.on?apStop():apStart();return}
  if(e.target.closest("[data-aploop]")){AP.loop=!AP.loop;try{localStorage.setItem(LS+"-ap",JSON.stringify({loop:AP.loop}))}catch(x){}apBtns();return}
  if(e.target.closest("[data-org]")){st.org=!st.org;st.sel.clear();draw();return}
  const h=e.target.closest("[data-home]");if(h){const fromTh=!!st.theme&&!st.recent;RET=null;RCST.length=0;st.recent=false;st.theme=null;st.sub=null;st.pos=null;st.kf=null;draw();scrollTo(0,fromTh?THY:0);return}
  const b=e.target.closest("[data-sub]");if(b){st.sub=b.dataset.sub||null;draw()}};
document.getElementById("pos").onclick=e=>{const b=e.target.closest("[data-p]");if(!b)return;st.pos=b.dataset.p||null;draw()};
document.getElementById("kf").onclick=e=>{const b=e.target.closest("[data-k]");if(!b)return;st.kf=b.dataset.k||null;draw()};
document.getElementById("q").oninput=e=>{st.q=e.target.value;if(st.q.trim())st.recent=false;if(SECT!=="word"&&st.q.trim()){st.theme=null;st.sub=null;setSect("word");document.getElementById("q").focus()}draw()};
const menu=document.getElementById("menu"),menubtn=document.getElementById("menubtn");
const setMenu=o=>{menu.hidden=!o;menubtn.setAttribute("aria-expanded",o)};
menubtn.onclick=e=>{e.stopPropagation();setMenu(menu.hidden)};
document.addEventListener("click",e=>{if(!menu.hidden&&!e.target.closest(".menuwrap"))setMenu(false)});
menu.onclick=e=>{const b=e.target.closest("button");if(!b)return;setMenu(false);if(b.dataset.themes)openThemeEditor();if(b.dataset.newword)openWordEditor(null);if(b.dataset.perm)openPerm();if(b.dataset.orgm){if(SECT==="word"&&st.theme&&!st.recent){st.org=true;st.sel.clear();draw()}else toast("先進到一個主題，再按整理")}};
document.getElementById("out").addEventListener("click",e=>{
  if(rcClick(e))return;
  const c=e.target.closest("[data-open]");if(c){THY=scrollY;st.recent=false;st.theme=c.dataset.open;st.sub=null;draw();scrollTo(0,0);return}
  const b=e.target.closest(".w");if(b)openWord(b.dataset.t,b.dataset.id,b.dataset.ph)});
document.getElementById("out").addEventListener("keydown",e=>{const b=e.target.closest(".w");if(b&&(e.key==="Enter"||e.key===" ")&&e.target===b){e.preventDefault();openWord(b.dataset.t,b.dataset.id,b.dataset.ph)}});
document.getElementById("view").onclick=e=>{const b=e.target.closest("[data-v]");if(!b)return;st.view=b.dataset.v;draw()};
document.getElementById("editw").onclick=()=>openWordEditor(st.cur[1]);

/* ---------- saving: one encrypted file, edits.enc on the repo's "edits" branch, written through the GitHub API ---------- */
const syncEl=document.getElementById("sync");
const S=window.__S;
let saving=false,saveT=null,fails=0;
function showSync(){const n=Object.keys(pend).length+(saving?1:0);syncEl.title="";
  if(!S.token){syncEl.textContent="⚠ 只存在這台裝置";syncEl.className="sync warn";syncEl.title="還沒設定編輯權限（管理 → 設定編輯權限），修改只會存在這個瀏覽器";return}
  if(dbState==="loading"){syncEl.textContent="讀取中…";syncEl.className="sync";return}
  if(S.tokBad){syncEl.textContent="⚠ 編輯權杖過期（可以看，不能存）";syncEl.className="sync warn";syncEl.title="到「管理 → 編輯權限」貼一個新的權杖";return}
  if(fails||dbState==="off"){syncEl.textContent=fails?"⚠ 有修改沒存到":"⚠ 連不上，先用這台裝置的資料";syncEl.className="sync warn";return}
  syncEl.textContent=n?"儲存中…":"✓ 已同步";syncEl.className="sync"}
function write(path,body){pend[path]=clone(body);cacheLocal();if(S.token){clearTimeout(saveT);saveT=setTimeout(flush,700)}showSync()}
/* read the file, lay the unsaved changes over it, write it back; GitHub refuses a stale sha, so a clash with another device just retries */
async function flush(){if(saving||!S.token||!Object.keys(pend).length)return;saving=true;showSync();
  for(let tries=0;tries<4;tries++){const batch={...pend};
    try{const cur=await S.pull();const m={...cur.map,...batch};if(batch["meta/review"]&&cur.map["meta/review"])m["meta/review"]={items:rvMerge(cur.map["meta/review"].items,batch["meta/review"].items),t:Date.now()};if(batch["meta/study"]&&cur.map["meta/study"])m["meta/study"]={prog:rvMerge(cur.map["meta/study"].prog,batch["meta/study"].prog),t:Date.now()};await S.push(m,cur.sha);
      for(const k in batch)if(pend[k]===batch[k])delete pend[k];fails=0;dbState="on";applyRemote(m);break}
    catch(e){if(e&&e.conflict&&tries<3){await new Promise(r=>setTimeout(r,500+Math.random()*800));continue}fails++;toast("儲存失敗："+((e&&e.message)||e));break}}
  saving=false;showSync();refreshSafe();if(Object.keys(pend).length&&!fails)flush()}
function applyRemote(m){let o={},th=null,kn={},od={},rvR=null;
  for(const [k,v] of [...Object.entries(m||{}),...Object.entries(pend)]){ /* unsaved local changes win */
    if(k.startsWith("words/"))o[k.slice(6)]=v;else if(k==="meta/themes")th=v.themes;else if(k==="meta/known")kn={...(v.ids||{})};else if(k==="meta/order")od={words:v.words,phrases:v.phrases};else if(k==="meta/review")rvR=v.items}
  OV=o;THEMES_OV=th;KNOWN=kn;ORDER=od;cacheLocal();if(rvR)rvAbsorb(rvR);if(typeof secAbsorb==="function")secAbsorb({...(m||{}),...pend});try{if(typeof dmAbsorb==="function")dmAbsorb({...(m||{}),...pend})}catch(e){}}
function saveWord(w){OV[w.id]={data:w};write("words/"+w.id,{data:w,t:Date.now()})}
function deleteWord(id){OV[id]={deleted:true};write("words/"+id,{deleted:true,t:Date.now()})}
function saveThemes(list){THEMES_OV=list;write("meta/themes",{themes:list,t:Date.now()})}
function saveKnown(){write("meta/known",{ids:KNOWN,t:Date.now()})}
let toastT;function toast(m){let t=document.querySelector(".toast");if(!t){t=document.createElement("div");t.className="toast";document.body.appendChild(t)}t.textContent=m;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>t.hidden=true,2600)}
function refresh(){rebuild();draw();if(!sheet.hidden&&st.cur)renderSheet();if(typeof secRefresh==="function")secRefresh()}

/* ---------- editors ---------- */
const ed=document.getElementById("ed"), edb=document.getElementById("edbody");
let D=null, EDKIND=null, EDNEW=false;
const X='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const gp=(o,p)=>p.split(".").reduce((a,k)=>a==null?a:a[k],o);
function sp(o,p,v){const ks=p.split(".");const l=ks.pop();const t=ks.reduce((a,k)=>a[k],o);t[l]=v}
const LISTSEP=/[,，、;；]\s*/;
function fi(p,label,o={}){const v=gp(D,p);const val=Array.isArray(v)?v.join("、"):(v??"");
  const at=`data-p="${p}"${o.list?' data-list="1"':""}${o.nul?' data-null="1"':""}${o.aud?` data-aud="${o.aud}"`:""}${o.ko?' class="ko" lang="ko"':""}${o.ph?` placeholder="${esc(o.ph)}"`:""}`;
  return `<label class="fi${o.wide?" wide":""}"><span>${label}</span>${o.area?`<textarea ${at} rows="${o.rows||2}">${esc(val)}</textarea>`:`<input ${at} value="${esc(val)}">`}</label>`}
const xb=(path,label)=>`<button class="x" type="button" data-del="${path}" aria-label="刪除${label||""}">${X}</button>`;
const sec=(title,cnt,inner,open)=>`<details class="esec"${open?" open":""}><summary>${title}${cnt!=null?` <small>${cnt}</small>`:""}</summary>${inner}</details>`;
function themeOpts(sel){const names=THEMES.filter(t=>!t.virtual).map(t=>t.name);if(sel&&!names.includes(sel))names.push(sel);
  return `<option value="">（不放主題）</option>`+names.map(n=>`<option${n===sel?" selected":""}>${esc(n)}</option>`).join("")}
function subOpts(theme,sel){const t=THEMES.find(x=>x.name===theme);const s=t?[...t.subs]:[];if(sel&&!s.includes(sel))s.push(sel);
  return `<option value="">未分類</option>`+s.map(n=>`<option${n===sel?" selected":""}>${esc(n)}</option>`).join("")}
function meanSel(kind,id){const cur=D.meanings.findIndex(m=>m[kind].includes(id));
  return `<label class="fi"><span>屬於哪個意思</span><select data-link="${kind}" data-id="${esc(id)}"><option value="-1">（全部意思共用）</option>${D.meanings.map((m,i)=>`<option value="${i}"${i===cur?" selected":""}>${i+1}. ${esc(m.zh||"（還沒填）")}</option>`).join("")}</select></label>`}
const exFields=(p,aud)=>`<div class="grid">${fi(p+".ko","韓文例句",{ko:1,wide:1,area:1,aud:aud})}${fi(p+".zh","中文翻譯",{wide:1})}${fi(p+".hl","要標紅的字（用、分開）",{list:1,ko:1,wide:1})}${fi(p+".note","備註",{wide:1})}</div>`;
function wordForm(){
  const w=D;let h="";
  if(EDNEW)h+=`<div class="gen"><span class="hint">只填單字（主題也可以先選）就可以儲存。意思、例句、片語和語音，之後在專案裡跟 Claude 說「幫我補 ${esc(w.word||"這個字")}」就會補好。</span></div>`;
  h+=sec("基本資料",null,`<div class="grid">${fi("word","單字",{ko:1,aud:"audio"})}${fi("pronunciation","發音（跟拼寫一樣就留空）",{ko:1,nul:1,ph:"例：[먹따]"})}${fi("pos","詞性（用、分開）",{list:1,ph:"名詞、動詞、形容詞…"})}${fi("hanja","漢字／外來語原文",{nul:1})}${fi("origin_type","來源",{ph:"固有語／漢字詞／外來語"})}${fi("level","程度",{ph:"TOPIK I（初級）"})}</div>`,true);
  h+=sec("意思和主題",w.meanings.length,w.meanings.map((m,i)=>`<div class="card"><div class="ch">意思 ${i+1}${xb("meanings."+i,"這個意思")}</div>${fi(`meanings.${i}.zh`,"中文意思",{wide:1})}
    <div class="fi"><span>放在哪個主題／小分類（可以放好幾個）</span>${m.topics.map((t,j)=>`<div class="trow"><select class="sel" data-topic="${i}.${j}" data-f="theme">${themeOpts(t.theme)}</select><select class="sel" data-topic="${i}.${j}" data-f="sub"${t.theme?"":" disabled"}>${subOpts(t.theme,t.sub)}</select>${xb(`meanings.${i}.topics.${j}`,"這個主題")}</div>`).join("")}
    <button class="add" type="button" data-add="topic" data-i="${i}">＋ 再放到一個主題</button></div></div>`).join("")+`<button class="add" type="button" data-add="meaning">＋ 新增意思</button>`,true);
  h+=sec("例句",w.examples.length,w.examples.map((e,i)=>`<div class="card"><div class="ch">例句 ${i+1}${xb("examples."+i,"例句")}</div>${exFields("examples."+i,`examples.${i}.audio`)}${meanSel("example_ids",e.id)}</div>`).join("")+`<button class="add" type="button" data-add="example">＋ 新增例句</button>`);
  h+=sec("片語",w.phrases.length,w.phrases.map((p,i)=>{const P="phrases."+i;
    const alt=(k,lab)=>p[k].map((s,j)=>`<div class="card sub"><div class="ch">${lab} ${j+1}${xb(`${P}.${k}.${j}`,lab)}</div><div class="grid">${fi(`${P}.${k}.${j}.phrase`,lab+"片語",{ko:1,aud:`${P}.${k}.${j}.audio`})}${fi(`${P}.${k}.${j}.yo`,"요形",{ko:1})}${fi(`${P}.${k}.${j}.zh`,"中文",{wide:1})}</div>${exFields(`${P}.${k}.${j}.example`,`${P}.${k}.${j}.example.audio`)}</div>`).join("")+`<button class="add" type="button" data-add="${k}" data-i="${i}">＋ 新增${lab}片語</button>`;
    return `<div class="card"><div class="ch">片語 ${i+1}${xb(P,"片語")}</div><div class="grid">${fi(P+".phrase","片語",{ko:1,aud:P+".audio"})}${fi(P+".yo","요形（名詞的片語要填）",{ko:1})}${fi(P+".zh","中文意思",{wide:1})}${fi(P+".explanation","解析",{area:1,rows:3,wide:1})}</div>${meanSel("phrase_ids",p.id)}
      <div class="hint">片語例句</div>${p.examples.map((e,j)=>`<div class="card sub"><div class="ch">例句 ${j+1}${xb(`${P}.examples.${j}`,"例句")}</div>${exFields(`${P}.examples.${j}`,`${P}.examples.${j}.audio`)}</div>`).join("")}<button class="add" type="button" data-add="phex" data-i="${i}">＋ 新增片語例句</button>
      ${alt("similar","相似")}${alt("opposite","相反")}</div>`}).join("")+`<button class="add" type="button" data-add="phrase">＋ 新增片語</button>`);
  const rl=(k,lab)=>w[k].map((r,i)=>`<div class="card"><div class="ch">${lab} ${i+1}${xb(`${k}.${i}`,lab)}</div><div class="grid">${fi(`${k}.${i}.word`,lab,{ko:1,aud:`${k}.${i}.audio`})}${fi(`${k}.${i}.zh`,"中文")}${fi(`${k}.${i}.note`,"用法差異",{wide:1})}</div>${r.examples.map((e,j)=>`<div class="card sub"><div class="ch">例句 ${j+1}${xb(`${k}.${i}.examples.${j}`,"例句")}</div>${exFields(`${k}.${i}.examples.${j}`,`${k}.${i}.examples.${j}.audio`)}</div>`).join("")}<button class="add" type="button" data-add="relex" data-k="${k}" data-i="${i}">＋ 新增例句</button></div>`).join("")+`<button class="add" type="button" data-add="${k}">＋ 新增${lab}</button>`;
  h+=sec("近義詞",w.synonyms.length,rl("synonyms","近義詞"));
  h+=sec("反義詞",w.antonyms.length,rl("antonyms","反義詞"));
  const f=w.inflections;
  h+=sec("型態變化",f.forms.length,`<div class="grid">${fi("inflections.stem","語幹",{ko:1})}${fi("inflections.irregular","不規則類型",{nul:1,ph:"規則變化就留空"})}</div>`+f.forms.map((x,i)=>`<div class="card"><div class="ch">${esc(x.group||"")}　${esc(x.label||"")}${xb("inflections.forms."+i,"這一列")}</div><div class="grid">${fi(`inflections.forms.${i}.group`,"分類",{ph:"現在式"})}${fi(`inflections.forms.${i}.label`,"文法")}${fi(`inflections.forms.${i}.form`,"變化後",{ko:1,aud:`inflections.forms.${i}.audio`})}${fi(`inflections.forms.${i}.pron`,"發音",{ko:1,nul:1})}${fi(`inflections.forms.${i}.note`,"說明",{wide:1})}</div></div>`).join("")+`<button class="add" type="button" data-add="form">＋ 新增一列</button>`);
  if(!EDNEW)h+=`<button class="tbtn danger delw" type="button" data-delword="1">刪除這個單字</button>`;
  return h;
}
function nextId(list,prefix){let n=1;const ids=new Set(list.map(x=>x.id));while(ids.has(prefix+n))n++;return prefix+n}
function allExIds(){return [...D.examples,...D.phrases.flatMap(p=>[...p.examples,...p.similar.map(s=>s.example),...p.opposite.map(s=>s.example)])].filter(Boolean)}
const blankEx=id=>({id,ko:"",zh:"",hl:[],audio:null});
function openWordEditor(id){
  EDKIND="word";EDNEW=!id;
  if(id){D=clone(WORDS.find(w=>w.id===id))}
  else{const th=THEMES.find(t=>t.key===st.theme&&!t.virtual);const sub=th&&st.sub&&st.sub!=="未分類"?st.sub:null;
    D=normalize({id:"u"+Date.now().toString(36),word:"",added:ymd(new Date()),hanja:null,origin_type:"",level:"",pos:[],pronunciation:null,audio:null,
      meanings:[{zh:"",topics:th?[{theme:th.name,sub}]:[],example_ids:[],phrase_ids:[]}],synonyms:[],antonyms:[],examples:[],phrases:[],inflections:{stem:"",irregular:null,forms:[]}})}
  document.getElementById("edttl").textContent=id?"編輯　"+D.word:"新增單字";
  renderEd(true);ed.hidden=false;document.body.classList.add("locked");ed.scrollTop=0;
}
function renderEd(first){const y=ed.scrollTop;const open=[...edb.querySelectorAll("details.esec")].map(d=>d.open);
  edb.innerHTML=EDKIND==="word"?wordForm():themeForm();
  if(!first)edb.querySelectorAll("details.esec").forEach((d,i)=>{if(i<open.length)d.open=open[i]});ed.scrollTop=y}
edb.addEventListener("input",e=>{const el=e.target;if(!el.dataset.p)return;let v=el.value;
  if(el.dataset.list)v=v.split(LISTSEP).map(s=>s.trim()).filter(Boolean);else if(el.dataset.null&&!v.trim())v=null;
  sp(D,el.dataset.p,v);if(el.dataset.aud)sp(D,el.dataset.aud,null);});
edb.addEventListener("change",e=>{const el=e.target;
  if(el.dataset.topic){const [i,j]=el.dataset.topic.split(".").map(Number);const t=D.meanings[i].topics[j];
    if(el.dataset.f==="theme"){t.theme=el.value;t.sub=null;renderEd()}else t.sub=el.value||null;return}
  if(el.dataset.link){const k=el.dataset.link,id=el.dataset.id;D.meanings.forEach(m=>m[k]=m[k].filter(x=>x!==id));const i=+el.value;if(i>=0)D.meanings[i][k].push(id);return}});
edb.addEventListener("click",async e=>{
  const del=e.target.closest("[data-del]");
  if(del){const p=del.dataset.del.split(".");const i=+p.pop();const list=p.length?gp(D,p.join(".")):D;const gone=list[i];
    const label=gone&&(gone.word||gone.phrase||gone.ko||gone.zh||gone.form||gone.name||"");
    if(label&&!await ask(`確定要刪除「${String(label).slice(0,20)}」嗎？`,"刪除"))return;
    list.splice(i,1);
    if(EDKIND==="word"&&gone&&gone.id){D.meanings.forEach(m=>{m.example_ids=m.example_ids.filter(x=>x!==gone.id);m.phrase_ids=m.phrase_ids.filter(x=>x!==gone.id)})}
    renderEd();return}
  const add=e.target.closest("[data-add]");
  if(add&&EDKIND==="word"){const k=add.dataset.add,i=+add.dataset.i;
    if(k==="meaning")D.meanings.push({zh:"",topics:[],example_ids:[],phrase_ids:[]});
    if(k==="topic")D.meanings[i].topics.push({theme:"",sub:null});
    if(k==="example")D.examples.push(blankEx(nextId(D.examples,"ex")));
    if(k==="phrase"){const id=nextId(D.phrases,"ph");D.phrases.push({id,phrase:"",yo:"",zh:"",explanation:"",audio:null,examples:[],similar:[],opposite:[]})}
    if(k==="phex"){const p=D.phrases[i];p.examples.push(blankEx(nextId(allExIds(),p.id+"-ex")))}
    if(k==="similar"||k==="opposite"){const p=D.phrases[i];p[k].push({phrase:"",yo:"",zh:"",audio:null,example:blankEx(nextId(allExIds(),p.id+(k==="similar"?"-sim":"-opp")))})}
    if(k==="synonyms"||k==="antonyms")D[k].push({word:"",zh:"",note:"",audio:null,examples:[]});
    if(k==="relex")D[add.dataset.k][i].examples.push({ko:"",zh:"",hl:[],audio:null});
    if(k==="form")D.inflections.forms.push({group:"",label:"",form:"",pron:null});
    renderEd();
    const all=[...edb.querySelectorAll("[data-add]")].filter(b=>b.dataset.add===k&&b.dataset.i===add.dataset.i&&b.dataset.k===add.dataset.k);
    const b=all[0];const prev=b&&b.previousElementSibling;const inp=prev&&prev.querySelector("input,textarea,select");if(inp)inp.focus();return}
  if(add&&EDKIND==="themes"){themeAdd(add.dataset.add,+add.dataset.i);return}
  const mv=e.target.closest("[data-mv]");if(mv){const [i,d]=mv.dataset.mv.split(",").map(Number);const t=D.splice(i,1)[0];D.splice(i+d,0,t);renderEd();return}
  if(e.target.closest("[data-gen]")){autoFill();return}
  if(e.target.closest("[data-delword]")){if(!await ask(`確定要刪除「${D.word}」嗎？刪掉後列表裡就看不到了。`,"刪除"))return;deleteWord(D.id);closeEd();closeSheet();refresh();toast("已刪除");return}
});
function closeEd(){ed.hidden=true;D=null;EDKIND=null;if(sheet.hidden)document.body.classList.remove("locked")}
document.getElementById("edcancel").onclick=async()=>{if(await ask("剛才的修改不會儲存，確定離開嗎？","離開"))closeEd()};
/* in-page confirm: the artifact viewer blocks confirm() */
function ask(msg,ok){return new Promise(res=>{const m=document.getElementById("ask");m.querySelector("p").textContent=msg;m.querySelector("[data-ok]").textContent=ok||"確定";m.hidden=false;
  const done=v=>{m.hidden=true;m.onclick=null;res(v)};m.onclick=e=>{if(e.target.closest("[data-ok]"))done(true);else if(e.target.closest("[data-no]")||e.target===m)done(false)};m.querySelector("[data-no]").focus()})}
/* auto-fill: ask Claude (sample capability) for every empty part of the word, in the project's format */
const genHint=()=>"先填好單字（主題也可以先選），再按「自動填寫」，會幫你補上意思、例句、片語、近反義和變化。已經有內容的部分不會被蓋掉。";
let genBusy=false;
async function autoFill(){
  if(genBusy)return;const word=(D.word||"").trim(),msg=document.getElementById("genmsg"),btn=document.getElementById("genbtn");
  if(!word){msg.textContent="請先在「單字」欄填韓文。";return}
  let sample=null;try{sample=window.claude&&await window.claude.use("sample")}catch(e){}
  if(!sample){msg.textContent="這個畫面不能使用自動填寫，請在 Claude 裡打開這個網頁再試。";return}
  const hint=[...D.meanings.map(m=>m.zh).filter(Boolean)].join("；");
  const prompt=`你在幫一位用繁體中文（台灣）學韓文的人做單字卡。請為韓文單字「${word}」${hint?`（使用者想要的意思：${hint}）`:""}產生一筆完整資料，格式和下面的範例完全一樣。

規則：
- 所有中文用繁體中文（台灣用語）。
- 列舉好幾個韓文（例如說明裡舉例）時用「, 」分開，不要用中文頓號「、」；中文之間才用「、」。
- pronunciation：實際發音（韓文，例如 "[먹따]"），跟拼寫一樣就填 null。不要羅馬拼音，不要解釋發音。
- origin_type 填 固有語／漢字詞／外來語；漢字詞的 hanja 填漢字，外來語的 hanja 填原文（例如 "knife"，非英文就加語言，例如 "tabaco（葡萄牙語）"），固有語填 null；level 填 TOPIK I（初級）或 TOPIK II（中級）或 TOPIK II（高級）。
- meanings：常用意思 1–3 個，每個有 zh、example_ids、phrase_ids（引用下面 examples 和 phrases 的 id）。不要 topics 欄位。
- examples：3 句自然、常用的例句，用 요 形（해요體），id 為 ex1、ex2、ex3。hl 是句子裡要標紅的單字變化後的樣子（必須是句子裡原樣出現的字串）。note 只在需要特別說明時填。
- phrases：3 個實用片語或搭配，id 為 ph1、ph2、ph3，片語用原形（例如 "불을 끄다"），固定說法照原樣。yo 填片語最後動詞或形容詞的 요 形（例如 "불을 끄다" 填 "꺼요"），只要片語是原形（-다 結尾）就一定要填，相似、相反片語也一樣；固定說法留空。explanation 用一兩句說明。每個片語 1 句例句（id 為 ph1-ex1 這種格式，hl 是片語在句中的樣子）。similar、opposite 各 0–1 個，各附 1 句例句（id 為 ph1-sim1、ph1-opp1），沒有適合的就空陣列。
- synonyms、antonyms：0–3 個，各有 word、zh、note（用法差異）、examples（1 句自然的 요 形例句，有 ko、zh、hl）。
- inflections：動詞、形容詞給 stem、irregular（規則就 null，例如 "ㄹ不規則"）、forms 12–20 列，group 用：現在式、過去式、未來／意志、進行、否定、敬語、命令／勸誘、連接、冠形詞形、常用句型、衍生詞。pron 只在發音跟拼寫不同時填。名詞不用整套變化，stem 填 ""，forms 放常用助詞搭配（group 填 "助詞搭配"）。
- 不要 audio、tags、id 欄位。

範例（끄다）：
${JSON.stringify(GEN_EX)}

只回覆一個 JSON 物件。`;
  genBusy=true;btn.disabled=true;msg.textContent="產生中…";
  try{const r=await sample.json(prompt,{modelTier:"complex",onText:({text})=>{msg.textContent=`產生中…（${text.length} 字）`}});
    mergeGen(r);renderEd();document.getElementById("genmsg").textContent="填好了，請檢查一下再按「儲存」。";
  }catch(e){const m={not_granted:"沒有允許使用自動填寫。",rate_limited:"太多次了，請稍後再試。",invalid_json:"產生的內容格式不對，請再按一次。"}[e&&e.code];
    const el=document.getElementById("genmsg");if(el)el.textContent=m||("自動填寫失敗："+((e&&e.message)||e))}
  finally{genBusy=false;const b=document.getElementById("genbtn");if(b)b.disabled=false}
}
function mergeGen(g){if(!g||typeof g!=="object")throw {message:"沒有收到資料"};
  const str=v=>typeof v==="string"?v:"", A=arr, nul=v=>v==null||v===""?null:String(v);
  const ex=e=>({id:str(e&&e.id),ko:str(e&&e.ko),zh:str(e&&e.zh),hl:A(e&&e.hl).map(String),...(e&&e.note?{note:String(e.note)}:{}),audio:null});
  if(!D.pronunciation)D.pronunciation=nul(g.pronunciation);
  if(!D.hanja)D.hanja=nul(g.hanja);
  if(!D.origin_type)D.origin_type=str(g.origin_type);
  if(!D.level)D.level=str(g.level);
  if(!D.pos.length)D.pos=A(g.pos).map(String);
  const filled={ex:!!D.examples.length,ph:!!D.phrases.length};
  if(!filled.ex)D.examples=A(g.examples).map(ex).filter(e=>e.ko);
  if(!filled.ph)D.phrases=A(g.phrases).map(p=>({id:str(p.id),phrase:str(p.phrase),yo:str(p.yo),zh:str(p.zh),explanation:str(p.explanation),audio:null,
    examples:A(p.examples).map(ex).filter(e=>e.ko),
    similar:A(p.similar).map(s=>({phrase:str(s.phrase),yo:str(s.yo),zh:str(s.zh),audio:null,example:ex(s.example)})).filter(s=>s.phrase),
    opposite:A(p.opposite).map(s=>({phrase:str(s.phrase),yo:str(s.yo),zh:str(s.zh),audio:null,example:ex(s.example)})).filter(s=>s.phrase)})).filter(p=>p.phrase&&p.id);
  const gm=A(g.meanings).filter(m=>m&&m.zh);
  const emptyMeans=D.meanings.every(m=>!(m.zh||"").trim());
  const topics=clone((D.meanings[0]||{topics:[]}).topics);
  if(emptyMeans&&gm.length)D.meanings=gm.map(m=>({zh:String(m.zh),topics:clone(topics),
    example_ids:filled.ex?[]:A(m.example_ids).map(String),phrase_ids:filled.ph?[]:A(m.phrase_ids).map(String)}));
  else if(gm.length){/* keep the user's meanings; link new examples/phrases to the first one */
    if(!filled.ex)D.meanings[0].example_ids=D.examples.map(e=>e.id);if(!filled.ph)D.meanings[0].phrase_ids=D.phrases.map(p=>p.id)}
  const rl=r=>({word:str(r&&r.word),zh:str(r&&r.zh),note:str(r&&r.note),audio:null,examples:A(r&&r.examples).map(ex).filter(e=>e.ko).map(({id,...e})=>e)});
  if(!D.synonyms.length)D.synonyms=A(g.synonyms).map(rl).filter(r=>r.word);
  if(!D.antonyms.length)D.antonyms=A(g.antonyms).map(rl).filter(r=>r.word);
  const f=g.inflections||{};
  if(!D.inflections.forms.length){D.inflections.stem=str(f.stem);D.inflections.irregular=nul(f.irregular);
    D.inflections.forms=A(f.forms).map(x=>({group:str(x.group),label:str(x.label),form:str(x.form),pron:nul(x.pron),...(x.note?{note:String(x.note)}:{})})).filter(x=>x.form)}
  normalize(D);
}
document.getElementById("edsave").onclick=()=>{
  if(EDKIND==="word"){const w=D;w.word=(w.word||"").trim();if(!w.word){toast("請先填單字");return}
    w.meanings=w.meanings.filter(m=>(m.zh||"").trim()||m.topics.length);
    w.meanings.forEach(m=>m.topics=m.topics.filter(t=>t.theme));
    w.examples=w.examples.filter(e=>(e.ko||"").trim());
    w.phrases=w.phrases.filter(p=>(p.phrase||"").trim());
    w.phrases.forEach(p=>{p.examples=p.examples.filter(e=>(e.ko||"").trim());["similar","opposite"].forEach(k=>p[k]=p[k].filter(s=>(s.phrase||"").trim()))});
    w.synonyms=w.synonyms.filter(r=>(r.word||"").trim());w.antonyms=w.antonyms.filter(r=>(r.word||"").trim());
    [...w.synonyms,...w.antonyms].forEach(r=>r.examples=r.examples.filter(e=>(e.ko||"").trim()));
    w.inflections.forms=w.inflections.forms.filter(f=>(f.form||"").trim());w.inflections.base=w.word;
    const ids=new Set(allExIds().map(e=>e.id).concat(w.phrases.map(p=>p.id)));w.meanings.forEach(m=>{m.example_ids=m.example_ids.filter(x=>ids.has(x));m.phrase_ids=m.phrase_ids.filter(x=>ids.has(x))});
    normalize(w);saveWord(w);const id=w.id,isNew=EDNEW;closeEd();refresh();
    if(isNew){const t=w.meanings.flatMap(m=>m.topics)[0];openWord(t?t.theme:"__none",id)}
    toast("已儲存");return}
  if(EDKIND==="themes")saveThemeEdits();
};

/* theme editor: D = [{name, ko, orig, subs:[{name, orig}]}] */
function openThemeEditor(){EDKIND="themes";EDNEW=false;
  D=THEMES.filter(t=>!t.virtual).map(t=>({name:t.name,ko:t.ko||"",orig:t.name,subs:t.subs.map(s=>({name:s,orig:s}))}));
  document.getElementById("edttl").textContent="主題和小分類";renderEd(true);ed.hidden=false;document.body.classList.add("locked");ed.scrollTop=0}
function themeForm(){return `<p class="hint" style="margin-top:12px">改名字會自動套用到所有單字。刪除主題或小分類不會刪掉單字：刪掉小分類，單字會移到「未分類」；刪掉主題，只放在這個主題的單字會移到首頁的「未分類」。</p>`+
  D.map((t,i)=>{const cnt=(THEMES.find(x=>x.name===t.orig)||{words:[]}).words.length;
    return `<div class="esec" style="padding-top:10px"><div class="card" style="border:0;padding:0;margin:0"><div class="ch">主題 ${i+1}・${cnt} 個字<span style="margin-left:auto;display:flex;gap:6px"><button class="mv" type="button" data-mv="${i},-1"${i?"":" disabled"} aria-label="往上">↑</button><button class="mv" type="button" data-mv="${i},1"${i<D.length-1?"":" disabled"} aria-label="往下">↓</button>${xb(String(i),"主題")}</span></div>
    <div class="grid">${fi(i+".name","主題名稱")}${fi(i+".ko","韓文名稱",{ko:1})}</div>
    <div class="fi"><span>小分類（建議 2–4 個）</span>${t.subs.map((s,j)=>`<div class="subrow"><input class="sel" data-p="${i}.subs.${j}.name" value="${esc(s.name)}">${xb(`${i}.subs.${j}`,"小分類")}</div>`).join("")}</div>
    <button class="add" type="button" data-add="sub" data-i="${i}">＋ 新增小分類</button></div></div>`}).join("")+
  `<button class="add" type="button" data-add="theme" style="margin-top:14px">＋ 新增主題</button>`}
function themeAdd(k,i){if(k==="theme")D.push({name:"",ko:"",orig:null,subs:[]});if(k==="sub")D[i].subs.push({name:"",orig:null});renderEd();
  const ins=edb.querySelectorAll(k==="theme"?'[data-p$=".name"]:not([data-p*="subs"])':`[data-p^="${i}.subs."]`);const l=ins[ins.length-1];if(l)l.focus()}
function saveThemeEdits(){
  D.forEach(t=>{t.name=(t.name||"").trim();t.ko=(t.ko||"").trim();t.subs=t.subs.map(s=>({...s,name:(s.name||"").trim()})).filter(s=>s.name||s.orig)});
  const names=D.map(t=>t.name);
  if(names.some(n=>!n)){toast("主題名稱不能空白");return}
  if(new Set(names).size!==names.length||names.includes("未分類")){toast("主題名稱不能重複，也不能叫「未分類」");return}
  for(const t of D){const sn=t.subs.map(s=>s.name);if(sn.some(n=>!n)){toast(`「${t.name}」有空白的小分類`);return}
    if(new Set(sn).size!==sn.length||sn.includes("未分類")){toast(`「${t.name}」的小分類不能重複，也不能叫「未分類」`);return}}
  const tmap={};D.forEach(t=>{if(t.orig)tmap[t.orig]=t});
  let changed=0;
  WORDS.forEach(w=>{let dirty=false;
    w.meanings.forEach(m=>{const nt=[];m.topics.forEach(x=>{const t=tmap[x.theme];
      if(!t){if(TNAMES.has(x.theme)){dirty=true;return}nt.push(x);return}
      let sub=x.sub;if(sub){const s=t.subs.find(s=>s.orig===sub);const ns=s?s.name:null;if(ns!==sub){sub=ns;dirty=true}}
      if(t.name!==x.theme)dirty=true;nt.push({theme:t.name,sub})});m.topics=nt});
    if(dirty){normalize(w);saveWord(clone(w));changed++}});
  saveThemes(D.map(t=>({name:t.name,ko:t.ko,subs:t.subs.map(s=>s.name)})));
  if(st.theme&&tmap[st.theme])st.theme=tmap[st.theme].name;
  closeEd();refresh();toast(changed?`已儲存，更新了 ${changed} 個字`:"已儲存");
}

/* ---------- start ---------- */
rebuild();draw();showSync();
async function pullNow(){if(saving)return;
  if(S.token&&Object.keys(pend).length){flush();return}
  try{const cur=await S.pull();applyRemote(cur.map);dbState="on"}catch(e){dbState="off"}
  showSync();refreshSafe()}
pullNow();
addEventListener("kr-token",()=>{permLabel&&permLabel();showSync();pullNow()});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")pullNow()});

/* ---------- edit permission: a GitHub token kept only on this device ---------- */
const perm=document.getElementById("perm");
function permLabel(){document.getElementById("permlab").textContent=S.token?"編輯權限（已設定）":"設定編輯權限"}
permLabel();
function openPerm(){document.getElementById("permdesc").textContent=S.token?"已經可以編輯，修改和複習進度會同步到每台裝置。權杖過期的話，在任何一台裝置把新的貼在這裡，其他裝置也會跟著換。":"把 GitHub 權杖貼在這裡就可以編輯和同步複習進度。只要貼一次：權杖會加密存起來，其他裝置輸入密碼打開網站後也會自動可以用。";
  document.getElementById("permmsg").textContent="";perm.hidden=false;setTimeout(()=>document.getElementById("permtok").focus(),50)}
document.getElementById("permclose").onclick=()=>{perm.hidden=true};
perm.addEventListener("click",e=>{if(e.target===perm)perm.hidden=true});
document.getElementById("permform").addEventListener("submit",async e=>{e.preventDefault();const t=document.getElementById("permtok").value.trim(),msg=document.getElementById("permmsg");
  if(!t){msg.textContent="請先貼上權杖";return}
  msg.textContent="檢查中…";
  try{await S.setToken(t);msg.textContent=S.shared?"設定好了！其他裝置打開網站後也會自動可以編輯、同步。":"設定好了！（分享給其他裝置失敗，其他裝置要各自貼）";document.getElementById("permtok").value="";permLabel();showSync();setTimeout(()=>{perm.hidden=true},S.shared?2200:3000);pullNow()}
  catch(err){msg.textContent=(err&&err.message)||String(err)}});
function refreshSafe(){rebuild();draw();if(!sheet.hidden&&st.cur)renderSheet();if(typeof secRefresh==="function")secRefresh();if(typeof RV!=="undefined"&&!RV&&!rv.hidden)rvSetup()}

/* ---------- search highlighter: wrap the search words in <mark> inside rendered text ---------- */
function markQ(root){const q=st.q.trim();if(!q||!root)return;const ql=q.toLowerCase();
  const tw=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement.closest("svg,button.say,mark,.tabs,.empty")?NodeFilter.FILTER_REJECT:(n.nodeValue.toLowerCase().includes(ql)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP)});
  const nodes=[];while(tw.nextNode())nodes.push(tw.currentNode);
  nodes.forEach(n=>{const t=n.nodeValue,low=t.toLowerCase(),f=document.createDocumentFragment();let i=0,j;
    while((j=low.indexOf(ql,i))>=0){if(j>i)f.appendChild(document.createTextNode(t.slice(i,j)));const m=document.createElement("mark");m.className="qm";m.textContent=t.slice(j,j+q.length);f.appendChild(m);i=j+q.length}
    if(i<t.length)f.appendChild(document.createTextNode(t.slice(i)));n.replaceWith(f)});
  if(root.id==="sbody"){const first=root.querySelector("mark.qm");const d=first&&first.closest("details");if(d)d.open=true}}

/* ---------- floating buttons: back to top + AI questions ---------- */
const totop=document.getElementById("totop"),fabs=document.getElementById("fabs");
const scroller=()=>!ed.hidden?ed:!sheet.hidden?sheet:null;
function onScroll(){const el=scroller();const y=el?el.scrollTop:scrollY;totop.hidden=y<300}
addEventListener("scroll",onScroll,{passive:true});sheet.addEventListener("scroll",onScroll,{passive:true});ed.addEventListener("scroll",onScroll,{passive:true});
totop.onclick=()=>{const el=scroller();const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;(el||window).scrollTo({top:0,behavior:reduce?"auto":"smooth"})};
new MutationObserver(()=>{fabs.hidden=!ed.hidden;onScroll()}).observe(ed,{attributes:true,attributeFilter:["hidden"]});
new MutationObserver(onScroll).observe(sheet,{attributes:true,attributeFilter:["hidden"]});

const ai=document.getElementById("ai"),aiq=document.getElementById("aiq"),aians=document.getElementById("aians"),aigo=document.getElementById("aigo");
let aiCtl=null;
function curWord(){return !sheet.hidden&&st.cur?WORDS.find(w=>w.id===st.cur[1]):null}
function openAI(){const w=curWord();
  const chips=w?[`「${w.word}」和它的近義詞差在哪？`,`用「${w.word}」再造三個生活例句`,`「${w.word}」常犯的錯誤有哪些？`]:["아요／어요 要怎麼選？","은/는 和 이/가 差在哪？","「謝謝」有幾種說法？"];
  document.getElementById("aichips").innerHTML=chips.map(c=>`<button type="button">${esc(c)}</button>`).join("");
  aiq.placeholder=w?`關於「${w.word}」想問什麼？`:"想問什麼韓文問題？";
  ai.hidden=false;setTimeout(()=>aiq.focus(),50)}
function closeAI(){ai.hidden=true;if(aiCtl){aiCtl.abort();aiCtl=null}}
document.getElementById("aibtn").onclick=openAI;
document.getElementById("aiclose").onclick=closeAI;
ai.addEventListener("click",e=>{if(e.target===ai)closeAI();const c=e.target.closest(".aichips button");if(c){aiq.value=c.textContent;askAI()}});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!ai.hidden)closeAI()});
document.getElementById("aiform").addEventListener("submit",e=>{e.preventDefault();askAI()});
function mdLite(t){const lines=esc(t).replace(/\*\*(.+?)\*\*/g,"<b>$1</b>").split(/\n/);let h="",ul=false;
  for(const l of lines){const m=l.match(/^\s*[-*・]\s+(.*)/);if(m){if(!ul){h+="<ul>";ul=true}h+=`<li>${m[1]}</li>`;continue}if(ul){h+="</ul>";ul=false}if(l.trim())h+=`<p>${l.replace(/^#+\s*/,"")}</p>`}
  return h+(ul?"</ul>":"")}
async function askAI(){const q=aiq.value.trim();if(!q)return;
  let sample=null;try{sample=window.claude&&await window.claude.use("sample")}catch(e){}
  aians.hidden=false;
  if(!sample){aians.innerHTML=`<p>這個畫面不能使用 AI 問答，請在 Claude 裡打開這個網頁再試。</p>`;return}
  const w=curWord();
  const ctx=w?`\n使用者正在看的單字：${w.word}（${w.meanings.map(m=>m.zh).join("；")}）。`:"";
  const prompt=`你是韓文老師，學生用繁體中文（台灣）學韓文，程度大約初級到中級。${ctx}
請用繁體中文簡潔回答下面的問題，重點放前面。韓文例句用 요 形並附中文翻譯。可以用「- 」列點、用 **粗體** 標重點，不要用表格和標題。

問題：${q}`;
  if(aiCtl)aiCtl.abort();aiCtl=new AbortController();const ctl=aiCtl;
  aigo.disabled=true;aians.innerHTML=`<div class="q">${esc(q)}</div><p>思考中…</p>`;
  try{const r=await sample(prompt,{signal:ctl.signal,cache:false,onText:({text})=>{if(ctl===aiCtl)aians.innerHTML=`<div class="q">${esc(q)}</div>`+mdLite(text)}});
    if(ctl===aiCtl)aians.innerHTML=`<div class="q">${esc(q)}</div>`+mdLite(r.text)+(r.truncated?"<p>（回答太長被截斷了，可以問得更具體一點。）</p>":"");
  }catch(e){if(e&&e.code==="cancelled")return;const m={not_granted:"沒有允許使用 AI 問答。",rate_limited:"問太多次了，請稍後再試。"}[e&&e.code];
    aians.innerHTML=`<div class="q">${esc(q)}</div><p>${esc(m||("出錯了："+((e&&e.message)||e)))}</p>`}
  finally{if(ctl===aiCtl){aigo.disabled=false}}}

/* ---------- 整理 mode: pick words and move them to another theme/subcategory, drag rows to reorder ---------- */
function orgBar(){const orgbar=document.getElementById("orgbar"),orgto=document.getElementById("orgto");const on=ORG()&&st.view==="word";orgbar.hidden=!on;document.body.classList.toggle("orgon",on);if(!on)return;
  document.getElementById("orgn").textContent=st.sel.size?`已選 ${st.sel.size} 個字`:"還沒選字";
  const real=THEMES.filter(t=>!t.virtual);const cur=orgto.value;
  orgto.innerHTML=`<option value="">搬到…</option>`+real.map((t,i)=>`<optgroup label="${esc(t.name)}"><option value="${i}:-1">${esc(t.name)}（不分小分類）</option>${t.subs.map((x,j)=>`<option value="${i}:${j}">${esc(t.name)} › ${esc(x)}</option>`).join("")}</optgroup>`).join("");
  orgto.value=cur;document.getElementById("orggo").disabled=!st.sel.size}
document.getElementById("out").addEventListener("click",e=>{if(!ORG())return;const r=e.target.closest(".w");if(!r||e.target.closest(".say,.grip"))return;
  e.preventDefault();e.stopImmediatePropagation();if(st.view!=="word")return;
  const k=r.dataset.k;if(st.sel.has(k))st.sel.delete(k);else st.sel.add(k);
  r.classList.toggle("picked",st.sel.has(k));const c=r.querySelector(".ck");if(c)c.classList.toggle("on",st.sel.has(k));orgBar()},true);
document.getElementById("orgdone").onclick=()=>{st.org=false;st.sel.clear();draw()};
document.getElementById("orggo").onclick=()=>{const v=document.getElementById("orgto").value;if(!v){toast("請先選要搬到哪裡");return}
  const [ti,si]=v.split(":").map(Number),T=THEMES.filter(t=>!t.virtual)[ti];if(!T)return;
  const theme=T.name,sub=si>=0?T.subs[si]:null,from=st.theme;let n=0;
  for(const id of st.sel){const w=WORDS.find(x=>x.id===id);if(!w)continue;
    let ms=w.meanings.filter(m=>inT(m,from));if(!ms.length)ms=w.meanings;
    ms.forEach(m=>{m.topics=m.topics.filter(x=>from==="__none"?TNAMES.has(x.theme)&&x.theme!==theme:x.theme!==from&&x.theme!==theme);m.topics.push({theme,sub})});
    normalize(w);saveWord(clone(w));n++}
  st.sel.clear();refresh();toast(`已把 ${n} 個字搬到「${theme}${sub?" › "+sub:""}」`)};
/* drag: hold the ≡ handle; the row follows the finger, other rows make room; order is saved for all devices */
let drag=null;
document.getElementById("out").addEventListener("pointerdown",e=>{const g=e.target.closest(".grip");if(!g||!ORG())return;e.preventDefault();
  const row=g.closest(".w"),list=row.parentElement;drag={row,list,y:e.clientY,id:e.pointerId};row.classList.add("dragging");g.setPointerCapture(e.pointerId)});
document.addEventListener("pointermove",e=>{if(!drag||e.pointerId!==drag.id)return;e.preventDefault();
  const {row,list}=drag;const rows=[...list.querySelectorAll(".w")].filter(r=>r!==row);
  const after=rows.find(r=>{const b=r.getBoundingClientRect();return e.clientY<b.top+b.height/2});
  if(after){if(row.nextElementSibling!==after)list.insertBefore(row,after)}else if(list.lastElementChild!==row)list.appendChild(row);
  if(e.clientY<90)scrollBy(0,-12);else if(e.clientY>innerHeight-90)scrollBy(0,12)});
function endDrag(e){if(!drag||e.pointerId!==drag.id)return;const {row,list}=drag;drag=null;row.classList.remove("dragging");
  const keys=[...list.querySelectorAll(".w")].map(r=>r.dataset.k);const ph=st.view==="phrase";
  const all=ph?sortPh(WORDS.flatMap(w=>w.phrases.map(p=>[w,p]))).map(([w,p])=>w.id+":"+p.id):WORDS.map(w=>w.id);
  const set=new Set(keys),slots=all.map((k,i)=>set.has(k)?i:-1).filter(i=>i>=0);slots.forEach((pos,j)=>{all[pos]=keys[j]});
  ORDER={...ORDER,[ph?"phrases":"words"]:all};write("meta/order",{words:ORDER.words||null,phrases:ORDER.phrases||null,t:Date.now()});refresh()}
document.addEventListener("pointerup",endDrag);
document.addEventListener("pointercancel",endDrag);
/* ---------- print (2026-11-11): builds a clean copy in #printout (examples open, no buttons) and calls window.print() ----------
   Scope = what is on screen: the open word sheet, else the rows in #out (theme / subcategory / part of speech / search, words or phrases), else (home) every theme. */
const prdlg=document.getElementById("prdlg"),printout=document.getElementById("printout");
const PRK=LS+"-print";let PRJOB=null;
const prEx=e=>e&&e.ko?`<div class="pex"><div class="pko">${mark(e.ko,e.hl)}</div>${e.zh?`<div class="pz">${esc(e.zh)}</div>`:""}${e.note?`<div class="pn">${esc(e.note)}</div>`:""}</div>`:"";
const prPhName=p=>`<span class="pko">${esc(yoFull(p))}</span>${p.yo?`<span class="yo">（${esc(p.phrase.trim().split(/\s+/).slice(-p.yo.trim().split(/\s+/).length).join(" "))}）</span>`:""}`;
function prPhrase(p,o){return `<div class="pph"><span class="pl">${prPhName(p)}</span> <span class="pz">${esc(p.zh||"")}</span>
  ${p.explanation?`<div class="pexp pz">${esc(p.explanation)}</div>`:""}${o.ex?p.examples.map(prEx).join(""):""}
  ${p.similar.map(s=>`<div class="prel"><span class="rt">相似</span>${prPhName(s)} <span class="pz">${esc(s.zh||"")}</span>${o.ex?prEx(s.example):""}</div>`).join("")}
  ${p.opposite.map(s=>`<div class="prel"><span class="rt">相反</span>${prPhName(s)} <span class="pz">${esc(s.zh||"")}</span>${o.ex?prEx(s.example):""}</div>`).join("")}</div>`}
function prWord(tk,w,o){
  const mine=w.meanings.filter(m=>inT(m,tk)),rest=w.meanings.filter(m=>!inT(m,tk)),ms=tk?[...mine,...rest]:w.meanings;
  const exIds=new Set(mine.flatMap(m=>m.example_ids)),linked=e=>w.meanings.some(m=>m.example_ids.includes(e.id));
  const exs=tk?[...w.examples.filter(e=>exIds.has(e.id)||!linked(e)),...w.examples.filter(e=>!exIds.has(e.id)&&linked(e))]:w.examples;
  const pids=new Set(mine.flatMap(m=>m.phrase_ids)),phs=tk?[...w.phrases.filter(p=>pids.has(p.id)),...w.phrases.filter(p=>!pids.has(p.id))]:w.phrases;
  const rels=[["近義",w.synonyms],["反義",w.antonyms]].filter(r=>r[1].length);const f=w.inflections||{forms:[]};
  let h=`<div class="phd"><b class="pko">${esc(w.word)}</b>${w.pronunciation?`<span class="ppr pko">${esc(w.pronunciation)}</span>`:""}${w.pos.map(p=>`<span class="ppos">${esc(p)}</span>`).join("")}</div>
    <ol class="pmn">${ms.map(m=>`<li><span class="pz">${esc(m.zh)}</span></li>`).join("")}</ol>`;
  if(o.ex&&exs.length)h+=`<div class="plab">例句</div>${exs.map(prEx).join("")}`;
  if(o.ph&&phs.length)h+=`<div class="plab">片語</div>${phs.map(p=>prPhrase(p,o)).join("")}`;
  if(o.rel&&rels.length)h+=rels.map(([lab,a])=>`<div class="plab">${lab}</div>${a.map(r=>`<div class="prel"><b class="pko">${esc(r.word)}</b> <span class="pz">${esc(r.zh||"")}</span>${r.note?`<div class="pexp pz">${esc(r.note)}</div>`:""}${o.ex?(r.examples||[]).map(prEx).join(""):""}</div>`).join("")}`).join("");
  if(o.form&&(f.forms.length||f.irregular))h+=`<div class="plab">${w.pos.includes("名詞")&&!f.stem?"助詞":"變化"}</div>${f.irregular?`<div class="pexp">${esc(f.irregular)}</div>`:""}<div class="pforms">${f.forms.map(x=>`<span><small>${esc(x.label)}</small><b class="pko">${esc(x.form)}</b>${x.pron?` <i class="pko">${esc(x.pron)}</i>`:""}</span>`).join("")}</div>`;
  const long=(o.ex?exs.length:0)+(o.ph?phs.length*3:0)>10;
  return `<div class="pent${long?" long":""}">${h}</div>`}
/* what to print: {title, groups:[{name, items:[{tk,w,p?}]}], phrases:bool} */
function prScope(){
  if(!sheet.hidden&&st.cur){const w=WORDS.find(x=>x.id===st.cur[1]);if(w)return {title:w.word,one:true,groups:[{name:"",items:[{tk:st.cur[0],w}]}]}}
  const th=THEMES.find(x=>x.key===st.theme),q=st.q.trim();
  const rows=[...document.querySelectorAll("#out .w")];
  if(!rows.length&&!q&&!th){/* home: every theme, one section each */
    const seen=new Set(),groups=THEMES.filter(t=>t.words.length).map(t=>({name:t.name,items:t.words.filter(w=>!seen.has(w.id)&&seen.add(w.id)).map(w=>({tk:t.key,w}))})).filter(g=>g.items.length);
    return {title:"全部單字",groups}}
  const ph=rows.some(r=>r.dataset.ph);
  const items=rows.map(r=>{const w=WORDS.find(x=>x.id===r.dataset.id);if(!w)return null;return {tk:r.dataset.t,w,p:r.dataset.ph?w.phrases.find(x=>x.id===r.dataset.ph):null}}).filter(x=>x&&(!ph||x.p));
  const filt=[st.pos,ph?"片語":""].filter(Boolean).join("・");
  const title=(q?`搜尋「${q}」`:th?th.name+(st.sub?"／"+st.sub:""):"")+(filt?`（${filt}）`:"");
  let groups=[{name:"",items}];
  if(th&&!q&&!st.sub&&th.subs.length&&!ph){const by=new Map();items.forEach(it=>{const s=th.subs.includes(subOf(it.w,th.key))?subOf(it.w,th.key):"未分類";if(!by.has(s))by.set(s,[]);by.get(s).push(it)});
    groups=[...th.subs,"未分類"].filter(s=>by.has(s)).map(s=>({name:s,items:by.get(s)}))}
  return {title,groups,phrases:ph}}
function prOpts(){const o={mode:prdlg.querySelector("[name=prmode]:checked").value,nozh:document.getElementById("prnozh").checked};
  prdlg.querySelectorAll("[data-pp]").forEach(c=>o[c.dataset.pp]=c.checked);return o}
function prSync(){document.getElementById("prparts").classList.toggle("off",prOpts().mode==="list");prdlg.querySelectorAll("[data-pp]").forEach(c=>c.disabled=prOpts().mode==="list")}
function prBuild(job,o){const n=job.groups.reduce((a,g)=>a+g.items.length,0);
  const d=new Date(),date=`${d.getFullYear()}/${d.getMonth()+1}/${d.getDate()}`;
  let h=`<h1>${esc(job.title||"單字")}</h1><div class="pmeta">${job.one?"":`${n} 個${job.phrases?"片語":"字"}・`}${date}</div>`;
  for(const g of job.groups){if(g.name)h+=`<h2>${esc(g.name)}</h2>`;
    if(o.mode==="list"){h+=job.phrases?`<table class="tp"><thead><tr><th>片語</th><th>中文</th><th>單字</th></tr></thead><tbody>${g.items.map(({w,p})=>`<tr><td class="pk">${prPhName(p)}</td><td class="pz">${esc(p.zh||"")}</td><td class="pko">${esc(w.word)}</td></tr>`).join("")}</tbody></table>`
      :`<table class="tw"><thead><tr><th>單字</th><th>發音</th><th>詞性</th><th>意思</th></tr></thead><tbody>${g.items.map(({tk,w})=>{const z=w.meanings.filter(m=>inT(m,tk)).map(m=>m.zh).join("；")||w.meanings.map(m=>m.zh).join("；");
        return `<tr><td class="pk pko">${esc(w.word)}</td><td class="pko">${esc(w.pronunciation||"")}</td><td>${esc(w.pos.join("・"))}</td><td class="pz">${esc(z)}</td></tr>`}).join("")}</tbody></table>`}
    else h+=job.phrases?g.items.map(({w,p})=>`<div class="pent">${prPhrase(p,o)}<div class="pmeta" style="margin:2px 0 0 4px">← ${esc(w.word)}</div></div>`).join(""):g.items.map(({tk,w})=>prWord(tk,w,o)).join("")}
  printout.className=o.nozh?"nozh":"";printout.innerHTML=h}
function openPrint(){PRJOB=prScope();const n=PRJOB.groups.reduce((a,g)=>a+g.items.length,0);
  if(!n){toast("這裡沒有可以列印的單字");return}
  try{const s=JSON.parse(localStorage.getItem(PRK)||"{}");if(s.mode)prdlg.querySelector(`[name=prmode][value=${s.mode}]`).checked=true;
    prdlg.querySelectorAll("[data-pp]").forEach(c=>{if(c.dataset.pp in s)c.checked=!!s[c.dataset.pp]});document.getElementById("prnozh").checked=!!s.nozh}catch(e){}
  if(PRJOB.one)prdlg.querySelector("[name=prmode][value=full]").checked=true;
  prdlg.querySelectorAll("[name=prmode]").forEach(r=>r.closest("fieldset").hidden=!!PRJOB.one);
  document.getElementById("prscope").textContent=PRJOB.one?`「${PRJOB.title}」這個字`:`${PRJOB.title}・${n} 個${PRJOB.phrases?"片語":"字"}`;
  prSync();prState();prdlg.hidden=false}
prdlg.addEventListener("change",prSync);
document.getElementById("prclose").onclick=()=>prdlg.hidden=true;
prdlg.addEventListener("click",e=>{if(e.target===prdlg)prdlg.hidden=true});
document.getElementById("prgo").onclick=()=>{const o=prOpts();try{localStorage.setItem(PRK,JSON.stringify(o))}catch(e){}
  prBuild(PRJOB,o);prdlg.hidden=true;PRJOB.done=true;prShow();if(!STANDALONE)doPrint()};
document.getElementById("prpdfgo").onclick=()=>{const o=prOpts();try{localStorage.setItem(PRK,JSON.stringify(o))}catch(e){}
  prBuild(PRJOB,o);prdlg.hidden=true;prShow();makePdf()};
/* print() must run inside the tap itself: iPhone Safari ignores it after a timer */
function doPrint(){try{window.print()}catch(e){}}
function prShow(){document.body.classList.add("prview");printout.scrollTop=0;PDF=null;prState()}
/* home-screen web app (iPhone): window.print() does nothing there, so it is PDF → 分享 → 列印 */
const STANDALONE=navigator.standalone===true||matchMedia("(display-mode: standalone)").matches;
const prTip=document.getElementById("prtip"),prPdfBtn=document.getElementById("prpdf2");
let PDF=null,pdfBusy=false;
function prState(msg){document.getElementById("prnow").hidden=STANDALONE;document.getElementById("prgo").hidden=STANDALONE;document.getElementById("prpdfgo").classList.toggle("alt",!STANDALONE);
  prTip.textContent=msg||(PDF?(PDF.share?"PDF 好了，按「儲存／分享」可以存檔或列印":"PDF 已下載"):STANDALONE?"主畫面版不能直接列印：先下載 PDF，再從分享選單選「列印」":"沒跳出列印畫面的話：Safari 下方「分享」→「列印」");
  prPdfBtn.textContent=PDF&&PDF.share?"儲存／分享":"下載 PDF";prPdfBtn.className=PDF&&PDF.share?"save ready":"tbtn";prPdfBtn.disabled=pdfBusy}
const loadJs=src=>new Promise((ok,no)=>{if(document.querySelector(`script[src="${src}"]`)&&loadJs[src])return ok();const s=document.createElement("script");s.src=src;s.onload=()=>{loadJs[src]=1;ok()};s.onerror=()=>no(new Error("load "+src));document.head.appendChild(s)});
/* PDF: lay the printout out at A4 width in #prpdf, cut pages at block edges, snapshot each page (html2canvas) into jsPDF. Text is a picture, fonts are the phone's own. */
async function makePdf(){if(pdfBusy)return;pdfBusy=true;PDF=null;prState("準備中…");let box;
  try{await loadJs("lib/html2canvas.min.js");await loadJs("lib/jspdf.umd.min.js");
    box=document.createElement("div");box.id="prpdf";box.className=printout.className;box.innerHTML=printout.innerHTML;document.body.appendChild(box);
    await (document.fonts&&document.fonts.ready);
    const W=718,MM=186/W,PH=Math.floor(267/MM),top0=box.getBoundingClientRect().top;
    const total=box.scrollHeight,cuts=[...new Set([...box.querySelectorAll("h1,h2,.pmeta,.pent,.phd,.pmn li,.pex,.pph,.pexp,.prel,.pforms,tr")].map(e=>Math.round(e.getBoundingClientRect().top-top0)))].sort((a,b)=>a-b);
    /* never end a page right after a heading / section label */
    const sticky=new Set([...box.querySelectorAll("h2,.plab,.phd")].map(e=>Math.round(e.getBoundingClientRect().bottom-top0)));
    const R=e=>e.getBoundingClientRect(),bad=[...box.querySelectorAll(".pent")].map(e=>{const l=e.querySelector(".pmn")||e.querySelector(".phd");return l?[R(e).top-top0+2,R(l).bottom-top0+30]:null}).filter(Boolean);
    /* a word (or phrase / table row) moves whole to the next page; only one taller than a page is cut inside. A section title stays with the word after it. */
    const head=e=>{let t=e;if(e.tagName==="TR"){if(e!==e.closest("tbody").firstElementChild)return e;t=e.closest("table")}const h=t.previousElementSibling;return h&&h.tagName==="H2"?h:t};
    const starts=[...new Set([...box.querySelectorAll(".pent,tbody tr")].map(e=>Math.round(R(head(e)).top-top0)))].sort((a,b)=>a-b);
    const pages=[];let y=0;while(y<total-2){let end=Math.min(total,y+PH);if(end<total){const whole=starts.filter(c=>c>y+2&&c<=end);if(whole.length)end=whole[whole.length-1];else{
        const ok=cuts.filter(c=>c>y+PH*.4&&c<=end&&![...sticky].some(s=>Math.abs(s-c)<14)&&!bad.some(([s,e])=>c>s&&c<e));if(ok.length)end=ok[ok.length-1]}}pages.push([y,end]);y=end}
    const {jsPDF}=window.jspdf,pdf=new jsPDF({unit:"mm",format:"a4",compress:true});
    const r=box.getBoundingClientRect(),bx=r.left+scrollX,by=r.top+scrollY;
    for(let i=0;i<pages.length;i++){prState(`產生 PDF 中… ${i+1}/${pages.length} 頁`);const [a,b]=pages[i];
      const cv=await html2canvas(box,{scale:2,backgroundColor:"#ffffff",x:bx,y:by+a,width:W,height:b-a,windowWidth:Math.max(innerWidth,W+20),logging:false});
      if(i)pdf.addPage();pdf.addImage(cv.toDataURL("image/jpeg",.9),"JPEG",12,12,186,(b-a)*MM);
      pdf.setFontSize(8);pdf.setTextColor(150);pdf.text(`${i+1} / ${pages.length}`,198,290,{align:"right"});cv.width=cv.height=0}
    const name=((PRJOB&&PRJOB.title)||"單字").replace(/[\/:*?"<>|]/g,"_")+".pdf";
    const blob=pdf.output("blob"),file=new File([blob],name,{type:"application/pdf"});
    const share=matchMedia("(pointer:coarse)").matches&&navigator.canShare&&navigator.canShare({files:[file]});
    PDF={file,share};window.__pdfname=name;if(!share)prSave()}
  catch(e){console.error(e);PDF=null;pdfBusy=false;prState("PDF 做不出來："+(e&&e.message||e));return}
  finally{if(box)box.remove()}
  pdfBusy=false;prState()}
function prSave(){if(!PDF)return;if(PDF.share){navigator.share({files:[PDF.file]}).catch(()=>{});return}
  const u=URL.createObjectURL(PDF.file),a=document.createElement("a");a.href=u;a.download=PDF.file.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),6e4)}
prPdfBtn.onclick=()=>{if(PDF)prSave();else makePdf()};
document.getElementById("prx").onclick=()=>{if(pdfBusy)return;document.body.classList.remove("prview");PRJOB=null;PDF=null};
document.getElementById("prnow").onclick=()=>{if(PRJOB)PRJOB.done=true;doPrint()};
/* the browser's own print (⌘P, 分享 → 列印) also gets the clean copy of what is on screen */
addEventListener("beforeprint",()=>{if(document.body.classList.contains("prview")||(PRJOB&&PRJOB.done)){if(PRJOB)PRJOB.done=false;return}const j=prScope();if(j.groups.some(g=>g.items.length))prBuild(j,{mode:"full",ex:1,ph:1,rel:1,form:1})});
document.getElementById("printw").onclick=openPrint;
menu.addEventListener("click",e=>{if(e.target.closest("[data-print]"))openPrint()});

/* ---------- 複習: 韓→中, 中翻韓, 聽音選意思, 填空, 綜合測驗; any mix of words, phrases and example sentences of one theme / subcategory ----------
   Progress is kept per device in localStorage "kr-review-v1": {<key>: {b: box 0–5, d: next due (ms), n: times missed}},
   key "w:<word id>", "p:<word id>:<phrase id>" or "s:<word id>:<example id>". 記住 on the first try moves an item up one box (due again 1/3/7/14/30 days later);
   再看一次 puts it back to box 0, it comes back a few cards later in the same round, and it is picked first next time. */
const RVK="kr-review-v1",DAY=864e5,GAP=[0,1,3,7,14,30];
var RVS={};try{RVS=JSON.parse(localStorage.getItem(RVK)||"{}")||{}}catch(e){}
/* Synced like the other edits: meta/review {items: RVS} in edits.enc, written with this device's token (devices without one keep it locally).
   Each item carries t (last answered); merging two copies keeps the newer item, so two devices never wipe each other's answers. */
for(const k in RVS)if(RVS[k]&&!RVS[k].t)RVS[k].t=1;
function rvMerge(a,b){const o={...(a||{})};for(const [k,v] of Object.entries(b||{}))if(v&&(!o[k]||(v.t||0)>=(o[k].t||0)))o[k]=v;return o}
let rvSyncT=null;
function rvSync(){clearTimeout(rvSyncT);rvSyncT=null;if(S.token)write("meta/review",{items:RVS,t:Date.now()})}
const rvLater=()=>{if(!S.token)return;clearTimeout(rvSyncT);rvSyncT=setTimeout(rvSync,15000)};
function rvAbsorb(items){const mine=RVS;RVS=rvMerge(mine,items);try{localStorage.setItem(RVK,JSON.stringify(RVS))}catch(e){}
  if(Object.entries(mine).some(([k,v])=>!items[k]||(v.t||0)>(items[k].t||0)))rvLater()} /* this device has answers the others have not seen yet */
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden"&&rvSyncT)rvSync()});
const rvSaveS=()=>{try{localStorage.setItem(RVK,JSON.stringify(RVS))}catch(e){}rvLater()};
let rvo={kinds:["word"],sc:{},mode:"card",n:20}; /* sc = range: {<theme key>: [subcategories]}, [] = whole theme, {} = everything */
try{const o=JSON.parse(localStorage.getItem(RVK+"-opt")||"{}");if(o.kind&&!o.kinds)o.kinds=[o.kind];delete o.kind;Object.assign(rvo,o)}catch(e){}
if(!Array.isArray(rvo.kinds)||!rvo.kinds.length)rvo.kinds=["word"];
if(!rvo.sc||typeof rvo.sc!=="object"){rvo.sc={}}if(rvo.theme){rvo.sc={[rvo.theme]:rvo.sub?[rvo.sub]:[]}}delete rvo.theme;delete rvo.sub;
const rvSaveO=()=>{try{localStorage.setItem(RVK+"-opt",JSON.stringify(rvo))}catch(e){}};
let RV=null;
const rv=document.getElementById("rv");
const RVKINDS=[["word","單字"],["phrase","片語"],["sent","句子"]];
const RVMODES=[["card","🃏","韓→中","看韓文想中文意思，再翻面對答案"],["zk","🔁","中翻韓","看中文想韓文怎麼說，再翻面對答案"],["listen","🎧","聽寫","聽語音，自己打出聽到的韓文"],["fill","✏️","填空","例句挖掉一個地方，自己打出該填的韓文"],["type","⌨️","打字（中翻韓）","看中文，自己打出韓文"],["mix","🎲","綜合測驗","每題隨機換成上面五種方式之一"]];
const shuf=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};

/* a fill-in-the-blank needs an example whose highlighted part (hl) really appears in the sentence */
const rvCz=e=>{if(!e||!e.ko)return null;const h=(e.hl||[]).filter(x=>x&&e.ko.includes(x)).sort((a,b)=>b.length-a.length)[0];return h?{ko:e.ko,zh:e.zh||"",hl:e.hl,gap:h,aud:e.audio||null}:null};
const rvTh=k=>THEMES.find(t=>t.key===k&&(t.words.length||!t.virtual))||null;
const rvSubs=th=>th.subs.length?[...th.subs,...(th.words.some(w=>!th.subs.includes(subOf(w,th.key)))?["未分類"]:[])]:[];
const rvInSub=(th,w,subs)=>!subs.length||subs.some(s=>s==="未分類"?!th.subs.includes(subOf(w,th.key)):subOf(w,th.key)===s);
/* every word in the range, with the themes it was picked through (null = all themes: every meaning counts) */
function rvWords(sc){const ks=Object.keys(sc||{}).filter(rvTh);if(!ks.length)return WORDS.map(w=>[w,null]);
  const m=new Map();ks.forEach(k=>{const th=rvTh(k);th.words.forEach(w=>{if(rvInSub(th,w,sc[k]||[])){if(!m.has(w))m.set(w,[]);m.get(w).push(k)}})});return [...m]}
function rvItems(o,kinds){kinds=kinds||o.kinds;
  const out=[],seenS=new Set();
  rvWords(o.sc).forEach(([w,tks])=>{
  const ms=tks?w.meanings.filter(m=>tks.some(tk=>inT(m,tk))):[],mm=ms.length?ms:w.meanings,ids=new Set(mm.flatMap(m=>m.example_ids)),linked=new Set(w.meanings.flatMap(m=>m.example_ids));
  const exs=w.examples.filter(e=>e.ko&&(ids.has(e.id)||!linked.has(e.id)));
  const phl=(tks?[...new Set(tks.flatMap(tk=>themePhrases(w,tk)))]:w.phrases).filter(p=>p.phrase);

    if(kinds.includes("word"))out.push({k:"w:"+w.id,w,ko:w.word,aud:w.audio||null,zh:mm.map(m=>m.zh).filter(Boolean).join("；"),pr:w.pronunciation,pos:w.pos.join("・"),
      ex:exs[0]||w.examples.find(e=>e.ko),cz:exs.map(rvCz).filter(Boolean)});
    if(kinds.includes("phrase"))phl.forEach(p=>out.push({k:"p:"+w.id+":"+p.id,w,p,ko:yoFull(p),aud:pAud(p),zh:p.zh||"",from:w.word,ex:p.examples.find(e=>e.ko),cz:p.examples.map(rvCz).filter(Boolean)}));
    if(kinds.includes("sent"))[...exs,...phl.flatMap(p=>p.examples)].forEach((e,i)=>{if(!e||!e.ko||!e.zh||seenS.has(e.ko))return;seenS.add(e.ko);
      out.push({k:"s:"+w.id+":"+(e.id||i),w,s:1,ko:e.ko,hl:e.hl,aud:e.audio||null,zh:e.zh,from:w.word,cz:[rvCz(e)].filter(Boolean)})})});
  const seen=new Set();return out.filter(it=>{if(!it.ko||!it.zh||seen.has(it.k))return false;seen.add(it.k);return rvCan(it,o.mode)})}
function rvCan(it,m){return m==="listen"?!!it.aud:m==="fill"?it.cz.length>0:true} /* listening needs a real recording (grammar patterns have none on purpose) */
function rvStat(items){const now=Date.now();let due=0,miss=0,nw=0;
  items.forEach(it=>{const s=RVS[it.k];if(!s)nw++;else if(s.d<=now){due++;if(!s.b)miss++}});return {due,miss,nw}}
/* missed first, then due, then never reviewed, then the ones due soonest */
function rvPick(items,n){const now=Date.now();
  const sc=it=>{const s=RVS[it.k],r=Math.random()*.5;if(!s)return 2+r;if(s.d<=now)return(s.b?1:0)+r;return 3+(s.d-now)/(31*DAY)};
  return shuf(items.map(it=>[it,sc(it)]).sort((a,b)=>a[1]-b[1]).slice(0,n||items.length).map(x=>x[0]))}

function rvSetup(){const o=rvo;
  for(const k of Object.keys(o.sc)){const th=rvTh(k);if(!th)delete o.sc[k];else{const ok=rvSubs(th);o.sc[k]=(o.sc[k]||[]).filter(s=>ok.includes(s))}}
  const cnt=(x,k)=>rvItems({...o,...x},k).length,sel=Object.keys(o.sc);
  const items=rvItems(o),s=rvStat(items),kn=o.kinds.map(k=>RVKINDS.find(x=>x[0]===k)[1]).join("、");
  const cards=THEMES.filter(t=>!t.virtual||t.words.length);
  rv.innerHTML=`<div class="rvbox"><div class="rvlab">複習什麼（可以複選）</div><div class="rvchips">${RVKINDS.map(([k,n])=>`<button class="tchip" type="button" data-rvkind="${k}" aria-pressed="${o.kinds.includes(k)}">${o.kinds.includes(k)?"✓ ":""}${n}<small>${cnt({},[k])}</small></button>`).join("")}</div></div>
  <div class="rvbox"><div class="rvlab">範圍（主題和小分類都可以複選）</div><div class="rvchips"><button class="tchip" type="button" data-rvth="" aria-pressed="${!sel.length}">${sel.length?"":"✓ "}全部<small>${cnt({sc:{}})}</small></button>${cards.map(t=>{const on=sel.includes(t.key);return `<button class="tchip" type="button" data-rvth="${esc(t.key)}" aria-pressed="${on}">${on?"✓ ":""}${esc(t.name)}<small>${cnt({sc:{[t.key]:[]}})}</small></button>`}).join("")}</div>
    ${sel.map(k=>{const th=rvTh(k),subs=rvSubs(th),cur=o.sc[k];return subs.length?`<div class="rvchips subs"><span class="rvthn">${esc(th.name)}</span><button class="tchip" type="button" data-rvsub="" data-rvt="${esc(k)}" aria-pressed="${!cur.length}">整個主題</button>${subs.map(x=>`<button class="tchip" type="button" data-rvsub="${esc(x)}" data-rvt="${esc(k)}" aria-pressed="${cur.includes(x)}">${cur.includes(x)?"✓ ":""}${esc(x)}<small>${cnt({sc:{[k]:[x]}})}</small></button>`).join("")}</div>`:""}).join("")}</div>
  <div class="rvbox"><div class="rvlab">方式</div><div class="rvmodes">${RVMODES.map(([k,ic,n,d])=>`<button class="rvm" type="button" data-rvmode="${k}" aria-pressed="${o.mode===k}"><span class="ic" aria-hidden="true">${ic}</span><b>${n}</b><small>${d}</small></button>`).join("")}</div></div>
  <div class="rvbox"><div class="rvlab">一次幾題</div><div class="seg">${[10,20,30,0].map(n=>`<button type="button" data-rvn="${n}" aria-pressed="${o.n===n}">${n||"全部"}</button>`).join("")}</div></div>
  ${items.length?`<p class="rvinfo">這個範圍有 ${items.length} 題（${esc(kn)}${o.mode==="listen"?"，有語音的":o.mode==="fill"?"，有例句可以挖空的":""}）：${s.due?`${s.due} 題該複習了${s.miss?`（其中 ${s.miss} 題上次沒記住）`:""}、`:""}${s.nw} 題還沒複習過。${s.due?"會先出沒記住的和該複習的。":""}</p>
  <button class="aigo rvgo" type="button" data-rvgo="1">開始複習</button>`:`<p class="rvempty">這個範圍沒有可以這樣複習的${esc(kn)}</p>`}`}

function rvStart(items,mode){if(!items.length)return;
  const pool=rvItems({...rvo,mode:"card"}),all=rvItems({...rvo,sc:{},mode:"card"},["word","phrase","sent"]);
  RV={mode:mode||rvo.mode,queue:items.slice(),total:items.length,first:{},okN:0,pool,all,cur:null,flip:false,pick:null};
  rvNext()}
/* no sound plays by itself: every recording starts only when its button or the Korean text is tapped */
function rvNext(){const it=RV.cur=RV.queue.shift()||null;RV.flip=false;RV.pick=null;RV.opts=null;RV.q=null;
  if(it){const ms=RV.mode==="mix"?["card","zk","listen","fill","type"].filter(m=>rvCan(it,m)):[RV.mode];RV.qm=ms[Math.floor(Math.random()*ms.length)];
    if(RV.qm==="listen"){RV.q={ko:it.ko,gap:it.ko,alts:[],zh:it.zh,aud:it.aud};RV.hint=0}
    if(RV.qm==="fill"){RV.q=it.cz[Math.floor(Math.random()*it.cz.length)];RV.hint=0}
    if(RV.qm==="type"){RV.q={ko:it.ko,gap:it.ko,alts:[it.p&&it.p.phrase].filter(Boolean),zh:it.zh,aud:it.aud};RV.hint=0}}
  rvDraw();scrollTo(0,0);if(TY(RV.qm)){const i=document.getElementById("rvin");if(i)i.focus({preventScroll:true})}
  [it,RV.queue[0]].forEach(x=>{if(x){if(x.aud)fetchAud(x.aud);if(x.ex&&x.ex.audio)fetchAud(x.ex.audio);x.cz.forEach(c=>c.aud&&fetchAud(c.aud))}})}
/* three wrong choices: same kind (word / phrase / sentence) from this range first, then from everything */
function rvOpts(it,get,ans,like){const seen=new Set([ans]),out=[ans],kind=it.k[0];
  for(const src of [RV.pool,RV.all]){let c=[];for(const x of shuf(src.filter(x=>x.k[0]===kind&&x.k!==it.k)))for(const v of [].concat(get(x)))if(v&&!seen.has(v)){seen.add(v);c.push(v)}
    if(like)c=c.map(v=>[v,like(v)+Math.random()]).sort((a,b)=>b[1]-a[1]).map(x=>x[0]); /* fill-in: wrong choices that look like the answer (same ending, similar length) */
    out.push(...c.slice(0,4-out.length));if(out.length>=4)break}
  return shuf(out)}
function rvGrade(ok){const it=RV.cur,now=Date.now();RV.last={it,ok,prev:RVS[it.k]?{...RVS[it.k]}:null,first:RV.first[it.k]};const s=RVS[it.k]||{b:0,d:0,n:0};
  const firstTry=!(it.k in RV.first);if(firstTry)RV.first[it.k]=ok;
  if(ok){s.b=firstTry?Math.min(5,(s.b||0)+1):1;s.d=now+GAP[s.b]*DAY;RV.okN++}
  else{s.b=0;s.d=now;s.n=(s.n||0)+1;RV.queue.splice(Math.min(RV.queue.length,3+Math.floor(Math.random()*2)),0,it)}
  s.t=now;RVS[it.k]=s;rvSaveS()}

/* pressed 記住了 (or got it right) by mistake: put the item back as it was, then count it as missed */
function rvUndo(){const L=RV&&RV.last;if(!L||!L.ok)return;const it=L.it,cur=RV.cur;
  if(L.prev)RVS[it.k]={...L.prev};else delete RVS[it.k];
  if(L.first===undefined)delete RV.first[it.k];else RV.first[it.k]=L.first;
  RV.okN--;RV.cur=it;rvGrade(false);RV.cur=cur;RV.last=null;toast(`「${it.ko}」改成沒記住了，等一下會再出現`);
  if(!cur)rvNext();else rvDraw()}
const rvUndoBtn=()=>RV&&RV.last&&RV.last.ok?`<button class="tbtn rvundo" type="button" data-rvundo="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14l-5-5 5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>上一題「${esc(RV.last.it.ko.length>12?RV.last.it.ko.slice(0,12)+"…":RV.last.it.ko)}」改成沒記住</button>`:"";
const rvKo=it=>`<div class="rvq${it.p?" rvph":it.s?" rvs":""}"${sa(it.ko,it.aud)}>${it.s?mark(it.ko,it.hl):esc(it.ko)}${it.p?yo(it.p):""}</div>`;
const rvMeta=it=>`<div class="rvrow">${it.pr?`<span class="rvpr">[${esc(String(it.pr).replace(/^\s*\[|\]\s*$/g,""))}]</span>`:""}${it.pos?`<span class="pos">${esc(it.pos)}</span>`:""}${it.from?`<span class="rvhint">出自 ${esc(it.from)}</span>`:""}</div>`;
const rvEx=it=>it.ex?ex(it.ex):"";
const rvTag={card:"韓→中",zk:"中翻韓",listen:"聽寫",fill:"填空",type:"打字"};
const TY=m=>m==="fill"||m==="type"||m==="listen"; /* answered by typing */
function rvCard(){const it=RV.cur,m=RV.qm;let face="",foot="";const kindN={w:"單字",p:"片語",s:"句子"}[it.k[0]];
  if(m==="card"){face=`<div class="rvrow">${rvKo(it)}${say(it.ko,it.aud)}</div>${it.pr?`<div class="rvpr">[${esc(String(it.pr).replace(/^\s*\[|\]\s*$/g,""))}]</div>`:""}`+
      (RV.flip?`<div class="rvans"><div class="rvzh">${esc(it.zh)}</div>${it.pos||it.from?rvMeta({...it,pr:null}):""}${rvEx(it)}</div>`:`<div class="rvhint">想想中文意思，點卡片翻面</div>`)}
  else if(m==="zk"){face=`<div class="rvq zhq${it.s?" rvs":""}">${esc(it.zh)}</div>${it.pos?`<div class="rvrow"><span class="pos">${esc(it.pos)}</span></div>`:""}`+
      (RV.flip?`<div class="rvans"><div class="rvrow">${rvKo(it)}${say(it.ko,it.aud)}</div>${it.pr||it.from?rvMeta({...it,pos:null}):""}${rvEx(it)}</div>`:`<div class="rvhint">想想韓文怎麼說，點卡片翻面</div>`)}
  else{const done=RV.pick!=null,ans=TY(m)?RV.q.gap:it.zh,right=done&&RV.pick===ans;
    if(TY(m)){const q=RV.q,i=q.ko.indexOf(q.gap),pre=q.ko.slice(0,i),post=q.ko.slice(i+q.gap.length),g=[...q.gap.replace(/\s/g,"")];
      const blank=RV.hint?esc(g.slice(0,RV.hint).join(""))+"＿".repeat(Math.max(1,g.length-RV.hint)):"＿".repeat(Math.max(3,g.length));
      if(m==="listen")face=`<button class="rvplay" type="button" data-say="${esc(it.ko)}" data-audio="${esc(it.aud)}" aria-label="播放">${ico}</button>${done?"":`<div class="rvfill rvtq"><span class="rvgap">${blank}</span></div>`}`+
        (done?`<div class="rvans"><div class="rvres ${right?"good":"bad"}">${right?"答對了！":RV.pick===""?"正確答案：":"答錯了，正確答案："}</div><div class="rvrow">${rvKo(it)}${say(it.ko,it.aud)}</div>${!right&&RV.pick?`<div class="rvhint">你打的：<span class="rvmine">${esc(RV.pick)}</span></div>${RV.spc?`<div class="rvres bad">只差在空格（띄어쓰기），要再注意喔</div>`:""}`:""}<div class="rvzh">${esc(it.zh)}</div>${it.pr||it.pos||it.from?rvMeta(it):""}${rvEx(it)}</div>`:`<div class="rvhint">點按鈕聽，打出聽到的韓文（共 ${g.length} 個字，空格也要打對）</div>`);
      else if(m==="type")face=`<div class="rvq zhq${it.s?" rvs":""}">${esc(it.zh)}</div>${it.pos?`<div class="rvrow"><span class="pos">${esc(it.pos)}</span></div>`:""}${done?"":`<div class="rvfill rvtq"><span class="rvgap">${blank}</span></div>`}`+
        (done?`<div class="rvans"><div class="rvres ${right?"good":"bad"}">${right?"答對了！":RV.pick===""?"正確答案：":"答錯了，正確答案："}</div><div class="rvrow">${rvKo(it)}${say(it.ko,it.aud)}</div>${!right&&RV.pick?`<div class="rvhint">你打的：<span class="rvmine">${esc(RV.pick)}</span></div>${RV.spc?`<div class="rvres bad">只差在空格（띄어쓰기），要再注意喔</div>`:""}`:""}${it.pr||it.from?rvMeta({...it,pos:null}):""}${rvEx(it)}</div>`:`<div class="rvhint">${it.p&&it.p.yo?"打요形或原形都可以，요形":"共"} ${g.length} 個字，空格也要打對</div>`);
      else face=`<div class="rvrow rvfrow"><div class="rvfill"${done?sa(q.ko,q.aud):""}>${esc(pre)}<span class="rvgap${done?(right?" good":" bad"):""}">${done?esc(q.gap):blank}</span>${esc(post)}</div>${done?say(q.ko,q.aud):""}</div><div class="rvfz">${esc(q.zh)}</div>`+
      (done?`<div class="rvans"><div class="rvres ${right?"good":"bad"}">${right?"答對了！":RV.pick===""?"正確答案是："+esc(q.gap):"答錯了，正確答案是："+esc(q.gap)}</div>${!right&&RV.pick?`<div class="rvhint">你打的：<span class="rvmine">${esc(RV.pick)}</span></div>${RV.spc?`<div class="rvres bad">只差在空格（띄어쓰기），要再注意喔</div>`:""}`:""}${it.s?"":`<div class="rvrow">${rvKo(it)}${say(it.ko,it.aud)}</div><div class="rvzh">${esc(it.zh)}</div>`}</div>`:`<div class="rvhint">空格有 ${g.length} 個字，字和字之間的空格也要打對</div>`)}
    if(TY(m))foot=done?(right?"":`<button class="tbtn rvok2" type="button" data-rvmeok="1">其實我答對了（算我對）</button>`)+`<button class="aigo rvwide" type="button" data-rvnext="1">${RV.queue.length||!right?"下一題":"看結果"}</button>`:
      `<form class="rvtype" id="rvform"><input id="rvin" lang="ko" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" placeholder="${m==="listen"?"打出聽到的韓文":m==="type"?"打出韓文":"打出空格的韓文"}"><button class="aigo" type="submit">確定</button></form>
      <div class="rvbtns"><button class="again" type="button" data-rvhint="1"${RV.hint>=g0(RV.q)-1?" disabled":""}>提示一個字</button><button class="again" type="button" data-rvgiveup="1">不會，看答案</button></div>`;
    else foot=`<div class="rvopts">${RV.opts.map(z=>`<button class="rvopt${m==="fill"?" ko":""}${done&&z===ans?" right":""}${done&&z===RV.pick&&!right?" wrong":""}" type="button" data-rvpick="${esc(z)}"${done?" disabled":""}>${esc(z)}</button>`).join("")}</div>`+
      (done?`<button class="aigo rvwide" type="button" data-rvnext="1">${RV.queue.length?"下一題":"看結果"}</button>`:"")}
  if(m==="card"||m==="zk")foot=RV.flip?`<div class="rvbtns"><button class="again" type="button" data-rvgrade="0">再看一次</button><button class="ok" type="button" data-rvgrade="1">記住了</button></div>`:`<button class="aigo rvwide" type="button" data-rvflip="1">翻面看答案</button>`;
  const pct=Math.round(100*RV.okN/RV.total);
  return `<div class="rvtop"><button class="crumbback" type="button" data-rvquit="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>結束</button><div class="rvprog"><i style="width:${pct}%"></i></div><span class="rvn">${RV.okN} / ${RV.total}</span></div>${rvUndoBtn()}
    <div class="rvcard${(m==="card"||m==="zk")&&!RV.flip?" tap":""}" id="rvcard"><div class="rvkind">${kindN}${RV.mode==="mix"?"・"+rvTag[m]:""}</div>${face}</div>${foot}`}
function rvEnd(){const ids=Object.keys(RV.first),miss=ids.filter(k=>!RV.first[k]),okN=ids.length-miss.length;
  const byK=new Map(RV.pool.concat(RV.all).map(x=>[x.k,x]));
  return `<div class="rvend">${rvUndoBtn()}<h2>這一輪完成了 🎉</h2><p class="rvinfo">一次就記住 ${okN} 題${miss.length?`，再看幾次才記住 ${miss.length} 題`:""}。${miss.length?"沒記住的下次會先出現。":""}</p>
  ${miss.length?`<div class="rvlab">這次沒馬上記住的</div><div class="list">${miss.map(k=>byK.get(k)).filter(Boolean).map(it=>`<div class="rvmiss"><b${sa(it.ko,it.aud)}>${esc(it.ko)}</b><span>${esc(it.zh)}</span>${say(it.ko,it.aud)}</div>`).join("")}</div>`:""}
  <div class="rvbtns">${miss.length?`<button class="ok" type="button" data-rvagain="1">再複習沒記住的 ${miss.length} 題</button>`:""}<button class="${miss.length?"again":"ok"}" type="button" data-rvgo="1">再來一輪</button><button class="again" type="button" data-rvquit="1">回到設定</button></div></div>`}
function rvDraw(){if(!RV){rvSetup();return}if(!RV.cur&&rvSyncT)rvSync();rv.innerHTML=RV.cur?rvCard():rvEnd()}

rv.addEventListener("click",e=>{const t=e.target,b=t.closest("button");
  if(b&&b.dataset.rvkind){const k=b.dataset.rvkind,on=rvo.kinds.includes(k);if(on&&rvo.kinds.length===1){toast("至少要選一種");return}
    rvo.kinds=on?rvo.kinds.filter(x=>x!==k):RVKINDS.map(x=>x[0]).filter(x=>x===k||rvo.kinds.includes(x));rvSaveO();rvSetup();return}
  if(b&&b.dataset.rvth!=null){const k=b.dataset.rvth;if(!k)rvo.sc={};else if(k in rvo.sc)delete rvo.sc[k];else rvo.sc[k]=[];rvSaveO();rvSetup();return}
  if(b&&b.dataset.rvsub!=null){const k=b.dataset.rvt,x=b.dataset.rvsub,cur=rvo.sc[k]||[];rvo.sc[k]=!x?[]:cur.includes(x)?cur.filter(s=>s!==x):[...cur,x];rvSaveO();rvSetup();return}
  if(b&&b.dataset.rvmode){rvo.mode=b.dataset.rvmode;rvSaveO();rvSetup();return}
  if(b&&b.dataset.rvn!=null){rvo.n=+b.dataset.rvn;rvSaveO();rvSetup();return}
  if(b&&b.dataset.rvgo){const items=rvItems(rvo);rvStart(rvPick(items,rvo.n));return}
  if(b&&b.dataset.rvagain){const miss=Object.keys(RV.first).filter(k=>!RV.first[k]),byK=new Map(RV.pool.concat(RV.all).map(x=>[x.k,x]));rvStart(shuf(miss.map(k=>byK.get(k)).filter(Boolean)));return}
  if(b&&b.dataset.rvundo){rvUndo();return}
  if(b&&b.dataset.rvquit){if(rvSyncT)rvSync();RV=null;rvSetup();scrollTo(0,0);return}
  if(!RV||!RV.cur)return;
  const flip=()=>{RV.flip=true;rvDraw()};
  if(b&&b.dataset.rvflip){flip();return}
  if(b&&b.dataset.rvgrade){rvGrade(b.dataset.rvgrade==="1");rvNext();return}
  if(b&&b.dataset.rvpick!=null){if(RV.pick!=null)return;RV.pick=b.dataset.rvpick;rvGrade(RV.pick===(TY(RV.qm)?RV.q.gap:RV.cur.zh));rvDraw();return}
  if(b&&b.dataset.rvnext){if(TY(RV.qm)&&RV.pend!=null){rvGrade(RV.pend);RV.pend=null}rvNext();return}
  if(b&&b.dataset.rvmeok){RV.pend=true;RV.pick=RV.q.gap;rvDraw();return}
  if(b&&b.dataset.rvhint){RV.hint++;const v=(document.getElementById("rvin")||{}).value||"";rvDraw();const i=document.getElementById("rvin");if(i){i.value=v;i.focus({preventScroll:true})}return}
  if(b&&b.dataset.rvgiveup){RV.pick="";RV.pend=false;rvDraw();return}
  if(!b&&(RV.qm==="card"||RV.qm==="zk")&&!RV.flip&&t.closest("#rvcard"))flip()});
const rvNorm=s=>String(s||"").normalize("NFC").replace(/[.,!?~·…。，！？、]/g,"").replace(/\s+/g," ").trim();
const rvTight=s=>rvNorm(s).replace(/ /g,"");
const g0=q=>[...q.gap.replace(/\s/g,"")].length;
rv.addEventListener("submit",e=>{e.preventDefault();if(!RV||!RV.cur||!TY(RV.qm)||RV.pick!=null)return;const v=document.getElementById("rvin").value.trim();if(!v)return;
  RV.pick=v;RV.pend=[RV.q.gap,...(RV.q.alts||[])].some(a=>rvNorm(v)===rvNorm(a));RV.spc=!RV.pend&&[RV.q.gap,...(RV.q.alts||[])].some(a=>rvTight(v)===rvTight(a));if(RV.pend)RV.pick=RV.q.gap;rvDraw()});
/* ---------- 最近新增 (2026-12-19): bell + drop-down (6 newest) + 看全部 page grouped by date.
   Date = word.added ("YYYY-MM-DD"; base files backfilled from the backup repo's history), else from a site-made id "u"+Date.now().toString(36).
   Unread = added in the last 7 days and not opened on this device (localStorage kr-notebook-v1-seen). ---------- */
function ymd(d){return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")}
function addedOf(w){if(w.added)return w.added;if(/^u[0-9a-z]{7,9}$/.test(w.id)){const t=parseInt(w.id.slice(1),36);if(t>1.6e12&&t<4e12)return ymd(new Date(t))}return ""}
const RCK=LS+"-seen";let RCS={};try{RCS=JSON.parse(localStorage.getItem(RCK)||"{}")||{}}catch(e){}
const RCDAYS=7;
function rcList(){const d=new Date();d.setDate(d.getDate()-(RCDAYS-1));const lim=ymd(d);return WORDS.map(w=>[w,addedOf(w)]).filter(x=>x[1]&&x[1]>=lim).sort((a,b)=>a[1]<b[1]?1:a[1]>b[1]?-1:0)}
function rcIsNew(w,a){if(RCS[w.id])return false;const d=new Date();d.setDate(d.getDate()-(RCDAYS-1));return a>=ymd(d)}
function rcSeen(id){if(RCS[id])return;RCS[id]=1;try{localStorage.setItem(RCK,JSON.stringify(RCS))}catch(e){}rcBadge();if(!npanel.hidden)rcPanel();if(st.recent&&sheet.hidden===false){const r=document.querySelector(`#out .rcw[data-rc="${CSS.escape(id)}"]`);if(r)r.classList.remove("un")}}
function rcAllSeen(){rcItems().forEach(o=>{if(o.t==="d"){DM.seen[o.d]=1;lsSet("kr-dm-seen",DM.seen)}else RCS[o.k]=1});try{localStorage.setItem(RCK,JSON.stringify(RCS))}catch(e){}rcBadge();rcPanel();if(st.recent)draw()}
/* 2026-12-31: the bell also lists 情境 (MEDIA[].added) and 成淏 DM days (dm.enc, loaded in the background); same 7 days.
   Seen: 情境 = RCS["m:<id>"] (set when its page opens), DM = DM.seen (the DM calendar's own, set when a day opens). */
/* user 12-31: start with the NEXT new 情境 / DM day, not the ones already there (user then asked to include the 12-31 DM day) */
const RCB={m:"2026-12-31",d:"2026-12-30"};
const RCKIND={video:"🎬",post:"📄",article:"📄",audio:"🎧",podcast:"🎧"};
function rcItems(){const d0=new Date();d0.setDate(d0.getDate()-(RCDAYS-1));const lim=ymd(d0);
  const it=rcList().map(([w,a])=>({t:"w",a,w,k:w.id,un:rcIsNew(w,a)}));
  if(typeof MEDIA!=="undefined"&&Array.isArray(MEDIA))MEDIA.forEach(x=>{if(x&&x.added&&x.added>=lim&&x.added>=RCB.m)it.push({t:"m",a:x.added,x,k:"m:"+x.id,un:!RCS["m:"+x.id]})});
  if(typeof DM!=="undefined"&&DM&&DM.data)Object.keys(DM.data.days).forEach(d=>{if(d>=lim&&d>RCB.d)it.push({t:"d",a:d,d,k:"d:"+d,un:!DM.seen[d]})});
  const o={d:0,m:1,w:2};return it.map((x,i)=>[x,i]).sort(([p,i],[q,j])=>p.a<q.a?1:p.a>q.a?-1:(o[p.t]-o[q.t])||(i-j)).map(x=>x[0])}
function rcSeenK(k){if(RCS[k])return;RCS[k]=1;try{localStorage.setItem(RCK,JSON.stringify(RCS))}catch(e){}try{rcBadge();if(!npanel.hidden)rcPanel()}catch(e){}}
function rcRowAny(o){if(o.t==="w")return rcRow(o.w,o.a);
  if(o.t==="m"){const x=o.x,t=x.title||x.ko||"情境";return `<div class="rcw${o.un?" un":""}" role="button" tabindex="0" data-rcm="${esc(x.id)}"><div class="l1"><span class="dot"></span><span class="k">${RCKIND[x.kind]||"🎬"} ${esc(t)}</span>${x.title&&x.ko?`<span class="z">${esc(x.ko)}</span>`:""}</div><div class="tags"><span class="rctag none">情境</span></div></div>`}
  const n=DM.data.days[o.d].length,sm=(DM.data.sum||{})[o.d];const st0=typeof sm==="string"?sm:sm&&sm.s||"";
  return `<div class="rcw${o.un?" un":""}" role="button" tabindex="0" data-rcd="${o.d}"><div class="l1"><span class="dot"></span><span class="k">💬 成淏 DM</span><span class="z">${n} 則</span></div>${st0?`<div class="rcs">${esc(st0)}</div>`:""}</div>`}
/* jumps from the bell into another section keep where you were: BJ stack; 返回 / swipe / the page's own back button go there (2026-12-31) */
var BJ=[];
function bjKey(){if(SECT==="media")return "media|"+(MD.cur||"");if(SECT==="dm")return "dm|"+(DM.cur||"");
  if(SECT==="word")return "word|"+(st.recent?"R":"")+"|"+(st.theme||"")+"|"+(st.sub||"")+"|"+st.q.trim();return SECT}
function bjFix(){const b=BJ[BJ.length-1];if(b&&!b.key){b.key=bjKey();syncHist()}}
function bjTop(){const b=BJ[BJ.length-1];if(!b||!b.key)return null;if(b.key===bjKey())return b;BJ.length=0;return null}
function bjStart(){const b={lvl:navLevel(),key:"",sn:{sect:SECT,st:{recent:st.recent,theme:st.theme,sub:st.sub,pos:st.pos,kf:st.kf,view:st.view,q:st.q},ret:RET,rcst:RCST.slice(),
  md:MD.cur,dm:DM.cur,dmy:DM.calY,stu:{...STU},y:scrollY,sh:sheet.hidden?null:{cur:st.cur,tab:st.tab,y:sheet.scrollTop}}};
  rcOpenPanel(false);if(!sheet.hidden){sheet.hidden=true;if(stc.hidden)document.body.classList.remove("locked")}BJ.push(b);return b}
function bjBack(){const b=BJ.pop();if(!b)return;const n=b.sn;
  if(!sheet.hidden){sheet.hidden=true;document.body.classList.remove("locked")}
  RET=n.ret;RCST=n.rcst;Object.assign(st,n.st);document.getElementById("q").value=n.st.q;MD.cur=n.md;DM.cur=n.dm;DM.calY=n.dmy;STU=n.stu;
  if(SECT!==n.sect)setSect(n.sect);else secDraw();if(n.sect==="word")draw();
  scrollTo(0,n.y);requestAnimationFrame(()=>scrollTo(0,n.y));
  if(n.sh){openWord(n.sh.cur[0],n.sh.cur[1]);st.tab=n.sh.tab;renderSheet();sheet.scrollTop=n.sh.y}
  syncHist()}
function rcGoMedia(id){if(SECT==="media"&&MD.cur===id&&sheet.hidden){rcOpenPanel(false);return}const b=bjStart();
  MD.cur=id;if(SECT!=="media")setSect("media");else mdDraw();scrollTo(0,0);b.key=bjKey();syncHist()}
function rcGoDm(d){if(SECT==="dm"&&DM.cur===d&&sheet.hidden){rcOpenPanel(false);return}const b=bjStart();
  if(SECT==="dm"&&!DM.cur)DM.calY=scrollY;else if(SECT!=="dm")DM.calY=0;
  DM.cur=d;DM.open.clear();if(SECT!=="dm")setSect("dm");else dmDraw();scrollTo(0,0);b.key=bjKey();try{rcBadge()}catch(e){}syncHist()}
const nbell=document.getElementById("nbell"),npanel=document.getElementById("npanel"),nbd=document.getElementById("nbd");
function rcBadge(){const n=rcItems().filter(o=>o.un).length;nbd.hidden=!n;nbd.textContent=n>99?"99+":n;nbell.setAttribute("aria-label",n?`最近新增，${n} 個新的`:"最近新增")}
function rcTags(w){const t=w.tags.topics.filter(x=>TNAMES.has(x.theme));
  return t.length?t.map(x=>`<span class="rctag" role="button" tabindex="0" data-rcth="${esc(x.theme)}" data-rcsub="${esc(x.sub||"")}">${esc(x.theme)}${x.sub?" › "+esc(x.sub):""}</span>`).join(""):`<span class="rctag none">未分類</span>`}
function rcTk(w){const t=w.tags.topics.find(x=>TNAMES.has(x.theme));return t?t.theme:"__none"}
function rcRow(w,a){const z=w.meanings.map(m=>m.zh).filter(Boolean).join("；");
  return `<div class="rcw${rcIsNew(w,a)?" un":""}" role="button" tabindex="0" data-rc="${esc(w.id)}"><div class="l1"><span class="dot"></span><span class="k">${esc(w.word)}</span><span class="z">${esc(z)}</span></div><div class="tags">${rcTags(w)}</div></div>`}
function rcPanel(){const L=rcItems(),un=L.some(o=>o.un);let last="",h="";
  L.forEach(o=>{if(o.a!==last){last=o.a;h+=`<div class="npd">${rcDay(o.a)}</div>`}h+=rcRowAny(o)});
  npanel.innerHTML=`<div class="nh"><b>最近 7 天新增</b>${un?`<button class="nlink" type="button" data-rcread="1">全部標為已讀</button>`:""}</div><div>${h||`<div class="rcw" style="cursor:default;color:var(--muted)">最近 7 天沒有新增的內容</div>`}</div>`}
function rcOpenPanel(o){npanel.hidden=!o;nbell.setAttribute("aria-expanded",o);if(o)rcPanel()}
function rcDay(a){const t=new Date(),y=new Date();y.setDate(t.getDate()-1);const md=+a.slice(5,7)+"/"+ +a.slice(8,10);
  return a===ymd(t)?"今天 "+md:a===ymd(y)?"昨天 "+md:(a.slice(0,4)!==String(t.getFullYear())?a.slice(0,4)+"/":"")+md}
function rcPage(T,out){const L=rcList();st.visible=L.map(([w])=>[rcTk(w),w.id]);
  T.innerHTML=rcRetBtn()+(RET?`<button class="retbtn" type="button" data-ret="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14l-5-5 5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>回到「${esc(RET.word)}」</button>`:"")+`<button class="crumbback" type="button" data-home="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>主題</button><span class="crumb"><b>最近新增</b><span class="rccnt">${L.length} 個字</span></span>${L.some(([w,a])=>rcIsNew(w,a))?`<button class="nlink" type="button" data-rcread="1" style="margin-left:auto">全部標為已讀</button>`:""}`;
  const g=[];L.forEach(([w,a])=>{const l=g[g.length-1];if(l&&l.a===a)l.r.push([w,a]);else g.push({a,r:[[w,a]]})});
  out.innerHTML=`<div class="rcp">${g.length?g.map(x=>`<div class="dt">${rcDay(x.a)}</div><div class="box">${x.r.map(([w,a])=>rcRow(w,a)).join("")}</div>`).join(""):`<div class="rcempty">還沒有單字</div>`}</div>`}
/* where a bell jump came from: 返回 / swipe / 「回到…」 goes back there (2026-12-19) */
function rcPush(){RCST.push({recent:st.recent,theme:st.theme,sub:st.sub,pos:st.pos,kf:st.kf,view:st.view,q:st.q,y:scrollY,ret:RET})}
function rcLabel(x){if(x.q.trim())return "搜尋";if(x.recent)return "最近新增";const t=x.theme&&THEMES.find(t=>t.key===x.theme);return t?(t.virtual?"未分類":t.name)+(x.sub?" › "+x.sub:""):""}
function rcRetBtn(){const x=RCST[RCST.length-1];if(!x)return "";const l=rcLabel(x);return `<button class="retbtn" type="button" data-rcret="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14l-5-5 5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>回到${l?"「"+esc(l)+"」":"上一頁"}</button>`}
function rcBack(){const x=RCST.pop();if(!x)return;if(!sheet.hidden){sheet.hidden=true;document.body.classList.remove("locked")}
  RET=x.ret;Object.assign(st,{recent:x.recent,theme:x.theme,sub:x.sub,pos:x.pos,kf:x.kf,view:x.view,q:x.q});document.getElementById("q").value=x.q;draw();scrollTo(0,x.y)}
/* leaving the 單字 page for a bell jump: from 複習 there is no place to keep, so just switch */
function rcLeave(){rcOpenPanel(false);if(SECT!=="word"){bjStart();setSect("word");return}if(!sheet.hidden){sheet.hidden=true;document.body.classList.remove("locked")}rcPush()}
function rcGoAll(){if(st.recent&&!st.q.trim()&&sheet.hidden){rcOpenPanel(false);scrollTo(0,0);return}rcLeave();RET=null;st.q="";document.getElementById("q").value="";st.recent=true;st.theme=null;st.sub=null;st.pos=null;st.kf=null;st.view="word";draw();scrollTo(0,0);bjFix()}
/* returns true when it handled the click (rows and tags in the panel or on the 看全部 page) */
function rcClick(e){const t=e.target;
  if(t.closest("[data-rcread]")){rcAllSeen();return true}
  if(t.closest("[data-rcall]")){rcGoAll();return true}
  const tg=t.closest("[data-rcth]");if(tg){rcLeave();
    RET=null;st.q="";document.getElementById("q").value="";st.recent=false;st.theme=tg.dataset.rcth;st.sub=tg.dataset.rcsub||null;st.pos=null;st.kf=null;st.view="word";draw();scrollTo(0,0);bjFix();return true}
  const rm=t.closest("[data-rcm]");if(rm){rcGoMedia(rm.dataset.rcm);return true}
  const rd=t.closest("[data-rcd]");if(rd){rcGoDm(rd.dataset.rcd);return true}
  const r=t.closest("[data-rc]");if(r){const w=WORDS.find(x=>x.id===r.dataset.rc);if(!w)return true;
    if(r.closest("#npanel")){rcOpenPanel(false);if(document.body.classList.contains("rvmode")){RCRV=true;setSect("word")}
      st.visible=rcList().map(([x])=>[rcTk(x),x.id])}
    openWord(rcTk(w),w.id);return true}
  return false}
nbell.addEventListener("click",e=>{e.stopPropagation();rcOpenPanel(npanel.hidden)});
npanel.addEventListener("click",e=>{e.stopPropagation();rcClick(e)});
document.getElementById("themes").addEventListener("click",e=>{if(e.target.closest("[data-rcread]"))rcAllSeen();if(e.target.closest("[data-rcret]"))rcBack()});
document.addEventListener("click",e=>{if(!npanel.hidden&&!e.target.closest("#npanel,#nbell"))rcOpenPanel(false)});
rcBadge();
setTimeout(()=>{try{dmLoad().then(()=>{rcBadge();if(!npanel.hidden)rcPanel()}).catch(()=>{})}catch(e){}},1200);
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!npanel.hidden){rcOpenPanel(false);return}
  const r=e.target.closest&&e.target.closest("[data-rc],[data-rcth],[data-rcm],[data-rcd]");if(r&&(e.key==="Enter"||e.key===" ")){e.preventDefault();rcClick({target:r})}});
/* ---------- 首頁、背單字、閱讀・聽力 (2026-12-21) ----------
   Sections: home (hub: 繼續背單字 + tiles 單字片語｜文法｜複習 + 閱讀・聽力 box), word (the old notebook = 查詢), rv (複習),
   study (背單字: a theme cut into small packs, Chinese covered, ★ phrases only, lean card), media (閱讀・聽力: articles / videos / podcasts).
   Synced like the other edits: meta/star {map:{<word id>:[phrase ids]}} (which phrases to learn; a word not in the map = its first phrase),
   meta/study {prog:{<range key>:{ids:{<word id>:1},t}}} (which words of a range are done), meta/media {items:[…]} (filled by Claude). */
var SECT="word";
document.addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("[data-mdback],[data-dmback],[data-hub],[data-home]");if(!b||!BJ.length)return;
  if(b.matches("[data-hub],[data-home]")){BJ.length=0;return}if(bjTop()){e.stopPropagation();e.preventDefault();bjBack()}},true);
var hub=document.getElementById("hub"),stEl=document.getElementById("study"),mdEl=document.getElementById("media"),secbar=document.getElementById("secbar"),stc=document.getElementById("stc");
var ICO={back:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>`,x:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  prev:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>`,next:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`};
var lsGet=(k,d)=>{try{const v=JSON.parse(localStorage.getItem(k)||"null");return v==null?d:v}catch(e){return d}};
var lsSet=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}};
var STAR=lsGet("kr-star",{}),STP=lsGet("kr-study-v1",{size:8,cover:true,prog:{}}),MEDIA=lsGet("kr-media",[]);
if(!STP.prog)STP.prog={};if(![5,8,10].includes(STP.size))STP.size=8;if(STP.cover===true||STP.cover==null)STP.cover="zh";if(STP.cover===false)STP.cover="none";if(!["zh","ko","none"].includes(STP.cover))STP.cover="zh";
function secAbsorb(m){ /* called from applyRemote with the merged map (remote + unsaved local) */
  if(!STP)return; /* the very first load runs before this block */
  const s=m["meta/star"];if(s&&s.map){STAR=s.map;lsSet("kr-star",STAR)}
  const md=m["meta/media"];if(md&&Array.isArray(md.items)){MEDIA=md.items;lsSet("kr-media",MEDIA);try{rcBadge()}catch(e){}}
  const p=m["meta/study"];if(p&&p.prog){let mine=false;for(const [k,v] of Object.entries(p.prog)){const o=STP.prog[k];if(!o||(v.t||0)>=(o.t||0))STP.prog[k]=v}
    for(const [k,v] of Object.entries(STP.prog))if(!p.prog[k]||(v.t||0)>(p.prog[k].t||0))mine=true;lsSet("kr-study-v1",STP);if(mine)stSync()}}
function stSync(){lsSet("kr-study-v1",STP);if(S.token)write("meta/study",{prog:STP.prog,t:Date.now()})}
function saveStar(){lsSet("kr-star",STAR);write("meta/star",{map:STAR,t:Date.now()})}
function saveMedia(){lsSet("kr-media",MEDIA);write("meta/media",{items:MEDIA,t:Date.now()})}

/* ★ phrases: the ones picked on the word page; a word nobody picked for = its first phrase (of this theme) */
function starIds(w,tk){if(Array.isArray(STAR[w.id]))return STAR[w.id].filter(id=>w.phrases.some(p=>p.id===id));
  const pool=(tk?themePhrases(w,tk):w.phrases).filter(p=>p.phrase);const p=pool[0]||w.phrases.find(p=>p.phrase);return p?[p.id]:[]}
var stars=(w,tk)=>{const ids=starIds(w,tk);return w.phrases.filter(p=>ids.includes(p.id))};
var starBtn=(w,p,tk)=>{const on=starIds(w,tk).includes(p.id);return `<button class="star${on?" on":""}" type="button" data-star="${esc(p.id)}" aria-pressed="${on}" aria-label="${on?"不背這個片語":"背這個片語"}">${on?"★":"☆"}</button>`};
function toggleStar(wid,pid,tk){const w=WORDS.find(x=>x.id===wid);if(!w)return;const cur=starIds(w,tk);
  STAR[wid]=cur.includes(pid)?cur.filter(x=>x!==pid):[...cur,pid];saveStar();toast(STAR[wid].includes(pid)?"背單字時會出現這個片語":"背單字時不出現這個片語")}

/* ---------- 成淏 DM (2026-12-30) ----------
   dm.enc (main) = encrypted gzip JSON {src,name,days:{"YYYY-MM-DD":[msg]}}; dmv.json {v} busts the cache.
   msg: t time (only on the last of a group), k Korean | ph photo count | au voice, z 中文, x 1 = no note card (ㅋㅋ, emoji),
   h [parts shown red in 筆記], w [[ko,zh]] 單字, g [[pattern,desc]] 句型, p 發音, f 完整說法 (html, <u> = restored part), b 背景.
   Local only: kr-dm-seen {date:1}, kr-dm-zh (對話 中韓對照), kr-dm-tab. */
var dmEl=document.getElementById("dm");
var DM={data:null,loading:null,cur:null,tab:lsGet("kr-dm-tab","chat"),zh:lsGet("kr-dm-zh",true),all:false,open:new Set(),mon:null,seen:lsGet("kr-dm-seen",{}),old:lsGet("kr-dm-old",false),err:false};
(()=>{const c=document.createElement("style");c.id="dmcss";c.textContent=`
#dm{--dmb:#b8f0f2;--dmbd:#a7e8eb;--dmz:#3e6a6c;--dmw:#e3ecf7;--dmwc:#2f5788;--dmg:#fbeccf;--dmgc:#9a5c0a;--dmr:#ece7f6;--dmrc:#5f4b98;--dmf:#e1f0e3;--dmfc:#2f6e3c;--dmu:#cfe8d3;--dmhl:#c8463a;--dmana:#faf8f4}
:root[data-theme="dark"] #dm{--dmb:#1f4a4c;--dmbd:#2b5d60;--dmz:#9fd3d5;--dmw:#22324a;--dmwc:#a9c4ea;--dmg:#3d3120;--dmgc:#f0c27a;--dmr:#30294a;--dmrc:#c4b5f0;--dmf:#1f3a25;--dmfc:#9fd8a9;--dmu:#2d5a36;--dmhl:#ff8a7a;--dmana:#23211d}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]) #dm{--dmb:#1f4a4c;--dmbd:#2b5d60;--dmz:#9fd3d5;--dmw:#22324a;--dmwc:#a9c4ea;--dmg:#3d3120;--dmgc:#f0c27a;--dmr:#30294a;--dmrc:#c4b5f0;--dmf:#1f3a25;--dmfc:#9fd8a9;--dmu:#2d5a36;--dmhl:#ff8a7a;--dmana:#23211d}}
#dm .dmmon{display:flex;justify-content:center;align-items:center;gap:14px;margin:6px 0 10px;font-weight:700;color:var(--head);font-size:1.05rem}
#dm .dmmon button{border:0;background:none;color:var(--muted);font:inherit;font-weight:400;font-size:.9rem;padding:4px 6px}#dm .dmmon button:disabled{opacity:.3}
#dm .dmcal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px;background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:12px}
#dm .dmcal .qh{font-size:.75rem;color:var(--muted);text-align:center}
#dm .dmcal .qd{text-align:center;font-size:.92rem;padding:7px 0 10px;border-radius:9px;color:var(--muted);opacity:.45;position:relative;border:0;background:none;font-family:inherit}
#dm .dmcal .qd.qm{opacity:1;color:var(--head);font-weight:700;background:var(--accent-soft);cursor:pointer}
#dm .dmcal .qd.qm::after{content:"";position:absolute;left:50%;bottom:3px;width:5px;height:5px;margin-left:-2.5px;border-radius:50%;background:var(--dmhl)}
#dm .dmcal .qd.qm.qseen{background:none;color:var(--muted);font-weight:400}#dm .dmcal .qd.qm.qseen::after{background:var(--line)}
#dm .dmleg{font-size:.78rem;color:var(--muted);margin:10px 4px}#dm .dmleg i{display:inline-block;width:7px;height:7px;border-radius:50%;margin:0 4px 0 10px;vertical-align:1px}
#dm .dmsrc{font-size:.75rem;color:var(--muted);margin:14px 4px}#dm .dmsrc a{color:var(--muted)}
#dm .dmstick{position:sticky;top:0;z-index:4;background:var(--bg);padding-top:env(safe-area-inset-top,0px)}#dm .dmstick .dmbar{margin-bottom:0;padding-bottom:6px}#dm .qnc,#dm .qbrow{scroll-margin-top:150px}#dm .dmhead{display:flex;align-items:center;gap:8px;margin:4px 0 8px}#dm .dmhead h2{flex:1;margin:0;font-size:1.15rem;color:var(--head)}
#dm .dmhead button{border:0;background:none;color:var(--muted);font:inherit;font-size:.85rem;padding:4px 2px;display:inline-flex;align-items:center}#dm .dmhead button:disabled{opacity:.3}
#dm .dmhead svg{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:2}
#dm .dmtabs{display:flex;gap:18px;border-bottom:1px solid var(--line);margin-bottom:8px}
#dm .dmtabs button{border:0;background:none;font:inherit;font-size:.98rem;padding:6px 2px 8px;color:var(--muted);border-bottom:3px solid transparent;margin-bottom:-1px}
#dm .dmtabs button.on{color:var(--head);font-weight:700;border-bottom-color:var(--accent)}
#dm .dmbar{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:2px 2px 6px}#dm .dmbar .qn{font-size:.78rem;color:var(--muted)}
#dm .dmlink{border:0;background:none;color:var(--accent);font:inherit;font-size:.82rem}
#dm .dmchat{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:4px 12px 14px}
#dm .dmdate{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:.72rem;margin:10px 0 2px}#dm .dmdate::before,#dm .dmdate::after{content:"";flex:1;border-top:1px solid var(--line)}
#dm .qgrp{display:flex;gap:8px;margin-top:14px}#dm .qav{width:34px;height:34px;border-radius:50%;background:var(--accent-soft);flex:none;display:grid;place-items:center;font-size:.8rem;color:var(--muted)}
#dm .qcol{flex:1;min-width:0}#dm .qnm{font-size:.74rem;color:var(--muted);margin-bottom:4px}
#dm .qbrow{display:flex;align-items:flex-end;gap:5px;margin-bottom:5px}
#dm .qbub{max-width:min(250px,80%);padding:8px 12px;border:1px solid var(--dmbd);border-radius:5px 18px 18px 18px;background:var(--dmb);color:var(--fg);font-family:var(--ko);font-size:.95rem;line-height:1.5;overflow-wrap:anywhere}
#dm .qbub .qbz{font-family:inherit;font-size:.82rem;color:var(--dmz);border-top:1px solid var(--dmbd);margin-top:4px;padding-top:3px}
#dm .qbrow time{font-size:.66rem;color:var(--muted);padding-bottom:2px;flex:none}
#dm .qbph{display:flex;gap:4px}#dm .qbph span{width:84px;height:84px;border-radius:5px 16px 16px 16px;background:var(--accent-soft);display:grid;place-items:center;font-size:.75rem;color:var(--muted);text-align:center}
#dm .qtm{font-size:.74rem;color:var(--muted);margin:10px 4px 4px}
#dm .qnc{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:6px}
#dm .qnc .qk{font-family:var(--ko);font-size:1.02rem;font-weight:700;line-height:1.45;color:var(--head);overflow-wrap:anywhere}#dm .qnc .qk b{color:inherit;font-weight:inherit}
#dm .qnc .qz{font-size:.86rem;color:var(--muted);margin-top:1px}
#dm .qnc::after{content:"";display:block;clear:both}#dm .qana{clear:both}#dm .qnc .qtag{float:right;margin:2px 0 0 10px;font-size:.74rem;color:var(--accent);background:var(--accent-soft);border:0;border-radius:10px;padding:1px 9px;font-family:inherit}
#dm .qana{margin-top:8px}
#dm .qsec{display:flex;gap:8px;font-size:.93rem;line-height:1.55;padding:4px 8px;margin-top:3px;border-radius:6px}
#dm .qsec:has(.qw){background:color-mix(in srgb,var(--dmw) 35%,transparent)}#dm .qsec:has(.qg){background:color-mix(in srgb,var(--dmg) 35%,transparent)}#dm .qsec:has(.qr){background:color-mix(in srgb,var(--dmr) 35%,transparent)}#dm .qsec:has(.qf){background:color-mix(in srgb,var(--dmf) 35%,transparent)}#dm .qsec:has(.qb){background:color-mix(in srgb,var(--accent-soft) 50%,transparent)}
#dm .qsec .ql{flex:none;font-size:.74rem;font-weight:600;border-radius:5px;padding:0 6px;height:19px;line-height:19px;margin-top:2px}
#dm .ql.qw{background:var(--dmw);color:var(--dmwc)}#dm .ql.qg{background:var(--dmg);color:var(--dmgc)}#dm .ql.qr{background:var(--dmr);color:var(--dmrc)}#dm .ql.qf{background:var(--dmf);color:var(--dmfc)}#dm .ql.qb{background:var(--accent-soft);color:var(--muted)}
#dm .qsec .qc{flex:1;min-width:0;overflow-wrap:anywhere}#dm .qsec .qpt{font-weight:700;color:var(--dmgc);font-family:var(--ko)}
#dm .qsec .qwd{display:inline-block;margin-right:10px}#dm .qsec .qwd b{font-family:var(--ko);font-weight:600;color:var(--head)}#dm .qsec .qwd span{color:var(--muted)}
#dm .qsec .qko{font-family:var(--ko)}#dm .qsec u{text-decoration:none;background:var(--dmu);border-radius:3px;padding:0 2px;font-weight:700}
#dm .dmmsg{color:var(--muted);text-align:center;padding:30px 0}
#dm .qstat{display:flex;gap:8px;margin:4px 0 12px}#dm .qstat div{flex:1;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:8px 10px;text-align:center;font-size:.8rem;color:var(--muted)}#dm .qstat b{display:block;font-size:1.25rem;color:var(--head);font-weight:700;line-height:1.3}
#dm .qsum{margin-top:14px}#dm .qsh{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}#dm .qsum h4{font-size:.86rem;color:var(--muted);margin:0 2px;font-weight:600}
#dm .qsr{display:block;width:100%;text-align:left;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:9px 12px;margin-bottom:6px;font-family:inherit;color:var(--fg);cursor:pointer}
#dm .qsr.qseen{opacity:.6}#dm .qsr .qsd{display:flex;justify-content:space-between;font-weight:700;color:var(--head);font-size:.92rem}#dm .qsr .qsd span{font-weight:400;color:var(--muted);font-size:.8rem}
#dm .qsr .qst{font-size:.86rem;color:var(--muted);margin-top:2px;line-height:1.5}
#dm .qsec .qsub{display:block;font-size:.82rem;color:var(--muted);line-height:1.5}
#dm .qsec .qwd.qx{display:block}#dm .qsec .qpos{font-size:.74rem;color:var(--dmwc);margin:0 2px}
#dm .qsec .qgi+.qgi{margin-top:3px}#dm .qsec .qwd b,#dm .qsec .qpt,#dm .qsec .qko,#dm .qsec .qsub{font-size:1.07em}#dm .qsec .qsub{font-size:.9em}#dm .qedit{display:flex;justify-content:flex-end;margin-top:6px}#dm .qedit button{font:inherit;font-size:.78rem;color:var(--muted);background:none;border:1px solid var(--line);border-radius:14px;padding:3px 11px;cursor:pointer}#dm .qsec.qmy{background:color-mix(in srgb,#b48ad8 14%,transparent)}#dm .qsec .ql.qm{background:color-mix(in srgb,#b48ad8 28%,transparent);color:#6d4a94}#dm .qedb{font-size:.72rem;color:var(--muted);margin-left:6px;font-family:var(--ui)}#dmed{position:fixed;inset:0;z-index:300;background:rgba(0,0,0,.35)}#dmed .dmes{position:absolute;left:0;right:0;bottom:0;top:max(56px,env(safe-area-inset-top,0px));overflow-y:auto;-webkit-overflow-scrolling:touch;background:var(--bg);border-radius:18px 18px 0 0;padding:16px 18px calc(30px + env(safe-area-inset-bottom,0px));font-family:var(--ui);color:var(--ink);max-width:640px;margin:0 auto;box-sizing:border-box}#dmed h3{margin:0;font-size:17px}#dmed .dmeh{display:flex;justify-content:space-between;align-items:center;margin:-16px -18px 4px;padding:14px 18px 8px;position:sticky;top:-16px;z-index:2;background:var(--bg);border-radius:18px 18px 0 0}#dmed .dmeh button{width:34px;height:34px;border-radius:50%;border:1px solid var(--line);background:var(--card,#fff);color:var(--muted);font-size:16px;padding:0;cursor:pointer;flex:none}#dmed .dmek{font-weight:700;font-size:15px;margin-bottom:6px;color:var(--muted)}#dmed .dmel{font-size:12.5px;color:var(--muted);margin:12px 0 5px;display:flex;justify-content:space-between;align-items:center}#dmed .dmel button{font:inherit;color:var(--accent,#6b6b3a);background:none;border:0;padding:2px 0;cursor:pointer}#dmed textarea,#dmed input{box-sizing:border-box;width:100%;font:inherit;font-size:16px;border:1px solid var(--line);border-radius:9px;padding:8px 10px;background:var(--card,#fff);color:inherit;resize:vertical}#dmed textarea{min-height:42px}#dmed .dmeg{margin-bottom:10px}#dmed .dmeg .dmer{margin-bottom:4px}#dmed .dmeu{font-size:15px;min-height:36px;color:var(--muted)}#dmed .dmer{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr) 30px;gap:6px;align-items:center;margin-bottom:6px}#dmed .dmer button{width:30px;height:30px;border-radius:50%;border:1px solid var(--line);background:none;color:var(--muted);font-size:14px;padding:0;cursor:pointer}#dmed .dmeb{display:flex;gap:10px;margin-top:18px}#dmed .dmeb button{flex:1;padding:11px;border-radius:12px;font:inherit;font-size:15px;border:1px solid var(--line);background:none;color:inherit;cursor:pointer}#dmed .dmeb .p{background:#6b6b3a;color:#fff;border:0}#dmed .dmerv{display:block;margin:14px auto 0;background:none;border:0;font:inherit;font-size:12.5px;color:var(--muted);cursor:pointer}#dm .qsec .qwd .qorg{display:inline-block;margin-left:4px;padding:0 6px;border-radius:5px;background:color-mix(in srgb,var(--muted) 12%,transparent);color:var(--muted);font-size:.8em;line-height:1.5;font-family:var(--ui);font-weight:400}#dm .qbub{font-weight:500}#dm .qbub .qbz{font-weight:400;font-size:.86rem;font-family:var(--ui)}#dm .qnc .qk{font-size:1.02rem}#dm .qnc .qz{font-size:.88rem}#dm .qsec{font-size:.84rem;line-height:1.6}#dm .qsec .qwd b,#dm .qsec .qpt,#dm .qsec .qko{font-size:1em}#dm .qsec .qsub{font-size:.92em}#dm .qsec .ql{font-size:.72rem}#dm .qnc,#dm .qsr{word-break:keep-all;overflow-wrap:anywhere}#dm .qsr .qsd{font-size:.92rem}#dm .qsr .qst{font-size:.84rem}
`;document.head.appendChild(c)})();
async function dmLoad(){if(DM.data)return DM.data;
  if(!DM.loading)DM.loading=(async()=>{let v=Date.now();try{const j=await fetch("dmv.json",{cache:"no-cache"}).then(r=>r.json());if(j&&j.v)v=j.v}catch(e){}
    const u=await S.file("dm.enc?v="+v);if(!u)throw new Error("no dm");
    const g=new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    DM.data=JSON.parse(new TextDecoder().decode(g));return DM.data})();
  try{return await DM.loading}catch(e){DM.loading=null;throw e}}
const DMWD="日一二三四五六";
const dmDays=()=>Object.keys(DM.data.days).sort();
const dmLabel=d=>{const [y,m,dd]=d.split("-").map(Number);return `${m}月${dd}日（${DMWD[new Date(y,m-1,dd).getDay()]}）`};
const dmShort=d=>d?d.slice(5).replace("-","/").replace(/^0/,"").replace(/\/0/,"/"):"";
function dmHl(k,h){let s=esc(k);for(const p of h||[]){const e=esc(p);const i=s.indexOf(e);if(i>=0)s=s.slice(0,i)+"<b>"+e+"</b>"+s.slice(i+e.length)}return s.replace(/\n/g,"<br>")}
function dmCal(){const days=dmDays(),mons=[...new Set(days.map(d=>d.slice(0,7)))];
  if(!DM.mon||!mons.includes(DM.mon))DM.mon=mons[mons.length-1];
  const mi=mons.indexOf(DM.mon),[y,m]=DM.mon.split("-").map(Number),first=new Date(y,m-1,1).getDay(),n=new Date(y,m,0).getDate();
  let g=[...DMWD].map(x=>`<div class="qh">${x}</div>`).join("")+"<div></div>".repeat(first);
  for(let d=1;d<=n;d++){const k=`${DM.mon}-${String(d).padStart(2,"0")}`,has=DM.data.days[k];
    g+=has?`<button class="qd qm" type="button" data-dmd="${k}">${d}</button>`:`<div class="qd">${d}</div>`}
  const st=DM.data.start||days[0],[sy,sm,sd]=st.split("-").map(Number),now=new Date(),sub=Math.floor((new Date(now.getFullYear(),now.getMonth(),now.getDate())-new Date(sy,sm-1,sd))/864e5)+1;
  return `<div class="qstat"><div><b>${sub}</b>訂閱天數</div><div><b>${days.length}</b>成淏來的天數</div><div><b>${days.filter(d=>d.startsWith(DM.mon)).length}</b>${m}月來了幾天</div></div><div class="dmmon"><button type="button" data-dmm="${mi-1}" ${mi>0?"":"disabled"}>‹ ${mi>0?Number(mons[mi-1].slice(5))+"月":""}</button>${y}年${m}月<button type="button" data-dmm="${mi+1}" ${mi<mons.length-1?"":"disabled"}>${mi<mons.length-1?Number(mons[mi+1].slice(5))+"月":""} ›</button></div>
  <div class="dmcal">${g}</div><div class="dmleg"><i style="background:var(--dmhl)"></i>有訊息</div>
  ${dmSumList()}<div class="dmsrc">出處：<a href="${esc(DM.data.src)}" target="_blank" rel="noopener">粉絲整理的 DM 網站</a>・只給自己學習用</div>`}
function dmSumList(){const S=DM.data.sum||{},ds=dmDays().filter(d=>d.startsWith(DM.mon));if(!DM.old)ds.reverse();if(!ds.length)return "";
  const m=Number(DM.mon.slice(5)),wd=d=>{const [a,b,c]=d.split("-").map(Number);return DMWD[new Date(a,b-1,c).getDay()]};
  return `<div class="qsum"><div class="qsh"><h4>${m}月的訊息</h4><span style="display:flex;gap:6px"><button class="tchip" type="button" data-dmo2="0" aria-pressed="${!DM.old}">最新</button><button class="tchip" type="button" data-dmo2="1" aria-pressed="${DM.old}">最舊</button></span></div>${ds.map(d=>`<button class="qsr" type="button" data-dmd="${d}"><div class="qsd">${dmShort(d)}（${wd(d)}）<span>${DM.data.days[d].length} 則</span></div>${S[d]?`<div class="qst">${esc(S[d])}</div>`:""}</button>`).join("")}</div>`}
function dmChat(list){const out=[];let cur=[];for(const m of list){cur.push(m);if(m.t){out.push(cur);cur=[]}}if(cur.length)out.push(cur);
  return out.map(g=>`<div class="qgrp"><div class="qav">성호</div><div class="qcol"><div class="qnm">${esc(DM.data.name||"")}</div>${g.map((m,i)=>{
    const b=m.ph?`<div class="qbph">${Array.from({length:m.ph},()=>"<span>📷<br>照片</span>").join("")}</div>`:m.au?`<div class="qbub">🎙 語音訊息</div>`:
      `<div class="qbub"><div>${esc(m.k).replace(/\n/g,"<br>")}</div>${DM.zh&&m.z?`<div class="qbz">${esc(m.z).replace(/\n/g,"<br>")}</div>`:""}</div>`;
    return `<div class="qbrow">${b}${i===g.length-1&&m.t?`<time>${esc(m.t)}</time>`:""}</div>`}).join("")}</div></div>`).join("")}
function dmNote(d,list){let last="",html="";const times=[];let pend=[];for(const m of list){pend.push(m);if(m.t){pend.forEach(x=>times.push(m.t));pend=[]}}pend.forEach(()=>times.push(""));
  list.forEach((m0,i)=>{if(m0.x||m0.ph||m0.au||!m0.k)return;const key=d+"#"+i,E=dmE(key),m=E?{...m0,...E}:m0,has=m.w||m.g||m.p||m.f||m.b||m.my,op=has&&(DM.all||DM.open.has(key));
    if(times[i]&&times[i]!==last){html+=`<div class="qtm">${esc(times[i])}</div>`;last=times[i]}
    let a="";if(op){
      if(m.w)a+=`<div class="qsec"><span class="ql qw">單字</span><span class="qc">${m.w.map(([k,z])=>{const [zz,ch]=String(z).split(">"),P=(DM.data.pos||{})[k];const O=(DM.data.org||{})[k];return `<span class="qwd${ch?" qx":""}"><b>${esc(k)}</b>${P?`<span class="qpos">（${esc(P[0])}）</span>`:" "}<span>${esc(zz)}</span>${O?`<span class="qorg">${esc(O)}</span>`:""}${ch?`<span class="qsub">${esc(ch)}</span>`:""}</span>`}).join("")}</span></div>`;
      if(m.g)a+=`<div class="qsec"><span class="ql qg">句型</span><span class="qc">${m.g.map(([p,z,uu])=>{const G=DM.data.gu||{},u=uu!=null?uu:(G[p+"="+z]||G[p]);return `<div class="qgi"><span class="qpt">${esc(p)}</span>　${esc(z)}${u?`<span class="qsub">用法：${esc(u)}</span>`:""}</div>`}).join("")}</span></div>`;
      if(m.p)a+=`<div class="qsec"><span class="ql qr">發音</span><span class="qc qko">${esc(m.p)}</span></div>`;
      if(m.f)a+=`<div class="qsec"><span class="ql qf">完整說法</span><span class="qc qko">${String(m.f).replace(/<(?!\/?u>)/g,"&lt;")}</span></div>`;
      if(m.b)a+=`<div class="qsec"><span class="ql qb">背景</span><span class="qc">${esc(m.b)}</span></div>`;if(m.my)a+=`<div class="qsec qmy"><span class="ql qm">我的筆記</span><span class="qc">${esc(m.my).replace(/\n/g,"<br>")}</span></div>`;a+=`<div class="qedit"><button type="button" data-dme="${key}">✎ 編輯筆記</button></div>`}
    html+=`<div class="qnc"><div class="qk">${dmHl(m.k,m.h)}</div>${has?`<button class="qtag" type="button" data-dmo="${key}">解析 ${op?"▴":"▾"}</button>`:`<button class="qtag" type="button" data-dme="${key}">✎ 編輯</button>`}${m.z||E?`<div class="qz">${esc(m.z||"").replace(/\n/g,"<br>")}${E?`<span class="qedb">・已編輯</span>`:""}</div>`:""}${op?`<div class="qana">${a}</div>`:""}</div>`});
  return html||`<div class="dmmsg">這天沒有要解析的句子</div>`}
var DME=lsGet("kr-dme",{});
function dmE(key){const e=DME[key];if(!e||e.reset)return null;const o={};for(const f of ["z","w","g","f","b","my"])if(f in e)o[f]=(Array.isArray(e[f])?e[f].length:e[f])?e[f]:null;return Object.keys(o).length?o:null}
function dmAbsorb(m){const n={};for(const [k,v] of Object.entries(m||{}))if(k.startsWith("dme/"))n[k.slice(4)]=v;
  if(JSON.stringify(n)===JSON.stringify(DME))return;DME=n;lsSet("kr-dme",DME);if(SECT==="dm"&&DM.cur&&DM.tab==="note"&&!document.getElementById("dmed")){const y=scrollY;dmDraw().then(()=>scrollTo(0,y))}}
function dmEdit(key){const [d,ix]=key.split("#"),m0=(DM.data.days[d]||[])[+ix];if(!m0)return;const E=dmE(key),m=E?{...m0,...E}:m0;
  const uf=s=>String(s||"").replace(/<\/?u>/g,""),gz=z=>String(z).split(">")[0];
  const row=(a,b)=>`<div class="dmer"><input value="${esc(a)}" autocapitalize="off"><input value="${esc(b)}"><button type="button" data-x="1" aria-label="刪除">✕</button></div>`;
  const GU=DM.data.gu||{},gdef=(p,z)=>GU[p+"="+z]||GU[p]||"";
  const grow=(a,b,u)=>`<div class="dmeg"><div class="dmer"><input value="${esc(a)}" autocapitalize="off"><input value="${esc(b)}"><button type="button" data-x="2" aria-label="刪除">✕</button></div><textarea class="dmeu" rows="1" placeholder="用法（可不填）">${esc(u)}</textarea></div>`;
  const w=document.createElement("div");w.id="dmed";w.setAttribute("role","dialog");w.setAttribute("aria-modal","true");
  w.innerHTML=`<div class="dmes"><div class="dmeh"><h3>✎ 編輯筆記</h3><button type="button" data-c="1" aria-label="關閉">✕</button></div><div class="dmek">${esc(m0.k)}</div>
  <div class="dmel">中文翻譯</div><textarea data-f="z" rows="2">${esc(m.z||"")}</textarea>
  <div class="dmel"><span>單字</span><button type="button" data-add="w">＋新增</button></div><div data-rows="w">${(m.w||[]).map(([k,z])=>row(k,gz(z))).join("")}</div>
  <div class="dmel"><span>句型</span><button type="button" data-add="g">＋新增</button></div><div data-rows="g">${(m.g||[]).map(([k,z,u])=>grow(k,z,u!=null?u:gdef(k,z))).join("")}</div>
  <div class="dmel">完整說法</div><textarea data-f="f" rows="2" autocapitalize="off">${esc(uf(m.f))}</textarea>
  <div class="dmel">背景</div><textarea data-f="b" rows="2">${esc(m.b||"")}</textarea>
  <div class="dmel">我的筆記</div><textarea data-f="my" rows="3">${esc(m.my||"")}</textarea>
  <div class="dmeb"><button type="button" data-c="1">取消</button><button type="button" class="p" data-s="1">儲存</button></div>
  ${DME[key]&&!DME[key].reset?`<button type="button" class="dmerv" data-rv="1">還原成原本的筆記</button>`:""}</div>`;
  document.body.append(w);const y=scrollY;document.documentElement.style.overflow="hidden";
  const close=()=>{w.remove();document.documentElement.style.overflow="";scrollTo(0,y)};
  const done=v=>{DME[key]=v;lsSet("kr-dme",DME);write("dme/"+key,v);close();dmDraw().then(()=>scrollTo(0,y))};
  w.addEventListener("click",e=>{if(e.target===w){close();return}const b=e.target.closest("button");if(!b)return;
    if(b.dataset.x){(b.dataset.x==="2"?b.closest(".dmeg"):b.parentElement).remove();return}
    if(b.dataset.add){const box=w.querySelector(`[data-rows="${b.dataset.add}"]`);box.insertAdjacentHTML("beforeend",b.dataset.add==="g"?grow("","",""):row("",""));box.lastElementChild.querySelector("input").focus();return}
    if(b.dataset.c){close();return}
    if(b.dataset.rv){if(b.dataset.sure){done({reset:1,t:Date.now()})}else{b.dataset.sure=1;b.textContent="確定要還原嗎？再按一次"}return}
    if(b.dataset.s){const v=f=>w.querySelector(`[data-f="${f}"]`).value.trim();
      const rows=t=>[...w.querySelectorAll(`[data-rows="${t}"] .dmer`)].map(r=>[...r.querySelectorAll("input")].map(i=>i.value.trim())).filter(([a,b])=>a||b);
      const ow={};(m0.w||[]).forEach(([k,z])=>ow[k]=z);
      const nw=rows("w").map(([k,z])=>ow[k]!=null&&gz(ow[k])===z?[k,ow[k]]:[k,z]);
      const n={z:v("z")||null,w:nw.length?nw:null,g:(()=>{const a=[...w.querySelectorAll('[data-rows="g"] .dmeg')].map(e=>{const [p,z]=[...e.querySelectorAll("input")].map(i=>i.value.trim()),u=e.querySelector("textarea").value.trim();return u===gdef(p,z)?[p,z]:[p,z,u]}).filter(([a,b])=>a||b);return a.length?a:null})(),f:v("f")===uf(m0.f)?(m0.f||null):(v("f")||null),b:v("b")||null,my:v("my")||null};
      const o={z:m0.z||null,w:m0.w&&m0.w.length?m0.w:null,g:m0.g&&m0.g.length?m0.g:null,f:m0.f||null,b:m0.b||null,my:null};
      const diff={};for(const k in n)if(JSON.stringify(n[k])!==JSON.stringify(o[k]))diff[k]=n[k]===null?(Array.isArray(o[k])?[]:""):n[k];
      done(Object.keys(diff).length?{...diff,t:Date.now()}:{reset:1,t:Date.now()})}})}
async function dmDraw(){if(SECT!=="dm")return;secBar();
  if(!DM.data){dmEl.innerHTML=`<div class="dmmsg">${DM.err?"讀不到 DM 資料，請檢查網路後再試一次":"讀取中…"}</div>`;try{await dmLoad();DM.err=false}catch(e){DM.err=true;if(SECT==="dm")dmEl.innerHTML=`<div class="dmmsg">讀不到 DM 資料，請檢查網路後再試一次</div>`;return}if(SECT!=="dm")return}
  if(DM.cur&&!DM.data.days[DM.cur])DM.cur=null;
  if(!DM.cur){dmEl.innerHTML=dmCal();return}
  const d=DM.cur,list=DM.data.days[d],days=dmDays(),i=days.indexOf(d),pv=days[i-1],nx=days[i+1];
  if(!DM.seen[d]){DM.seen[d]=1;lsSet("kr-dm-seen",DM.seen);try{rcBadge()}catch(e){}}
  const chat=DM.tab!=="note",n=list.length,nn=list.filter(m=>!m.x&&m.k).length;
  dmEl.innerHTML=`<div class="dmstick"><div class="dmhead"><button type="button" data-dmback="1">${ICO.back}月曆</button><h2>${dmLabel(d)}</h2>
    <button type="button" data-dmd="${pv||""}" ${pv?"":"disabled"}>‹ ${dmShort(pv)}</button><button type="button" data-dmd="${nx||""}" ${nx?"":"disabled"}>${dmShort(nx)} ›</button></div>
  <div class="dmtabs"><button type="button" data-dmt="chat" class="${chat?"on":""}">💬 對話</button><button type="button" data-dmt="note" class="${chat?"":"on"}">📝 筆記</button></div>
  ${chat?`<div class="dmbar"><span class="qn">${n} 則・韓國時間</span><span style="display:flex;gap:6px"><button class="tchip" type="button" data-dmz="0" aria-pressed="${!DM.zh}">韓文</button><button class="tchip" type="button" data-dmz="1" aria-pressed="${DM.zh}">翻譯</button></span></div></div>
  <div class="dmchat"><div class="dmdate">${esc(dmLabel(d))}</div>${dmChat(list.map((m,i)=>{const E=dmE(d+"#"+i);return E&&"z" in E?{...m,z:E.z}:m}))}</div>`
  :!(DM.data.ready||[]).includes(d)?`</div><div class="dmmsg">這天的筆記還在整理中，先看「對話」吧</div>`:`<div class="dmbar"><span class="qn">${nn} 句</span><button class="dmlink" type="button" data-dmall="1">${DM.all?"解析全收起":"解析全展開"}</button></div></div>${dmNote(d,list)}`}`}
dmEl.addEventListener("click",e=>{const t=e.target.closest("button");if(!t)return;
  if(t.dataset.dmm!=null){const mons=[...new Set(dmDays().map(d=>d.slice(0,7)))];DM.mon=mons[+t.dataset.dmm]||DM.mon;dmDraw();return}
  if(t.dataset.dmd){if(!DM.cur)DM.calY=scrollY;DM.cur=t.dataset.dmd;DM.open.clear();dmDraw();scrollTo(0,0);syncHist();return}
  if(t.dataset.dmback){DM.cur=null;dmDraw();scrollTo(0,DM.calY||0);syncHist();return}
  if(t.dataset.dmt){DM.tab=t.dataset.dmt;lsSet("kr-dm-tab",DM.tab);dmDraw();return}
  if(t.dataset.dmo2){DM.old=t.dataset.dmo2==="1";lsSet("kr-dm-old",DM.old);dmDraw();return}
  if(t.dataset.dmz){DM.zh=t.dataset.dmz==="1";lsSet("kr-dm-zh",DM.zh);dmDraw();return}
  if(t.dataset.dmall){DM.all=!DM.all;DM.open.clear();dmDraw();return}
  if(t.dataset.dme){dmEdit(t.dataset.dme);return}
  if(t.dataset.dmo){const k=t.dataset.dmo;if(DM.all){DM.all=false;dmNoteKeys().forEach(x=>DM.open.add(x))}DM.open.has(k)?DM.open.delete(k):DM.open.add(k);dmDraw()}});
function dmNoteKeys(){const d=DM.cur,l=DM.data.days[d]||[];return l.map((m,i)=>d+"#"+i)}

/* ---------- sections ---------- */
function setSect(s){if(s!=="rv"&&s!=="word"&&s!=="study"&&s!=="media"&&s!=="dm")s="home";if(AP.on&&s!=="word")apStop();
  if(s!=="word"&&!sheet.hidden){sheet.hidden=true;document.body.classList.remove("locked")}
  if(s!=="study")stCardClose(true);
  SECT=s;["home","rv","study","media"].forEach(k=>document.body.classList.toggle(k==="home"?"hubmode":k==="rv"?"rvmode":k==="study"?"stmode":"mdmode",s===k||(k==="media"&&s==="dm")));
  rv.hidden=s!=="rv";hub.hidden=s!=="home";stEl.hidden=s!=="study";mdEl.hidden=s!=="media";dmEl.hidden=s!=="dm";
  if(s==="word")draw();
  secDraw();scrollTo(0,0);syncHist()}
function secBar(){const t=(SECT==="study"&&STU.view)||(SECT==="media"&&MD.cur)||(SECT==="dm"&&DM.cur)?null:{rv:"複習",study:"背單字",media:"情境",dm:"成淏 DM"}[SECT];secbar.hidden=!t;if(!t)return;
  secbar.innerHTML=`<button class="crumbback" type="button" data-hub="1">${ICO.back}首頁</button><span class="crumb"><b>${t}</b></span>`}
function secDraw(){secBar();if(SECT==="home")hubDraw();else if(SECT==="rv")rvDraw();else if(SECT==="study")stDraw();else if(SECT==="media")mdDraw();else if(SECT==="dm")dmDraw()}
function secRefresh(){if(!STP)return;if(SECT==="home")hubDraw();else if(SECT==="study"){stDraw();if(!stc.hidden)stCardDraw()}else if(SECT==="media")mdDraw()}
secbar.addEventListener("click",e=>{if(e.target.closest("[data-hub]"))setSect("home")});
document.getElementById("themes").addEventListener("click",e=>{if(e.target.closest("[data-hub]")){e.stopPropagation();setSect("home")}},true);

/* ---------- 首頁 ---------- */
function hubDraw(){const c=stContinue(),n=WORDS.length,ms=mdSorted().slice(0,3);
  hub.innerHTML=`<button class="stgo" type="button" data-stcont="1"><span class="ic" aria-hidden="true">🧠</span><span class="tx"><b>${c?"繼續背單字":"開始背單字"}</b><small>${c?esc(c.r.name)+"：第 "+(c.i+1)+" 包／共 "+c.n+" 包":"一次一小包，中文先遮住"}</small></span>${ICO.next}</button>
  <div class="htiles"><button class="htile" type="button" data-go="word"><span class="ic" aria-hidden="true">📖</span><b>單字・片語</b><small>${n} 個字</small></button>
  <button class="htile off" type="button" disabled><span class="ic" aria-hidden="true">✏️</span><b>文法</b><small>準備中</small></button>
  <button class="htile" type="button" data-go="rv"><span class="ic" aria-hidden="true">🔁</span><b>複習</b><small>單字卡・打字</small></button></div>
  <button class="htile hwide" type="button" data-go="media"><span class="ic" aria-hidden="true">🎬</span><span class="tx"><b>情境</b><small>${MEDIA.length?MEDIA.length+" 篇・":""}影片、文章、Podcast、貼文</small></span>${ICO.next}</button>
  <button class="htile hwide" type="button" data-go="dm"><span class="ic" aria-hidden="true">💬</span><span class="tx"><b>成淏 DM</b><small>每天的訊息・單字句型解析</small></span>${ICO.next}</button>`}
hub.addEventListener("click",e=>{const g=e.target.closest("[data-go]");if(g){setSect(g.dataset.go);return}
  if(e.target.closest(".mdbox")&&!e.target.closest("[data-md]")){setSect("media");return}
  if(e.target.closest("[data-stcont]")){const c=stContinue();setSect("study");if(c){STU={view:"pack",key:c.r.key,i:c.i,open:c.r.parent||null};stDraw();scrollTo(0,0);syncHist()}return}
  const m=e.target.closest("[data-md]");if(m){setSect("media");MD.cur=m.dataset.md;mdDraw();scrollTo(0,0);syncHist()}});

/* ---------- 背單字 ---------- */
var STU={view:null,key:null,i:0,open:null}; /* view: null = choose a range, "pack" = a pack's list, "end" = pack finished */
var STRECENT=30;
function stRanges(){const out=[],d=new Date();d.setDate(d.getDate()-(STRECENT-1));const lim=ymd(d);
  const rec=WORDS.map(w=>[w,addedOf(w)]).filter(x=>x[1]&&x[1]>=lim).sort((a,b)=>a[1]<b[1]?1:a[1]>b[1]?-1:0).map(x=>x[0]);
  if(rec.length)out.push({key:"__recent",name:"最近新增",ko:"",sub:`最近 ${STRECENT} 天`,tk:null,words:rec});
  THEMES.filter(t=>t.words.length).forEach(t=>{const order=[...t.subs];const ws=t.words.map((w,i)=>[w,i,order.indexOf(subOf(w,t.key))]).map(x=>[x[0],x[1],x[2]<0?999:x[2]]).sort((a,b)=>a[2]-b[2]||a[1]-b[1]).map(x=>x[0]);
    out.push({key:t.key,name:t.virtual?"未分類":t.name,ko:t.ko||"",tk:t.key,words:ws});
    /* each 小分類 is a range of its own (key 主題|小分類); words with no listed 小分類 go to 未分類 */
    if(t.subs.length){const left=ws.filter(w=>!t.subs.includes(subOf(w,t.key)));
      [...t.subs,...(left.length?["未分類"]:[])].forEach(sb=>{const sw=sb==="未分類"&&!t.subs.includes("未分類")?left:ws.filter(w=>subOf(w,t.key)===sb);
        if(sw.length)out.push({key:t.key+"|"+sb,name:t.name+" › "+sb,short:sb,parent:t.key,tk:t.key,words:sw})})}});return out}
var stTk=(r,w)=>r.tk||rcTk(w);
function stPacks(r){const n=STP.size,a=[];for(let i=0;i<r.words.length;i+=n)a.push(r.words.slice(i,i+n));return a}
var stDoneIds=k=>(STP.prog[k]&&STP.prog[k].ids)||{};
var stPackDone=(r,p)=>{const d=stDoneIds(r.key);return p.every(w=>d[w.id])};
function stState(r){const ps=stPacks(r),i=ps.findIndex(p=>!stPackDone(r,p)),dn=Object.keys(stDoneIds(r.key)).filter(id=>r.words.some(w=>w.id===id)).length;return {ps,i,dn}}
function stContinue(){let best=null;for(const r of stRanges()){const p=STP.prog[r.key];if(!p||!p.t)continue;const s=stState(r);if(s.i<0)continue;if(!best||p.t>best.t)best={r,i:s.i,n:s.ps.length,t:p.t}}return best}
var stRange=k=>stRanges().find(r=>r.key===k)||null;
function stMeanZh(w,tk){const m=tk?w.meanings.filter(m=>inT(m,tk)):[];return (m.length?m:w.meanings).map(m=>m.zh).filter(Boolean).join("；")}
var cv=(t,k)=>`<span class="cv ${k||"czh"}" role="button" tabindex="0">${esc(t)}</span>`;
/* 2026-12-29 背單字 by 小分類 + cover chips: CSS from app.js (iPhone may keep an old index.html) */
document.head.insertAdjacentHTML("beforeend",`<style>#study .stcovs{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 16px}#study .stcovs button{padding:6px 14px;font-size:.88rem}.stsubs{display:grid;gap:6px;margin:-2px 0 4px 14px;padding-left:10px;border-left:2px solid var(--line)}.strng.sub{padding:9px 12px}.strng.sub b{font-size:.95rem}.strng[aria-expanded="true"]{border-color:var(--accent)}#study .stcovs,#media .cvbtns{display:flex;gap:0;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:3px}#study .stcovs .tchip,#media .cvbtns .tchip{flex:1;justify-content:center;text-align:center;border:0;border-radius:9px;padding:8px 4px;background:none;font-size:.9rem;color:var(--muted)}#study .stcovs .tchip[aria-pressed=true],#media .cvbtns .tchip[aria-pressed=true]{background:var(--accent);color:#fff;font-weight:700}</style>`);
function stRow(r,label){const s=stState(r),all=s.i<0,start=!s.dn;
  return `<button class="strng${label?" sub":""}" type="button" data-strng="${esc(r.key)}"><span class="n"><b>${r.key==="__recent"?"🔔 ":""}${esc(label||r.name)}</b>${!label&&r.ko?`<span class="ko">${esc(r.ko)}</span>`:""}
      <small>${r.words.length} 個字・${r.sub?esc(r.sub)+"・":""}${all?"背完 ✓":start?"還沒開始":"背到第 "+(s.i+1)+" 包／共 "+s.ps.length+" 包"}</small>${s.dn?`<span class="bar1"><i style="width:${Math.round(100*s.dn/r.words.length)}%"></i></span>`:""}</span>
      <span class="go">${all?"再背":start?"開始":"繼續"} ›</span></button>`}
function stDraw(){if(SECT!=="study")return;secBar();const r=STU.key&&stRange(STU.key);if(!r)STU.view=null;
  if(!STU.view){const rs=stRanges();
    stEl.innerHTML=`<p class="sthint">挑一個範圍，一次背一小包。中文先遮住，自己想意思再點開；每個字只帶你打 ★ 的片語。</p>
    <div class="stsize"><span>一包</span>${[5,8,10].map(n=>`<button class="tchip" type="button" data-stsize="${n}" aria-pressed="${STP.size===n}">${n}</button>`).join("")}<span>個字</span></div>
    <div class="stlist">${rs.filter(r=>!r.parent).map(r=>{const kids=rs.filter(k=>k.parent===r.key);
      if(!kids.length)return stRow(r);const op=STU.open===r.key;
      return `<button class="strng" type="button" data-stopen="${esc(r.key)}" aria-expanded="${op}"><span class="n"><b>${esc(r.name)}</b>${r.ko?`<span class="ko">${esc(r.ko)}</span>`:""}
      <small>${r.words.length} 個字・${kids.length} 個小分類</small></span><span class="go">${op?"收起 ▴":"選小分類 ▾"}</span></button>
      ${op?`<div class="stsubs">${kids.map(k=>stRow(k,k.short)).join("")}${stRow(r,"全部一起背")}</div>`:""}`}).join("")}</div>`;return}
  const s=stState(r);if(STU.i>=s.ps.length)STU.i=Math.max(0,s.ps.length-1);const pk=s.ps[STU.i]||[];
  const head=`<div class="sthead"><button class="crumbback" type="button" data-stback="1">${ICO.back}背單字</button><span class="crumb"><b>${esc(r.name)}</b>${r.ko?` <span class="tko">${esc(r.ko)}</span>`:""}</span></div>`;
  if(STU.view==="end"){const nx=s.ps.findIndex((p,i)=>i>STU.i&&!stPackDone(r,p)),nx2=nx<0?s.ps.findIndex(p=>!stPackDone(r,p)):nx;
    stEl.innerHTML=head+`<div class="stend"><div class="big">🎉</div><h2>第 ${STU.i+1} 包背完了</h2><p class="ko">${pk.map(w=>esc(w.word)).join(", ")}</p></div>
    <div class="stbtns"><button class="aigo" type="button" data-stquiz="1">考一下這 ${pk.length} 個字（單字卡）</button>
    <button class="stb" type="button" data-stagain="1">再看一次這包</button>
    ${nx2>=0?`<button class="stb" type="button" data-stpack="${nx2}">${nx2===STU.i+1?"下一包":"去第 "+(nx2+1)+" 包"}（第 ${nx2+1} 包）›</button>`:`<p class="sthint" style="text-align:center">「${esc(r.name)}」全部背完了 👏</p>`}
    <button class="stb mute" type="button" data-stback="1">今天先到這裡</button></div>`;return}
  const dn=stDoneIds(r.key);
  stEl.innerHTML=head+`<div class="stcovs" role="group" aria-label="遮住">${[["none","中韓對照"],["zh","只看韓文"],["ko","只看中文"]].map(([k,n])=>`<button class="tchip" type="button" data-stcover="${k}" aria-pressed="${STP.cover===k}">${n}</button>`).join("")}</div>
  <div class="sttools"><span class="lab">第幾包</span><div class="stpacks">${s.ps.map((p,i)=>`<button class="tchip" type="button" data-stpack="${i}" aria-pressed="${i===STU.i}">${i+1}${stPackDone(r,p)?" ✓":""}</button>`).join("")}</div></div>
  <p class="sthint">${STP.cover==="zh"?"點灰格看中文，":STP.cover==="ko"?"點灰格看韓文，":""}點單字看精簡卡</p>
  <div class="stpk cover-${STP.cover}">${pk.map(w=>{const tk=stTk(r,w),ps=stars(w,tk);
    return `<div class="stw${dn[w.id]?" done":""}" role="button" tabindex="0" data-stw="${esc(w.id)}"><div class="l"><span class="hw ko">${cv(w.word,"cko")}</span>${say(w.word,w.audio)}</div>
    <div class="r"><div class="z">${cv(stMeanZh(w,tk))}</div>${ps.map(p=>`<div class="sp"><span class="s">★</span><span class="ko">${cv(yoFull(p),"cko")}</span>${say(yoFull(p),pAud(p))}${cv(p.zh||"")}</div>`).join("")}</div></div>`}).join("")}</div>
  <button class="aigo stdone" type="button" data-stfin="1">這包背完了 ›</button>`;
  prefetch(stEl)}
stEl.addEventListener("click",e=>{const t=e.target,b=t.closest("button");
  const c=t.closest(".cv");if(c&&stCovered(c)){c.classList.toggle("shown");return}
  if(b&&b.dataset.stopen){STU.open=STU.open===b.dataset.stopen?null:b.dataset.stopen;stDraw();return}
  if(b&&b.dataset.stsize){STP.size=+b.dataset.stsize;lsSet("kr-study-v1",STP);stDraw();return}
  if(b&&b.dataset.strng){const r=stRange(b.dataset.strng);if(!r)return;let s=stState(r);
    if(s.i<0){STP.prog[r.key]={ids:{},t:Date.now()};stSync();s=stState(r)}
    STU={view:"pack",key:r.key,i:Math.max(0,s.i),open:r.parent||STU.open};stDraw();scrollTo(0,0);syncHist();return}
  if(b&&b.dataset.stback){STU.view=null;stDraw();scrollTo(0,0);syncHist();return}
  if(b&&b.dataset.stpack!=null){STU.view="pack";STU.i=+b.dataset.stpack;stDraw();scrollTo(0,0);syncHist();return}
  if(b&&b.dataset.stcover){STP.cover=b.dataset.stcover;lsSet("kr-study-v1",STP);stDraw();return}
  if(b&&b.dataset.stfin){const r=stRange(STU.key),pk=stState(r).ps[STU.i]||[];const p=STP.prog[r.key]||(STP.prog[r.key]={ids:{}});
    pk.forEach(w=>p.ids[w.id]=1);p.t=Date.now();stSync();STU.view="end";stDraw();scrollTo(0,0);syncHist();return}
  if(b&&b.dataset.stagain){STU.view="pack";stDraw();scrollTo(0,0);syncHist();return}
  if(b&&b.dataset.stquiz){stQuiz();return}
  if(b)return;
  const w=t.closest("[data-stw]");if(w)stCardOpen(w.dataset.stw)});
stEl.addEventListener("keydown",e=>{if(e.key!=="Enter"&&e.key!==" ")return;const c=e.target.closest(".cv");if(c&&stCovered(c)){e.preventDefault();c.classList.toggle("shown");return}
  const w=e.target.closest("[data-stw]");if(w&&e.target===w){e.preventDefault();stCardOpen(w.dataset.stw)}});
var stCovered=c=>(STP.cover==="zh"&&c.classList.contains("czh"))||(STP.cover==="ko"&&c.classList.contains("cko"));
function stPackNow(){const r=stRange(STU.key);if(!r)return null;const pk=stState(r).ps[STU.i]||[];return {r,pk}}
/* 考一下這包: the words and their ★ phrases as 單字卡 (韓→中) in 複習 */
function stQuiz(){const x=stPackNow();if(!x)return;const keys=new Set();x.pk.forEach(w=>{keys.add("w:"+w.id);starIds(w,stTk(x.r,w)).forEach(pid=>keys.add("p:"+w.id+":"+pid))});
  const items=rvItems({...rvo,sc:{},mode:"card"},["word","phrase"]).filter(it=>keys.has(it.k));if(!items.length){toast("這包沒有可以考的");return}
  setSect("rv");rvStart(shuf(items),"card");rvDraw()}

/* lean card: meaning, ★ phrases, one example; prev/next inside the pack; 看完整單字頁 opens the normal word page on top */
var STC=null;
function stCardOpen(id){STC=id;stc.hidden=false;document.body.classList.add("locked");stCardDraw();stc.querySelector(".stc-in").scrollTop=0;syncHist()}
var STCX=null;
function stCardClose(quiet){if(stc.hidden)return;stc.hidden=true;STC=null;STCX=null;if(sheet.hidden)document.body.classList.remove("locked");if(!quiet)syncHist()}
function stCardDraw(){const x=STCX?{pk:STCX.ids.map(id=>WORDS.find(v=>v.id===id)).filter(Boolean),r:null}:stPackNow();const w=x&&WORDS.find(w=>w.id===STC);if(!w){stCardClose();return}
  const tk=STCX?rcTk(w):stTk(x.r,w),i=x.pk.findIndex(v=>v.id===w.id),mine=tk?w.meanings.filter(m=>inT(m,tk)):[],ms=mine.length?mine:w.meanings;
  const exIds=new Set(ms.flatMap(m=>m.example_ids)),e1=(STCX&&STCX.ex[w.id])||w.examples.find(e=>e.ko&&exIds.has(e.id))||w.examples.find(e=>e.ko);
  const ps=stars(w,tk),rest=w.phrases.length-ps.length,rl=w.synonyms.length+w.antonyms.length;
  stc.querySelector(".stc-in").innerHTML=`<div class="stc-h"><span class="pg">${STCX?esc(STCX.label):`第 ${STU.i+1} 包`}・${i+1}／${x.pk.length}</span>
    <button class="round" type="button" data-stcp="-1" aria-label="上一個字"${i<=0?" disabled":""}>${ICO.prev}</button><button class="round" type="button" data-stcp="1" aria-label="下一個字"${i>=x.pk.length-1?" disabled":""}>${ICO.next}</button><button class="round" type="button" data-stcx="1" aria-label="關閉">${ICO.x}</button></div>
  <div class="stcard"><div class="dhead"><span class="big"${sa(w.word,w.audio)}>${esc(w.word)}</span>${w.pronunciation?`<span class="pr">${esc(w.pronunciation)}</span>`:""}${say(w.word,w.audio)}${w.pos.length?`<span class="tg" style="margin-left:auto">${esc(w.pos.join("・"))}</span>`:""}</div>
  <h3>意思</h3><ol class="mean">${ms.map(m=>`<li>${esc(m.zh)}</li>`).join("")}</ol>
  <h3>★ 要背的片語</h3>${ps.length?ps.map(p=>`<div class="stph"><span class="t">${phx(p)}<span class="az">${esc(p.zh||"")}</span></span>${say(yoFull(p),pAud(p))}</div>`).join(""):`<p class="note">${w.phrases.length?"沒有打 ★ 的片語（在完整單字頁的片語分頁點 ☆ 就會出現在這裡）":"這個字還沒有片語"}</p>`}
  ${e1?`<h3>${STCX&&STCX.ex[w.id]===e1?"這篇的句子":"例句"}</h3>${ex(e1)}`:""}
  <button class="stfull" type="button" data-stfull="1"><span>看完整單字頁 ›</span><small>${[w.examples.length>1?"例句 "+w.examples.length:"",w.phrases.length?"片語 "+w.phrases.length:"",rl?"近反義 "+rl:""].filter(Boolean).join("・")}</small></button></div>`;
  prefetch(stc)}
stc.addEventListener("click",e=>{const b=e.target.closest("button");if(e.target===stc){stCardClose();return}if(!b)return;
  if(b.dataset.stcx){stCardClose();return}
  if(b.dataset.stcp){const x=STCX?{pk:STCX.ids.map(id=>WORDS.find(v=>v.id===id)).filter(Boolean)}:stPackNow();const i=x.pk.findIndex(v=>v.id===STC)+ +b.dataset.stcp;if(x.pk[i]){STC=x.pk[i].id;stCardDraw();stc.querySelector(".stc-in").scrollTop=0}return}
  if(b.dataset.stfull){if(STCX){const ids=STCX.ids,id=STC;st.visible=ids.map(i=>WORDS.find(v=>v.id===i)).filter(Boolean).map(v=>[rcTk(v),v.id]);stCardClose(true);const w=WORDS.find(v=>v.id===id);openWord(rcTk(w),id);return}const x=stPackNow();st.visible=x.pk.map(w=>[stTk(x.r,w),w.id]);const w=WORDS.find(v=>v.id===STC);openWord(stTk(x.r,w),STC)}});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!stc.hidden&&sheet.hidden&&ed.hidden)stCardClose()});

/* ---------- 閱讀・聽力 ---------- */
var MD={cur:null,f:"all"};
var ytId=u=>{const m=String(u||"").match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);return m?m[1]:null};
var mdAuto=u=>{u=String(u||"");if(!u)return null;
  if(ytId(u)||/(^|[\/.])(youtube\.com|youtu\.be|tiktok\.com|vimeo\.com|tv\.naver\.com|tv\.kakao\.com)/i.test(u))return "video";
  if(/podcast|spotify|soundcloud|podbbang|audioclip|podty/i.test(u))return "podcast";
  if(/(^|[\/.])(instagram\.com|threads\.net|threads\.com|twitter\.com|x\.com|facebook\.com|fb\.com|m\.facebook\.com|dcard\.tw|plurk\.com|weibo\.com|xiaohongshu\.com|xhslink\.com)/i.test(u))return "post";
  return "article"};
var mdKind=x=>x.kind||mdAuto(x.url)||"article";
var mdRead=v=>{const k=mdKind(v);return k==="article"||k==="post"};
var MDK={video:["影片","🎬"],podcast:["Podcast","🎧"],article:["文章","📄"],post:["貼文","💬"]};
/* pull a link out of whatever was pasted ("看這個 https://…", "youtu.be/…") */
var mdUrl=t=>{t=String(t||"").trim();let m=t.match(/https?:\/\/[^\s<>"]+/i);if(m)return m[0];m=t.match(/(?:^|\s)((?:[\w-]+\.)+[a-z]{2,}\/[^\s<>"]*)/i);return m?"https://"+m[1]:t};
var mdSorted=()=>MEDIA.slice().sort((a,b)=>(b.added||"")<(a.added||"")?-1:(b.added||"")>(a.added||"")?1:0);
var mdDate=a=>a?+a.slice(5,7)+"/"+ +a.slice(8,10):"";
var safeUrl=u=>/^https?:\/\//i.test(u||"")?u:"";
function mdThumb(x){const k=mdKind(x),y=ytId(x.url);return `<span class="mdth ${k}${y?" has":""}">${y?`<img src="https://i.ytimg.com/vi/${y}/mqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`:""}<span class="i" aria-hidden="true">${MDK[k][1]}</span></span>`}
function mdCard(x){const k=mdKind(x),n=(x.words||[]).length,ln=mdRows(x).length;
  return `<button class="mdc" type="button" data-md="${esc(x.id)}">${mdThumb(x)}<span class="tx"><span class="tt"><span class="kind ${k}">${MDK[k][0]}</span>${esc(x.title||"（還沒有標題）")}</span>${x.ko?`<span class="ko sub">${esc(x.ko)}</span>`:""}
  <small>${[mdDate(x.added),x.todo?"待整理":ln?x.list.n+" "+ln:n?"單字 "+n:""].filter(Boolean).join("・")}</small></span></button>`}
function mdRef(r){const w=WORDS.find(v=>v.id===r.w);let e=null;
  if(w&&r.ex)e=[...w.examples,...w.phrases.flatMap(p=>p.examples)].find(x=>x.id===r.ex)||null;
  if(!e&&r.ko)e={ko:r.ko,zh:r.zh||"",hl:r.hl||[],audio:r.audio||null};
  const p=w&&r.ph?w.phrases.find(x=>x.id===r.ph):null;
  return `<div class="mdw"${w?` role="button" tabindex="0" data-mdw="${esc(w.id)}"`:""}><div class="h">${w?`<span class="hw ko">${esc(p?yoFull(p):w.word)}</span>${p?say(yoFull(p),pAud(p)):say(w.word,w.audio)}<span class="z">${esc(p?p.zh:w.meanings.map(m=>m.zh).filter(Boolean).join("；"))}</span>`:`<span class="hw ko">${esc(r.word||"")}</span><span class="z">${esc(r.wzh||"")}</span>`}</div>${e?ex(e):""}</div>`}
(()=>{const st=document.createElement("style");st.id="cdcss";st.textContent="\n/* 情境小卡 2026-12-28 */\n.mdtbar{display:flex;gap:8px;align-items:center;margin:10px 0 4px}\n.mdtbar .seg{flex:1}\n.cdg{font-size:.8rem;font-weight:700;color:var(--muted);margin:12px 2px 4px}\n.cdls>.cdl:first-child{margin-top:8px}\n.cdl{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:0 10px 0 12px}\n.cdr{border-top:1px solid var(--line);margin:0 -10px 0 -12px;padding:0 10px 0 12px}\n.cdr:first-child{border-top:0}\n.cdr:first-child{border-radius:11px 11px 0 0}.cdr:last-child{border-radius:0 0 11px 11px}.cdr:only-child{border-radius:11px}\n.cdr.playing{background:var(--accent-soft)}\n.cdr .row{display:flex;gap:8px;align-items:center;padding:7px 0}\n.cdr .t{flex:1;min-width:0;display:flex;flex-wrap:wrap;align-items:baseline;column-gap:10px;row-gap:0}\n.cdr .k{font-family:var(--ko);font-size:1.02rem;font-weight:700;color:var(--head)}\n.cdr .z{color:var(--muted);font-size:.88rem}\n.cdr .more{flex:0 0 auto;font-size:.72rem;color:#7a5a2e;background:#fbf1e1;border:1px solid #efdcbf;border-radius:999px;padding:0 7px;line-height:1.6;font-weight:400}\n.cdr.open .more{background:#efdcbf}\n.cdr .say{width:26px;height:26px}\n.cdr .nt{display:none;margin:-2px 0 8px;padding-left:9px;border-left:2px solid #efdcbf;font-size:.82rem;line-height:1.55;color:var(--muted);word-break:keep-all;overflow-wrap:anywhere}\n.cdr.open .nt{display:block}\n.cdr .nt .ko{font-family:var(--ko)}\n.cdr .nt .wchip{display:inline-block;font-size:.78rem;padding:0 6px;margin:1px 5px 1px 0;line-height:1.5}\n.cdr .nt .wchip b{margin-right:4px}\n.cdls.cover-zh .cv.czh:not(.shown),.cdls.cover-ko .cv.cko:not(.shown){background:var(--line);color:transparent;border-radius:6px;padding:0 4px;cursor:pointer;user-select:none;-webkit-user-select:none;display:inline-block;min-width:4em}\n.cdls.cover-zh .cdr .more,.cdls.cover-ko .cdr .more,.cdls.cover-zh .cdr .nt,.cdls.cover-ko .cdr .nt{display:none}\n:root[data-theme=\"dark\"] .cdr .more{background:#2e2a1f;border-color:#4a4230;color:#e8c48a}:root[data-theme=\"dark\"] .cdr.open .more{background:#4a4230}:root[data-theme=\"dark\"] .cdr .nt{border-left-color:#4a4230}\n@media (prefers-color-scheme: dark){:root:not([data-theme=\"light\"]) .cdr .more{background:#2e2a1f;border-color:#4a4230;color:#e8c48a}:root:not([data-theme=\"light\"]) .cdr.open .more{background:#4a4230}:root:not([data-theme=\"light\"]) .cdr .nt{border-left-color:#4a4230}}\n.cvbtns{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0 6px}\n.mdfold{margin:16px 0;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 14px}.mdfold summary{font-weight:700;color:var(--accent);cursor:pointer}.mdfold .mdnote{border:0;padding:8px 0 0;background:none;box-shadow:none}.cdr .nt .wchip[data-mdw]{cursor:pointer}\n";document.head.appendChild(st)})();
/* 情境小卡 (2026-12-28): x.list={n:"句子"|"單字",groups:[{h,rows:[{ko,zh,gl?:[[ko,zh]],note?,audio}]}]}; one line per row, 說明 collapsed */
var MDCV=lsGet("kr-mdcover","none");if(!["zh","ko","none"].includes(MDCV))MDCV="none";
var mdRows=x=>x&&x.list&&Array.isArray(x.list.groups)?x.list.groups.flatMap(g=>g.rows||[]):[];
function mdKoSpan(v){return esc(v).replace(/[가-힣][가-힣0-9 .?!,~/-]*[가-힣.?!]|[가-힣]/g,m=>`<span class="ko">${m}</span>`)}
function mdList(x){let i=0;return `<div class="cvbtns" role="group" aria-label="顯示">${[["none","中韓對照"],["zh","只看韓文"],["ko","只看中文"]].map(([k,n])=>`<button class="tchip" type="button" data-mdcv="${k}" aria-pressed="${MDCV===k}">${n}</button>`).join("")}</div>
  <div class="cdls cover-${MDCV}">${x.list.groups.map(g=>`${g.h?`<div class="cdg">${esc(g.h)}</div>`:""}<div class="cdl">${(g.rows||[]).map(r=>{const has=(r.gl&&r.gl.length)||r.note;i++;
    return `<div class="cdr" data-k="r${i}"><div class="row"><div class="t"><span class="k cv cko"${sa(r.ko,r.audio)}>${esc(r.ko)}</span><span class="z"><span class="cv czh">${esc(r.zh)}</span></span></div>${has?`<button class="more" type="button" data-mdmore="1" aria-expanded="false">說明</button>`:""}${say(r.ko,r.audio)}</div>${has?`<div class="nt">${(r.gl||[]).map(([a,b,id])=>`<span class="wchip"${id&&WORDS.some(v=>v.id===id)?` role="button" tabindex="0" data-mdw="${esc(id)}"`:""}><b>${esc(a)}</b>${esc(b)}</span>`).join("")}${r.note?mdKoSpan(r.note):""}</div>`:""}</div>`}).join("")}</div>`).join("")}</div>`}
/* 筆記: "## 標題", "・條列", indented / "→" lines = gray sub-line of the bullet above; Korean shown in Korean font */
function mdNote(t){const ko=v=>esc(v).replace(/[가-힣][가-힣0-9 .?!,~]*[가-힣.?!]|[가-힣]/g,m=>`<span class="ko">${m}</span>`);
  let h="",li=null;const end=()=>{if(li!==null){h+=`<ul>${li}</ul>`;li=null}};let item="";const push=()=>{if(item){li=(li||"")+`<li>${item}</li>`;item=""}};
  for(const raw of String(t||"").split("\n")){const l=raw.replace(/\s+$/,"");
    if(/^#{1,3}\s*/.test(l)){push();end();h+=`<h4>${ko(l.replace(/^#{1,3}\s*/,""))}</h4>`;continue}
    if(/^\s*[・•\-]\s*/.test(l)&&!/^\s{2,}/.test(l)){push();if(li===null)li="";item=`<div>${ko(l.replace(/^\s*[・•\-]\s*/,""))}</div>`;continue}
    if(item&&(/^\s{2,}\S/.test(l)||/^\s*→/.test(l))){item+=`<div class="sub">${ko(l.trim())}</div>`;continue}
    push();end();if(l.trim())h+=`<p>${ko(l)}</p>`}
  push();end();return h}
function mdJumpTop(){const j=mdEl.querySelector(".mdjump");if(!j)return;j.style.top=(document.querySelector(".bar")?.offsetHeight||0)+"px";
  const bt=j.getBoundingClientRect().bottom+8;let cur=null;for(const k of ["note","words"]){const h=document.getElementById("mdj-"+k);if(h&&h.getBoundingClientRect().top<=bt+2)cur=k}
  j.querySelectorAll("[data-mdj]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.mdj===cur))}
addEventListener("scroll",()=>{if(SECT==="media"&&MD.cur)mdJumpTop()},{passive:true});addEventListener("resize",()=>{if(SECT==="media"&&MD.cur)mdJumpTop()});
function mdDraw(){if(SECT!=="media")return;if(AP.on&&AP.sel!=="#out .w")apStop();secBar();const x=MD.cur&&MEDIA.find(v=>v.id===MD.cur);if(!x)MD.cur=null;else rcSeenK("m:"+x.id);
  if(!x){const L=mdSorted().filter(v=>MD.f==="all"||(MD.f==="read"?mdRead(v):!mdRead(v)));
    const c=f=>MEDIA.filter(v=>f==="all"||(f==="read"?mdRead(v):!mdRead(v))).length;
    mdEl.innerHTML=`<div class="mdtools">${[["all","全部"],["read","閱讀"],["listen","聽力"]].map(([k,n])=>`<button class="tchip" type="button" data-mdf="${k}" aria-pressed="${MD.f===k}">${n}<small>${c(k)}</small></button>`).join("")}<button class="tbtn" type="button" data-mdadd="1" style="margin-left:auto">＋ 新增</button></div>
    <div class="mdlist">${L.length?L.map(mdCard).join(""):`<p class="mdempty">${MEDIA.length?"這一類還沒有":"還沒有內容。看到想學的文章、影片或 Podcast，按「＋ 新增」貼上連結（或直接丟給 Claude），Claude 會補好標題、筆記和單字。"}</p>`}</div>`;return}
  const k=mdKind(x),y=ytId(x.url),u=safeUrl(x.url);
  mdEl.innerHTML=`<div class="sthead"><button class="crumbback" type="button" data-mdback="1">${ICO.back}情境</button><span class="kind ${k}">${MDK[k][0]}</span>${mdRows(x).length?`<button class="tbtn" type="button" data-mdap="1" aria-pressed="false" style="margin-left:auto">${apIcoPlay}連續播放</button>`:""}<button class="tbtn" type="button" data-mdedit="1" style="margin-left:${mdRows(x).length?"6px":"auto"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>編輯</button></div>
  <h2 class="mdtt">${esc(x.title||"（還沒有標題）")}</h2>${x.ko?`<p class="ko mdko">${esc(x.ko)}</p>`:""}
  ${y?`<div class="mdvid"><iframe src="https://www.youtube-nocookie.com/embed/${y}?playsinline=1&rel=0" title="${esc(x.title||"影片")}" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`:""}
  <div class="mdlinks">${u?`<a class="nlink" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${x.src?esc(x.src):y?"在 YouTube 打開":k==="podcast"?"打開 Podcast":"打開原文"} ›</a>`:""}<span>${[x.added?mdDate(x.added)+" 加入":"",mdRows(x).length?x.list.n+" "+mdRows(x).length:""].filter(Boolean).join("・")}</span></div>
  ${x.todo?`<p class="mdtodo">待整理：跟 Claude 說「整理情境」，就會補好${mdRows(x).length?"說明和語音":"標題、筆記和單字"}。${x.memo?`<span class="mdmemo"><b>你記下的：</b>${x.memo.split(/\n+/).map(l=>l.trim()).filter(Boolean).map(l=>`<span class="ko">${esc(l)}</span>`).join("")}</span>`:""}</p>`:""}
  ${mdRows(x).length?mdList(x):""}
  ${mdRows(x).length?"":`<nav class="mdjump" aria-label="跳到">${[["note","筆記",x.note?1:0,""],["words","單字・片語",(x.words||[]).length,(x.words||[]).length],["gram","文法",0,"準備中"]].map(([k,n,ok,c])=>`<button class="tchip" type="button" data-mdj="${k}"${ok?"":" disabled"}>${n}${c!==""?`<small>${c}</small>`:""}</button>`).join("")}</nav>`}
  ${x.note&&!mdRows(x).length?`<h3 id="mdj-note">筆記</h3><div class="mdnote">${mdNote(x.note)}</div>`:""}
  ${x.note&&mdRows(x).length?`<details class="mdfold"><summary>筆記・文法</summary><div class="mdnote">${mdNote(x.note)}</div></details>`:""}
  ${(x.words||[]).length&&!mdRows(x).length?`<h3 id="mdj-words">單字・片語</h3><div class="mdws">${x.words.map(mdRef).join("")}</div>`:""}
  <button class="stb mute mddel" type="button" data-mddel="1">刪除這篇</button>`;
  prefetch(mdEl);setTimeout(mdJumpTop,0)}
mdEl.addEventListener("click",async e=>{const b=e.target.closest("button");
  {const cv=e.target.closest(".cdls .cv");const box=e.target.closest(".cdls");if(cv&&box&&((box.classList.contains("cover-zh")&&cv.classList.contains("czh"))||(box.classList.contains("cover-ko")&&cv.classList.contains("cko")))&&!cv.classList.contains("shown")){e.stopPropagation();cv.classList.add("shown");return}}
  if(b&&b.dataset.mdcv){MDCV=b.dataset.mdcv;lsSet("kr-mdcover",MDCV);const box=mdEl.querySelector(".cdls");if(box){box.className="cdls cover-"+MDCV;box.querySelectorAll(".cv.shown").forEach(c=>c.classList.remove("shown"))}
    mdEl.querySelectorAll("[data-mdcv]").forEach(z=>z.setAttribute("aria-pressed",z.dataset.mdcv===MDCV));return}
  if(b&&b.dataset.mdap){if(AP.on&&AP.sel!=="#out .w")apStop();else{if(AP.on)apStop();apStart("#media .cdr")}return}
  if(b&&b.dataset.mdmore){const r=b.closest(".cdr");const o=r.classList.toggle("open");b.setAttribute("aria-expanded",o);return}
  if(b&&b.dataset.mdf){MD.f=b.dataset.mdf;mdDraw();return}
  if(b&&b.dataset.mdj){const t=document.getElementById("mdj-"+b.dataset.mdj),j=mdEl.querySelector(".mdjump");if(!t)return;
    const off=(document.querySelector(".bar")?.offsetHeight||0)+(j?j.offsetHeight:0)+6;scrollTo({top:t.getBoundingClientRect().top+scrollY-off,behavior:"smooth"});return}
  if(b&&b.dataset.mdadd){mdAddOpen();return}
  if(b&&b.dataset.mdedit){const x=MEDIA.find(v=>v.id===MD.cur);if(x)mdAddOpen(x);return}
  if(b&&b.dataset.mdback){MD.cur=null;mdDraw();scrollTo(0,0);syncHist();return}
  if(b&&b.dataset.md){MD.cur=b.dataset.md;mdDraw();scrollTo(0,0);syncHist();return}
  if(b&&b.dataset.mddel){const x=MEDIA.find(v=>v.id===MD.cur);if(!x)return;if(!(await ask(`刪除「${x.title||"這篇"}」？單字本裡的字不會被刪。`,"刪除")))return;
    MEDIA=MEDIA.filter(v=>v.id!==x.id);saveMedia();MD.cur=null;mdDraw();syncHist();toast("已刪除");return}
  if(b)return;const w=e.target.closest("[data-mdw]");if(w&&w.closest(".cdr")){const x=MEDIA.find(v=>v.id===MD.cur);const ids=[],exm={};
    mdRows(x).forEach(r=>(r.gl||[]).forEach(g=>{const id=g[2];if(!id||!WORDS.some(v=>v.id===id))return;if(!ids.includes(id))ids.push(id);if(!exm[id])exm[id]={ko:r.ko,zh:r.zh,audio:r.audio,hl:[]}}));
    STCX={ids,label:x.title||"情境",ex:exm};stCardOpen(w.dataset.mdw);return}
  if(w){const x=MEDIA.find(v=>v.id===MD.cur);
    st.visible=(mdRows(x).length?mdRows(x).flatMap(r=>(r.gl||[]).map(g=>({w:g[2]}))):(x.words||[])).map(r=>WORDS.find(v=>v.id===r.w)).filter(Boolean).map(v=>[rcTk(v),v.id]).filter((v,i,a)=>a.findIndex(z=>z[1]===v[1])===i);
    const v=WORDS.find(z=>z.id===w.dataset.mdw);openWord(rcTk(v),v.id)}});
mdEl.addEventListener("keydown",e=>{const w=e.target.closest("[data-mdw]");if(w&&e.target===w&&(e.key==="Enter"||e.key===" ")){e.preventDefault();w.click()}});
var mdadd=document.getElementById("mdadd");
var MDK0=null,MDE=null,MDWS=[];
var $md=id=>document.getElementById(id);
function mdKindChips(){const u=mdUrl($md("mdurl").value),k=MDK0||(u?mdAuto(u):null);
  $md("mdkinds").innerHTML=["video","podcast","article","post"].map(x=>`<button class="tchip" type="button" data-mdk="${x}" aria-pressed="${k===x}">${MDK[x][1]} ${MDK[x][0]}</button>`).join("")}
function mdGrow(){["mdmemo","mdnote","mdlines"].forEach(id=>{const t=$md(id);if(!t||t.offsetParent===null)return;t.style.height="auto";t.style.height=Math.max(t.scrollHeight+2,id==="mdnote"?72:96)+"px"})}
function mdWList(){const el=$md("mdwl");el.innerHTML=MDWS.length?MDWS.map((r,i)=>{const w=WORDS.find(v=>v.id===r.w);const p=w&&r.ph?w.phrases.find(z=>z.id===r.ph):null;
  return `<span class="mdwe"><span class="ko">${esc(p?yoFull(p):w?w.word:r.word||"")}</span><button type="button" data-mdwx="${i}" aria-label="移除">✕</button></span>`}).join(""):`<span class="mdl0">沒有</span>`}
function mdLinesText(x){return x&&x.list?x.list.groups.map(g=>(g.h?"# "+g.h+"\n":"")+(g.rows||[]).map(r=>r.ko+(r.zh?" "+r.zh:"")).join("\n")).join("\n"):""}
/* "일 인분 주세요 我要一人份" or "🎁 선물: 禮物" -> {ko,zh}; "# 點餐" starts a group; rows whose Korean is unchanged keep their 說明 and audio */
function mdParseLines(t,old){const prev={};mdRows(old).forEach(r=>prev[r.ko]=r);const groups=[];let g=null;
  for(const raw of String(t||"").split("\n")){const l=raw.trim();if(!l)continue;
    if(/^#/.test(l)){g={h:l.replace(/^#+\s*/,""),rows:[]};groups.push(g);continue}
    const m=l.match(/^(.*?)\s*[:：\-–]?\s*([\u3400-\u9fff「『（(].*)$/);const ko=(m?m[1]:l).replace(/^[^가-힣A-Za-z0-9]+/,"").replace(/\s*[:：\-–]\s*$/,"").trim(),zh=m?m[2].trim():"";
    if(!ko)continue;if(!g){g={h:"",rows:[]};groups.push(g)}
    const o=prev[ko];g.rows.push(o&&(o.zh===zh||!zh)?o:{...(o||{}),ko,zh,audio:o?o.audio:null})}
  const gs=groups.filter(z=>z.rows.length);return gs.length?{n:(old&&old.list&&old.list.n)||"句子",groups:gs}:null}
function mdAddOpen(x){MDE=x?x.id:null;mdadd.classList.toggle("editing",!!x);
  $md("mdaddttl").textContent=x?"編輯":"新增";
  $md("mdurl").value=x?x.url||"":"";$md("mdtitle").value=x?x.title||"":"";$md("mdko").value=x?x.ko||"":"";$md("mdnote").value=x?x.note||"":"";$md("mdmemo").value=x?x.memo||"":"";$md("mdlines").value=x?mdLinesText(x):"";
  MDK0=x?x.kind||null:null;MDWS=x?(x.words||[]).slice():[];mdWList();mdKindChips();mdadd.hidden=false;mdGrow();if(!x)setTimeout(()=>$md("mdurl").focus(),50)}
["input","change","keyup","blur"].forEach(t=>$md("mdurl").addEventListener(t,()=>{if(!MDK0)mdKindChips()}));
$md("mdurl").addEventListener("paste",()=>setTimeout(()=>{const el=$md("mdurl"),u=mdUrl(el.value);if(u!==el.value)el.value=u;if(!MDK0)mdKindChips()},0));
$md("mdmemo").addEventListener("input",mdGrow);$md("mdlines").addEventListener("input",mdGrow);$md("mdnote").addEventListener("input",mdGrow);
$md("mdkinds").addEventListener("click",e=>{const b=e.target.closest("[data-mdk]");if(!b)return;MDK0=b.dataset.mdk;mdKindChips()});
$md("mdwl").addEventListener("click",e=>{const b=e.target.closest("[data-mdwx]");if(!b)return;MDWS.splice(+b.dataset.mdwx,1);mdWList()});
$md("mdaddx").onclick=()=>mdadd.hidden=true;
mdadd.addEventListener("click",e=>{if(e.target===mdadd)mdadd.hidden=true});
$md("mdform").addEventListener("submit",e=>{e.preventDefault();const u=mdUrl($md("mdurl").value),memo=$md("mdmemo").value.trim();
  const lt=$md("mdlines").value.trim();if(!lt&&!/^https?:\/\/\S+$/i.test(u)){toast(u?"請貼上完整的連結":"貼上連結或句子");return}
  if(u&&!/^https?:\/\/\S+$/i.test(u)){toast("請貼上完整的連結");return}
  let host="";try{host=new URL(u).hostname.replace(/^www\./,"")}catch(x){}
  if(MDE){const x=MEDIA.find(v=>v.id===MDE);if(!x){mdadd.hidden=true;return}
    const ti=$md("mdtitle").value.trim(),ko=$md("mdko").value.trim(),no=$md("mdnote").value.trim();
    const li=mdParseLines(lt,x),lt0=mdLinesText(x).trim();Object.assign(x,{url:u,kind:MDK0||(u&&mdAuto(u))||x.kind||"post",title:ti||x.title||(host?"待整理（"+host+"）":"待整理"),words:MDWS.slice()});
    if(lt!==lt0){li?x.list=li:delete x.list;if(li&&li.groups.some(g=>g.rows.some(r=>!r.audio)))x.todo=true}
    ko?x.ko=ko:delete x.ko;no?x.note=no:delete x.note;memo?x.memo=memo:delete x.memo;
    saveMedia();mdadd.hidden=true;mdDraw();toast("改好了");return}
  const ti0=$md("mdtitle").value.trim(),li0=mdParseLines(lt,null);
  const x={id:"m"+Date.now().toString(36),url:u,added:ymd(new Date()),title:ti0||(host?"待整理（"+host+"）":"待整理"),todo:true,words:[],...(memo?{memo}:{}),...(li0?{list:li0}:{})};x.kind=MDK0||(u&&mdAuto(u))||(li0?"post":"article");
  MEDIA=[x,...MEDIA];saveMedia();mdadd.hidden=true;MD.cur=null;MD.f="all";if(SECT!=="media")setSect("media");else mdDraw();
  toast(S.token?"存好了，跟 Claude 說「整理情境」就會補好":"存在這台裝置了（設定編輯權限才會同步）")});

/* 單字頁「出自」: the articles / videos a word came from */
function srcBox(w){const xs=MEDIA.filter(x=>(x.words||[]).some(r=>r.w===w.id));if(!xs.length)return "";
  return `<div class="srcbox"><div class="lab">出自</div>${xs.map(x=>{const r=x.words.find(r=>r.w===w.id);let e=null;if(r.ex)e=[...w.examples,...w.phrases.flatMap(p=>p.examples)].find(v=>v.id===r.ex);if(!e&&r.ko)e={ko:r.ko,zh:r.zh||"",hl:r.hl||[]};
    return `<button class="srcl" type="button" data-srcmd="${esc(x.id)}"><span class="kind ${mdKind(x)}">${MDK[mdKind(x)][0]}</span><b>${esc(x.title||"")}</b> ›</button>${e&&!r.ex?`<div class="srcs"><span class="ko">${mark(e.ko,e.hl)}</span><small>${esc(e.zh)}</small></div>`:""}`}).join("")}</div>`}
document.getElementById("sbody").addEventListener("click",e=>{
  const s=e.target.closest("[data-srcmd]");if(s){e.stopPropagation();const id=s.dataset.srcmd;setSect("media");MD.cur=id;mdDraw();scrollTo(0,0);syncHist();return}
  const b=e.target.closest("[data-star]");if(b&&st.cur){e.stopPropagation();toggleStar(st.cur[1],b.dataset.star,st.cur[0]);renderSheet()}},true);

/* 「・」: iPhone fonts draw it narrow (單字·片語), so every shown ・ gets a fixed 1em box (.nd). Text stays the same. */
var ndSkip="textarea,input,script,style,option,select,.nd";
function ndFix(root){if(!root||root.nodeType!==1&&root.nodeType!==11)return;const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:n=>/[・·]/.test(n.nodeValue)&&n.parentElement&&!n.parentElement.closest(ndSkip)?1:3});
  const L=[];while(w.nextNode())L.push(w.currentNode);
  for(const t of L){const f=document.createDocumentFragment();const P=t.nodeValue.split(/([・·])/);let box=null;
    /* a short word and the dot after it stay on one line (料理方式・ never splits into 料／理方式); long text wraps as usual */
    P.forEach(x=>{if(x==="・"||x==="·"){const e=document.createElement("span");e.className="nd";e.textContent=x;(box||f).appendChild(e);box=null;return}
      if(!x)return;const m=x.match(/^(.*?)(\S{1,12})$/s),lead=m?m[1]:x,word=m?m[2]:"";
      if(lead)f.appendChild(document.createTextNode(lead));
      if(word){box=document.createElement("span");box.className="nw";box.textContent=word;f.appendChild(box)}});t.replaceWith(f)}}
new MutationObserver(ms=>{for(const m of ms){if(m.type==="characterData"){const p=m.target.parentElement;if(p&&/[・·]/.test(m.target.nodeValue))ndFix(p);continue}for(const n of m.addedNodes){if(n.nodeType===3){if(n.parentElement&&/[・·]/.test(n.nodeValue))ndFix(n.parentElement)}else ndFix(n)}}}).observe(document.body,{childList:true,subtree:true,characterData:true});
ndFix(document.body);

function stBanner(){if(typeof STP=="undefined"||!STP)return "";const c=stContinue();return `<button class="stgo sm" type="button" data-stcont="1"><span class="ic" aria-hidden="true">🧠</span><span class="tx"><b>${c?"繼續背單字":"背單字"}</b><small>${c?esc(c.r.name)+"：第 "+(c.i+1)+" 包／共 "+c.n+" 包":"一次一小包，中文先遮住"}</small></span>${ICO.next}</button>`}
document.getElementById("out").addEventListener("click",e=>{if(!e.target.closest("[data-stcont]"))return;e.stopPropagation();const c=stContinue();setSect("study");if(c){STU={view:"pack",key:c.r.key,i:c.i};stDraw();syncHist()}},true);
setSect("home");
/* 返回 by swiping right.
   Safari tab: Safari's own edge swipe does it. Every level (theme, search, word, jump from 其他意思) gets its own history entry,
   so Safari's preview shows the right page and one swipe = one step. No swipe of our own there (two gestures = two steps).
   Home-screen app (iOS standalone): no history entries at all (else iOS adds its own swipe on top), our own swipe below. */
const HSTD=navigator.standalone===true;
var HGO=0,HQ=0;
function modalOpen(){return document.body.classList.contains("prview")||[...document.querySelectorAll('[aria-modal="true"]')].some(m=>m.id!=="sheet"&&!m.hidden)||(typeof menu!=="undefined"&&!menu.hidden)}
function navLevel(){const sh=sheet.hidden?0:1;{const b=BJ.length&&bjTop();if(b)return b.lvl+1+sh}
  if(SECT==="home")return sh;if(SECT==="rv")return 1+sh;
  if(SECT==="study")return 1+(STU.view?1:0)+(stc.hidden?0:1)+sh;
  if(SECT==="media")return 1+(MD.cur?1:0)+sh;
  if(SECT==="dm")return 1+(DM.cur?1:0)+sh;
  return 1+(st.theme||st.recent?1:0)+(RET?2:0)+RCST.length+(st.q.trim()?1:0)+sh}
function canBack(){return navLevel()>0}
/* theme-list scroll position, restored when leaving a theme (2026-12-29) */
let THY=0;try{history.scrollRestoration="manual"}catch(e){}
function navBack(){if(modalOpen())return false;
  if(!sheet.hidden){closeSheet();return true}
  if(BJ.length&&bjTop()&&(SECT!=="study"||stc.hidden)){bjBack();return true}
  if(SECT==="study"){if(!stc.hidden){stCardClose(true);return true}if(STU.view){STU.view=null;stDraw();scrollTo(0,0);return true}setSect("home");return true}
  if(SECT==="media"){if(MD.cur){MD.cur=null;mdDraw();scrollTo(0,0);return true}setSect("home");return true}
  if(SECT==="dm"){if(DM.cur){DM.cur=null;dmDraw();scrollTo(0,DM.calY||0);return true}setSect("home");return true}
  if(SECT==="rv"){setSect("home");return true}
  if(SECT==="home")return false;
  if(st.q.trim()){st.q="";document.getElementById("q").value="";draw();scrollTo(0,0);return true}
  if(RET&&(st.theme||st.recent)){goBack();return true}
  if(RCST.length){rcBack();return true}
  if(st.recent){RET=null;st.recent=false;draw();scrollTo(0,0);return true}
  if(st.theme){RET=null;st.theme=null;st.sub=null;st.pos=null;st.kf=null;st.org=false;draw();scrollTo(0,THY);return true}
  setSect("home");return true}
const hD=()=>(history.state&&history.state.d)||0;
function syncNow(){if(HSTD||HGO)return;try{const L=navLevel();let d=hD();
  if(L>d){while(d<L)history.pushState({d:++d},"")}else if(L<d){HGO=1;history.go(L-d)}}catch(e){}}
function syncHist(){if(HQ)return;HQ=1;queueMicrotask(()=>{HQ=0;syncNow()})}
addEventListener("popstate",()=>{if(HGO){HGO=0;syncHist();return}if(HSTD)return;
  const d=hD();for(let i=0;i<6&&navLevel()>d;i++){if(!navBack())break}syncHist()});
syncHist();
(()=>{if(!HSTD)return;let t=null;const out=document.getElementById("out");
  const zone=()=>Math.min(120,innerWidth*.3);
  const hScroll=el=>{for(;el&&el!==document.body;el=el.parentElement){if(el.scrollWidth>el.clientWidth+2&&/auto|scroll/.test(getComputedStyle(el).overflowX))return true}return false};
  const move=(x,anim)=>{const el=t.el;el.style.transition=anim?"transform .2s ease-out,opacity .2s":"none";el.style.transform=x?`translateX(${x}px)`:"";if(!t.sh)el.style.opacity=x?String(Math.max(.4,1-x/innerWidth)):""};
  addEventListener("touchstart",e=>{t=null;if(e.touches.length!==1)return;const p=e.touches[0];
    if(p.clientX>zone()||!canBack()||modalOpen())return;
    if(e.target.closest("input,textarea,select,[contenteditable]"))return;
    if(p.clientX>24&&hScroll(e.target))return;
    const sh=!sheet.hidden;t={x:p.clientX,y:p.clientY,t0:Date.now(),dx:0,v:0,lt:Date.now(),lx:p.clientX,on:false,sh,el:sh?sheet:out}},{passive:true});
  addEventListener("touchmove",e=>{if(!t)return;const p=e.touches[0],dx=p.clientX-t.x,dy=p.clientY-t.y;
    if(!t.on){if(Math.abs(dy)>10&&Math.abs(dy)*2>dx){t=null;return}if(dx<16)return;t.on=true;if(t.sh)sheet.style.boxShadow="-8px 0 24px rgba(0,0,0,.15)"}
    e.preventDefault();const now=Date.now();t.v=(p.clientX-t.lx)/Math.max(1,now-t.lt);t.lx=p.clientX;t.lt=now;
    t.dx=Math.max(0,dx);move(t.dx)},{passive:false});
  const end=()=>{if(!t)return;const c=t;t=null;if(!c.on)return;t=c;
    const go=c.dx>innerWidth*.4||(c.v>.6&&c.dx>90);
    if(!go){move(0,true);setTimeout(()=>{if(c.sh)sheet.style.boxShadow=""},220);t=null;return}
    move(innerWidth,true);
    setTimeout(()=>{navBack();syncHist();t=c;move(0,false);if(c.sh)sheet.style.boxShadow="";t=null;
      if(!c.sh){out.style.transition="opacity .15s";out.style.opacity="0";requestAnimationFrame(()=>{out.style.opacity=""})}},190)};
  addEventListener("touchend",end,{passive:true});
  addEventListener("touchcancel",()=>{if(!t)return;if(t.on)move(0,true);if(t.sh)sheet.style.boxShadow="";t=null},{passive:true});
})();

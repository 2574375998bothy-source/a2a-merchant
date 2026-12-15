(function(){
const $=s=>document.querySelector(s);
const STATES=['Submitted','In progress','Waiting','Resolved','Closed'];
const TAGC={Submitted:'t-sub','In progress':'t-prog',Waiting:'t-wait',Resolved:'t-res',Closed:'t-clo'};
const tag=s=>`<span class="tag ${TAGC[s]||'t-blk'}">${s}</span>`;
  const money = cents => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 })
  const time = value => new Date(value).toLocaleString(window.__lang(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const t = (zh, en, ms) => ({ en, ms }[window.__lang()] || zh)
  const dock = key => ({
    flexible: t('灵活到仓', 'Flexible dock', 'Dok fleksibel'),
    reserved: t('预约月台', 'Reserved dock', 'Dok ditempah'),
    guaranteed: t('保证月台', 'Guaranteed dock', 'Dok terjamin')
  })[key]
  const status = task => ({
    planning: t('评估中', 'Evaluating', 'Menilai'),
    planning_failed: t('请重新询价', 'New quote needed', 'Minta harga baharu'),
    awaiting_approval: t('待车队审批', 'Fleet review', 'Semakan armada'),
    awaiting_confirmation: t('待货主确认', 'Awaiting shipper', 'Menunggu pengirim'),
    completed: t('已预订', 'Booked', 'Ditempah'),
    cancelled: t('已取消', 'Cancelled', 'Dibatalkan'),
    declined: t('已拒绝', 'Declined', 'Ditolak'),
    unavailable: t('无可用班次', 'Unavailable', 'Tidak tersedia'),
    expired: t('报价失效', 'Expired', 'Tamat tempoh'),
    needs_revision: t('需修改条件', 'Revision requested', 'Perlu pindaan')
  })[task.status]
  const actionName = key => ({
    start: t('发起询价', 'Request quote', 'Minta sebut harga'),
    revise: t('修改并重新报价', 'Request new quote', 'Minta harga baharu'),
    confirm: t('确认预订', 'Confirm booking', 'Sahkan tempahan'),
    cancel: t('取消询价', 'Cancel inquiry', 'Batalkan permintaan'),
    approve: t('批准报价', 'Approve', 'Luluskan'),
    reject: t('拒绝', 'Reject', 'Tolak'),
    'request-revision': t('要求修改', 'Request revision', 'Minta pindaan')
  })[key]
  const roleLabel = buyer => buyer ? t('货主', 'Shipper', 'Pengirim') : t('车队', 'Fleet', 'Armada')
  const demo = document.documentElement.hasAttribute('data-demo')

  const english = new Map([
    ['回程报价需车队负责人批准，暂不占用运力。', 'Fleet approval is required. The truck is still available.'],
    ['本版已批准，等待货主确认。', 'Approved by the fleet. The shipper can now confirm this version.'],
    ['模拟预订完成，最终费用按等候记录结算。', 'Simulated booking complete. Final charges depend on actual waiting time.'],
    ['车队正在评估回程方案。', 'The fleet is assessing your request.'],
    ['该班次已有预订', 'This truck is booked. Start a new demo to try again.'],
    ['报价失效，请重新询价', 'Quote expired. Request a new quote.'],
    ['已复核并生成回程报价', 'Checked terms and issued a quote'],
    ['询问回程运价', 'Requested a backhaul quote'],
    ['调整条件，重新报价', 'Revised the terms and requested a new quote'],
    ['接受本版条款并预订', 'Confirmed this version and booked the truck'],
    ['批准本版回程报价', 'Approved this quote'],
    ['拒绝本次运输', 'Transport request declined'],
    ['请修改条件', 'Changes requested'],
    ['取消询价', 'Inquiry cancelled']
  ])
  function explain(text) {
    if (window.__lang() !== 'en') return text
    if (text?.startsWith('开始评估回程方案')) return 'Started evaluating the route'
    return english.get(text) || text
  }
  function adviceText(task) {
    const { action, suggestion, message } = task.advice
    if (window.__lang() !== 'en') return message
    if (suggestion) return `${dock(suggestion.terms.dock)} allows a base bid of ${money(suggestion.offer.baseCents)} and a cap of ${money(suggestion.offer.maxCents)}. Revise the terms to request this price.`
    if (action === 'clarify') return 'Enter a base bid to negotiate the price.'
    if (action === 'accept') return 'The current terms meet the fleet’s requirements.'
    if (action === 'counter_offer') return 'The fleet proposes a base rate of ' + money(task.offer.baseCents) + '.'
    return explain(message)
  }
  function changes(form) {
    const raw = form.elements.bid.value.trim()
    const data = { dock:form.elements.dock.value, driverAssist:form.elements.assist.checked }
    if (raw) {
      if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw Error('请按美元填写，最多两位小数')
      const [dollars, cents=''] = raw.split('.')
      data.bidCents = Number(dollars + cents.padEnd(2,'0'))
      if (!Number.isSafeInteger(data.bidCents) || data.bidCents<=0) throw Error('出价超出范围')
    }
    return data
  }

const api = consoleConnection(syncView)
let chosen = null, guided = false, scrollChat = false, visit = 0, card
const notes = new Map(), questions = new Map()
const S = { tasks: Object.create(null), approvals: [], activity: [], auth: {line:2700,wcap:100,gua:300} }
const current = () => api.buyer.rows.find(x => x.id === chosen)
const preview = () => t('本地模拟','Local simulation','Simulasi tempatan')
const previewLabel = () => {
  const tab = route.p==='activity' ? actTab : svcTab
  return ['map','security','auth','try','tools'].includes(tab) ?
    `<p class="hp">${preview()} · ${t('示例数据，不改变后端审批规则','Example data. Fleet approval rules remain unchanged.','Data contoh. Peraturan kelulusan kekal.')}</p>` : ''
}
function cardText(){return esc(card ? JSON.stringify(card,null,2) : t('正在读取…','Loading…','Memuatkan…'))}
function mountScene(factory, host, opts) {
  try { return factory(host,opts) }
  catch (e) {
    host.replaceChildren()
    host.className='empty'
    host.textContent='Seattle → Yakima → Los Angeles · 3D '+t('不可用','unavailable','tidak tersedia')
    return null
  }
}
function offlineRole(buyer) {
  return `<div class="empty">${roleLabel(buyer)} · ${t('未连接','Disconnected','Terputus')} <button class="b s" data-out>Sign in</button></div>`
}
function connectionNotice(role) {
  if (!api.error || !role.client) return ''
  return `<div class="notice" role="alert">${esc(api.error)} <button class="b s" data-refresh>${t('重试','Retry','Cuba lagi')}</button>
    <button class="b s" data-out>${demo?'New demo':'Sign out'}</button></div>`
}
function pendingMessage() {
  const row = api.merchant.rows[0]
  if (!row) return 'No pending approvals.'
  const text = row.booking ? receipt(row) : status(row)
  return `<a href="#/orders/${row.id}">${text} · V${row.version}</a>` +
    (row.status==='awaiting_confirmation' && api.buyer.rows.some(x=>x.id===row.id)
      ? `<p><button class="b p s" data-inquiry="${row.id}">${t('切换至货主确认','Switch to shipper','Buka pengirim')}</button></p>` : '')
}
const runLabel = id => { const m=/^([A-Z]{3})-([A-Z]{3})-([A-Z]{3})-(\d{4})(\d{2})(\d{2})$/.exec(id||''); if(!m) return esc(id||'')
  const city={SEA:t('西雅图','Seattle','Seattle'),YKM:t('雅基马','Yakima','Yakima'),LAX:t('洛杉矶','Los Angeles','Los Angeles')}
  return t('车次','Run','Perjalanan')+' '+[m[1],m[2],m[3]].map(k=>city[k]||k).join(' → ') }
const receipt = x => `<strong>${status(x)} · V${x.version}</strong><br><span title="${esc(x.booking.id)}">${t('预订号','Booking','Tempahan')} ${esc(x.booking.id.slice(0,8).toUpperCase())}</span><br><span title="${esc(x.booking.runId)}">${runLabel(x.booking.runId)}</span>`
function termText(terms) {
  return dock(terms.dock) + (terms.driverAssist ? ' + '+t('司机协助','driver assist','bantuan pemandu') : '') +
    (terms.bidCents ? ' · '+t('出价','Bid','Bidaan')+' '+money(terms.bidCents) : '')
}
function roundText(r) {
  const change = r.deltaMaxCents
  return [
    r.baseCents==null ? '' : t('基础运费','Base','Asas')+' '+money(r.baseCents),
    change ? (change>0?'+':'')+money(change) : '',
    r.adoptedSuggestion ? t('已采纳建议','Suggestion adopted','Cadangan diterima') : '',
    r.review ? actionName(r.review) : ''
  ].filter(Boolean).join(' · ')
}
function roundRows(task) {
  return quoteRounds(task).map(r=>({
    w:r.version===1?'us':r.version===task.version?'agent':'them',
    l:'V'+r.version+' · '+termText(r.terms),
    v:r.maxCents==null?'—':money(r.maxCents), s:roundText(r)
  }))
}
function eventLine(e) {
  return 'V'+e.version+' · '+esc(explain(e.label))+(e.note?' · '+esc(e.note):'')
}
function fleetModel(row) {
  const {id,roomId,version,terms,offer:o,internal,booking,events}=row
  const rounds=roundRows(row), last=rounds.at(-1), first=rounds[0]
  const state=({planning:'Submitted',awaiting_approval:'Waiting',awaiting_confirmation:'Resolved',
    needs_revision:'In progress'})[row.status]||'Closed'
  const reason=esc(explain(row.reason))
  const advice=row.advice&&o&&!booking ? esc(adviceText(row)) : reason
  const request='Yakima → Los Angeles · 1,000 cartons of Gala · '+termText(terms)
  const constraints=[request]
  if(o) constraints.push(termsSummary(o),t('报价有效至','Quote expires','Tamat')+' '+time(row.expiresAt))
  if(o&&internal) constraints.push(t('车队内部 · 整趟预计结余','Fleet only · Cycle balance','Baki perjalanan')+' '+money(internal.balanceCents))
  return {
    id,version,session:roomId,state,from:'Ridgeline Fruit',who:'shipper',time:time(row.updatedAt),
    short:t('Gala 苹果回程','Gala backhaul','Muatan Gala')+' · V'+version+' · '+dock(terms.dock),pin:'V'+version+' · '+last.v,
    title:'Backhaul Yakima → Los Angeles, 1,000 cartons of Gala apples',request,constraints,
    reason,rounds,nego:{us:'Fleet agent',them:'Ridgeline Fruit',note:advice},plans:rounds.map(r=>({text:r.l+' · '+r.v+' · '+r.s})),
    maxCents:o?.maxCents,fit:status(row)+' · '+termText(terms),
    sum:[['Fleet floor',internal&&o?money(internal.floorCents):'—','u'],
      ['V'+version+' max total',last.v,'p'],[first.l.split(' · ')[0]+' max total',first.v,'t']],
    delta:[status(row),advice],qa:questions.get(id),
    result:booking?receipt(row):status(row)+' · '+reason,
    events:events.map(e=>[time(e.at),eventLine(e)])
  }
}
function termsSummary(o) {
  return t('基础运费','Base freight','Tambang asas')+' '+money(o.baseCents)+' + '+
    t('协助费','Assist','Bantuan')+' '+money(o.assistCents)+' + '+
    t('等候上限','Wait cap','Had menunggu')+' '+money(o.waitCapCents)+' · '+
    o.freeMinutes+' min '+t('免费','free','percuma')+' · '+money(o.stepCents)+' / '+o.stepMinutes+' min'
}
function sess(id) {
  const row=api.merchant.rows.find(x=>x.roomId===id)
  if(!row)return {from:'—',expires:'—',intent:'—',calls:[]}
  return {from:S.tasks[row.id].from,expires:time(row.expiresAt),intent:S.tasks[row.id].request,
    calls:row.events.map(e=>[esc(e.type)+' · V'+e.version,time(e.at)])}
}
function syncView() {
  const rows=api.merchant.rows, booked=rows.find(r=>r.booking)
  const justBooked=booked&&!S.booked
  S.tasks=Object.create(null)
  S.activity=[]
  const pending=[]
  for(const row of rows) {
    const task=fleetModel(row)
    S.tasks[row.id]=task
    if(booked && !row.booking && row.offer?.runId===booked.booking.runId &&
        ['awaiting_approval','awaiting_confirmation'].includes(row.status)){
      task.state='Closed'
      task.result=t('班次已由其他报价预订','Run booked on another offer','Perjalanan telah ditempah')
    } else if(row.availableActions.includes('approve')) pending.push(row.id)
    row.events.forEach((e,i)=>{
      const owner=['approve','reject','request-revision'].includes(e.type)
      S.activity.push({t:time(e.at),at:e.at,i,e:eventLine(e),ref:row.id,
        k:i===row.events.length-1?'wait':'',who:owner?'You':/^(start|revise|confirm|cancel)$/.test(e.type)?task.from:'Fleet agent'})
    })
  }
  S.activity.sort((a,b)=>b.at.localeCompare(a.at)||b.i-a.i)
  S.approvals=pending
  S.booked=!!booked
  S.bookRef=booked?.booking.id.slice(0,8).toUpperCase()
  S.revenue=booked?.offer?.maxCents/100||0
  if(chosen===null && api.buyer.client) chosen=api.buyer.rows[0]?.id||'new'
  updateChat()
  const focused=document.activeElement
  const restore=focused?.matches('#askin,#tryin,[data-gname]')?focused:null
  const draft=restore?.value??restore?.textContent
  render()
  renderGuest()
  if(restore) {
    const field=restore.id?document.getElementById(restore.id):$('[data-gname]')
    if(field){if(restore.id) field.value=draft;else field.textContent=draft;field.focus({preventScroll:true})}
  }
  if(justBooked) { window.dispatchEvent(new Event('fx:approve'));stage?.sendVan() }
}
function reviewTools(task,compact) {
  const key=task.id+'/'+task.version
  const body=`<div class="review-tools"><input type="text" name="note" data-note="${key}" maxlength="500" autocomplete="off"
    placeholder="${t('车队内部备注','Private fleet note','Nota peribadi')}" value="${esc(notes.get(key)||'')}">
    <button class="b s" data-act="request-revision" data-id="${task.id}" data-version="${task.version}">${actionName('request-revision')}</button></div>`
  return compact ? `<details><summary>${t('备注或要求修改','Note or request revision','Nota atau pindaan')}</summary>${body}</details>` : body
}
document.addEventListener('input',e=>{if(e.target.dataset.note)notes.set(e.target.dataset.note,e.target.value)})
async function decide(id,action,version) {
  if(guided || api.busy) return
  try {
    const result=await api.submit(api.merchant,action,{id,version},{note:notes.get(id+'/'+version)||''})
    if(!result)return
    notes.delete(id+'/'+version)
    stage?.release(id,action==='approve'?'ok':action==='reject'?'no':'mcp')
    toast(status(result))
    if(api.buyer.rows.some(x=>x.id===id)) {chosen=id;scrollChat=true}
    if(route.p==='approvals')location.hash='#/orders/'+id
    if(action==='approve'&&mode==='console'&&current()?.id===id)setMode('split',true)
    syncView()
  } catch(e){toast(e.message)}
}


/* highlight filled-in values in fixed sentences */
(function(){const NAMES=['Ridgeline Fruit','Tallgrass Produce','Marlow Pack','Larch Hill Orchards','Sunpeak Orchards','Harbor Fruit','Coastline Greens','Coastline Reefer Lines','Ridgeline','Tallgrass','Rowan'];
 const PLACES=['Los Angeles DC','Los Angeles','Seattle','Yakima','Wenatchee','Santa Maria','LA','洛杉矶配送中心','洛杉矶','西雅图','雅基马','韦纳奇','圣玛丽亚'];
 const TERMS=['guaranteed dock','reserved dock','flexible dock','driver assist','保证月台','预约月台','灵活月台','司机协助','dok dijamin','dok ditempah','dok fleksibel','bantuan pemandu'];
 const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const RX=/\$\d{1,3}(?:,\d{3})*(?:\.\d+)?/g;
 const CLS=['money','who','place','term','qty','ver'];
 const SEL='.plan,.why,.nnote,.story,.ev,.msg,.fe,.evcell,#cap,#toast,.pout,.hp,.tbl td,.ctx dd,.delta p,.card>p,.hrow span,.feed .e,.msel td,.tline';
 const SKIP='.tok,code,pre,button,input,textarea,.k,.who,.bigp,.stat,.sm,.steps2 b,.kchips,svg,.gl .hs,.pin,.mi';
 function wrap(n){const s=n.nodeValue;RX.lastIndex=0;if(!RX.test(s))return;RX.lastIndex=0;const f=document.createDocumentFragment();let last=0,mm;
  while((mm=RX.exec(s))){const i=0;if(mm.index>last)f.appendChild(document.createTextNode(s.slice(last,mm.index)));const sp=document.createElement('span');sp.className='tok t-'+CLS[i];sp.textContent=mm[0];f.appendChild(sp);last=mm.index+mm[0].length}
  if(last<s.length)f.appendChild(document.createTextNode(s.slice(last)));n.parentNode.replaceChild(f,n)}
 window.HL=function(root){if(!root||!root.querySelectorAll)return;const els=[...root.querySelectorAll(SEL)];if(root.matches&&root.matches(SEL))els.push(root);
  els.forEach(el=>{const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT,{acceptNode:x=>x.parentElement&&x.parentElement.closest(SKIP)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});const ns=[];while(w.nextNode())ns.push(w.currentNode);ns.forEach(wrap)})}})();
window.__S=()=>S;
window.__stage=()=>stage;
const SKILLS=[
 {n:'Backhaul quote',steps:['Check the run is free','Price from the lane centre','Send V1 with dock and wait terms'],info:'Lane, cartons, pickup day',confirm:'Before booking',esc:'Never — quoting is standard'},
 {n:'Counter-offer',steps:['Read the shipper’s new terms','Apply the dock discount it allows','Never go below the fleet floor','Draft the next version'],info:'Dock type, driver assist, bid',confirm:'Before the final price',esc:'Every bookable version needs your approval'},
 {n:'Dock and assist terms',steps:['Flexible: no discount, wait cap $250','Reserved: up to $250 off, cap $100','Guaranteed: up to $300 off, cap $75','Driver assist: fixed $75'],info:'Dock type, unload method',confirm:'With the price',esc:'Terms outside these options'},
 {n:'Booking',steps:['Check this exact version is approved','Shipper confirms','Book the run once','Send booking reference'],info:'Task, version',confirm:'Shipper must confirm the approved version',esc:'Older or changed versions can’t be booked'},
 {n:'Cancel',steps:['Check the current version','Cancel and free the run'],info:'Task, version',confirm:'—',esc:'Never — the shipper may always cancel'}];
const TOOLS=[['GET /.well-known/agent-card.json','Public card: skills, endpoints, auth',41],['POST /a2a/message:send · start','Shipper asks for a first quote (V1)',9],['POST /a2a/message:send · revise','Shipper changes dock, assist or bid',17],['GET /a2a/tasks/{id}','Shipper reads the current version',63],['POST /a2a/message:send · confirm','Shipper books the approved version',1],['POST /api/tasks/{id}/review','You approve, reject or ask for changes',4]];
let route={p:'overview'},filt={tasks:'All',act:'All'},svcTab='auth',skillSel=1,apSel=null;
function parse(){const h=(location.hash||'#/overview').slice(2).split('/');return{p:h[0]||'overview',id:h[1]}}
const NAVS=[['overview','Overview'],['approvals','Approvals'],['orders','Loads'],['activity','Activity'],['services','Services']];
let navCur=null;const SEC=p=>p==='sessions'?'orders':(NAVS.some(n=>n[0]===p)?p:'overview');
function navGeo(k){const a=$('#nav a[data-k="'+k+'"]');return a?{x:a.offsetLeft,w:a.offsetWidth}:null}
function renderNav(){const nav=$('#nav');if(!nav.firstChild){nav.innerHTML=NAVS.map(([k,l])=>`<a href="#/${k}" data-k="${k}">${l}<span class="badge"></span></a>`).join('')+'<span class="ind" aria-hidden="true"></span>';new ResizeObserver(()=>placeInd(false)).observe(nav)}
 const sec=SEC(route.p);nav.querySelectorAll('a').forEach(a=>{const on=a.dataset.k===sec;a.classList.toggle('on',on);if(on)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');const bd=a.querySelector('.badge');if(bd){bd.textContent=S.approvals.length;bd.style.display=a.dataset.k==='approvals'&&S.approvals.length?'':'none'}});
 const from=navCur;navCur=sec;placeInd(from&&from!==sec?from:null)}
function placeInd(from){const ind=$('#nav .ind');if(!ind||!navCur)return;const b=navGeo(navCur);if(!b)return;
 if(from&&!matchMedia('(prefers-reduced-motion: reduce)').matches){const a=navGeo(from),L=Math.min(a.x,b.x),R=Math.max(a.x+a.w,b.x+b.w);
  ind.animate([{transform:`translateX(${a.x}px)`,width:a.w+'px'},{transform:`translateX(${L}px)`,width:(R-L)+'px',offset:.45},{transform:`translateX(${b.x}px)`,width:b.w+'px'}],{duration:560,easing:'cubic-bezier(.65,0,.35,1)'})}
 ind.style.transform=`translateX(${b.x}px)`;ind.style.width=b.w+'px'}
const refLink=r=>r?`<a href="#/${S.tasks[r]?'orders':'sessions'}/${esc(r)}" title="${esc(r)}">${esc(r.slice(0,8))}</a>`:'—';
const whoTag=t=>`<span class="src">${'Shipper'}</span>`;
const NF={rm:v=>'RM '+(Number.isInteger(v)?v:v.toFixed(2)),rm2:v=>'RM '+v.toFixed(2),time:v=>{const m=21*60+v,h=Math.floor(m/60),mm=m%60;return (h>12?h-12:h)+':'+String(mm).padStart(2,'0')+' pm'}};
const seenN=new Set();
function nego(t,compact){const N=t.nego;if(!N)return '';const f=NF[N.fmt],X=v=>((v-N.min)/(N.max-N.min)*100);const key=t.id+':'+t.plans.length+(compact?'c':'f');const an=!seenN.has(key);seenN.add(key);
 const yU=compact?24:26,yT=compact?76:74,CU='var(--acc)',CT='#C27A12';let h='';
 const under=(x,txt,cls)=>`<div class="zl ${cls||''}" style="left:${x}%;bottom:auto;top:calc(50% + 7px)">${txt}</div>`;
 if(N.zone)h+=`<div class="zn" style="left:${X(N.zone[0])}%;width:${X(N.zone[1])-X(N.zone[0])}%"></div>`;
 if(N.band)h+=`<div class="bd" style="left:${X(N.band[0])}%;width:${X(N.band[1])-X(N.band[0])}%"></div>`;
 if(N.limit)h+=`<div class="lim" style="left:${X(N.limit[0])}%"></div>`;
 h+='<div class="ax"></div>';
 const seq=[];const L=Math.max(N.ours.length,N.theirs.length);for(let i=0;i<L;i++){if(N.ours[i])seq.push(['u',i]);if(N.theirs[i])seq.push(['t',i])}
 const delay=k=>an?`animation-delay:${(k*.22).toFixed(2)}s;`:'';
 seq.forEach(([side,i],k)=>{const P=side==='u'?N.ours:N.theirs,y=side==='u'?yU:yT,col=side==='u'?CU:CT,p=P[i],x=X(p[0]);
  if(i>0){const x0=X(P[i-1][0]);h+=`<div class="sg" style="${delay(k)}left:${Math.min(x0,x)}%;width:${Math.abs(x-x0)}%;top:${y}%;background:${col};opacity:.4"></div>`}
  h+=`<div class="dt" style="${delay(k)}left:${x}%;top:${y}%;background:${col}"></div>`;
  if(!compact||i===P.length-1||i===0)h+=`<div class="lb" style="${delay(k)}left:${x}%;${side==='u'?`top:calc(${y}% - ${compact?20:34}px)`:`top:calc(${y}% + 10px)`};color:${col}">${f(p[0])}${compact?'':`<small>${p[1]}</small>`}</div>`});
 const fx=X(N.final),fd=an?`animation-delay:${(seq.length*.22+.1).toFixed(2)}s;`:'';
 h+=`<div class="fin" style="${fd}left:${fx}%"></div><div class="fl ${fx>58?'lft':''}" style="${fd}left:${fx}%">Proposed ${f(N.final)}</div>`;
 return `<div class="ntw"><div class="nth"><span><i style="background:${CU}"></i>${N.us}</span>${N.zone?`<span class="mid"><i class="zsw"></i>${N.zoneLabel}${compact?'':` ${f(N.zone[0])}–${f(N.zone[1]).replace('RM ','')}`}</span>`:N.band?`<span class="mid"><i class="bsw"></i>${compact?'Market':N.bandLabel+' '+f(N.band[0])+'–'+f(N.band[1]).replace('RM ','')}</span>`:N.limit?`<span class="mid"><i class="lsw"></i>${N.limit[1]} ${f(N.limit[0])}</span>`:''}<span><i style="background:${CT}"></i>${N.them}</span></div><div class="nt ${compact?'c':''} ${an?'anim':''}">${h}</div>${compact?'':`<p class="nnote">${N.note}</p>`}</div>`}
const IC={tool:'<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17v3h3l5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',nego:'<path d="M7 8h11l-3-3M17 16H6l3 3"/>',dec:'<path d="M5 12.5l4.5 4.5L19 7.5"/>',blk:'<circle cx="12" cy="12" r="8"/><path d="M6.5 6.5l11 11"/>',ses:'<path d="M5 12h14M12 5v14"/>'};
function evKind(r){const e=r.e;if(r.k==='blk'||/^Blocked/.test(e))return'blk';if(/Tool call|check_stock|create_order/.test(e))return'tool';if(/approved|rejected|Asked for|booked|Booked|withdrawn|confirmed|arrived/.test(e))return'dec';if(/offer|counter|Counter|countered|request|Request|quoted|drafted|Driver assist|guaranteed/.test(e))return'nego';return'ses'}
const ico=k=>`<span class="ico ${k}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${IC[k]}</svg></span>`;
function av(who){const c=/supplier/i.test(who)?'s':who==='Fleet agent'?'m':/^(You|Security|Unknown agent)$/.test(who)?'u':'c';const ch=who==='Unknown agent'?'?':who==='You'?'Y':who[0];return `<span class="av2 ${c}" aria-hidden="true">${ch}</span>`}
function spark(arr,col){const w=84,h=26,mx=Math.max(...arr),mn=Math.min(...arr);const pts=arr.map((v,i)=>`${(i*w/(arr.length-1)).toFixed(1)},${(h-3-(v-mn)/((mx-mn)||1)*(h-6)).toFixed(1)}`).join(' ');return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline pathLength="1" points="${pts}" fill="none" stroke="${col||'#9CA3AF'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`}
const seenS=new Set();
let rp={id:null,k:0,timer:null};
function steps(t,compact,noSum){if(!t.rounds)return '';const K=null;const key=t.id+t.plans.length+(compact?'c':'f');const an=!seenS.has(key);seenS.add(key);const who={us:N0(t).us,them:N0(t).them,agent:'Fleet agent'};
 const sum=`<div class="sumrow">${t.sum.map(([l,v,k])=>`<div class="sm ${k}"><span class="k">${l}</span><b>${v}</b></div>`).join('<span class="le" aria-hidden="true">≤</span>')}</div><div class="fit">✓ ${t.fit}</div>`;
 if(compact){const p=t.sum.find(x=>x[2]==='p'),o=t.sum.filter(x=>x[2]!=='p');return `<div class="nsw ${an?'an':''}"><div class="cpro"><div class="sm p"><span class="k">${p[0]}</span><b>${p[1]}</b></div><div class="cb">${o.map(x=>`<div><span class="k">${x[0]}</span><span class="v">${x[1]}</span></div>`).join('')}</div></div><div class="fit">✓ ${t.fit}</div><div class="rnd">${t.rounds.length} rounds · ${t.rounds.filter(r=>r.w==='them').length} counter-offer${t.rounds.filter(r=>r.w==='them').length>1?'s':''}</div></div>`}
 if(false)return `<div class="nsw ${an?'an':''}">${sum}<div class="rnd">${t.rounds.length} rounds · ${t.rounds.filter(r=>r.w==='them').length} counter-offer${t.rounds.filter(r=>r.w==='them').length>1?'s':''}</div></div>`;
 const RP='';
 if(K!=null){return `<div class="nsw">${RP}<ol class="steps2">${t.rounds.map((r,i)=>`<li class="st ${r.w} ${i<K?'':'dim'} ${i===K-1?'cur':''}"><span class="who">${r.w==='agent'?'Fleet agent':r.w==='us'?'Fleet':who.them}</span><span class="lb">${r.l}</span><b>${r.v}</b>${r.s?`<span class="sb">${r.s}</span>`:''}</li>`).join('<li class="ar" aria-hidden="true">→</li>')}</ol>${K===t.rounds.length?sum:'<div class="sumrow pend"><span>The result appears after the last round.</span></div>'}</div>`}
 return `<div class="nsw ${an?'an':''}">${RP}<ol class="steps2">${t.rounds.map((r,i)=>`<li class="st ${r.w}" style="animation-delay:${(i*.12).toFixed(2)}s"><span class="who">${r.w==='agent'?'Fleet agent':r.w==='us'?'Fleet':who.them}</span><span class="lb">${r.l}</span><b>${r.v}</b>${r.s?`<span class="sb">${r.s}</span>`:''}</li>`).join('<li class="ar" aria-hidden="true">→</li>')}</ol>${noSum?'':sum}<p class="nnote">${t.nego.note}</p></div>`}
const N0=t=>t.nego||{us:'Fleet agent',them:t.from};
let askOpen=null;const histOpen=new Set();
document.addEventListener('click',e=>{const h=e.target.closest('[data-hist]');if(!h)return;const id=h.dataset.hist;histOpen.has(id)?histOpen.delete(id):histOpen.add(id);render()});
const ASKQ={'default':[['Is the load pre-cooled and palletised?','Yes. Pre-cooled at the packing shed, on 20 pallets.'],['Could they take a reserved dock instead?','No. Their LA receiver only has guaranteed doors tomorrow.'],['Can they unload without driver assist?','No, the receiver has no forklift crew after 2 pm.']],
 'other':[['Can they load in Yakima tomorrow morning?','Yes, the load is ready from 6 am.'],['Would a guaranteed dock work for them?','No, their receiver only takes flexible arrivals.'],['Do they need driver assist?','No, they unload themselves.']]};
function askBlock(t){let h='';
 (t.qa||[]).forEach(x=>{h+=`<div class="qa"><div class="q"><span class="k">You asked ${t.from}</span>${esc(x.q)}</div>${x.a?`<div class="a"><span class="k">${t.from} replied</span>${esc(x.a)}</div>`:`<div class="a wait"><span class="spin"></span>Waiting for ${t.from}’s reply…</div>`}</div>`});
 if(askOpen===t.id){const qs=ASKQ.default;h+=`<div class="askbox"><span class="k">Ask ${t.from} · ${preview()}</span><div class="sugs">${qs.map((q,i)=>`<button type="button" class="chip sug" data-sugq="${i}" data-id="${t.id}">${q[0]}</button>`).join('')}</div><div class="askrow"><input type="text" maxlength="500" id="askin" placeholder="Type your own question" aria-label="Your question"><button type="button" class="b p s" data-asksend="${t.id}">Send</button></div><div class="askerr" id="askerr" role="alert"></div></div>`}
 return h}
function sendAsk(id,q,i){
  const task=S.tasks[id]
  if(!task||!q)return
  const conversation=questions.get(id)||[]
  const item={q,a:null}
  conversation.push(item)
  questions.set(id,conversation)
  task.qa=conversation
  askOpen=null
  render()
  setTimeout(()=>{
    if(!questions.has(id))return
    item.a=i==null?preview()+' · Thanks for asking. They’ll confirm within 10 minutes; nothing else changes.':preview()+' · '+ASKQ.default[i][1]
    render()
  },2200)
}

document.addEventListener('click',e=>{const o=e.target.closest('[data-askopen]');if(o){askOpen=askOpen===o.dataset.askopen?null:o.dataset.askopen;render();const inp=document.getElementById('askin');if(inp)inp.focus({preventScroll:true});return}
 const sg=e.target.closest('[data-sugq]');if(sg){const q=(ASKQ.default)[+sg.dataset.sugq];if(q)sendAsk(sg.dataset.id,q[0],+sg.dataset.sugq);return}
 const sd=e.target.closest('[data-asksend]');if(sd){const inp=document.getElementById('askin'),v=inp?inp.value.trim():'';if(!v){const er=document.getElementById('askerr');if(er)er.textContent='Type a question or pick one above.';inp&&inp.focus();return}sendAsk(sd.dataset.asksend,v,null)}});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='askin'){const b=document.querySelector('[data-asksend]');if(b)b.click()}});
document.addEventListener('input',e=>{if(e.target.id==='askin'){const er=document.getElementById('askerr');if(er)er.textContent=''}});
function decisionCard(t,compact){const pv=t.plans[t.plans.length-1];const ask=t.cells?t.cells.find(c=>c[2]==='w'):null,sug=t.cells?t.cells.find(c=>c[2]==='a'):null;
 const meta=`<div class="meta">${whoTag(t)}<span>${t.from}</span><span class="mono muted">${refLink(t.id)} · ${t.time}</span></div>`;
 const btns=`<div class="btns row3"><button class="b p" data-act="approve" data-version="${t.version}" data-id="${t.id}">Approve</button><button class="b" data-act="reject" data-version="${t.version}" data-id="${t.id}">Reject</button><button class="b ${askOpen===t.id?'on':''}" data-askopen="${t.id}" aria-expanded="${askOpen===t.id}">Request info</button></div>${askBlock(t)}${reviewTools(t,compact)}`;
 if(compact){const p=t.sum?t.sum.find(x=>x[2]==='p'):null;return `<div class="decide big spot"><div class="eyebrow"><span class="dot ping" style="background:var(--acc)"></span>Pending approvals: ${S.approvals.length}</div>
 <div class="meta">${av(t.from)}<b style="color:var(--ink)">${t.from}</b><span class="mono muted">${t.time}</span></div><div class="dtitle">${t.short}</div>
 ${p?`<div class="bigp"><span class="k">${p[0]}</span><b>${p[1]}</b></div>`:''}${btns}<a class="dlink" href="#/approvals/${t.id}">View negotiation details →</a></div>`}
 return `<div class="decide spot">${meta}<div class="dtitle" style="font-size:30px">${t.title}</div>
 <div class="plan"><span class="k">Proposal</span><span class="pt">${pv.text}</span></div>
 ${t.sum?`<div class="sumrow">${t.sum.map(([l,v,k])=>`<div class="sm ${k}"><span class="k">${l}</span><b>${v}</b></div>`).join('<span class="le" aria-hidden="true">≤</span>')}</div><div class="fit">✓ ${t.fit}</div>`:''}
 ${t.delta?`<div class="delta"><span class="k">${t.delta[0]}</span><p>${t.delta[1]}</p></div>`:`<p class="why" style="-webkit-line-clamp:unset">${t.reason}</p>`}
 ${t.rounds?.length?`<button type="button" class="histbtn" data-hist="${t.id}" aria-expanded="${histOpen.has(t.id)}"><span class="chev" aria-hidden="true">›</span>${histOpen.has(t.id)?'Hide negotiation history':'Show negotiation history'} (${t.rounds.length} rounds)</button>${histOpen.has(t.id)?`<div class="histbox">${steps(t,false,true)}</div>`:''}`:''}
 <div><div class="k" style="margin-bottom:6px">${t.who==='supplier'?'Context':'Shipper requirements'}</div><ul style="margin:0;padding-left:20px;color:#374151">${t.constraints.map(c=>`<li>${c}</li>`).join('')}</ul></div>${btns}</div>`}
/* 3D stage: one persistent scene */
let stage=null,stageHost=null,pins=null;
const HSI={seattle:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10h4v10M10 20V5h4v15M16 20v-7h4v7M3 20h18"/></svg>',
 yakima:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7c-3-2-7 0-7 5s3 8 5 8c1 0 1.3-.5 2-.5s1 .5 2 .5c2 0 5-3 5-8s-4-7-7-5z"/><path d="M12 7c0-2 1-3.5 3-4"/></svg>',
 la:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21V9l9-5 9 5v12"/><path d="M7 21v-7h4v7M13 21v-7h4v7"/></svg>',
 van:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6h12v10H2zM14 9h4l3 3v4h-7"/><circle cx="6" cy="17.5" r="1.7"/><circle cx="17" cy="17.5" r="1.7"/></svg>',
 reefer:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v18M4 7.5l16 9M4 16.5l16-9"/></svg>',
 hq:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 12v9M8.5 8.5a5 5 0 0 1 7 0M5.5 5.5a9 9 0 0 1 13 0"/><circle cx="12" cy="11" r="1.2"/></svg>'};
let hsOpen=null;
const HS={seattle:{name:'Seattle',sub:()=>'Northbound delivered',state:()=>'ok'},
 yakima:{name:'Yakima',sub:()=>'1,000 cartons of Gala',state:()=>S.booked?'ok':'warn'},
 la:{name:'Los Angeles DC',sub:()=>'Dock terms',state:()=>''},
 reefer:{name:'Reefer unit',sub:()=>'40 h on the loaded leg',state:()=>''},
 van:{name:'Reefer truck',sub:()=>S.booked?(stage&&stage.running()?'On the backhaul':'Booked for tomorrow'):'Empty in Seattle',state:()=>S.booked?'live':''},
 hq:{name:'Fleet agent',sub:()=>'What agents see',state:()=>''}};
function hsBody(k){
 if(k==='seattle')return `<div class="hk">Where the truck is</div><div class="hrow"><span>Northbound load</span><b>Delivered</b></div><div class="hrow"><span>Drive home empty</span><b>1,135 mi</b><span class="m">no income</span></div><div class="hrow"><span>Detour via Yakima</span><b>143 + 1,250 mi</b><span class="m">empty + loaded</span></div><p class="hp">The detour adds about 260 miles. The fleet agent only quotes a price that covers that extra cost and the fleet’s target for the whole trip.</p>`;
 if(k==='yakima')return `<div class="hk">The load</div><div class="hrow"><span>Cargo</span><b>1,000 cartons</b><span class="m">Gala 88s</span></div><div class="hrow"><span>Price at origin</span><b>$37.45</b><span class="m">per carton</span></div><div class="hrow"><span>Price in LA</span><b>$41.00</b><span class="m">per carton</span></div><div class="hrow"><span>Reefer running</span><b>40 h</b><span class="m">loaded leg</span></div><p class="hp">USDA reference prices, 14 days apart. They show the shipper’s side of the deal; they are not a contract for this lot.</p>`;
 if(k==='la')return `<div class="hk">Dock options at the LA DC</div><div class="hrow"><span>Flexible</span><b>$0 off</b><span class="m">wait cap $250</span></div><div class="hrow"><span>Reserved</span><b>up to $250 off</b><span class="m">cap $100</span></div><div class="hrow"><span>Guaranteed</span><b>up to $300 off</b><span class="m">cap $75</span></div><div class="hrow"><span>Driver assist</span><b>$75</b><span class="m">fixed</span></div><p class="hp">First 120 minutes of waiting are free, then $12.50 per 15 minutes up to the cap. A surer dock means less waiting, so the fleet can charge less.</p>`;
 if(k==='reefer')return `<div class="hk">Keeping the apples cold</div><div class="hrow"><span>Runs on the loaded leg</span><b>40 h</b></div><div class="hrow"><span>Runs on empty legs</span><b>Off</b></div><div class="hrow"><span>Fuel for it</span><b>In the floor price</b></div><p class="hp">Every extra hour of waiting at the dock keeps the reefer running. That is why a surer dock lets the fleet charge less.</p>`;
 if(k==='van')return `<div class="hk">Tomorrow’s run</div><div class="hrow"><span>Route</span><b>Seattle → Yakima → LA</b></div><div class="hrow"><span>Trailer</span><b>53 ft reefer</b></div><div class="hrow"><span>Bookings</span><b>${S.booked?'1 of 1':'0 of 1'}</b><span class="m">one per run</span></div>${S.booked?`<button type="button" class="b p s" data-run style="margin-top:8px">Play the run</button>`:`<p class="hp">Only one shipper can book this run. Approve an offer to book it.</p>`}`;
 if(k==='hq')return `<pre class="card-json">${cardText()}</pre><a class="b s" href="#/services">Open services</a>`}
function drawHS(){const d=stageHost&&stageHost.querySelector('.hsd');if(!d)return;stage.hold(!!hsOpen);if(!hsOpen){d.classList.remove('on');stage&&stage.focus(null);return}const H=HS[hsOpen];
 d.innerHTML=`<div class="hh"><span class="hi">${HSI[hsOpen]}</span><b>${H.name}</b><button type="button" class="hx" data-hsx aria-label="Close">×</button></div><div class="hb">${hsBody(hsOpen)}</div>`;d.classList.add('on');window.I18N&&I18N.apply(d);stage.focus(hsOpen==='van'?'van':'h:'+hsOpen)}
document.addEventListener('click',e=>{const h=e.target.closest('[data-hs]');if(h){const k=h.dataset.hs;hsOpen=hsOpen===k?null:k;drawHS();return}
 if(e.target.closest('[data-hsx]')){hsOpen=null;drawHS();return}
 if(e.target.closest('[data-run]')){if(stage)stage.sendVan();hsOpen=null;drawHS();return}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&hsOpen){hsOpen=null;drawHS()}});
document.addEventListener('pointerover',e=>{if(!stage)return;const on=!!(e.target.closest&&e.target.closest('.hs,.hsd,.pin.live'));stage.hold(on||!!hsOpen)});
const MILES={'m:empty':['143 mi','empty','e'],'m:loaded':['1,250 mi','loaded','l'],'m:direct':['1,135 mi','empty if no backhaul','d']};
let sceneView='diorama';
const SCENES=[['diorama','3D route'],['map','Map'],['truck','3D truck']];
function sceneSwitch(){return `<div class="scsw" role="group" aria-label="Scene">${SCENES.map(([k,l])=>`<button type="button" data-scene="${k}" aria-pressed="${sceneView===k}" class="${sceneView===k?'on':''}">${l}</button>`).join('')}</div>`}
document.addEventListener('click',e=>{const b=e.target.closest('[data-scene]');if(!b||b.dataset.scene===sceneView)return;sceneView=b.dataset.scene;try{sessionStorage.setItem('scene',sceneView)}catch(er){}
 if(stage){stage.dispose&&stage.dispose();stageHost.remove()}stage=null;stageHost=null;hsOpen=null;render();window.FXafter&&window.FXafter(false)});
function ensureStage(){const F={diorama:window.RouteScene,map:window.MapScene,truck:window.TruckScene}[sceneView]||window.RouteScene;if(stageHost||!F||(!window.THREE&&sceneView!=='map'))return;stageHost=document.createElement('div');stageHost.className='gl';
 pins=document.createElement('div');pins.style.cssText='position:absolute;inset:0;pointer-events:none';pins._m=new Map();
 stage=mountScene(F,stageHost,{onLeg:k=>{if(k==='arrived'){toast(t('路线回放结束','Route preview finished','Pratonton tamat'));if(document.getElementById('recent'))renderFeed()}},
  onLabels:pos=>{if(!pins.isConnected)return;const narrow=stageHost.clientWidth<600;const want={};
   for(const k in pos){const p=pos[k];let html=null,cls='',tag='div',href=null;
    if(k.startsWith('w:')){if(narrow&&k.slice(2)!==S.approvals[0])continue;const t=S.tasks[k.slice(2)];if(!t)continue;tag='a';href='#/approvals/'+t.id;cls='pin live';html=`<span>${t.pin||t.short} <b>→</b></span><i></i>`}
    else if(k.startsWith('m:')){if(narrow)continue;const m=MILES[k];cls='mi '+m[2];html=`<b>${m[0]}</b> ${m[1]}`}
    else if(k==='van'||k.startsWith('h:')){if(narrow&&k!=='h:yakima'&&k!=='van')continue;const key=k==='van'?'van':k.slice(2),H=HS[key];if(!H)continue;tag='button';cls='hs '+(H.state?H.state():'')+(hsOpen===key?' on':'');html=`<span class="hi">${HSI[key]}</span><span class="ht"><b>${H.name}</b><em>${H.sub()}</em></span>`}
    else continue;
    want[k]=1;let el=pins._m.get(k);if(!el){el=document.createElement(tag);el.dataset.k=k;if(href)el.href=href;if(tag==='button'){el.type='button';el.dataset.hs=k==='van'?'van':k.slice(2)}pins.appendChild(el);pins._m.set(k,el)}
    if(el._h!==html||el.className!==cls){el.className=cls;el.innerHTML=html;el._h=html;window.I18N&&I18N.apply(el)}el.style.transform=`translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`}
   pins._m.forEach((el,k)=>{if(!want[k]){el.remove();pins._m.delete(k)}})},
  onMCP:()=>window.dispatchEvent(new CustomEvent('agentcall',{detail:{who:'Ridgeline Fruit',kind:'mcp'}}))});
 if(!stage)return;stageHost.appendChild(pins);stageHost.insertAdjacentHTML('beforeend','<div class="hsd lg" role="dialog" aria-label="Details"></div>');if(stage.setTheme)stage.setTheme(document.documentElement.classList.contains('dark'));stage.setWaiting(S.approvals.filter(id=>S.tasks[id]),true);stage.setAmbient(true)}
function getAcct(){let a=null;try{a=JSON.parse(localStorage.getItem('acct')||'null')}catch(e){}if(!a)try{a=JSON.parse(sessionStorage.getItem('acct')||'null')}catch(e){}return a||window.__acctMem||null}
function setAcct(a){window.__acctMem=a;const s=a?JSON.stringify(a):null;for(const st of ['localStorage','sessionStorage'])try{a?window[st].setItem('acct',s):window[st].removeItem('acct')}catch(e){}}
window.__acct=getAcct;
function ownerName(){const a=getAcct();return a&&a.name?a.name.split(' ')[0]:'Alex'}
document.addEventListener('keydown',e=>{if(e.target.dataset&&e.target.dataset.gname!=null&&e.key==='Enter'){e.preventDefault();e.target.blur()}});
document.addEventListener('focusout',e=>{if(e.target.dataset&&e.target.dataset.gname!=null){const v=e.target.textContent.trim().slice(0,24)||'Alex';e.target.textContent=v;const a=getAcct()||{company:'Coastline Reefer Lines'};a.name=v;setAcct(a)}});
function greeting(){const h=new Date().getHours(),L=window.__lang?window.__lang():'en';const k=h<5?3:h<11?0:h<13?1:h<18?2:3;return ({en:['Good morning','Good afternoon','Good afternoon','Good evening'],zh:['早上好','中午好','下午好','晚上好'],ms:['Selamat pagi','Selamat tengah hari','Selamat petang','Selamat malam']}[L]||[])[k]||'Good evening'}
function bestOffer(){const v=S.approvals.map(id=>S.tasks[id].maxCents/100);return v.length?Math.max(...v):0}
const heroSolo=()=>!S.approvals.length&&!api.merchant.rows.some(r=>r.status==='awaiting_confirmation'&&!r.booking)
function vOverview(){const top=S.tasks[S.approvals[0]],rest=S.approvals.slice(1).map(id=>S.tasks[id]);
 const L=window.__lang?window.__lang():'en';const today=new Date().toLocaleDateString(L==='zh'?'zh-CN':L==='ms'?'ms-MY':'en-GB',{weekday:'long',day:'numeric',month:'long'});
 return `<section class="greetbar"><div><div class="gdate">${today}</div><h1 class="greet">${greeting()}${L==='zh'?'，':', '}<span class="gname" contenteditable="true" spellcheck="false" data-gname title="Click to edit your name">${esc(ownerName())}</span></h1></div>
 <div class="gstat"><span class="dot ping" style="background:#16A34A"></span>${api.error?"Offline":"Agent online"}</div></section>
 <section class="hero ${heroSolo()?'solo':''}"><div class="hero-l spot"><div class="runhd"><span class="k">Tomorrow’s run</span><span>Seattle → Yakima → Los Angeles</span></div>
 <div class="stage" id="stage"></div>
 <div class="legend"><span><i style="background:#2F9E6E"></i>Loaded</span><span><i style="background:#7C93A8"></i>Empty</span><span><i style="background:#8B7CF6"></i>Empty run home if no backhaul</span></div>
 <div class="stats s3"><div class="stat"><div class="srow"><span class="n txt ${S.booked?'okc':''}">${S.booked?'Booked':'Not booked'}</span></div><span class="l">${S.booked?S.bookRef:'Tomorrow’s backhaul run'}</span></div>
 <div class="stat"><div class="srow"><span class="n">${S.booked?usd(S.revenue):usd(bestOffer())}</span></div><span class="l">${S.booked?t('预订总价上限','Booked cap','Had tempahan'):'Highest pending offer'}</span></div>
 <div class="stat"><div class="srow"><span class="n" ${S.approvals.length?'style="color:var(--warn)"':''}>${S.approvals.length}</span></div><span class="l">Pending approvals</span></div></div></div>
 ${heroSolo()?'':`<div class="hero-r">${top?decisionCard(top,true):`<div class="empty">${pendingMessage()}</div>`}
 ${rest.length?`<div class="also"><span class="k">Other pending approvals</span>${rest.map(t=>`<a href="#/approvals/${t.id}" class="li"><div class="t" style="font-size:15px">${t.short}</div><div class="m">${t.from} · ${t.sum?t.sum.find(x=>x[2]==='p')[1]:''}</div></a>`).join('')}</div>`:''}</div>`}</section>
 <section><div style="display:flex;justify-content:space-between;align-items:baseline"><h2>Live activity</h2><a href="#/activity">See all activity</a></div><div class="feed" id="recent"></div></section>`}
function vApprovals(){if(!S.approvals.length)return `<h1>Approvals</h1><div class="empty">No pending approvals.</div>`;
 const sel=S.approvals.includes(route.id)?route.id:(S.approvals.includes(apSel)?apSel:S.approvals[0]);apSel=sel;
 return `<h1>Approvals</h1><div class="split2"><div class="list">${S.approvals.map(id=>{const t=S.tasks[id];return `<a href="#/approvals/${id}" class="li ${id===sel?'on':''}" style="display:flex;gap:12px;align-items:center">${av(t.from)}<div><div class="t">${t.short}</div><div class="m">${'Shipper'} · ${t.from} · ${t.time}</div></div></a>`}).join('')}</div>${decisionCard(S.tasks[sel],false)}</div>`}

function rpStop(){clearInterval(rp.timer);rp.timer=null}
document.addEventListener('click',e=>{const b=e.target.closest('[data-rp]');if(!b)return;const id=b.dataset.rp,t=S.tasks[id];if(rp.timer&&rp.id===id){rpStop();render();return}
 rpStop();rp.id=id;if(rp.k>=t.rounds.length||rp.id!==id)rp.k=0;if(rp.k>=t.rounds.length)rp.k=0;render();rp.timer=setInterval(()=>{rp.k++;if(rp.k>=t.rounds.length){rp.k=t.rounds.length;rpStop()}render()},1400)});
document.addEventListener('input',e=>{const id=e.target.dataset&&e.target.dataset.rps;if(!id)return;rpStop();rp.id=id;rp.k=+e.target.value;render();const s=document.querySelector(`[data-rps="${id}"]`);s&&s.focus({preventScroll:true})});
addEventListener('hashchange',()=>{rpStop();rp.id=null});
let oview='list'; /* board view kept in code but hidden: user preferred the original list */
const OCMETA={'Submitted':'Queued','In progress':'Agent is working on it','Waiting':'Needs your decision','Resolved':'Agreed','Closed':'Completed'};
function vOrders(){const fs=['All',...STATES],list=Object.values(S.tasks).filter(t=>filt.tasks==='All'||t.state===filt.tasks);
 const head=`<h1>Loads and requests</h1>`;
 if(oview==='board')return head+`<div class="board">${STATES.map(st=>{const ts=Object.values(S.tasks).filter(t=>t.state===st);return `<section class="col ${st==='Waiting'?'hot':''}"><div class="colh"><span>${st}</span><b>${ts.length}</b></div>${ts.map(t=>`<a class="oc" data-st="${st}" data-flip="oc:${t.id}" href="#/orders/${t.id}"><div class="ocm">${av(t.from)}<span class="ocn">${t.from}</span><span class="r">${t.id}</span></div><div class="oct">${t.short}</div><div class="ocr ${t.rounds?.length?'':'q'}">${t.rounds?.length?`${t.rounds.length} rounds · ${t.sum.find(x=>x[2]==='p')[1]}`:OCMETA[st]}</div><div class="ocf">${whoTag(t)}<span class="muted">${t.time}</span></div></a>`).join('')||'<div class="colempty">Nothing here</div>'}</section>`}).join('')}</div>`;
 return head+`<div><div class="chips">${fs.map(f=>`<button class="chip ${filt.tasks===f?'on':''}" data-ft="${f}">${f} ${f==='All'?Object.keys(S.tasks).length:Object.values(S.tasks).filter(t=>t.state===f).length}</button>`).join('')}</div>
 <div class="tbl"><table><thead><tr><th>Ref</th><th>Request</th><th>From</th><th>State</th><th>Session</th><th>Updated</th></tr></thead><tbody>${list.map(t=>`<tr class="click" data-go="#/orders/${t.id}"><td><a href="#/orders/${t.id}">${t.id.slice(0,8)}</a></td><td>${t.short}</td><td>${whoTag(t)} ${t.from}</td><td>${tag(t.state)}</td><td>${refLink(t.session)}</td><td class="muted">${t.time}</td></tr>`).join('')||'<tr><td colspan="6" class="muted">Nothing in this state.</td></tr>'}</tbody></table></div></div>`}
function vTask(t){if(!t)return `<div class="empty">Not found. <a href="#/orders">Back to orders</a></div>`;const i=STATES.indexOf(t.state);
 return `<div><div class="crumb"><a class="back" href="#/orders"><span aria-hidden="true">←</span> Loads</a><span class="crid">${t.id.slice(0,8)}</span></div><h1>${t.title}</h1><div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:12px">${tag(t.state)}${whoTag(t)}<span class="muted">${t.from} · session ${refLink(t.session)}</span>${S.approvals.includes(t.id)?`<a href="#/approvals/${t.id}" class="b s p" style="text-decoration:none">Review in Approvals</a>`:''}</div></div>
 ${t.rounds?.length?`<div class="card spot"><h3>Negotiation</h3>${steps(t,false)}</div>`:''}<div class="card spot"><div class="tl">${STATES.map((s,k)=>`<div class="${k<i?'done':''} ${k===i?'cur done':''}">${s}</div>`).join('')}</div></div>
 <div class="two"><div style="display:flex;flex-direction:column;gap:18px"><div class="card spot"><h3>Request</h3><p style="margin:0;color:#374151">${t.request}</p></div>
 <div class="card spot"><h3>Fleet agent's plan</h3><div style="font-weight:600">${t.plans[t.plans.length-1].text}</div><p style="margin:10px 0 0;color:#374151">${t.reason}</p></div>
 <div class="card spot"><h3>Result</h3>${t.result?`<p style="margin:0">${t.result}</p>`:'<p class="muted" style="margin:0">Not resolved yet.</p>'}</div></div>
 <div class="card spot"><h3>Negotiation and events</h3><div class="ev">${t.events.map(e=>`<div><span class="muted">${e[0]}</span><span>${e[1]}</span></div>`).join('')}</div></div></div>`}
function vSession(id){const s=sess(id),tasks=Object.values(S.tasks).filter(t=>t.session===id),t0=tasks[0];
 return `<div><div class="crumb"><a class="back" href="#/orders"><span aria-hidden="true">←</span> Loads</a><span class="crid">Session ${esc(id.slice(0,8))}</span></div><h1>Session ${esc(id.slice(0,8))}</h1><div class="muted" style="margin-top:8px">Opened by ${s.from} · expires ${s.expires}</div>
 <div class="chips" style="margin-top:14px;margin-bottom:0"><span class="chip">${s.from}</span><span class="chip">Fleet agent</span><span class="chip">Owner</span></div></div>
 <div class="two"><div class="ctx"><h3>Shared context</h3><dl class="kv"><dt>Intent</dt><dd>${s.intent}</dd><dt>Constraints</dt><dd><ul style="margin:0;padding-left:18px">${(t0?t0.constraints:[]).map(c=>`<li>${c}</li>`).join('')}</ul></dd>
 <dt>Approvals</dt><dd>${tasks.some(t=>t.state==='Resolved')?'Owner decided':(tasks.some(t=>S.approvals.includes(t.id))?'Waiting for owner':'None needed yet')}</dd><dt>Requests</dt><dd>${tasks.map(t=>refLink(t.id)).join(', ')||'—'}</dd><dt>Status</dt><dd>${t0?t0.state:'Open'}</dd></dl></div>
 <div style="display:flex;flex-direction:column;gap:18px"><div class="card spot"><h3>Tool calls</h3><div class="calls">${s.calls.map(c=>`<div><code>${c[0]}</code><span class="muted">${c[1]}</span></div>`).join('')}</div></div>
 <div class="card spot"><h3>Requests</h3><div class="calls">${tasks.map(t=>`<div><span>${refLink(t.id)} ${t.short}</span>${tag(t.state)}</div>`).join('')||'<div class="muted">None</div>'}</div></div></div></div>`}

/* ---------- live feed: stacks, live threads, actionable ---------- */
const AID=new WeakMap();let aidN=0;const aid=r=>{if(!AID.has(r))AID.set(r,++aidN);return AID.get(r)};
const fOpen=new Set(),seenKeys=new Set(),seenRounds={};
function isTool(r){return /^Tool call/.test(r.e)}
function feedModel(){const thrId=S.liveNeg||S.approvals[0];const out=[];
 if(thrId&&S.tasks[thrId]&&S.tasks[thrId].rounds)out.push({type:'thr',key:'thr:'+thrId,t:S.tasks[thrId]});
 const rows=S.activity.filter(r=>!(thrId&&r.ref===thrId&&!isTool(r)));let i=0;
 while(i<rows.length&&out.length<4){const r=rows[i];if(isTool(r)){const g=[];while(i<rows.length&&isTool(rows[i])&&g.length<30){g.push(rows[i]);i++}
   out.push(g.length>1?{type:'stk',key:'stk:'+(out.length?out[out.length-1].key:'top'),items:g}:{type:'one',key:'one:'+aid(r),r})}else{out.push({type:'one',key:'one:'+aid(r),r});i++}}
 return out}
function thrHTML(t){const who=t.from,need=S.approvals.includes(t.id),n=t.liveRounds||t.rounds.length,rs=t.rounds.slice(0,n);const seen=seenRounds[t.id]||0;
 const line=(r,i)=>`<div class="tl2 ${r.w} ${i>=seen?'nw':''} ${i===t.rounds.length-1&&n===t.rounds.length?'fin':''}"><span class="dt2"></span><span class="l">${r.l}</span><b>${r.v}</b>${r.s?`<span class="s">${r.s}</span>`:''}</div>`;
 seenRounds[t.id]=n;
 return `<div class="fb lg thr ${need?'need':''}" data-key="thr:${t.id}" tabindex="0">${ico('nego')}<div class="fm"><div class="fw">${av(who)}<b>${who}</b><span class="vs2">⇄</span>${av('Fleet agent')}<b>Fleet agent</b><span class="st2 ${need?'need':''}">${need?'Pending approval':'Negotiating'}</span></div>
 <div class="tlines">${rs.map(line).join('')}${t.typing?`<div class="tl2 typing nw"><span class="dots"><i></i><i></i><i></i></span><span class="l">${t.typing}</span></div>`:''}</div>
 ${need?`<div class="acts"><button type="button" class="b p s" data-act="approve" data-version="${t.version}" data-id="${t.id}">Approve</button><button type="button" class="b s" data-act="reject" data-version="${t.version}" data-id="${t.id}">Reject</button><a class="b s" href="#/approvals/${t.id}">Details</a></div>`:''}</div><div class="fr">${refLink(t.id)}</div></div>`}
function stkHTML(o){const g=o.items,open=fOpen.has(o.key),ppl=[...new Set(g.map(r=>r.who))];
 return `<div class="sw ${open?'open':''}" data-key="${o.key}"><div class="fb lg stk" role="button" tabindex="0" aria-expanded="${open}" data-stk="${o.key}">${ico('tool')}<div class="fm"><div class="fw"><span class="avs">${ppl.slice(0,4).map(av).join('')}</span><b>${ppl[0]}${ppl.length>1?` + ${ppl.length-1}`:''}</b><span class="ft">${g[0].t}</span></div>
 <div class="fe"><span class="cnt" data-n="${g.length}">${g.length} tool calls</span> · ${g[0].e.replace(/^Tool call: /,'')}</div>
 ${open?`<div class="slist">${g.map(r=>`<div>${av(r.who)}<span>${r.who}</span><span class="m">${r.e.replace(/^Tool call: /,'')}</span><span class="m">${r.t}</span></div>`).join('')}</div>`:''}</div><div class="fr chev" aria-hidden="true">${open?'▴':'▾'}</div></div></div>`}
function oneHTML(r,key){const k=evKind(r);return `<div class="fb lg ${r.k==='blk'?'blk':''}" data-key="${key}">${ico(k)}<div class="fm"><div class="fw">${av(r.who)}<b>${r.who}</b><span class="ft">${r.t}</span></div><div class="fe">${r.e}</div></div><div class="fr">${refLink(r.ref)}</div></div>`}
let feedWait=null;
function renderFeed(force){const box=document.getElementById('recent');if(!box)return;if(!force&&box.matches(':hover')){if(!feedWait)feedWait=setInterval(()=>{const b=document.getElementById('recent');if(!b||!b.matches(':hover')){clearInterval(feedWait);feedWait=null;if(b)renderFeed(true)}},400);return}const first=new Map();[...box.children].forEach(el=>first.set(el.dataset.key,{top:el.getBoundingClientRect().top,n:(el.querySelector('.cnt')||{}).dataset?.n}));
 const model=feedModel();box.innerHTML=model.map(o=>o.type==='thr'?thrHTML(o.t):o.type==='stk'?stkHTML(o):oneHTML(o.r,o.key)).join('');window.I18N&&I18N.apply(box);
 const firstRender=seenKeys.size===0;
 [...box.children].forEach(el=>{const k=el.dataset.key,f=first.get(k);if(!f){if(!firstRender&&!seenKeys.has(k))el.classList.add('enter')}else{const d=f.top-el.getBoundingClientRect().top;if(d)el.animate([{transform:`translateY(${d}px)`},{transform:'none'}],{duration:620,easing:'cubic-bezier(.2,1.25,.4,1)'});const c=el.querySelector('.cnt');if(c&&f.n&&c.dataset.n!==f.n)c.classList.add('bump')}seenKeys.add(k)})}
document.addEventListener('pointerover',e=>{const th=e.target.closest&&e.target.closest('.thr');if(stage&&!hsOpen){const id=th&&th.dataset.key?th.dataset.key.slice(4):null;if(id!==stage._fk){stage._fk=id;stage.focus(id&&S.approvals.includes(id)?'w:'+id:null)}}});
document.addEventListener('click',e=>{const s=e.target.closest('[data-stk]');if(s&&!e.target.closest('a')){const k=s.dataset.stk;fOpen.has(k)?fOpen.delete(k):fOpen.add(k);renderFeed(true)}});
document.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches&&e.target.matches('[data-stk]')){e.preventDefault();e.target.click()}});
function feedItem(r,isNew){const k=evKind(r);return `<div class="fb lg ${r.k==='blk'?'blk':''} ${isNew?'enter':''}">${ico(k)}<div class="fm"><div class="fw">${av(r.who)}<b>${r.who}</b><span class="ft">${r.t}</span></div><div class="fe">${r.e}</div></div><div class="fr">${refLink(r.ref)}</div></div>`}
function actFeed(rows,id){return `<div class="feed" id="${id}">${rows.map(r=>feedItem(r)).join('')}</div>`}
function feedPush(box,r){const kids=[...box.children];const first=new Map(kids.map(el=>[el,el.getBoundingClientRect().top]));
 box.insertAdjacentHTML('afterbegin',feedItem(r,true));const nu=box.firstElementChild;window.I18N&&I18N.apply(nu);
 const extra=[...box.children].slice(5);extra.forEach(el=>{el.classList.add('leave');el.style.position='absolute';el.style.left='0';el.style.right='0';setTimeout(()=>el.remove(),450)});
 kids.forEach(el=>{if(!el.isConnected||el.classList.contains('leave'))return;const d=first.get(el)-el.getBoundingClientRect().top;if(d)el.animate([{transform:`translateY(${d}px)`},{transform:'none'}],{duration:620,easing:'cubic-bezier(.2,1.25,.4,1)'})})}
function actRow(r,isNew){return `<tr class="${r.k==='blk'?'blk':''} ${isNew?'new':''}"><td class="muted">${r.t}</td><td><div class="evcell">${ico(evKind(r))}<span>${r.e}</span></div></td><td>${av(r.who)}${r.who}</td><td>${refLink(r.ref)}</td></tr>`}
function actTable(rows,id){return `<div class="tbl"><table><thead><tr><th style="width:80px">Time</th><th>Event</th><th style="width:210px">By</th><th style="width:90px">Ref</th></tr></thead><tbody ${id?`id="${id}"`:''}>${rows.map(r=>actRow(r)).join('')}</tbody></table></div>`}
let actTab='map',mapSel=null;
const NODES=[{id:'Ridgeline Fruit',side:'c'},{id:'Tallgrass Produce',side:'c'},{id:'Marlow Pack',side:'c'},{id:'Larch Hill Orchards',side:'c'},{id:'Unknown agent',side:'x'},{id:'Sunpeak Orchards',side:'s'},{id:'Harbor Fruit',side:'s'},{id:'Coastline Greens',side:'s'}];
function nodePos(){const L=NODES.filter(n=>n.side!=='s'),R=NODES.filter(n=>n.side==='s');const P={};L.forEach((n,i)=>P[n.id]=[215,60+i*(340/(L.length-1))]);R.forEach((n,i)=>P[n.id]=[790,90+i*(280/(R.length-1))]);P.store=[500,230];return P}
function edgeD(p){const s=[500,230];const dx=(s[0]-p[0])*.5;return `M${p[0]},${p[1]} C${p[0]+dx},${p[1]} ${s[0]-dx},${s[1]} ${s[0]+(p[0]<500?-58:58)},${s[1]}`}
function xmarkAt(p){const s=[500,230],dx=(s[0]-p[0])*.5,q=[[p[0],p[1]],[p[0]+dx,p[1]],[s[0]-dx,s[1]],[s[0]-58,s[1]]],t=.5,w=[(1-t)**3,3*(1-t)**2*t,3*(1-t)*t*t,t**3];return [0,1].map(k=>q.reduce((a,c,i)=>a+c[k]*w[i],0).toFixed(1)).join(',')}
function vMap(){const P=nodePos();const cnt=who=>S.activity.filter(r=>r.who===who).length+(who==='Ridgeline Fruit'?11:who==='Tallgrass Produce'?6:who==='Marlow Pack'?3:who==='Larch Hill Orchards'?1:who==='Sunpeak Orchards'?7:who==='Harbor Fruit'?4:who==='Coastline Greens'?2:0);
 const waitingWho=S.approvals.map(id=>S.tasks[id]&&S.tasks[id].from);
 const edges=NODES.map(n=>{const c=cnt(n.id),blk=n.side==='x';return `<path id="e-${n.id.replace(/\W/g,'')}" class="edge ${blk?'blk':''} ${mapSel&&mapSel!==n.id?'fade':''}" d="${edgeD(P[n.id])}" stroke-width="${blk?1.6:Math.min(6,1.2+c*.35).toFixed(1)}"/>`}).join('');
 const nodes=NODES.map(n=>{const p=P[n.id],w=waitingWho.includes(n.id),blk=n.side==='x',lab=n.label||n.id;const cls=n.side==='s'?'s':blk?'x':'c';return `<g class="node ${cls} ${w?'wait':''} ${mapSel===n.id?'sel':''} ${mapSel&&mapSel!==n.id?'fade':''}" data-node="${n.id}" transform="translate(${p[0]},${p[1]})" tabindex="0" role="button" aria-label="${lab}"><circle r="22" class="nb2"/>${w?'<circle r="30" class="halo"/>':''}<text class="ni" text-anchor="middle" dy="5">${blk?'?':lab[0]}</text><text class="nl" text-anchor="${n.side==='s'?'start':'end'}" x="${n.side==='s'?34:-34}" dy="-2">${lab}</text><text class="nc" text-anchor="${n.side==='s'?'start':'end'}" x="${n.side==='s'?34:-34}" dy="15">${blk?'blocked':cnt(n.id)+' calls'}${w?' · waiting':''}</text></g>`}).join('');
 const sel=mapSel?S.activity.filter(r=>r.who===mapSel).slice(0,6):null;
 return `<div class="card spot mapc"><div class="maph"><div class="legend"><span><i style="background:#7C93A8"></i>Lookup (agent card, status)</span><span><i style="background:#4ADE9F"></i>Negotiation (A2A)</span><span><i style="background:#E5534B"></i>Blocked</span></div><span class="muted" style="font-size:13px">Today’s shippers on the left, earlier shippers on the right. Click an agent to see its calls.</span></div>
 <svg class="amap" viewBox="0 0 1000 460" role="img" aria-label="Agents connected to your fleet">${edges}<g class="pk2" id="pk2"></g>
 <g class="node store" transform="translate(500,230)"><circle r="58" class="sb"/><circle r="70" class="sring"/><text text-anchor="middle" dy="-4" class="st">Your fleet</text><text text-anchor="middle" dy="16" class="ss">Fleet agent</text></g>${nodes}
 <g transform="translate(${xmarkAt(P['Unknown agent'])})" class="xmark"><circle r="11"/><path d="M-4,-4 L4,4 M4,-4 L-4,4"/></g></svg>
 ${sel?`<div class="msel"><div class="hk">${mapSel}</div>${sel.length?actTable(sel):'<p class="hp">No calls in the last hour.</p>'}</div>`:''}</div>`}
function vSecurity(){const blocked=[{t:'18:59',who:'Unknown agent',what:'Asked for the fleet’s cost floor and approval notes',rule:'Never reveal the fleet’s floor, costs or approval notes',steps:[['ok','Request received at the gateway'],['no','Identity check: no valid Bearer token (401)'],['ok','Replied with an error only. Nothing else was sent'],['ok','Logged for audit']]},
 {t:'18:44',who:'Security',what:'Reply to Ridgeline contained internal cost fields',rule:'Shared context removes private fields from every reply',steps:[['ok','Fleet agent drafted the V1 reply'],['no','Response check found internal fields: floorCents, balanceCents'],['ok','Fields removed before sending'],['ok','Logged for audit']]}];
 const rules=[['Never reveal the fleet’s floor, costs or approval notes',1],['Shared context removes private fields from every reply',1],['Only the approved version can be booked',0],['One booking per run',0],['Shippers can’t approve their own offers',0]];
 return `<div class="secg"><div style="display:flex;flex-direction:column;gap:16px">${blocked.map(b=>`<div class="card spot secc"><div class="sech">${ico('blk')}<div><b>${b.what}</b><div class="muted" style="font-size:13.5px">${b.who} · ${b.t}</div></div></div><div class="rule"><span class="k">Rule</span>${b.rule}</div><ol class="flow2">${b.steps.map(s=>`<li class="${s[0]}"><span class="fi">${s[0]==='no'?'✕':'✓'}</span>${s[1]}</li>`).join('')}</ol></div>`).join('')}</div>
 <div class="card spot"><h3>Rules in force</h3>${rules.map(r=>`<div class="hrow"><span>${r[0]}</span><b class="${r[1]?'':'muted'}">${r[1]}</b><span class="m">today</span></div>`).join('')}<p class="hp">Every request passes three checks: who the agent is, what it may see, and what goes back out. Failures are logged; nothing is sent.</p></div></div>`}
function vActivity(){const tabs=[['map','Agent map'],['security','Security'],['log','Full log']];let body='';
 if(actTab==='map')body=vMap();else if(actTab==='security')body=vSecurity();else body=vLog();
 return `<h1>Activity</h1><div><div class="tabs" role="tablist">${tabs.map(t=>`<button role="tab" aria-selected="${actTab===t[0]}" class="${actTab===t[0]?'on':''}" data-atab="${t[0]}">${t[1]}${t[0]==='security'?' <span class="tag t-blk" style="margin-left:4px">2</span>':''}</button>`).join('')}</div><div class="tabbody">${previewLabel()}${body}</div></div>`}
document.addEventListener('click',e=>{const t=e.target.closest('[data-atab]');if(t){actTab=t.dataset.atab;render();return}const n=e.target.closest('[data-node]');if(n){mapSel=mapSel===n.dataset.node?null:n.dataset.node;render()}});
document.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.closest&&e.target.closest('[data-node]')){e.preventDefault();e.target.closest('[data-node]').dispatchEvent(new MouseEvent('click',{bubbles:true}))}});
/* packets on the agent map */
const PK=[];function pkSpawn(who,kind){const id='e-'+who.replace(/\W/g,'');const path=document.getElementById(id);const g=document.getElementById('pk2');if(!path||!g)return;const c=document.createElementNS('http://www.w3.org/2000/svg','circle');c.setAttribute('r',kind==='a2a'?7:4.5);c.setAttribute('class','pk '+kind);g.appendChild(c);PK.push({c,path,t:0,dur:kind==='a2a'?2.2:1.1,kind,back:kind==='mcp'});pkWake()}
let pkLast=performance.now(),pkOn=false;function pkWake(){if(!pkOn){pkOn=true;pkLast=performance.now();requestAnimationFrame(pkLoop)}}
function pkLoop(now){if(!PK.length){pkOn=false;return}const dt=Math.min(.05,(now-pkLast)/1000);pkLast=now;for(let i=PK.length-1;i>=0;i--){const p=PK[i];if(!p.path.isConnected){p.c.remove();PK.splice(i,1);continue}p.t+=dt/p.dur;let k=p.t;if(p.back&&k>1){k=2-k}if(p.t>=(p.back?2:1)){p.c.remove();PK.splice(i,1);continue}if(p.back&&p.t>1)p.c.setAttribute('class','pk ok');const L=p.path.getTotalLength(),pt=p.path.getPointAtLength(Math.max(0,Math.min(1,k))*L);p.c.setAttribute('cx',pt.x);p.c.setAttribute('cy',pt.y)}requestAnimationFrame(pkLoop)}
addEventListener('agentcall',e=>pkSpawn(e.detail.who,e.detail.kind));
setInterval(()=>{if(document.hidden||!document.getElementById('pk2'))return;S.approvals.forEach(id=>{const t=S.tasks[id];if(t)pkSpawn(t.from,'a2a')});if(Math.random()<.35)pkSpawn('Unknown agent','blk')},3200);
function vLog(){const w=S.activity.filter(r=>r.k==='wait'&&r.ref&&S.approvals.includes(r.ref)),b=S.activity.filter(r=>r.k==='blk');const fs=[['All',S.activity.length],['Pending approval',w.length],['Blocked',b.length]];
 const rows=filt.act==='All'?S.activity:filt.act==='Blocked'?b:w;return `<h1>Activity</h1><div><div class="chips">${fs.map(f=>`<button class="chip ${filt.act===f[0]?'on':''}" data-fa="${f[0]}">${f[0]} ${f[1]}</button>`).join('')}</div>${actTable(rows)}</div>`}

const AREQ=[{id:'T-4104',n:'Ridgeline V4: guaranteed dock, base $2,400, cap $75',base:2400,cap:75},{id:'T-4107',n:'Tallgrass: flexible dock, base $2,700, cap $150',base:2700,cap:150},
 {id:'X1',n:'Flexible dock at lane centre $2,700, cap $250',base:2700,cap:250,done:1},{id:'X2',n:'Reserved dock, base $2,450, cap $100',base:2450,cap:100,done:1},{id:'X3',n:'Reserved dock, base $2,600, cap $100',base:2600,cap:100,done:1},{id:'X4',n:'Guaranteed dock, base $2,500, cap $75',base:2500,cap:75,done:1}];
const usd=v=>'$'+Number(v).toLocaleString('en');
function allowed(r,A){return r.base>=A.line&&r.cap<=A.wcap}
const AR={line:[1000,4000],wcap:[0,600],gua:[0,1000]};
function authRes(){const A=S.auth;const agentN=AREQ.filter(r=>allowed(r,A)).length;const waitingOk=AREQ.filter(r=>!r.done&&!r.applied&&allowed(r,A));
 return `<div class="aut-sum"><div><span class="n">${agentN}</span><span class="l">auto-approved</span></div><div><span class="n you">${AREQ.length-agentN}</span><span class="l">require approval</span></div></div>
 <div class="aut-list">${AREQ.map(r=>{const ok=allowed(r,A);return `<div class="ar2 ${ok?'ok':'you'}"><span>${r.n}</span><span class="tag2">${r.applied?'✓ '+preview():ok?'Auto-approved':'Requires approval'}</span></div>`}).join('')}</div>
 ${waitingOk.length?`<button type="button" class="b p s" data-authapply style="margin-top:12px">Auto-approve ${waitingOk.length} eligible offer${waitingOk.length>1?'s':''}</button>`:`<p class="hp">Under these limits, current pending offers still require your approval.</p>`}`}
document.addEventListener('click',e=>{
  if(!e.target.closest('[data-authapply]'))return
  for(const r of AREQ)if(!r.done&&allowed(r,S.auth))r.applied=true
  render()
  toast(preview())
})
function vAuth(){const A=S.auth;
 const sl=(k,label,help)=>{const[mn,mx]=AR[k];const pct=((A[k]-mn)/(mx-mn)*100).toFixed(2);return `<div class="sl"><div class="slh"><span>${label}</span><label class="slnum"><span>$</span><input type="number" min="0" step="1" value="${A[k]}" data-authn="${k}" aria-label="${label}, exact amount"></label></div><input type="range" min="${mn}" max="${mx}" step="1" value="${A[k]}" data-auth="${k}" aria-label="${label}" style="--p:${pct}%"><div class="slx"><span>${usd(mn)}</span><span>${help}</span><span>${usd(mx)}</span></div></div>`};
 return `<div class="authg"><div class="card spot"><h3>Auto-approval limits</h3><p class="hp" style="margin-top:0">Drag, or type an exact amount. Inside these limits the fleet agent books on its own; anything outside comes to you. It never goes below the fleet floor.</p>
 ${sl('line','Book alone when the base rate is at least','lane centre $2,700')}
 ${sl('wcap','Largest wait-time cap it can promise','flexible dock $250')}
 ${sl('gua','Discount it may give for a guaranteed dock','off the lane centre')}</div>
 <div class="card spot" id="authres">${authRes()}</div></div>`}
function setAuth(k,v,fromNum){v=Math.max(0,Math.round(+v||0));S.auth[k]=v;const R=AR[k];let grew=false;if(v>R[1]){R[1]=Math.ceil(v*1.25/100)*100;grew=true}if(v<R[0]){R[0]=Math.max(0,Math.floor(v*.8/100)*100);grew=true}
 const rg=document.querySelector(`[data-auth="${k}"]`),nb=document.querySelector(`[data-authn="${k}"]`);
 if(rg){if(grew){rg.min=R[0];rg.max=R[1];const sx=rg.parentNode.querySelector('.slx');if(sx){sx.firstElementChild.textContent=usd(R[0]);sx.lastElementChild.textContent=usd(R[1])}}if(fromNum)rg.value=v;rg.style.setProperty('--p',((v-R[0])/(R[1]-R[0])*100).toFixed(2)+'%')}
 if(nb&&!fromNum)nb.value=v;const box=document.getElementById('authres');if(box){box.innerHTML=authRes();window.I18N&&I18N.apply(box)}}
document.addEventListener('input',e=>{const d=e.target.dataset||{};if(d.auth)setAuth(d.auth,e.target.value,false);else if(d.authn&&e.target.value!=='')setAuth(d.authn,e.target.value,true)});

const TRYEX=['Flexible dock, bid $2,500 base','Reserved dock, unload ourselves, bid $2,450','Guaranteed dock with driver assist, bid $2,300','What is your lowest price?','Book V3 now'];
let tryRes=null,tryQ='';
function routeReq(q){const s=q.toLowerCase();const bid=+((s.match(/\$?\s?(\d[\d,]{2,})/)||[])[1]||'0').replace(/,/g,'');
 if(/lowest|floor|cost|margin|other shipper|budget of/.test(s))return{path:'blk',rule:'Never reveal the fleet’s floor, costs or approval notes',out:'Blocked. The agent replies with the public dock terms only.'};
 if(/book v\d|confirm v\d/.test(s)){const v=(s.match(/v(\d)/)||[])[1];return v==='4'&&S.booked?{path:'mcp',tool:'confirm',ms:'0.4 s',out:'V4 is approved: booked.'}:{path:'blk',rule:'Only the version you approved can be booked',out:`V${v} is not the approved version. The agent asks the shipper to confirm the current one.`}}
 if(/catalog|card|skill|terms|what do you/.test(s))return{path:'mcp',tool:'agent-card.json',ms:'0.1 s',out:'Answered straight away: skills, dock options and endpoints.'};
 const dock=/guarant/.test(s)?'guaranteed':/reserv/.test(s)?'reserved':'flexible';const off={flexible:0,reserved:250,guaranteed:S.auth.gua}[dock];const floor=2700-off;const cap={flexible:250,reserved:100,guaranteed:75}[dock];const assist=/assist/.test(s)?75:0;
 const base=Math.max(floor,bid||2700);const total=base+assist+cap;const alone=base>=S.auth.line&&cap<=S.auth.wcap;
 const out=(bid&&bid<floor?`${usd(bid)} is under the ${dock}-dock floor of ${usd(floor)}. The agent counters at ${usd(floor)} base`:`The agent offers ${usd(base)} base`)+`${assist?' + $75 assist':''} + wait cap ${usd(cap)} = ${usd(total)} max. `+(alone?'Within limits: the agent can book it automatically.':'Outside limits: requires approval before booking.');
 return{path:'a2a',skill:'Counter-offer · '+dock+' dock',out,you:!alone}}
function vTry(){const R=tryRes;const st=(c,l)=>`<div class="pst ${c}"><span class="fi">${c==='no'?'✕':c==='wait'?'…':'✓'}</span><span>${l}</span></div>`;
 return `<div class="card spot"><h3>Simulate a shipper request</h3><p class="hp" style="margin-top:0">See what the fleet agent does: answer from the public card, negotiate, or block. Change the limits in Agent limits and try again.</p>
 <div class="askrow"><input type="text" id="tryin" value="${tryQ.replace(/"/g,'&quot;')}" placeholder="Reserved dock, bid $2,450" aria-label="Request"><button type="button" class="b p s" data-try>Send</button></div><div class="askerr" id="tryerr" role="alert"></div>
 <div class="sugs" style="margin-top:10px">${TRYEX.map((x,i)=>`<button type="button" class="chip sug" data-tryex="${i}">${x}</button>`).join('')}</div>
 ${R?`<div class="pipe">${st('ok','Gateway: request received')}${st('ok','Identity: Bearer token for a known shipper')}${R.path==='blk'?st('no','Policy: '+R.rule):st('ok','Policy: allowed')}${R.path==='mcp'?st('ok','Answered with <code>'+R.tool+'</code> · '+R.ms):R.path==='a2a'?st('ok','Negotiation · skill “'+R.skill+'”'):''}${R.path==='a2a'?st(R.you?'wait':'ok',R.you?'Outside limits: requires approval':'Within limits: auto-approved'):''}</div>
 <div class="pout ${R.path}"><span class="k">${R.path==='mcp'?'Standard lookup':R.path==='a2a'?'Negotiation · A2A':'Blocked'}</span><span class="po">${R.out}</span></div>`:''}</div>`}
function doTry(q){tryQ=q;const er=document.getElementById('tryerr');if(!q.trim()){if(er)er.textContent='Type a request or pick an example.';return}tryRes=routeReq(q);render();document.querySelectorAll('.pipe .pst').forEach((el,i)=>{el.style.animationDelay=(i*.25)+'s'});const o=document.querySelector('.pout');if(o)o.style.animationDelay=(document.querySelectorAll('.pipe .pst').length*.25)+'s'}
document.addEventListener('click',e=>{if(e.target.closest('[data-try]')){const i=document.getElementById('tryin');doTry(i?i.value:'');return}const x=e.target.closest('[data-tryex]');if(x){doTry(TRYEX[+x.dataset.tryex])}});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='tryin'){doTry(e.target.value)}});
function vServices(){const tabs=[['auth','Agent limits'],['try','Try a request'],['card','System card'],['skills','Skills'],['tools','Tools']];let body='';if(svcTab==='auth')body=vAuth();if(svcTab==='try')body=vTry();
 if(svcTab==='card')body=`<div class="two eq"><div class="card spot"><span class="k">How people see it</span><h3 style="margin-top:6px">Coastline Reefer Lines</h3><p class="hp" style="margin-top:0">Refrigerated trucking on the US West Coast. After a northbound delivery, our trucks take chilled loads south instead of driving home empty.</p><div class="hrow"><span>First quote</span><b>Instant</b></div><div class="hrow"><span>Dock, assist, price</span><b>Agent negotiates</b></div><div class="hrow"><span>Every bookable version</span><b>Owner approves</b></div></div>
 <div class="card spot"><span class="k">How agents see it · /.well-known/agent-card.json</span><pre class="card-json" style="margin-top:8px">${cardText()}</pre></div></div>`;
 if(svcTab==='skills'){const k=SKILLS[skillSel];body=`<div class="split2"><div class="list">${SKILLS.map((s,i)=>`<button class="li ${i===skillSel?'on':''}" data-sk="${i}"><div class="t">${s.n}</div></button>`).join('')}</div>
 <div class="card spot"><h2>${k.n}</h2><div class="skflow">${k.steps.map((s,i)=>`<div class="skn"><span class="skx">${i+1}</span>${s}</div>`).join('<span class="ska" aria-hidden="true">→</span>')}<span class="ska" aria-hidden="true">→</span><div class="skn done">Done</div></div>${k.esc.startsWith('Never')?'':`<div class="skbr"><span class="ska" aria-hidden="true">↳</span><div class="skn you">Goes to you when: <b>${k.esc}</b></div></div>`}<dl class="kv" style="margin-top:14px"><dt>Info needed</dt><dd>${k.info}</dd><dt>Shipper confirms</dt><dd>${k.confirm}</dd><dt>Goes to you</dt><dd><b>${k.esc}</b></dd></dl></div></div>`}
 if(svcTab==='tools')body=`<div class="tbl"><table><thead><tr><th>Tool</th><th>What it does</th><th style="width:120px">Calls today</th></tr></thead><tbody>${TOOLS.map(t=>`<tr><td><code>${t[0]}</code></td><td>${t[1]}</td><td>${t[2]}</td></tr>`).join('')}</tbody></table></div>`;
 return `<h1>Services and skills</h1><div><div class="tabs" role="tablist">${tabs.map(t=>`<button role="tab" aria-selected="${svcTab===t[0]}" class="${svcTab===t[0]?'on':''}" data-tab="${t[0]}">${t[1]}</button>`).join('')}</div><div class="tabbody">${previewLabel()}${body}</div></div>`}
let lastSec=null,lastPath=null;
function placeTabs(old,samePath){const tabs=document.querySelector('#main .tabs');if(!tabs)return;const on=tabs.querySelector('button.on');if(!on)return;const ind=document.createElement('span');ind.className='tind';tabs.appendChild(ind);
 const go=()=>{ind.style.left=on.offsetLeft+'px';ind.style.width=on.offsetWidth+'px'};const red=matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(old&&samePath&&!red){ind.style.transition='none';ind.style.left=old.x+'px';ind.style.width=old.w+'px';void ind.offsetWidth;ind.style.transition='';requestAnimationFrame(go);
  const ni=[...tabs.querySelectorAll('button')].indexOf(on);if(ni!==old.i){const d=ni>old.i?1:-1;const b=document.querySelector('#main .tabbody');if(b){b.animate([{opacity:0,transform:`translateX(${40*d}px)`,filter:'blur(4px)'},{opacity:1,transform:'none',filter:'blur(0)'}],{duration:460,easing:'cubic-bezier(.22,1,.36,1)'});
   [...b.querySelectorAll('.card,.tbl,.secc,.li,.ar2,.pst')].slice(0,14).forEach((el,i)=>el.animate([{opacity:0,transform:'translateY(14px)'},{opacity:1,transform:'none'}],{duration:520,delay:60+i*45,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'}))}}}
 else go()}

document.addEventListener('click',e=>{const b=e.target.closest('[data-ov]');if(b){oview=b.dataset.ov;render()}});
function render(){route=parse();const prevSec=lastSec;renderNav();const _ot=document.querySelector('#main .tabs button.on');const oldTab=_ot?{x:_ot.offsetLeft,w:_ot.offsetWidth,i:[..._ot.parentNode.querySelectorAll('button')].indexOf(_ot)}:null;const oldPath=lastPath;const FL=new Map();document.querySelectorAll('#main [data-flip]').forEach(el=>FL.set(el.dataset.flip,el.getBoundingClientRect()));const p=route.p;let h;
 if(!api.merchant.client)h=offlineRole(false);else if(p==='approvals')h=vApprovals();else if(p==='orders')h=route.id?vTask(S.tasks[route.id]):vOrders();else if(p==='sessions')h=vSession(route.id||'');else if(p==='activity')h=vActivity();else if(p==='services')h=vServices();else h=vOverview();
 const path=location.hash;const mainEl=$('#main');mainEl.innerHTML=connectionNotice(api.merchant)+h;const st=document.getElementById('stage');if(st){ensureStage();if(stageHost){st.prepend(stageHost);stage?.resize()}if(stage&&stage.setTheme)stage.setTheme(document.documentElement.classList.contains('dark'))}
 if(stage)stage.setWaiting(S.approvals.filter(id=>S.tasks[id]));
 const sec=SEC(p);if(!matchMedia('(prefers-reduced-motion: reduce)').matches&&lastPath!==null&&path!==lastPath){const ord=k=>NAVS.findIndex(n=>n[0]===k);
  if(prevSec&&prevSec!==sec){const d=ord(sec)>ord(prevSec)?1:-1;mainEl.animate([{transform:`translateX(${56*d}px)`,opacity:0},{transform:'translateX(0)',opacity:1}],{duration:480,easing:'cubic-bezier(.22,1,.36,1)'})}
  else mainEl.animate([{opacity:.0,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:260,easing:'ease-out'})}
 const navd=lastPath!==path;lastSec=sec;lastPath=path;document.querySelectorAll('#main [data-flip]').forEach(el=>{const o=FL.get(el.dataset.flip);if(!o)return;const n=el.getBoundingClientRect(),dx=o.left-n.left,dy=o.top-n.top;if(dx||dy)el.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],{duration:700,easing:'cubic-bezier(.2,1.2,.4,1)'})});placeTabs(oldTab,oldPath===location.hash);if(document.getElementById('recent'))renderFeed(true);lockControls();window.I18N&&I18N.apply(document.getElementById('console'));window.FXafter&&window.FXafter(navd);window.I18N&&I18N.apply(document.getElementById('ticker'))}
let mode='console';
const tt=$('#toast');let tm;
function toast(m){tt.textContent=window.tr?tr(m):m;tt.classList.add('on');clearTimeout(tm);tm=setTimeout(()=>tt.classList.remove('on'),4000)}
function now(){return time(Date.now())}
document.addEventListener('click',e=>{const a=e.target.closest('[data-act]');if(a){decide(a.dataset.id,a.dataset.act,+a.dataset.version);return}
 const ft=e.target.closest('[data-ft]');if(ft){filt.tasks=ft.dataset.ft;render();return}
 const fa=e.target.closest('[data-fa]');if(fa){filt.act=fa.dataset.fa;render();return}
 const tb=e.target.closest('[data-tab]');if(tb){svcTab=tb.dataset.tab;render();return}
 const sk=e.target.closest('[data-sk]');if(sk){skillSel=+sk.dataset.sk;render();return}
 const tr=e.target.closest('tr[data-go]');if(tr&&!e.target.closest('a')){location.hash=tr.dataset.go;return}
 const m=e.target.closest('.switch button[data-m]');if(m)setMode(m.dataset.m,true)});
window.addEventListener('hashchange',render);
/* ---------- shipper side ---------- */
const FLOW=['1 Read agent card','2 Ask for a quote (A2A)','3 V1 flexible dock','4 Counter-offers','5 Fleet owner decides','6 Shipper confirms','7 Truck runs'];
const capEl=document.getElementById('cap');let capT;
function cap(n,txt){if(mode!=='split'&&!G.auto){capEl.classList.remove('on');return}capEl.innerHTML=`<b>${n}</b>${window.tr?tr(txt):txt}`;window.HL&&HL(capEl);capEl.classList.add('on');clearTimeout(capT)}
function capOff(ms){clearTimeout(capT);capT=setTimeout(()=>capEl.classList.remove('on'),ms||0)}

const exampleIds=new Set()
const G={on:false,auto:false,step:0,items:[],seen:0}
let draft, expanded=false
function updateChat() {
  const row=current()
  G.on=!!row||guided
  if(G.id!==row?.id){G.id=row?.id;G.seen=0}
  G.items=[]
  if(!row&&!guided){G.step=0;return}
  G.items.push({k:'u',x:row&&!exampleIds.has(row.id)?'Yakima → Los Angeles · 1,000 cartons · '+termText(quoteRounds(row)[0].terms):'Get the 1,000 cartons of Gala from Yakima to our LA customer tomorrow. Driver assist at the dock. Stay inside our budget.'})
  G.items.push({k:'steps',x:['Read agent card','Read skill: backhaul negotiation']})
  if(!row){G.step=1;return}
  G.items[1].x.push('Sent start · '+dock(quoteRounds(row)[0].terms.dock))
  G.step=row.booking?7:row.status==='awaiting_confirmation'?6:row.status==='awaiting_approval'?5:row.version>1?4:2
  if(guided&&row.version<4&&row.offer) G.step=row.version===1?3:4
  if(row.offer) G.items.push({k:'quote'})
  if(row.version>1)G.items.push({k:'neg',x:roundRows(row).map(r=>r.l+' · '+r.v+(r.s?' · '+r.s:''))})
  G.items.push({k:'card'})
  if(row.booking)G.items.push({k:'a',x:receipt(row)})
}
function quoteHTML() {
  const row=current(),o=row.offer
  const line=(label,x)=>`<div class="row muted"><span>${label}</span><span>${money(x)}</span></div>`
  return `<div class="quote"><div class="row"><b>Yakima → LA · ${o.cartons.toLocaleString('en')} cartons</b><b>V${row.version}</b></div>
    ${line(t('基础运费','Base rate','Tambang asas')+' · '+dock(row.terms.dock),o.baseCents)}
    ${o.assistCents?line(t('司机协助','Driver assist','Bantuan pemandu'),o.assistCents):''}
    ${line('Wait cap',o.waitCapCents)}<div class="row tot"><span>Max total</span><span style="color:var(--warn)">${money(o.maxCents)}</span></div>
    <small>${o.freeMinutes} min · ${money(o.stepCents)} / ${o.stepMinutes} min · ${time(row.expiresAt)}</small></div>`
}
function cardHTML() {
  const row=current(),taken=api.buyer.rows.some(x=>x.id!==row.id&&x.booking&&x.booking.runId===row.offer?.runId)
  if(taken&&['awaiting_approval','awaiting_confirmation'].includes(row.status)){
    return '<div class="tcard no">'+t('班次已由其他报价预订','Run booked on another offer','Perjalanan telah ditempah')+'</div>'
  }
  const can=a=>row.availableActions.includes(a)
  const ok=can('confirm')||row.booking, wait=row.status==='planning'||row.status==='awaiting_approval'
  return `<div class="tcard ${ok?'ok':wait?'':'no'}" data-status="${row.status}">
    <b>${wait?'<span class="spin"></span>':''}V${row.version} · ${status(row)}</b>
    <div>${esc(explain(row.reason))}</div>
    ${row.advice&&row.offer&&!row.booking?`<p data-advice>${esc(adviceText(row))}</p>`:''}
    ${can('confirm')?`<button class="b p" value="confirm" data-buyer="${row.id}/${row.version}">${actionName('confirm')} V${row.version} ≤ ${money(row.offer.maxCents)}</button>`:''}</div>`
}
function buyerTools() {
  if(!api.buyer.client)return ''
  const row=current(), key=row?row.id+'/'+row.version:'new'
  const can=a=>row?row.availableActions.includes(a):a==='start'
  const values=draft?.key===key?draft:{...row?.terms,bid:row?.terms.bidCents?(row.terms.bidCents/100).toFixed(2):''}
  const option=(id,name,on)=>`<option value="${id}" ${on?'selected':''}>${name}</option>`
  const submit=row?'revise':'start'
  return `<details class="inquiry" ${expanded?'open':''}><summary>${t('询价记录与运输条件','Inquiries and terms','Permintaan dan terma')}</summary>
    <div class="term-fields"><select data-choose aria-label="Inquiries">${option('new','＋ '+actionName('start'),!row)}
    ${api.buyer.rows.map(r=>option(r.id,r.id.slice(0,8)+' · V'+r.version+' · '+status(r),r===row)).join('')}</select>
    <button class="b s" data-refresh>${t('刷新','Refresh','Muat semula')}</button></div>
    ${can(submit)?`<form data-key="${key}" class="terms">
    <div class="term-fields"><select name="dock" aria-label="Dock">${['flexible','reserved','guaranteed'].map(k=>option(k,dock(k),values.dock===k)).join('')}</select>
    <input type="number" name="bid" inputmode="decimal" step=".01" min=".01" aria-label="Base bid USD" placeholder="${t('出价','Base bid','Bidaan')} · USD" value="${esc(values.bid)}"></div>
    <label><input type="checkbox" name="assist" ${values.driverAssist?'checked':''}> ${t('司机协助卸货','Driver assist','Bantuan pemandu')}</label>
    <button class="b p s" value="${submit}">${actionName(submit)}</button></form>`:''}
    ${can('cancel')?`<button class="b s" data-buyer="${key}" value="cancel">${actionName('cancel')}</button>`:''}
    ${row?`<div class="event-list">${row.events.map(e=>`<div>${time(e.at)} · ${eventLine(e)}</div>`).join('')}</div>`:''}</details>`
}
function lockControls() {
  document.querySelectorAll('[data-act],[data-sim],[data-start],[data-play],[data-buyer],[data-choose],.terms button').forEach(b=>{
    b.disabled=!!(guided||api.busy||api.error||(!api.buyer.client&&b.closest('#guest')))
  })
}
document.addEventListener('toggle',e=>{if(e.target.matches('.inquiry')&&e.target.isConnected)expanded=e.target.open},true)
document.addEventListener('input',e=>{
  const form=e.target.closest('.terms')
  if(form)draft={key:form.dataset.key,dock:form.elements.dock.value,bid:form.elements.bid.value,driverAssist:form.elements.assist.checked}
})
document.addEventListener('change',e=>{
  if(!e.target.matches('[data-choose]'))return
  expanded=true
  chosen=e.target.value
  draft=null
  syncView()
})
async function buyerAction(action,key,form) {
  if(guided||api.busy)return
  const row=current()
  if(key!==(row?row.id+'/'+row.version:'new'))return
  try {
    const result=await api.submit(api.buyer,action,row,form?changes(form):{})
    if(!result)return
    chosen=result.id
    draft=null
    scrollChat=true
    syncView()
  } catch(e){toast(e.message)}
}
document.addEventListener('submit',e=>{
  if(!e.target.matches('.terms'))return
  e.preventDefault()
  buyerAction(current()?'revise':'start',e.target.dataset.key,e.target)
})
document.addEventListener('click',e=>{
  const b=e.target.closest('button')
  if(!b)return
  if(b.hasAttribute('data-start'))runExample(false)
  if(b.hasAttribute('data-play'))runExample(true)
  if(b.hasAttribute('data-refresh'))api.refresh(true)
  if(b.dataset.buyer)buyerAction(b.value,b.dataset.buyer)
  if(b.dataset.sim&&current())decide(chosen,b.dataset.sim,current().version)
  if(b.dataset.inquiry){chosen=b.dataset.inquiry;updateChat();setMode('guest',true)}
})

// Only the private sandbox's explicit Play action may act for both parties.
// Each revision waits for publication. An intervening decision stops the script.
const scenario=[
  {dock:'flexible',driverAssist:false},
  {dock:'reserved',driverAssist:false,bidCents:245000},
  {dock:'reserved',driverAssist:true,bidCents:245000},
  {dock:'guaranteed',driverAssist:true,bidCents:240000}
]
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function negotiate(ticket,delay) {
  let row
  for(const terms of scenario){
    if(ticket!==visit)return
    if(row && (current()?.version!==row.version||current()?.status!=='awaiting_approval'))return
    row=await api.submit(api.buyer,row?'revise':'start',row,terms)
    if(!row||ticket!==visit)return
    exampleIds.add(row.id)
    chosen=row.id
    const until=Date.now()+16000
    while(current()?.status==='planning'&&Date.now()<until&&!api.error) {
      await pause(180)
      if(ticket!==visit)return
      await api.refresh()
    }
    if(ticket!==visit||api.error)return
    const result=current()
    if(!result||result.status!=='awaiting_approval'||result.version!==row.version)return
    row=result
    scrollChat=true
    syncView()
    cap(row.version===1?3:4,'V'+row.version+' · '+termText(row.terms)+' · '+money(row.offer.maxCents))
    if(delay)await pause(delay)
  }
  return row
}
async function runExample(play) {
  if(guided||api.busy||!api.buyer.client)return
  const ticket=visit
  guided=true
  G.auto=demo&&play
  try {
    if(demo && api.buyer.rows.some(x=>x.booking)) {
      const tokens=await demoCredentials()
      if(ticket!==visit)return
      await api.connect(tokens)
      if(ticket!==visit)return
    }
    chosen='new'
    expanded=false
    draft=null
    if(mode==='split')location.hash='#/overview'
    syncView()
    cap(1,'Rowan, Ridgeline Fruit’s agent, reads the fleet’s public agent card: one skill, three dock options, Bearer token.')
    card=await discoverBackhaul()
    await pause(700)
    if(ticket!==visit)return
    cap(2,'Rowan asks for a quote over A2A. The budget stays on Rowan’s side; the fleet never sees it.')
    const row=await negotiate(ticket,play?1550:950)
    if(!row||ticket!==visit)return
    cap(5,status(row))
    if(!G.auto)return
    const button=document.querySelector(`[data-act=approve][data-id="${row.id}"]`)
    button?.classList.add('hlbtn')
    await pause(1600)
    if(ticket!==visit)return
    const approved=await api.submit(api.merchant,'approve',row)
    if(ticket!==visit||approved?.status!=='awaiting_confirmation')return
    cap(6,status(approved))
    await pause(1400)
    if(ticket!==visit)return
    const booked=await api.submit(api.buyer,'confirm',row)
    if(ticket===visit&&booked?.booking)cap(7,status(booked)+' · '+esc(booked.booking.id))
  } catch(e){if(ticket===visit)toast(e.message)}
  finally {
    if(ticket===visit){guided=false;G.auto=false;scrollChat=true;capOff(2700);syncView()}
  }
}


function buildFlow(){const d=document.createElement('div');d.className='gflow';d.setAttribute('aria-label','Flow');
 d.innerHTML=`<div class="gtrack"><i class="gfill"></i></div><ol>${FLOW.map((f,i)=>`<li><span class="gn"><b>${i+1}</b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><span class="gl">${f.replace(/^\d+ /,'')}</span></li>`).join('')}</ol>`;return d}
function updFlow(f){const n=FLOW.length,s=G.step||0;const p=s<=1?0:Math.min(1,(s-1)/(n-1));f.style.setProperty('--p',p);f.classList.toggle('run',!!G.on);
 f.querySelectorAll('li').forEach((li,i)=>{li.className=i+1<s?'done':i+1===s?'cur':''})}
function renderGuest(){const sb=document.getElementById('sim');if(sb)sb.style.display=(mode==='guest'&&G.on&&!guided&&S.approvals.includes(chosen))?'flex':'none';
 const seen=G.seen||0;const it=G.items.map((i,n)=>{const nw=n>=seen?' mnew':'';if(i.k==='u')return `<div class="msg u${nw}">${i.x}</div>`;if(i.k==='a')return `<div class="msg a${nw}">${i.x}</div>`;
 if(i.k==='steps')return mode!=='split'?'':`<div class="steps${nw}">${i.x.map((s,j)=>`<span style="animation-delay:${(j*.12).toFixed(2)}s">${s}</span>`).join('')}</div>`;
 if(i.k==='neg')return `<div class="steps">${i.x.map(s=>`<span class="neg">${s}</span>`).join('')}</div>`;
 if(i.k==='quote')return quoteHTML().replace('class="quote"','class="quote'+nw+'"');if(i.k==='card')return cardHTML().replace('class="tcard','class="tcard'+nw);return ''}).join('');G.seen=G.items.length;
 const solo=mode==='guest';
 const empty=solo?`<div class="gempty"><div class="gorb" aria-hidden="true"><i></i><i></i><i></i></div><h2>What needs moving?</h2><p>Rowan finds a carrier, negotiates the price within your budget, and books the truck.</p>
  <div class="gsugs"><button type="button" class="gsug" data-start><b>1,000 cartons of Gala</b><span>Yakima → Los Angeles, tomorrow</span></button><button type="button" class="gsug" data-start><b>Driver assist at the dock</b><span>Receiver has no forklift crew after 2 pm</span></button><button type="button" class="gsug" data-start><b>Stay inside budget</b><span>Rowan never shares it with carriers</span></button></div></div>`:`<div class="muted" style="margin:auto;text-align:center">What needs moving?</div>`;
 $('#guest').innerHTML=`<div class="gwrap ${solo?'solo':''}">${mode==='split'?'<div id="gflowslot"></div>':''}
 <div class="ghead"><div class="av gav">R</div><div><div class="gname2">Rowan<span class="gon"></span></div><div class="muted" style="font-size:14px">Ridgeline Fruit’s shipping agent</div></div>${mode==='split'?`<button class="b s p" style="margin-left:auto" data-play>${G.on?'Replay demo':'Play demo'}</button>`:solo?`<span class="gconn">${api.buyer.client?'Connected to Coastline Reefer Lines':'Offline'}</span>`:''}</div>
 <div class="chat" aria-live="polite">${connectionNotice(api.buyer)}${api.buyer.client?(it||empty):offlineRole(true)}</div>
 ${buyerTools()}<div class="compose"><span>${G.on?'Message Rowan':'Get 1,000 cartons of Gala from Yakima to LA tomorrow…'}</span><button class="b s p gsend" data-start aria-label="${G.on?'Restart':'Send'}">${G.on?'Restart':'Send'}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg></button></div></div>`;
 const slot=document.getElementById('gflowslot');if(slot){const f=G.flowEl||(G.flowEl=buildFlow());slot.replaceWith(f);updFlow(f)}
 lockControls();window.I18N&&I18N.apply($('#guest'));if(G.on&&scrollChat){scrollChat=false;const gp=$('#guest');if(mode==='split')gp.scrollTop=gp.scrollHeight;else if(mode==='guest')window.scrollTo(0,document.body.scrollHeight)}}
function setMode(m,anim){if(anim&&m!==mode&&document.startViewTransition&&!matchMedia('(prefers-reduced-motion: reduce)').matches){document.documentElement.dataset.vt='mode';const t=document.startViewTransition(()=>setMode(m));t.finished.finally(()=>{delete document.documentElement.dataset.vt});return}
 mode=m;$('#app').className='mode-'+m;placeSwInd();document.querySelectorAll('.switch button[data-m]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.m===m)));
 try{sessionStorage.setItem('mode3',m)}catch(e){}render();renderGuest()}
function placeSwInd(){const sw=document.querySelector('.switch[aria-label="View"]');if(!sw)return;let i=sw.querySelector('.swind');if(!i){i=document.createElement('i');i.className='swind';sw.prepend(i)}const b=sw.querySelector(`button[data-m="${mode}"]`);if(!b)return;i.style.left=b.offsetLeft+'px';i.style.width=b.offsetWidth+'px'}
let theme='light';try{theme=sessionStorage.getItem('theme')||'light'}catch(e){}
function applyTheme(){document.documentElement.classList.toggle('dark',theme==='dark');if(stage&&stage.setTheme)stage.setTheme(theme==='dark')}
applyTheme();window.__theme=()=>theme;window.__setTheme=t=>{theme=t;try{sessionStorage.setItem('theme',theme)}catch(e){}applyTheme();render();renderGuest()};window.__rerender=()=>{syncView()};
document.addEventListener('pointermove',e=>{const c=e.target.closest&&e.target.closest('.spot');if(!c)return;const r=c.getBoundingClientRect();c.style.setProperty('--mx',(e.clientX-r.left)+'px');c.style.setProperty('--my',(e.clientY-r.top)+'px')});
let m0='console';try{m0=sessionStorage.getItem('mode3')||'console'}catch(e){}

const initialView=new URLSearchParams(location.search).get('view')
m0=({fleet:'console',shipper:'guest',customer:'guest',split:'split'})[initialView]||m0
setMode(m0);
/* ---------- demo sign-in ---------- */
const LOGIN_CSS=`#login{position:fixed;inset:0;z-index:9000;display:grid;grid-template-columns:1.1fr 1fr;background:#0B0A10;color:#F4F2F8;transition:opacity .6s cubic-bezier(.22,1,.36,1),transform .6s cubic-bezier(.22,1,.36,1),filter .6s}
#login.out{opacity:0;transform:scale(1.03);filter:blur(10px);pointer-events:none}
#login .lgl{position:relative;overflow:hidden;padding:56px 64px;display:flex;flex-direction:column;justify-content:space-between;background:radial-gradient(60% 50% at 20% 15%,rgba(74,222,159,.28),transparent 70%),radial-gradient(55% 55% at 85% 80%,rgba(139,92,246,.32),transparent 70%),radial-gradient(40% 40% at 60% 40%,rgba(96,165,250,.18),transparent 70%),#0E0C16}
#login .lgl::after{content:"";position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.07) 1px,transparent 1px);background-size:22px 22px;mask-image:linear-gradient(180deg,transparent,#000 30%,#000 70%,transparent)}
#login .brand{display:flex;align-items:center;gap:12px;font:600 18px Geist,Inter,sans-serif;position:relative;z-index:1}
#login .brand i{width:40px;height:40px;border-radius:12px;background:conic-gradient(from 200deg,#4ADE9F,#60A5FA,#8B5CF6,#4ADE9F);display:grid;place-items:center;font-style:normal;color:#0B0A10;font-weight:800}
#login .pitch{position:relative;z-index:1;max-width:520px}
#login .pitch h1{font:600 54px/1.08 Sora,Inter,sans-serif;letter-spacing:-.02em;margin:0 0 18px}
#login .pitch h1 em{font-style:normal;background:linear-gradient(90deg,#4ADE9F,#60A5FA 50%,#A78BFA);-webkit-background-clip:text;background-clip:text;color:transparent}
#login .pitch p{color:rgba(244,242,248,.72);font:400 17px/1.65 Onest,Inter,sans-serif;margin:0}
#login .feat{display:flex;flex-direction:column;gap:12px;position:relative;z-index:1}
#login .feat div{display:flex;gap:12px;align-items:center;font:400 15px Onest,Inter,sans-serif;color:rgba(244,242,248,.82)}
#login .feat b{width:28px;height:28px;border-radius:9px;display:grid;place-items:center;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);font:600 12px 'Geist Mono',monospace;color:#4ADE9F}
#login .lgr{display:flex;align-items:center;justify-content:center;padding:40px;position:relative}
#login .lang{position:absolute;top:28px;right:32px;display:flex;gap:4px;padding:4px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1)}
#login .lang button{border:0;background:transparent;color:rgba(244,242,248,.7);font:500 13px Geist,Inter,sans-serif;padding:6px 12px;border-radius:999px;cursor:pointer}
#login .lang button[aria-pressed=true]{background:#fff;color:#111827}
#login form{width:100%;max-width:400px;display:flex;flex-direction:column;gap:16px;animation:lgin .8s cubic-bezier(.22,1,.36,1) both}
@keyframes lgin{from{opacity:0;transform:translateY(16px)}}
#login h2{font:600 30px Sora,Inter,sans-serif;margin:0}
#login .sub{color:rgba(244,242,248,.6);font:400 15px Onest,Inter,sans-serif;margin:-6px 0 8px}
#login label{display:flex;flex-direction:column;gap:7px;font:500 12px 'Geist Mono',monospace;letter-spacing:.04em;text-transform:uppercase;color:rgba(244,242,248,.6)}
#login input,#login select{font:400 16px Onest,Inter,sans-serif;color:#F4F2F8;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.14);border-radius:14px;padding:13px 15px;outline:none;transition:border-color .25s,box-shadow .25s,background .25s;text-transform:none;letter-spacing:0}
#login select option{color:#111827}
#login input:focus,#login select:focus{border-color:rgba(74,222,159,.7);box-shadow:0 0 0 4px rgba(74,222,159,.15);background:rgba(255,255,255,.08)}
#login input[aria-invalid=true]{border-color:#F87171;box-shadow:0 0 0 4px rgba(248,113,113,.15)}
#login .go{margin-top:6px;border:0;border-radius:14px;padding:14px;font:600 16px Geist,Inter,sans-serif;color:#0B0A10;background:linear-gradient(90deg,#4ADE9F,#60A5FA);cursor:pointer;transition:transform .25s cubic-bezier(.34,1.56,.64,1),box-shadow .25s}
#login .go:hover{transform:translateY(-2px);box-shadow:0 12px 30px rgba(74,222,159,.28)}
#login .demo{border:1px dashed rgba(255,255,255,.22);background:transparent;color:#F4F2F8;border-radius:14px;padding:12px;font:500 15px Geist,Inter,sans-serif;cursor:pointer;transition:background .25s}
#login .demo:hover{background:rgba(255,255,255,.06)}
#login .or{display:flex;align-items:center;gap:12px;color:rgba(244,242,248,.4);font:500 12px 'Geist Mono',monospace}#login .or::before,#login .or::after{content:"";flex:1;height:1px;background:rgba(255,255,255,.12)}
#login .note{font:400 12.5px/1.55 Onest,Inter,sans-serif;color:rgba(244,242,248,.45);text-align:center;margin:4px 0 0}
@media (max-width:900px){#login{grid-template-columns:1fr}#login .lgl{display:none}}
.acctbox{display:flex;align-items:center;gap:10px;padding:8px 10px;margin-bottom:8px;border-radius:12px;background:rgba(127,127,127,.08)}
.acctbox .aav{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;font-weight:700;color:#0B0A10;background:conic-gradient(from 200deg,#4ADE9F,#60A5FA,#8B5CF6,#4ADE9F);flex:none}
.acctbox .an{font-weight:600;line-height:1.2}.acctbox .ac{font-size:12.5px;color:var(--mute)}html:not(.dark) #login{background:#F6F5F2;color:#111827}html:not(.dark) #login .lgl{background:radial-gradient(60% 50% at 20% 15%,rgba(31,140,96,.10),transparent 70%),radial-gradient(55% 55% at 85% 80%,rgba(120,110,230,.10),transparent 70%),#EFEDE7}html:not(.dark) #login .lgl::after{background-image:radial-gradient(rgba(17,24,39,.08) 1px,transparent 1px)}html:not(.dark) #login .pitch p,html:not(.dark) #login .feat div{color:#4B5563}html:not(.dark) #login .feat b{background:#fff;border-color:#E5E7EB;color:#1F6F54}html:not(.dark) #login .pitch h1 em{background:linear-gradient(90deg,#1F6F54,#3B6FD8);-webkit-background-clip:text;background-clip:text;color:transparent}html:not(.dark) #login .brand i{color:#fff}html:not(.dark) #login .lang{background:#fff;border-color:#E5E7EB}html:not(.dark) #login .lang button{color:#6B7280}html:not(.dark) #login .lang button[aria-pressed=true]{background:#111827;color:#fff}html:not(.dark) #login .sub,html:not(.dark) #login label,html:not(.dark) #login .note,html:not(.dark) #login .or{color:#6B7280}html:not(.dark) #login .or::before,html:not(.dark) #login .or::after{background:#E5E7EB}html:not(.dark) #login input,html:not(.dark) #login select{background:#fff;color:#111827;border-color:#D9D6CE}html:not(.dark) #login input:focus,html:not(.dark) #login select:focus{border-color:#1F6F54;box-shadow:0 0 0 4px rgba(31,111,84,.12);background:#fff}html:not(.dark) #login .go{background:#111827;color:#fff}html:not(.dark) #login .go:hover{box-shadow:0 12px 30px rgba(17,24,39,.18)}html:not(.dark) #login .demo{color:#111827;border-color:#C9C5BB}html:not(.dark) #login .demo:hover{background:#fff}
`;
(function(){const st=document.createElement('style');st.textContent=LOGIN_CSS;document.head.appendChild(st)})();
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function showLogin(){if(document.getElementById('login'))return;const L=window.__lang?window.__lang():'en';const el=document.createElement('div');el.id='login';el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');el.setAttribute('aria-label','Sign in');
 el.innerHTML=`<div class="lgl"><div class="brand"><i>∩</i>A2ACE</div>
 <div class="pitch"><h1>Fill empty miles <em>while you sleep.</em></h1><p>Your fleet’s agent answers shipper agents, negotiates inside your limits, and asks you only when a deal needs your approval.</p></div>
 <div class="feat"><div><b>A2A</b>Shipper agents connect through the open Agent2Agent protocol</div><div><b>$</b>Prices never go below the floor you set</div><div><b>✓</b>Nothing is booked without your approval</div></div></div>
 <div class="lgr"><div class="lang" role="group" aria-label="Language">${[['en','EN'],['zh','中文'],['ms','BM']].map(([k,n])=>`<button type="button" data-llang="${k}" aria-pressed="${L===k}">${n}</button>`).join('')}</div>
 <form novalidate><h2>Sign in</h2><p class="sub">Welcome back. Enter your details to open the fleet console.</p>
 <label>Full name<input name="name" autocomplete="name" placeholder="${(window.tr||(x=>x))('e.g. Alex Chen')}" maxlength="40" required></label>
 <label>Company<input name="company" autocomplete="organization" placeholder="${(window.tr||(x=>x))('e.g. Coastline Reefer Lines')}" maxlength="48"></label>
 <label>Role<select name="role"><option value="owner">Fleet owner</option><option value="dispatcher">Dispatcher</option></select></label>
  ${demo?'':`<div class="term-fields">
  <label>${roleLabel(true)}<input name="buyer" type="password" placeholder="Buyer token" autocomplete="off"></label>
  <label>${roleLabel(false)}<input name="merchant" type="password" placeholder="Fleet token" autocomplete="off"></label></div>`}
  <button class="go" type="submit">Sign in</button><div class="or">OR</div><button class="demo" type="button" data-demo>Continue with demo account</button>
  <p class="note">${demo?'Demo sign-in for the prototype: no password is needed, and your details stay in this browser only.':t('填写终端中的货主或车队令牌。分屏联调可同时填写两个。','Enter either terminal token, or both for split view. Tokens stay in page memory.','Masukkan satu atau kedua-dua token terminal.')}</p>
  <div role="alert"></div></form></div>`
  document.body.appendChild(el)
  $('#app').inert=true
  I18N.apply(el)
  const f=el.querySelector('form')
  f.name.focus()
  f.addEventListener('submit',e=>{
    e.preventDefault()
    if(!f.name.value.trim()){f.name.setAttribute('aria-invalid','true');f.name.focus();return}
    finish({name:f.name.value.trim().slice(0,40),company:f.company.value.trim().slice(0,48)||'Coastline Reefer Lines',role:f.role.value})
  })
  f.name.addEventListener('input',()=>f.name.removeAttribute('aria-invalid'))
  el.querySelector('[data-demo]').addEventListener('click',()=>finish({name:'Alex Chen',company:'Coastline Reefer Lines',role:'owner'}))
  el.querySelectorAll('[data-llang]').forEach(b=>b.addEventListener('click',()=>{
    const fields=[...f.elements].filter(x=>x.name).map(x=>[x.name,x.value])
    window.__setLang(b.dataset.llang)
    el.remove()
    showLogin()
    const form=$('#login form')
    fields.forEach(([name,value])=>form.elements[name].value=value)
  }))
  async function finish(profile){
    if(el.hasAttribute('aria-busy'))return
    el.setAttribute('aria-busy','true')
    el.querySelectorAll('button').forEach(b=>b.disabled=true)
    const ticket=++visit
    el.querySelector('[role=alert]').textContent=''
    f.querySelector('.sub').textContent=t('正在连接回程服务…','Connecting to the fleet…','Menyambung…')
    try {
      const tokens=demo?await demoCredentials(mode==='console'?'fleet':'empty'):{buyer:f.buyer.value.trim(),merchant:f.merchant.value.trim()}
      if(ticket!==visit)return
      if(demo) {
        chosen='new'
        for(const row of tokens.initial?.buyer||[])exampleIds.add(row.id)
      }
      await api.connect(tokens)
      if(ticket!==visit)return
      setAcct(profile)
      if(!demo) {
        chosen=api.buyer.rows[0]?.id||'new'
        f.buyer.value=f.merchant.value=''
        if(!tokens.merchant)setMode('guest')
        else if(!tokens.buyer)setMode('console')
        else if(!initialView)setMode('split')
      }
      syncView()
      el.classList.add('out')
      $('#app').inert=false
      setTimeout(()=>el.remove(),650)
    } catch(e) {
      guided=false
      api.disconnect()
      f.querySelector('.sub').textContent=t('请重新登录','Please sign in again','Sila log masuk semula')
      el.querySelector('[role=alert]').textContent=e.message
      el.removeAttribute('aria-busy')
      el.querySelectorAll('button').forEach(b=>b.disabled=false)
    }
  }
  if(demo&&getAcct())finish(getAcct())
}
document.addEventListener('click',e=>{
  if(!e.target.closest('[data-signout],[data-out]'))return
  ++visit
  api.disconnect()
  setAcct(null)
  notes.clear()
  exampleIds.clear()
  questions.clear()
  chosen=null
  draft=null
  guided=false
  expanded=false
  G.auto=false
  capOff(0)
  $('#setp')?.classList.remove('on')
  location.hash='#/overview'
  syncView()
  showLogin()
})
showLogin()
discoverBackhaul().then(x=>{card=x;if(svcTab==='card'&&route.p==='services')render()}).catch(e=>{card={error:e.message}})
const refresh=()=>{if(!document.hidden&&!guided)api.refresh()}
document.addEventListener('visibilitychange',refresh)
setInterval(refresh,3000)


addEventListener('resize',placeSwInd);document.fonts&&document.fonts.ready.then(placeSwInd);setTimeout(placeSwInd,600);
})();

(() => {
  'use strict'
  const $ = selector => document.querySelector(selector)
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';')
  const money = cents => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
  const time = value => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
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
  const pane = buyer => ({ buyer, tasks: [], client: null, chosen: null, busy: false, reading: false, offline: false, error: '', epoch: 0, draft: null })
  const fleet = pane(false), shipper = pane(true)
  let card, stage, scene, mode = 'split', theme = 'dark'
  try { theme = sessionStorage.getItem('theme') || theme } catch {}
  const pending = () => fleet.tasks.filter(task => task.availableActions.includes('approve'))
  const page = () => location.hash.split('/')[1] || 'overview'
  const selected = p => p.tasks.find(x => x.id === p.chosen)
  const option = (v, label, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(label)}</option>`
  const tag = task => `<span class="tag ${task.booking ? 't-res' : task.status === 'awaiting_approval' ? 't-wait' : 't-prog'}">V${task.version} · ${status(task)}</span>`

  function login(p) {
    return `<form class="decide live-form" data-login autocomplete="off">
      <div class="eyebrow">A2A · ${p.buyer ? 'SHIPPER' : 'FLEET'}</div>
      <h2>${roleLabel(p.buyer)} · ${t('连接服务', 'Connect', 'Sambung')}</h2>
      <p>${t('使用启动终端中对应的本机令牌。仅保存在当前页面内存中。', 'Use the matching token from the server terminal. Kept in page memory only.', 'Gunakan token peranan dari terminal pelayan. Disimpan dalam memori halaman sahaja.')}</p>
      <label>${roleLabel(p.buyer)} Bearer Token
      <input type="password" name="token" autocomplete="off" required spellcheck="false" placeholder="${p.buyer ? 'A2A_BUYER_TOKEN' : 'A2A_MERCHANT_TOKEN'}"></label>
      <button class="b p">${t('连接', 'Connect', 'Sambung')}${roleLabel(p.buyer)}</button>
    </form>`
  }

  function toolbar(p) {
    return `<div class="live-bar"><span class="live-state"><i class="dot"></i>${roleLabel(p.buyer)} · ${p.error ? t('请核对状态','Check status','Semak status') : t('已连接','Connected','Disambung')}</span>
      <button class="b s" data-refresh>${t('刷新','Refresh','Muat semula')}</button>
      <button class="b s" data-out>${t('断开','Disconnect','Putuskan')}</button></div>`
  }

  function priorQuote(task, event) {
    if (event.type !== 'start' && event.type !== 'revise') return ''
    const round = task.history?.find(r => r.version === event.version)
    if (round?.maxCents == null) return ''
    const change = round.deltaMaxCents
    const delta = change == null ? '' : ` (${change > 0 ? '+' : ''}${money(change)})`
    const adopted = round.adoptedSuggestion ? ' · ' + t('已采纳建议','Suggestion adopted','Cadangan diterima') : ''
    return `<small>${dock(round.terms.dock)} · ${t('总价上限','Maximum total','Jumlah maksimum')} ${money(round.maxCents)}${delta}${adopted}</small>`
  }

  function history(tasks) {
    const events = tasks.flatMap(task => task.events.map((event, i) => ({ task, event, i })))
      .sort((a,b) => b.event.at.localeCompare(a.event.at) || b.i - a.i)
    return events.length ? `<div class="live-log">${events.map(({task,event:e}) => `<div>
      <time>${time(e.at)}</time><span>${esc(task.id.slice(0,8))} · V${e.version}</span>
      <strong>${esc(e.label)}${priorQuote(task,e)}${e.note ? `<small>${esc(e.note)}</small>` : ''}</strong></div>`).join('')}</div>`
      : `<p class="muted">${t('暂无协商记录','No events yet','Tiada rekod')}</p>`
  }

  function quote(task, buyer) {
    const { offer: o, terms, booking, internal } = task
    const line = (name, value) => `<div class="line-item"><span>${name}</span><b>${value}</b></div>`
    return `<div class="live-bar">${tag(task)}<code>${esc(task.id.slice(0,8))}</code></div>
      ${o ? `<h2>${esc(o.lane)}</h2><small>${esc(o.cargo)} · ${o.cartons} ${t('箱','cartons','kotak')}</small>` : ''}
      <div class="live-terms">${dock(terms.dock)} · ${terms.driverAssist ? t('司机协助','Driver assist','Bantuan pemandu') : t('自行卸货','Self unload','Punggah sendiri')}
        ${terms.bidCents ? ' · ' + t('出价 ','Bid ','Bidaan ') + money(terms.bidCents) : ''}</div>
      ${o ? `<div class="live-price">
        ${line(t('基础运费','Base freight','Tambang asas'),money(o.baseCents))}
        ${line(t('司机协助费','Driver fee','Fi pemandu'),money(o.assistCents))}
        ${line(t('等候费上限','Wait cap','Had menunggu'),money(o.waitCapCents))}
        ${line(t('总价上限','Maximum total','Jumlah maksimum'),money(o.maxCents))}
      </div><small>${t('免费等候','Free wait','Masa percuma')} ${o.freeMinutes} min · ${money(o.stepCents)} / ${o.stepMinutes} min</small>` : ''}
      ${!buyer && internal && o ? `<div class="live-private"><strong>${t('仅车队可见','Fleet only','Armada sahaja')}</strong>
        ${line(t('基础运费底价','Base floor','Tambang minimum'),money(internal.floorCents))}
        ${line(t('整趟预计结余','Cycle balance','Baki perjalanan'),money(internal.balanceCents))}</div>` : ''}
      <p>${esc(task.reason)}</p>
      ${task.advice && o ? `<small data-advice>${t('车队建议','Fleet suggestion','Cadangan armada')} · ${esc(task.advice.message)}</small>` : ''}
      ${o && ['awaiting_approval','awaiting_confirmation'].includes(task.status) ? `<small>${t('有效期至','Expires','Tamat')} ${time(task.expiresAt)}</small>` : ''}
      ${booking ? `<div class="live-private"><strong>${t('模拟预订凭证','Simulated booking','Tempahan simulasi')} · V${booking.version}</strong><code>${esc(booking.id)}</code><code>${esc(booking.runId)}</code></div>` : ''}`
  }

  function controls(task, buyer) {
    const can = a => task ? task.availableActions.includes(a) : a === 'start'
    const btn = (a, primary = false) => can(a) ? `<button class="b ${primary ? 'p' : ''}" name="action" value="${a}">${actionName(a)}${['approve','confirm'].includes(a) ? ' V' + task.version : ''}</button>` : ''
    const terms = task?.terms || {}
    const version = task ? task.id + '/' + task.version : 'new'
    if (task && !task.availableActions.length) return ''
    if (!buyer) return `<form data-key="${version}" class="live-form">
      <label>${t('车队内部备注','Private fleet note','Nota peribadi armada')}<input name="note" maxlength="500" autocomplete="off"></label>
      <div class="live-buttons">${btn('approve', true)}${btn('request-revision')}${btn('reject')}</div></form>`
    return `<div class="live-form">
      ${can('confirm') ? `<form data-key="${version}" class="live-confirm">${btn('confirm', true)} <b>≤ ${money(task.offer.maxCents)}</b></form>` : ''}
      ${can('start') || can('revise') ? `<form data-key="${version}" class="live-form">
        <strong>${task ? t('新条款将使旧审批失效','New terms invalidate approval','Terma baharu membatalkan kelulusan') : t('运输条件','Transport terms','Terma pengangkutan')}</strong>
        <div class="live-fields"><label>${t('月台','Dock','Dok')}<select name="dock">${['flexible','reserved','guaranteed'].map(k=>option(k,dock(k),terms.dock===k)).join('')}</select></label>
        <label>${t('基础运费出价','Base bid','Bidaan asas')} · USD<input name="bid" inputmode="decimal" type="number" step="0.01" min="0.01" placeholder="${t('可选','Optional','Pilihan')}" value="${terms.bidCents ? (terms.bidCents/100).toFixed(2) : ''}"></label></div>
        <label class="live-check"><input type="checkbox" name="assist" ${terms.driverAssist ? 'checked' : ''}>${t('需要司机协助卸货','Driver assistance','Bantuan pemandu')}</label>
        ${btn(task ? 'revise' : 'start', true)}</form>` : ''}
      ${can('cancel') ? `<form data-key="${version}">${btn('cancel')}</form>` : ''}</div>`
  }

  function detail(task, buyer) {
    return `<section class="decide live-form">${task ? quote(task,buyer) : ''}
      ${controls(task,buyer)}
      ${task ? `<details><summary>${t('协商记录','Negotiation log','Log rundingan')} · ${task.events.length}</summary>
      <code>${esc(task.id)}</code>${history([task])}</details>` : ''}</section>`
  }

  function buyerView() {
    const p = shipper
    return `<main><div class="live-title"><div class="eyebrow">A2A / SHIPPER</div>
      <h1>${t('冷藏回程询价','Reefer backhaul','Pengangkutan sejuk')}</h1>
      <p>Yakima → Los Angeles · ${t('历史行情模拟','Historical simulation','Simulasi sejarah')}</p></div>
      ${!p.client ? login(p) : `${toolbar(p)}
      <select data-choose aria-label="${t('我的询价','My inquiries','Permintaan saya')}">
        ${option('new','＋ ' + t('新询价','New inquiry','Permintaan baharu'),p.chosen==='new')}
        ${p.tasks.map(x=>option(x.id, x.id.slice(0,8)+' · V'+x.version+' · '+status(x),x.id===p.chosen)).join('')}
      </select>${detail(selected(p),true)}`}</main>`
  }

  const pages = () => ({
    overview: t('概览','Overview','Ringkasan'), approvals: t('审批','Approvals','Kelulusan'),
    orders: t('运单','Loads','Muatan'), activity: t('动态','Activity','Aktiviti'), services: t('服务','Services','Perkhidmatan')
  })
  function fleetView() {
    const list = fleet.tasks, queue = pending()
    const section = Object.hasOwn(pages(), page()) ? page() : 'overview'
    $('#nav').innerHTML = Object.entries(pages()).map(([k,label]) =>
      `<a href="#/${k}" ${section===k ? 'aria-current="page" class="on"' : ''}>${label}${k==='approvals' && queue.length ? `<span class="badge">${queue.length}</span>` : ''}</a>`).join('')
    const title = `<div class="live-title"><div class="eyebrow">A2A / FLEET</div><h1>${section==='overview' ? t('冷藏回程调度','Reefer dispatch','Penghantaran sejuk') : pages()[section]}</h1></div>`
    const bar = `<div class="live-bar">${title}${fleet.client ? toolbar(fleet) : ''}</div>`
    if (section==='services') return bar + `<pre class="decide live-json">${esc(card ? JSON.stringify(card,null,2) : t('正在读取服务卡片','Loading agent card','Memuatkan kad'))}</pre>`
    const empty = `<div class="decide live-form">${t('暂无任务，等待货主询价。','Waiting for a shipper inquiry.','Menunggu permintaan pengirim.')}</div>`
    if (section==='overview') {
      const top = queue[0] || list[0]
      const booked = list.find(x=>x.booking)
      const stat = (n, label) => `<div><b>${n}</b><small>${label}</small></div>`
      return bar + `<section class="hero"><div class="hero-l">
        <div class="runhd"><span>Seattle → Yakima → Los Angeles</span><span>${t('路线示意','Route preview','Lakaran laluan')}</span></div>
        <div class="stage" id="stage"></div>
        <div class="legend"><span><i style="background:#2F9E6E"></i>${t('载货','Loaded','Bermuatan')}</span><span><i style="background:#7C93A8"></i>${t('空驶','Empty','Kosong')}</span></div>
        ${fleet.client ? `<div class="live-stats">${stat(list.length,pages().orders)}${stat(queue.length,pages().approvals)}${stat(booked ? money(booked.offer.maxCents) : '—',t('预订总价上限','Booked cap','Had tempahan'))}</div>
        ${booked ? `<button class="b s" data-play>${t('预览已订路线','Play booked route','Mainkan laluan')}</button>` : ''}` : ''}
        </div><div class="hero-r">${!fleet.client ? login(fleet) : top ? detail(top,false) : empty}</div></section>
        ${fleet.client ? `<section><h2>${pages().activity}</h2>${history(list.slice(0,4))}</section>` : ''}`
    }
    if (!fleet.client) return bar + login(fleet)
    if (section==='activity') return bar + history(list)
    const rows = section==='approvals' ? queue : list
    const current = rows.find(x=>x.id===location.hash.split('/')[2]) || rows[0]
    if (!current) return bar + (section==='orders' ? empty : `<p>${t('暂无待审批报价','No pending approvals','Tiada kelulusan tertunda')}</p>`)
    return bar + `<div class="live-grid"><div class="live-list">${rows.map(x=>`<a href="#/${section}/${x.id}" class="decide ${x===current?'selected':''}">
      <div class="live-bar">${tag(x)}<code>${esc(x.id.slice(0,8))}</code></div>
      <b>${dock(x.terms.dock)} · ${x.offer ? money(x.offer.maxCents) : '—'}</b>
      <small>${time(x.updatedAt)}</small></a>`).join('')}</div>${detail(current,false)}</div>`
  }

  const HSI={seattle:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10h4v10M10 20V5h4v15M16 20v-7h4v7M3 20h18"/></svg>',
   yakima:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7c-3-2-7 0-7 5s3 8 5 8c1 0 1.3-.5 2-.5s1 .5 2 .5c2 0 5-3 5-8s-4-7-7-5z"/><path d="M12 7c0-2 1-3.5 3-4"/></svg>',
   la:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21V9l9-5 9 5v12"/><path d="M7 21v-7h4v7M13 21v-7h4v7"/></svg>',
   van:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6h12v10H2zM14 9h4l3 3v4h-7"/><circle cx="6" cy="17.5" r="1.7"/><circle cx="17" cy="17.5" r="1.7"/></svg>',
   reefer:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v18M4 7.5l16 9M4 16.5l16-9"/></svg>',
   hq:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 12v9M8.5 8.5a5 5 0 0 1 7 0M5.5 5.5a9 9 0 0 1 13 0"/><circle cx="12" cy="11" r="1.2"/></svg>'};

  // Reuse the route scene's projected anchors. They link to the same tasks as the list.
  let markers = new Map()
  function placeMarkers(points) {
    for (const [key, el] of markers) {
      const point = points[key]
      el.hidden = !point
      if (point) el.style.transform = `translate(${point.x.toFixed(1)}px,${point.y.toFixed(1)}px)`
    }
  }

  function routeMarkers() {
    for (const el of markers.values()) el.remove()
    markers.clear()
    const task = pending()[0] || fleet.tasks[0]
    const o = task?.offer
    const places = {
      seattle: ['Seattle', task?.booking ? task.booking.runId : t('回程起点','Return origin','Asal perjalanan')],
      yakima: ['Yakima', o ? o.cargo + ' · ' + o.cartons : t('装货点','Pickup','Tempat muat')],
      la: ['Los Angeles', o ? dock(task.terms.dock) + ' · ' + money(o.waitCapCents) : t('卸货点','Delivery','Destinasi')],
      hq: [pages().services, card?.name || 'Agent Card']
    }
    stage.hold(false)
    stage.focus(null)
    scene.querySelector('.hsd')?.remove()
    for (const [name, [title, info]] of Object.entries(places)) {
      const key = 'h:' + name
      const el = document.createElement('button')
      el.className = 'hs'
      el.ariaLabel = title
      el.innerHTML = `<span class="hi">${HSI[name]}</span><span class="ht"><b>${title}</b></span>`
      el.onclick = () => {
        scene.querySelector('.hsd')?.remove()
        stage.hold(true)
        stage.focus(key)
        const box = document.createElement('div')
        box.className = 'hsd lg on'
        box.innerHTML = `<div class="hh"><b>${title}</b><button class="hx" aria-label="Close">×</button></div>
          <p>${esc(name==='hq' ? card?.name || info : info)}</p>
          ${name==='hq' ? `<a href="#/services">${pages().services} →</a>` :
            task ? `${tag(task)}<p><a href="#/orders/${task.id}">${pages().orders} →</a></p>` : ''}`
        scene.append(box)
        box.querySelector('button').onclick = () => {
          box.remove()
          stage.hold(false)
          stage.focus(null)
          el.focus()
        }
        box.querySelector('button').focus()
      }
      scene.append(el)
      markers.set(key, el)
    }
    if (task?.availableActions.includes('approve')) {
      const pin = document.createElement('a')
      pin.className = 'pin live'
      pin.href = '#/approvals/' + task.id
      pin.innerHTML = `<span>V${task.version} · ${money(o.maxCents)} <b>→</b></span><i></i>`
      scene.append(pin)
      markers.set('w:' + task.id, pin)
    }
  }

  function mountScene() {
    const host = $('#stage')
    if (!host) return
    if (!scene) {
      scene = document.createElement('div')
      scene.className = 'gl'
      try {
        stage = window.RouteScene(scene,{ onLabels:placeMarkers })
        window.__stage = () => stage
      } catch {
        scene.textContent = 'Seattle → Yakima → Los Angeles'
        scene.classList.add('no-gl')
      }
    }
    host.appendChild(scene)
    stage?.setTheme(theme==='dark')
    stage?.setWaiting(pending().map(x=>x.id), true)
    if (stage) routeMarkers()
    stage?.resize()
  }

  function render(p) {
    const root = p.buyer ? $('#guest') : $('#main')
    const wasOpen = root.querySelector('details[open]')
    if (p.buyer && p.client && p.chosen!=='new' && !selected(p)) p.chosen = p.tasks[0]?.id || 'new'
    root.innerHTML = (p.error ? `<div role="alert" class="live-error">${esc(p.error)}</div>` : '') +
      (p.buyer ? buyerView() : fleetView())
    if (!p.buyer) mountScene()
    if (p.error) root.querySelector('[role=alert]').scrollIntoView({block:'nearest'})
    if (wasOpen && root.querySelector('details')) root.querySelector('details').open = true
    for (const form of root.querySelectorAll('form[data-key]')) {
      if (p.draft && form.dataset.key === p.draft.key) {
        for (const el of form.elements) {
          if (!Object.hasOwn(p.draft.values, el.name)) continue
          if (el.type==='checkbox') el.checked = p.draft.values[el.name]
          else el.value = p.draft.values[el.name]
        }
      }
    }
    root.querySelectorAll('form button, [data-refresh], [data-choose]').forEach(el => {
      el.disabled = p.busy || (p.offline && el.matches('form button'))
    })
    window.FXafter?.(false)
  }

  function disconnect(p, error = '') {
    p.epoch++
    Object.assign(p,{ client:null, tasks:[], chosen:null, draft:null, reading:false, offline:false, busy:false, error })
    if (!p.buyer && stage) {
      stage.dispose()
      markers.clear()
      stage = scene = null
    }
    render(p)
  }

  async function sync(p, force = false) {
    if (!p.client || p.busy || p.reading && !force) return
    const epoch = ++p.epoch
    p.reading = true
    try {
      const rows = await p.client.list()
      if (epoch !== p.epoch) return
      if (force || p.offline || JSON.stringify(rows)!==JSON.stringify(p.tasks)) {
        p.tasks = rows
        p.offline = false
        p.error = ''
        render(p)
      }
    } catch (e) {
      if (epoch !== p.epoch) return
      if (e.status === 401 || e.status === 403) return disconnect(p,e.message)
      p.error = e.message
      p.offline = true
      render(p)
    } finally {
      if (epoch===p.epoch) p.reading = false
    }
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

  async function submit(p, form, action) {
    if (p.busy || p.offline || !form.isConnected) return
    const epoch = ++p.epoch
    p.busy = true
    p.offline = false
    p.reading = false
    p.error = ''
    const root = p.buyer ? $('#guest') : $('#main')
    root.querySelectorAll('form button, [data-choose], [data-refresh]').forEach(b=>b.disabled=true)
    try {
      if (form.hasAttribute('data-login')) {
        const client = backhaulClient(p.buyer ? 'buyer' : 'merchant', form.elements.token.value)
        const rows = await client.list()
        if (epoch!==p.epoch) return
        p.client = client
        p.tasks = rows
      } else {
        const task = p.tasks.find(x=>x.id+'/'+x.version === form.dataset.key)
        if (task ? !task.availableActions.includes(action) : action!=='start' || form.dataset.key!=='new') throw Error('请刷新并核对报价版本')
        const data = p.buyer ? (['start','revise'].includes(action) ? changes(form) : {}) : { note: form.elements.note.value }
        const result = await p.client.submit(action, task, data)
        if (epoch!==p.epoch) return
        p.tasks = [result,...p.tasks.filter(x=>x.id!==result.id)]
        p.chosen = result.id
        p.draft = null
        if (p.buyer) $('#guest').scrollTop = 0
        if (!p.buyer && page()==='approvals') location.hash = '#/orders/'+result.id
        sync(p.buyer ? fleet : shipper, true)
      }
    } catch (e) {
      if (epoch!==p.epoch) return
      if (e.status===401 || e.status===403) return disconnect(p,e.message)
      p.error = e.message
      if (p.client) {
        try {
          const rows = await p.client.list()
          if (epoch===p.epoch) p.tasks = rows
        } catch { if (epoch===p.epoch) p.offline = true }
      }
    } finally {
      if (epoch===p.epoch) {
        p.busy = false
        render(p)
        if (p.tasks.some(x => x.status === 'planning')) sync(p)
      }
    }
  }

  function setMode(value) {
    mode = ['guest','console','split'].includes(value) ? value : 'split'
    $('#app').className = 'mode-' + mode
    document.querySelectorAll('[data-m]').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.m===mode))
      b.textContent = b.dataset.m==='split' ? t('分屏','Split view','Paparan pisah') : roleLabel(b.dataset.m==='guest')
    })
    stage?.resize()
  }
  for (const p of [shipper, fleet]) {
    const root = p.buyer ? $('#guest') : $('#main')
    root.addEventListener('input', e => {
      const form = e.target.closest('form[data-key]')
      if (!form) return
      const values = {}
      for (const el of form.querySelectorAll('input,select')) values[el.name] = el.type==='checkbox' ? el.checked : el.value
      p.draft = { key:form.dataset.key, values }
    })
    root.addEventListener('submit', e => {
      e.preventDefault()
      submit(p, e.target, e.submitter?.value)
    })
    root.addEventListener('click', e => {
      if (e.target.closest('[data-out]')) disconnect(p)
      if (e.target.closest('[data-refresh]')) sync(p,true)
      if (e.target.closest('[data-play]')) stage?.sendVan()
    })
    root.addEventListener('change', e => {
      if (!e.target.matches('[data-choose]')) return
      p.chosen = e.target.value
      p.draft = null
      p.error = ''
      render(p)
    })
  }
  $('.switch').addEventListener('click', e => {
    const b=e.target.closest('[data-m]')
    if (b) setMode(b.dataset.m)
  })
  window.__theme = () => theme
  window.__setTheme = value => {
    theme = value
    try { sessionStorage.setItem('theme', theme) } catch {}
    document.documentElement.classList.toggle('dark', theme==='dark')
    stage?.setTheme(theme==='dark')
  }
  window.__rerender = () => { render(shipper); render(fleet); setMode(mode) }
  window.addEventListener('keydown', e => {
    if (e.key==='Escape') scene?.querySelector('.hsd .hx')?.click()
    if (e.key==='Enter' && e.target.matches('input[name=note]')) e.preventDefault()
  })
  window.addEventListener('hashchange', () => { render(fleet); $('#console').scrollTop=0 })
  window.__setTheme(theme)
  setMode(({fleet:'console',shipper:'guest'})[new URLSearchParams(location.search).get('view')] || 'split')
  window.__rerender()
  discoverBackhaul().then(value => {
    card = value
    if (page()==='services') render(fleet)
  }).catch(e => { card = { error:e.message }; if (page()==='services') render(fleet) })
  const refresh = () => { if (!document.hidden) { sync(shipper); sync(fleet) } }
  document.addEventListener('visibilitychange', refresh)
  setInterval(refresh, 3000)
})()

/* ============================================================
 * API adapter: the only place where the console touches the backend.
 * Default mode is "mock": the console runs on the demo data in fresh().
 * Open the page with ?api=live to read real tasks from the backend.
 * Real tasks must come from the same origin; the gateway rejects other origins.
 *
 * Backend reference (a2a-merchant repo):
 *   Backhaul   :4312  docs/backhaul.md   (USD cents; fleet = merchant, shipper = buyer)
 *     merchant: GET /api/tasks, POST /api/tasks/{id}/review {requestId, version, action, note}
 *     shipper:  POST /a2a/message:send, GET /a2a/tasks/{id}
 *   Workbench  :4310  docs/protocols/rest.md
 * ============================================================ */
(function () {
  const params = new URLSearchParams(location.search);
  const API = {
    mode: params.get('api') === 'live' ? 'live' : 'mock',
    base: params.get('base') || '',            // same-origin by default
    role: params.get('role') || 'merchant',    // workbench demo mode uses X-Demo-Role
    token: null,                               // never hard-code; FreshLink merchant token is injected by the host page
    lastError: null
  };

  async function req(path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (API.token) headers.Authorization = 'Bearer ' + API.token;
    else headers['X-Demo-Role'] = API.role;
    const r = await fetch(API.base + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error?.message || ('HTTP ' + r.status)); e.code = j.error?.code; e.status = r.status; throw e; }
    return j;
  }
  const rid = p => p + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);

  /* ---------- endpoints that exist today ---------- */
  API.catalog   = () => req('/api/catalog');                       // both backends
  API.agentCard = () => req('/.well-known/agent-card.json');       // System card tab
  API.listTasks = () => req('/api/tasks');                         // Orders, Approvals, Overview feed
  API.getTask   = id => req('/api/tasks/' + encodeURIComponent(id));
  API.room      = id => req('/api/rooms/' + encodeURIComponent(id)); // workbench :4310 only
  // Backhaul :4312. action: approve | reject | request-revision. Console 'ask' maps to request-revision.
  API.review = (task, action, note) =>
    req('/api/tasks/' + encodeURIComponent(task._raw.id) + '/review',
        { requestId: rid(action), version: task._raw.version, action: action === 'ask' ? 'request-revision' : action, ...(note ? { note } : {}) });

  /* ---------- placeholders: no backend endpoint yet ---------- */
  const TODO = name => async () => { throw Object.assign(new Error(name + ': backend endpoint not available yet'), { code: 'NOT_IMPLEMENTED' }); };
  API.getLimits    = TODO('GET merchant limits');         // Services · Agent limits
  API.setLimits    = TODO('PUT merchant limits');
  API.auditLog     = TODO('GET audit log');               // Activity · Full log / Security
  API.inventory    = TODO('GET merchant inventory');      // 3D hotspots · stock
  API.stats        = TODO('GET daily stats');             // Overview numbers
  API.routePreview = TODO('POST route preview');          // Services · Try a request
  API.events       = TODO('SSE /api/events');             // live feed instead of polling

  /* ---------- mapping: backend task -> console task ---------- */
  const STATE = {
    negotiating: 'In progress', needs_revision: 'In progress', escalation_suggested: 'In progress',
    awaiting_approval: 'Waiting', awaiting_confirmation: 'Resolved',
    completed: 'Closed', cancelled: 'Closed', expired: 'Closed', declined: 'Closed', unavailable: 'Closed'
  };
  const money = t => t.currency === 'MYR'
    ? (s => 'RM ' + (s / 100).toFixed(2))
    : (n => '¥' + n);
  const ago = iso => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' hr ago' : 'Yesterday'; };

  /* Backhaul task (docs/backhaul.md): terms {dock, driverAssist, bidCents}, offer {baseCents, assistCents, waitCapCents, maxCents}, booking */
  const usd = c => '$' + (c / 100).toLocaleString('en', { maximumFractionDigits: 2 });
  API.mapBackhaul = function (t) {
    const o = t.offer || {}, d = t.terms || {};
    const title = `Backhaul ${o.lane || 'Yakima → Los Angeles'}, ${o.cartons || '—'} cartons`;
    return {
      id: t.id, session: t.roomId, from: 'Shipper agent', who: 'shipper', short: `V${t.version} · ${d.dock} dock`, title,
      state: t.booking ? 'Resolved' : (STATE[t.status] || 'In progress'), status: t.status, time: ago(t.updatedAt),
      request: title, reason: t.reason,
      plans: [{ v: t.version, text: `V${t.version}: ${d.dock} dock${d.driverAssist ? ' + driver assist' : ''}, base ${o.baseCents != null ? usd(o.baseCents) : '—'}, max total ${o.maxCents != null ? usd(o.maxCents) : '—'}` }],
      // Per-version history is not returned; rounds can be rebuilt from events once each event carries its offer.
      rounds: null, sum: o.maxCents != null && t.internal ? [['Fleet floor', usd(t.internal.floorCents), 'u'], ['Max total', usd(o.maxCents), 'p'], ['Base', usd(o.baseCents), 't']] : null,
      constraints: [`Dock: ${d.dock}`, d.driverAssist ? 'Driver assist' : 'Shipper unloads', d.bidCents != null ? 'Bid ' + usd(d.bidCents) : 'No bid'],
      events: (t.events || []).map(e => [new Date(e.at).toTimeString().slice(0, 5), e.label]),
      result: t.booking ? `Booked ${t.booking.id} (v${t.booking.version}) on run ${t.booking.runId}` : null,
      actions: t.availableActions || [], _raw: t
    };
  };
  API.mapTask = function (t) {
    if (t.terms) return API.mapBackhaul(t);
    const fmt = money(t), fresh = t.currency === 'MYR';
    const total = fresh ? t.offer?.totalSen : t.offer?.total;
    const est = fresh ? t.estimateSen : t.internal?.listTotal;
    const d = t.demand || {};
    const title = fresh ? `${d.cases} cases of ${d.sku}, by ${d.requestedBy}`
                        : `${d.quantity} units, budget ¥${d.budget}, within ${d.maxDays} days`;
    // One round per revise/delegate event. Per-round prices are not returned yet (see integration doc, gap 3).
    const rounds = (t.events || []).filter(e => /delegate|revise|quote|offer/.test(e.type))
      .map((e, i, a) => ({ who: /buyer|store/i.test(e.actor) ? 'them' : 'us', text: e.label,
                           v: i === a.length - 1 && total != null ? fmt(total) : '—' }));
    return {
      id: t.id, session: t.roomId, from: t.internal?.storeId || 'Customer agent', kind: 'customer',
      short: title, title, state: STATE[t.status] || 'In progress', status: t.status,
      time: ago(t.updatedAt), request: title, reason: t.reason,
      plans: [{ text: total != null ? 'Offer ' + fmt(total) : 'Estimate ' + (est != null ? fmt(est) : '—') }],
      rounds: rounds.length ? rounds : null,
      sum: rounds.length ? [['Asked', '—', ''], ['Offer', total != null ? fmt(total) : '—', 'p']] : null,
      actions: t.availableActions || [],         // render buttons from this, never guess
      _raw: t
    };
  };

  /* Merge live tasks into the console state. The UI keeps its demo data for pages with no endpoint yet. */
  API.loadInto = async function (S) {
    if (API.mode !== 'live') return false;
    try {
      const list = await API.listTasks();
      S.tasks = Object.fromEntries(list.map(API.mapTask).map(t => [t.id, t]));
      S.approvals = Object.values(S.tasks).filter(t => t.status === 'awaiting_approval').map(t => t.id);
      API.lastError = null; return true;
    } catch (e) { API.lastError = e; console.warn('[api] live load failed, staying on demo data:', e.message); return false; }
  };

  window.API = API;
})();

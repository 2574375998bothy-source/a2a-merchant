function connectionMessage(zh, en, ms) {
  const language = typeof window === 'undefined' ? 'zh' : window.__lang?.()
  return language === 'en' ? en : language === 'ms' ? ms : zh
}

function transportError(error, write) {
  const message = write
    ? connectionMessage('未收到结果，请先刷新核对任务。', 'No reply. Refresh the task before retrying.', 'Muat semula tugas sebelum mencuba lagi.')
    : error.name === 'TimeoutError'
      ? connectionMessage('连接超时，请重试。', 'Connection timed out. Please retry.', 'Sambungan tamat masa. Cuba lagi.')
      : connectionMessage('连接中断，请重试。', 'Connection interrupted. Please retry.', 'Sambungan terputus. Cuba lagi.')
  return Error(message, { cause: error })
}

function httpError(status, fault) {
  const message = status === 429 || status === 503
    ? connectionMessage('服务繁忙，请稍后重试。', 'Demo busy. Please try again shortly.', 'Pelayan sibuk. Cuba sebentar lagi.')
    : fault?.message || 'HTTP ' + status
  return Object.assign(Error(message), { code: fault?.details?.[0]?.reason || fault?.code, status })
}

// One isolated client per pane. No credentials in URLs, storage or shared request defaults.
function backhaulClient(role, token, send = fetch) {
  if (!['buyer', 'merchant'].includes(role) || !token.trim()) throw Error('请提供角色令牌')
  const buyer = role === 'buyer'
  const headers = { Authorization: 'Bearer ' + token.trim(), 'Content-Type': 'application/json' }
  if (buyer) headers['A2A-Version'] = '1.0'

  async function request(path, data) {
    const body = data && JSON.stringify(data)
    // A lost POST response can follow a committed write. Replay exactly the same receipt once.
    for (let n = 0; ; n++) {
      let response, value
      try {
        response = await send(path, {
          method: body ? 'POST' : 'GET', headers, body, redirect: 'error',
          credentials: 'omit', signal: AbortSignal.timeout(10000)
        })
        if (!response.ok) {
          if (!body && !n && [502, 503, 504].includes(response.status)) {
            await new Promise(resolve => setTimeout(resolve, 350))
            continue
          }
          const fault = await response.json().catch(() => null)
          throw httpError(response.status, fault?.error)
        }
        value = await response.json()
      } catch (error) {
        if (error.status) throw error
        if (!n) {
          if (!body) await new Promise(resolve => setTimeout(resolve, 350))
          continue
        }
        throw transportError(error, !!body)
      }
      return value
    }
  }

  function unpack(task) {
    const data = task?.artifacts?.[0]?.parts?.[0]?.data
    if (!data || task.id !== data.id || task.contextId !== data.roomId) throw Error('无效的运输任务')
    return data
  }

  return {
    async list() {
      if (!buyer) return request('/api/tasks')
      return (await request('/a2a/tasks')).tasks.map(unpack)
    },
    async submit(action, task, fields = {}) {
      const requestId = crypto.randomUUID()
      if (!buyer) {
        return request('/api/tasks/' + encodeURIComponent(task.id) + '/review', {
          requestId, version: task.version, action, note: fields.note || ''
        })
      }
      const message = {
        messageId: requestId, role: 'ROLE_USER', taskId: task?.id, contextId: task?.roomId,
        parts: [{ data: { ...fields, action, version: task?.version } }]
      }
      const result = await request('/a2a/message:send', { message, configuration: { returnImmediately: true } })
      return unpack(result.task)
    }
  }
}

async function discoverBackhaul() {
  const response = await fetch('/.well-known/agent-card.json', {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000)
  })
  if (!response.ok) throw Error('读取服务卡片失败')
  return response.json()
}

// Keep the two role projections separate, even in the split-screen demonstration.
// No account, browser preference or view switch can grant a role.
async function demoCredentials(preview = 'empty') {
  // Creating a session is not idempotent. Only retry reads, never allocate a
  // second workspace automatically if the first response is lost.
  try {
    const response = await fetch('/demo/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preview }),
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000)
    })
    if (!response.ok) throw httpError(response.status, (await response.json().catch(() => null))?.error)
    return await response.json()
  } catch (error) {
    if (error.status) throw error
    throw transportError(error, false)
  }
}

function consoleConnection(changed) {
  const buyer = { rows: [] }, merchant = { rows: [] }
  let generation = 0, reading = false, busy = false, error = ''
  const roles = [buyer, merchant]

  function disconnect() {
    generation++
    for (const role of roles) {
      role.client = null
      role.rows = []
    }
    reading = busy = false
    error = ''
  }

  async function connect(tokens) {
    disconnect()
    const ticket = generation
    const clients = [tokens.buyer && backhaulClient('buyer', tokens.buyer),
      tokens.merchant && backhaulClient('merchant', tokens.merchant)]
    if (!clients.some(Boolean)) throw Error('请输入角色令牌 · Role token required')
    const lists = await Promise.all(clients.map((client, i) => {
      if (!client) return []
      const initial = tokens.initial?.[i ? 'merchant' : 'buyer']
      return Array.isArray(initial) ? initial : client.list()
    }))
    if (generation !== ticket) return
    roles.forEach((role, index) => {
      role.client = clients[index]
      role.rows = lists[index]
    })
    changed()
  }

  async function refresh(force = false) {
    if (busy || reading || !roles.some(role => role.client)) return
    const ticket = generation
    reading = true
    try {
      const lists = await Promise.all(roles.map(role => role.client ? role.client.list() : []))
      if (generation !== ticket) return
      const dirty = error || roles.some((role,i) => JSON.stringify(role.rows) !== JSON.stringify(lists[i]))
      error = ''
      roles.forEach((role, i) => { role.rows = lists[i] })
      if (dirty || force) changed()
    } catch (e) {
      if (generation !== ticket) return
      const previous = error
      error = e.message
      if (previous !== error) changed()
    } finally {
      if (generation === ticket) reading = false
    }
  }

  async function submit(role, action, snapshot, fields) {
    if (busy || error || !role.client) throw Error(error || 'Check connection and retry')
    const task = role.rows.find(x => x.id === snapshot?.id)
    if (action === 'start' ? snapshot || role !== buyer :
        !task || task.version !== snapshot.version || !task.availableActions.includes(action)) {
      throw Error('报价已变化，请核对当前版本 · Review the current version')
    }
    const ticket = ++generation
    reading = false
    busy = true
    let result
    try {
      result = await role.client.submit(action, task, fields)
      if (ticket !== generation) return
      role.rows = [result, ...role.rows.filter(x => x.id !== result.id)]
    } finally {
      if (ticket === generation) {
        busy = false
        await refresh(true)
      }
    }
    return result
  }
  return { buyer, merchant, connect, disconnect, refresh, submit,
    get busy() { return busy }, get error() { return error } }
}

// The console shows earlier snapshots plus this version. The API omits unpriced
// rounds from the monetary comparison and never infers an approval from a quote.
function quoteRounds(task) {
  const rounds = [...(task.history || []), { version: task.version, terms: task.terms,
    maxCents: task.offer?.maxCents, baseCents: task.offer?.baseCents }]
  const current = rounds.at(-1), prev = rounds.at(-2)
  if (prev && prev.version === current.version - 1) {
    if (current.maxCents != null && prev.maxCents != null) current.deltaMaxCents = current.maxCents - prev.maxCents
    const suggested = prev.suggestedTerms
    current.adoptedSuggestion = !!suggested && ['dock','driverAssist','bidCents'].every(k => suggested[k] === current.terms[k])
  }
  return rounds
}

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
        value = await response.json()
      } catch (error) {
        if (body && !n) continue
        throw Error(body ? '未收到结果，请先刷新核对任务。' : '无法连接回程服务，请检查服务并重试。', { cause: error })
      }
      if (response.ok) return value
      const fault = value.error
      throw Object.assign(Error(fault?.message || 'HTTP ' + response.status), {
        code: fault?.details?.[0]?.reason || fault?.code, status: response.status
      })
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

// The local simulator uses two test roles. Bearer credentials stay outside the browser.
async function request(role, path, payload) {
  const response = await fetch("/api/" + path, {
    method: payload ? "POST" : "GET",
    headers: { "X-Demo-Role": role, "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || "请求未成功，请刷新后重试");
  return result;
}

export function loadWorkspace(role) {
  return Promise.all([request(role, "catalog"), request(role, "tasks")]);
}

export async function createTask(demand, { roomRequestId, requestId }) {
  const room = await request("buyer", "rooms", { requestId: roomRequestId });
  return request("buyer", "tasks", { ...demand, roomId: room.id, requestId });
}

export function updateTask(role, task, action, extra, requestId) {
  return request(role, "tasks/" + encodeURIComponent(task.id) + "/" + action, {
    ...extra, version: task.version, requestId
  });
}

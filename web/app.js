import { createTask, loadWorkspace, updateTask } from "./api.js";

const $ = (selector) => document.querySelector(selector);
const escapeText = (value) => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const money = value => "¥" + Number(value).toLocaleString("zh-CN");
const date = value => new Date(value).toLocaleString("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false
});
const labels = {
  awaiting_approval: "待商家审批", awaiting_confirmation: "待用户确认",
  planning: "商家评估中", planning_failed: "评估失败",
  escalation_suggested: "可发起协商", needs_revision: "待修改需求", completed: "已成交",
  cancelled: "已取消", declined: "已拒绝", expired: "已过期", unavailable: "暂不可用"
};
const sample = { quantity: 10, budget: 900, maxDays: 3 };
let role = "merchant";
let tasks = [];
let catalog;
let selected;
let editing = false;
let busy = false;
let pending;
const isMerchant = () => role === "merchant";
const currentTask = () => tasks.find(task => task.id === selected);
const filter = $("#filter");
for (const [value, label] of Object.entries(labels)) filter.add(new Option(label, value));

function notice(text) {
  $("#notice").textContent = text;
  $("#notice").hidden = !text;
}

async function run(work) {
  if (busy) return;
  busy = true;
  filter.disabled = true;
  $("#error").hidden = true;
  notice("正在同步…");
  $("body").setAttribute("aria-busy", "true");
  try {
    await work();
    notice("");
  } catch (error) {
    notice("");
    $("#error").textContent = error.message + "。请刷新核对当前状态。";
    $("#error").hidden = false;
    $("#error").scrollIntoView({ block: "nearest" });
  } finally {
    $("body").removeAttribute("aria-busy");
    filter.disabled = false;
    busy = false;
  }
}

async function refresh() {
  [catalog, tasks] = await loadWorkspace(role);
  editing = false;
  render();
}

function showRole(next) {
  role = next;
  $("#merchant").setAttribute("aria-pressed", String(isMerchant()));
  $("#personal").setAttribute("aria-pressed", String(!isMerchant()));
  $("#title").textContent = isMerchant() ? "业务收件箱" : "我的需求";
  $("#new").hidden = isMerchant();
  filter.value = "";
  tasks = [];
  $("#queue").replaceChildren();
  $("#detail").replaceChildren();
  $(".workspace").hidden = true;
  return refresh();
}

function badge(task) {
  return `<span class="badge ${escapeText(task.status)}">${escapeText(labels[task.status])}</span>`;
}

function render(focus = false) {
  const visible = tasks.filter(task => !filter.value || task.status === filter.value);
  if (!editing && !visible.some(task => task.id === selected)) selected = visible[0]?.id;
  $("#list-title").textContent = "任务 · " + visible.length;
  $("#queue").innerHTML = visible.map(task => `
    <button class="row" data-id="${escapeText(task.id)}" aria-pressed="${selected === task.id}">
      <span>${badge(task)}<time>${date(task.updatedAt)}</time></span>
      <strong>${escapeText(catalog.name)} × ${Number(task.demand.quantity)}</strong>
      <span>预算 ${money(task.demand.budget)} · ${Number(task.demand.maxDays)} 天内 · v${Number(task.version)}</span>
    </button>`).join("") || '<p class="muted">暂无匹配任务</p>';
  const task = currentTask();
  const detail = $("#detail");
  if (editing) detail.innerHTML = demandForm(task);
  else if (task) detail.innerHTML = taskDetail(task);
  else if (tasks.length) detail.innerHTML = '<p>此状态下暂无任务，请切换筛选条件。</p>';
  else detail.innerHTML = `
    <div class="empty"><span class="seal" aria-hidden="true"></span>
      <h2>${isMerchant() ? "等待第一笔需求" : "试着发起一笔协商"}</h2>
      <p>用个人 Agent 提交一笔需要商家审批的模拟需求。</p>
      <div class="sample">${escapeText(catalog.name)} × 10 <b>预算 ¥900</b> 3 天内交付</div>
      <button class="primary" id="sample">创建示例并查看审批</button>
    </div>`;
  $(".workspace").hidden = false;
  if (focus) detail.focus();
}

function demandForm(task) {
  const values = task?.demand ?? sample;
  return `<h2>${task ? "修改需求" : "新建需求"} · ${escapeText(catalog.name)}</h2>
    <p>剩余 ${Number(catalog.stock)} 件 · ${catalog.options.map(o => Number(o.days) + " 天 " + money(o.unitPrice) + "/件").join("　")}</p>
    <form id="demand">
      <div class="terms">
        <label>数量（件）<input type="number" required min="1" max="100" name="quantity" value="${Number(values.quantity)}"></label>
        <label>总预算（元）<input type="number" required min="1" max="1000000" name="budget" value="${Number(values.budget)}"></label>
        <label>交付期限（天）<input type="number" required min="1" max="30" name="maxDays" value="${Number(values.maxDays)}"></label>
      </div>
      ${task ? "<p>提交后将重新评估报价与审批。</p>" : `
        <label>办理方式<select name="path"><option value="standard">标准办理</option><option value="delegated">委派协商</option></select></label>`}
      <div class="actions"><button type="submit" class="primary">${task ? "提交修改" : "提交需求"}</button>
      <button type="button" data-action="back">返回</button></div>
    </form>`;
}

const buttons = {
  approve: ["批准方案", "primary"], "request-revision": ["要求修改"], reject: ["拒绝", "danger"],
  delegate: ["委派协商", "primary"], confirm: ["确认并下单", "primary"],
  revise: ["修改需求"], cancel: ["取消任务", "danger"]
};

function controls(task) {
  const actions = task.availableActions.filter(id => Object.hasOwn(buttons, id)).map(id => {
    const [label, style = ""] = buttons[id];
    return `<button class="${style}" data-action="${id}">${label}</button>`;
  });
  const review = isMerchant() && actions.length > 0;
  if (isMerchant() && !review && !["completed", "declined", "cancelled"].includes(task.status)) {
    actions.push('<button data-action="switch">切换到个人 Agent</button>');
  } else if (!isMerchant() && task.status === "awaiting_approval") {
    actions.unshift('<button data-action="switch">切换到商家审批</button>');
  }
  if (!actions.length) return "";
  const note = review ? '<label>内部审批备注（选填）<input id="note" maxlength="500" placeholder="仅商家可见"></label>' : "";
  return `${note}<div class="actions">${actions.join("")}</div>`;
}

function previousTerms(terms) {
  if (!terms) return "";
  const { demand, offer } = terms;
  const quote = offer ? `拟报价 ${money(offer.total)} · ${Number(offer.days)} 天交付` : "本版未报价";
  return `<p class="history-terms">${Number(demand.quantity)} 件 · 预算 ${money(demand.budget)} · ${Number(demand.maxDays)} 天内<br>${quote}</p>`;
}

function taskDetail(task) {
  const { demand, offer, internal } = task;
  return `
    <div class="split"><h2>${escapeText(catalog.name)} × ${Number(demand.quantity)}</h2>${badge(task)}</div>
    <p>${task.path === "standard" ? "标准办理" : "委派协商"} · 方案 v${Number(task.version)} · 当前库存 ${Number(catalog.stock)} 件</p>
    <div class="terms">
      <div>总预算<strong>${money(demand.budget)}</strong></div>
      <div>交付期限<strong>${Number(demand.maxDays)} 天</strong></div>
      <div>方案总价<strong>${offer ? money(offer.total) : "待定"}</strong></div>
    </div>
    <div class="decision">
      ${offer ? `<strong>${Number(offer.days)} 天交付</strong>` : ""}
      ${internal && task.status === "awaiting_approval" ? "" : `<p>${escapeText(task.reason)}</p>`}
      ${internal?.listTotal ? `<p>目录总价 ${money(internal.listTotal)} · 优惠 ${Number(internal.discountPercent)}%</p>` : ""}
      ${internal && internal.listTotal ? `<p>${escapeText(internal.rationale)}</p>` : ""}
      ${task.orderId ? `<p>订单号 <code>${escapeText(task.orderId)}</code></p>` : ""}
      ${offer && ["awaiting_approval","awaiting_confirmation"].includes(task.status)
        ? `<p class="muted">报价有效至 ${date(offer.expiresAt)}，未预留库存。用户确认后重新核验并下单。</p>` : ""}
      ${controls(task)}
    </div>
    <h3>办理记录</h3>
    <ol>${task.events.map(event => `<li><div class="split"><b>${escapeText(event.label)}</b><time>${date(event.at)}</time></div>
      <span>${escapeText(event.actor)} · v${Number(event.version)}</span>
      ${previousTerms(event.previousTerms)}
      ${event.note ? `<p>${escapeText(event.note)}</p>` : ""}</li>`).join("")}</ol>
    <footer>任务 <code>${escapeText(task.id)}</code>
      ${internal ? `<br>模型调用 ${Number(internal.modelCalls)} 次 · ${Number(internal.tokens)} tokens` : ""}</footer>`;
}

// Reuse the request IDs if a response was lost and the same command is retried.
function commandIds(command) {
  const key = JSON.stringify(command);
  if (pending?.key !== key) {
    pending = { key, roomRequestId: crypto.randomUUID(), requestId: crypto.randomUUID() };
  }
  return pending;
}

async function create(demand) {
  const task = await createTask(demand, commandIds(["create", demand]));
  selected = task.id;
  filter.value = "";
  await refresh();
  pending = undefined;
  $("#detail").focus();
}

async function change(action, extra = {}) {
  const task = currentTask();
  const { requestId } = commandIds([role, task.id, task.version, action, extra]);
  await updateTask(role, task, action, extra, requestId);
  filter.value = "";
  await refresh();
  pending = undefined;
  $("#detail").focus();
}

$("#merchant").onclick = () => run(() => showRole("merchant"));
$("#personal").onclick = () => run(() => showRole("buyer"));
$("#refresh").onclick = () => run(refresh);
filter.onchange = () => {
  editing = false;
  render();
};
$("#new").onclick = () => {
  if (!catalog || busy) return;
  selected = undefined;
  editing = true;
  render(true);
};
$("#queue").onclick = event => {
  const button = event.target.closest("[data-id]");
  if (!button || busy) return;
  selected = button.dataset.id;
  editing = false;
  render(true);
};
$("#detail").onclick = event => {
  const button = event.target.closest("button");
  if (!button || busy) return;
  if (button.id === "sample") return run(() => create({ ...sample, path: "delegated" }));
  const action = button.dataset.action;
  if (!action) return;
  if (action === "switch") return run(() => showRole(isMerchant() ? "buyer" : "merchant"));
  if (action === "revise" || action === "back") {
    editing = action === "revise";
    render(true);
    return;
  }
  const note = $("#note")?.value.trim();
  run(() => change(action, note ? { note } : {}));
};
$("#detail").onsubmit = event => {
  event.preventDefault();
  const form = new FormData(event.target);
  const demand = {
    quantity: Number(form.get("quantity")), budget: Number(form.get("budget")), maxDays: Number(form.get("maxDays"))
  };
  run(() => currentTask() ? change("revise", demand) : create({ ...demand, path: form.get("path") }));
};
run(refresh);

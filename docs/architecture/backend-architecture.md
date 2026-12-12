# A2A Merchant 后端架构

本设计面向通过 Personal Agent 接收业务的商家。外部 Agent 可以发现服务、办理标准业务，也可以委派需要商家判断的请求。一次交互由 Session Room 组织，异步工作由 Task Manager 独立跟踪。

本文记录长期概念设计。当前六层工程目录和模块入口见 [Architecture v0.2](v0.2.md)，各模块的实际接口见[模块手册](../modules/README.md)，首版实验参数见 [ADR 004](../decisions/v0.1.md#adr-004)。

## 六层结构

| 层级 | 模块 | 职责 |
| --- | --- | --- |
| 接入层 | Agent Gateway | 验证调用方和委托，关联请求与会话，按操作转发，并交付调用方有权读取的结果。 |
| 发现层 | System Card、Agent Skills | System Card 公布商家服务、入口、接入条件和 Skill 引用。Agent Skills 说明办理步骤、所需输入与确认、异常处理和升级条件。 |
| 协同层 | Session Room、Shared Context、Task Manager | 分别管理会话及参与资格、按权限共享的业务信息、异步任务的分派与状态。 |
| 执行层 | Capability Engine、Merchant Agent、Human Approver | Capability Engine 处理标准业务。Merchant Agent 处理复杂委派并执行已获授权的方案。Human Approver 对需要人工判断的具体方案作决定。 |
| 资源层 | Open Resources、Protected Business Resources、Memory & Logs | 分别提供公开资料、受保护的业务数据与接口、业务交互的持久化和审计记录。 |
| 安全与治理层（贯穿各层） | AuthN / AuthZ、Policy Enforcement、Privacy Protection、Audit、Response Validation | 对接入、会话、操作和结果交付施加身份、授权、访问策略、隐私、审计和响应校验要求。 |

## 从发现到执行

Personal Agent 从已知商家入口取得 System Card，匹配服务并读取对应的 Skill。公开卡片、公开 Skills 和开放资源建议允许在建立会话前读取。涉及持续办理、共享信息或异步委派时，Personal Agent 按操作要求创建或恢复 Session Room。

```mermaid
flowchart TD
    Discover["Personal Agent 读取 System Card 和 Skill"] --> Gateway["Agent Gateway 核验接入并路由"]
    Gateway -->|关联会话| Session["Session Room"]
    Gateway -->|标准操作| Capability["Capability Engine · MCP"]
    Gateway -->|复杂委派| Task["Task Manager · A2A 任务"]
    Capability -->|可协商的业务例外| Delegate["Personal Agent 根据 Skill 和授权决定是否委派"]
    Delegate -->|提交委派| Gateway
    Task -->|分派| Merchant["Merchant Agent"]
    Merchant -->|按需送审| Human["Human Approver"]
    Human -->|审批决定| Task
    Merchant -->|可交付结果| Task
    Capability -->|业务结果| Response["经网关返回 Personal Agent"]
    Task -->|任务进度或最终结果| Response
```

### MCP 标准路径

Capability Engine 提供公开和授权查询、业务校验、试算、标准变更和操作结果查询。它验证参数与目标资源，读取本次操作所需的共享上下文，并在提交业务变更前检查当时的资源状态、操作权限和必要确认。结果包括业务结论、变更是否生效及可查询的记录引用。

提交超时后，调用方先用操作引用查明结果。同一次提交重试应返回原操作的结果，避免重复写入。符合商家例外规则时，Capability Engine 可以返回升级原因和交接所需的事实。缺少信息、权限不足和执行异常分别按对应原因处理。

### A2A 复杂路径

Personal Agent 可以直接委派已知需要协商、额外判断或商家审批的请求，也可以在标准工具返回升级建议后委派。Task Manager 核验委派范围，记录任务标识、所属会话、目标、约束版本和已有操作引用，再按业务与处理权限分派。同一次委派的重试应关联已有任务。

Merchant Agent 读取当前任务所需的共享信息，并按商家授权查询内部资源。它明确方案、影响、执行条件和需要补充的信息。超出自主授权或商家规则要求人工判断时，提交具体方案，由具备业务权限和相应额度的人员审批。

| 任务阶段 | 处理方式 |
| --- | --- |
| 已提交、执行中 | Task Manager 受理后返回任务标识。Merchant Agent 接手并报告进度。 |
| 等待审批、等待补充 | 记录等待对象、事项和方案版本。批准后继续核验执行条件，拒绝后评估获准的备选方案或返回拒绝结果，要求补充时在原任务内收集信息并按需重新送审。 |
| 已完成 | 保存最终业务结论和业务记录引用。通过任务查询交付结果，并将允许共享的摘要写回 Shared Context。 |
| 取消、失败或超时 | 记录停止原因及已发生的业务变更。执行结果仍待核实时，先查询业务系统的实际状态，再决定后续处理。 |

人工审批绑定到具体方案版本。商家批准、用户接受和业务变更生效分别记录。执行时重新核验方案、有效授权、所需确认和实际资源状态。Personal Agent 经网关查询当前任务状态，按权限取得可交付结果。

## 会话、上下文与状态归属

### Session Room

一个房间对应一次业务交互，可以关联多次 MCP 调用和多个 A2A 任务。房间记录参与方、业务范围、访问权限和有效期。加入或恢复时，网关校验调用身份与委托，Session Room 核验参与资格及状态。恢复后，Personal Agent 读取可见的共享信息，继续查询任务。

房间可以主动结束，也可以按闲置或最长有效期过期。建议在明确的最长有效期内为待审批或待补充的任务保留房间。房间结束、任务取消和用户撤回授权分别处理。房间结束后，任务是否继续取决于任务状态和有效业务授权。后续查询结果按任务的访问规则重新鉴权。

### Shared Context

共享范围以接手业务所需的信息为准，包括用户目标与约束、前序调用摘要、任务引用、可见进度和结果。个人长期记忆、商家内部经营资料和审批讨论留在各自的权限域内。协作中需要使用的内容通过获准字段、摘要或受保护的记录引用提供。

| 参与方 | 可读取 | 可写入 |
| --- | --- | --- |
| Personal Agent | 已提交的需求、可见的业务事实、方案和任务进度。 | 用户目标与约束、补充信息，以及用户对具体方案的确认记录。 |
| Capability Engine | 当前标准操作所需的已授权字段和确认引用。 | 工具产生的业务事实、操作结果摘要和引用。 |
| Merchant Agent | 当前受派任务所需的目标、约束、前序结果和确认。 | 通过 Task Manager 提交方案、待补充问题和可交付结果，由协同层同步可共享内容。 |

关键字段保留来源和版本。用户修改会影响执行的约束时，Task Manager 核对原任务和审批是否仍然适用。

### 资源与历史

- **Open Resources** 发布商家的目录、公开价格、标准条款和可用性摘要。System Card 指向入口，发布条目注明适用条件和时效。
- **Protected Business Resources** 保存实际生效的订单、分配状态和内部经营数据，提供访问这些数据的业务接口。Capability Engine 按标准操作权限访问，Merchant Agent 按受派任务与商家权限访问。读取、变更和对外披露分别核验。
- **Memory & Logs** 持久保存会话和任务记录，以及关键操作、授权、审批与执行事件。Session Room 和 Task Manager 分别拥有各自的当前状态。审计人员可按权限用请求、会话、任务和业务操作标识追溯全过程。

恢复交互时，读取 Shared Context 获取可见业务进度，查询 Task Manager 获取任务当前状态。确认变更是否已生效时，以受保护业务接口返回的业务事实为准。

## 跨层身份与授权

AuthN 验证发起请求的客户端或服务身份、它代表的主体，以及适用的委托关系。外部请求使用商家认可的身份与授权来源。内部执行模块使用可核验的服务身份，审批人使用商家认可的个人身份。

AuthZ 根据当前操作核对授权。用户委托规定 Personal Agent 可代表用户处理哪些对象、执行哪些动作，以及适用的金额、时效和确认条件。商家权限规定工具、Merchant Agent 和审批者可以读取哪些资源、作出哪些决定或执行业务变更。写入前核验所有适用的授权与确认。

| 检查点 | 检查内容 |
| --- | --- |
| Agent Gateway | 核验调用身份、代理关系和操作的接入权限，向下游传递经过核验的请求上下文。 |
| Session Room 与 Shared Context | 核验会话范围、参与角色和有效期。按操作和字段控制共享信息的读写。 |
| Task Manager 与审批流程 | 核验委派、接手、查询、取消与审批权限。等待结束后重新检查授权和方案版本。 |
| 业务接口和结果交付 | 核验具体业务对象、操作条件、有效确认和可披露字段，记录关键决定供审计。 |

安全治理的总体范围还包括策略执行、隐私保护、审计追踪和响应校验。当前模块讨论已细化身份认证与授权。

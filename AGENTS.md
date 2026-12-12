# A2A Merchant 协作约定

后续讨论、设计、修改和验证以 [Architecture v0.2](docs/architecture/v0.2.md) 和[模块手册](docs/modules/README.md)中的具体模块为单位。使用“层 / 模块”定位工作，例如“协同层 / Task Manager”。

- 先确认主责模块和要改变的行为。涉及多个模块时，说明每个模块承担的改动及其接口影响。
- 在 `src/<layer>/<module>/` 内维护实现和模块测试。跨模块通过 `index.ts` 引用。共享数据契约位于 `src/contracts.ts`，运行时组装位于 `src/main.ts`。
- 每次修改先运行目标模块测试。涉及协议、权限或持久化时，结合 `test/` 下的跨模块用例验证。交付前运行 `npm run check`。
- 模块职责、依赖方向或公共契约发生变化时，同步更新模块索引、相关决策及边界检查。汇报以具体模块、验证结果和待决事项为主。
- 工作台位于 `web/`，保留为可独立替换的联调界面。项目记忆 `projectmemory/` 和运行数据 `.local/` 仅供本机使用。

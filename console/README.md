# 回程运输控制台

从项目根目录运行 `npm run backhaul:console`，访问 [本机控制台](http://127.0.0.1:4312/)。这个命令每次启动都使用空内存库和异步模拟模型。需要跨进程保留记录和恢复评估时，使用 `npm run backhaul:start -- --async-planning`。两个命令默认都监听 4312，任选其一。

- 货主在左侧填入启动终端显示的货主令牌，车队在右侧填入车队令牌。单角色可直接访问 [货主](http://127.0.0.1:4312/?view=shipper) 或 [车队](http://127.0.0.1:4312/?view=fleet)。不同使用者请分别打开各自页面，只输入自己的令牌。分屏供一名获双方授权的本机操作者联调。
- 选中已发起的任务可还价、取消或确认。车队可以批准、要求修改或拒绝。只有货主确认成功后才会占用班次。系统只记录模拟预订，没有支付或真实调度。
- 直接打开 `index.html` 会看到启动说明。服务直接读取 `src/console.src.html`、`src/*.js` 和本地 Three.js，修改后刷新即可。`python console/build.py` 仅核对脚本路径并生成离线启动说明。

[四轮操作和接口](INTEGRATION.md) · [历史市场和测算假设](../docs/backhaul.md) · [接入层 / Agent Gateway](../docs/modules/access/agent-gateway.md)

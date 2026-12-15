"""Generate the local launcher. The gateway serves the live shell and scripts directly."""
from pathlib import Path
import re

root = Path(__file__).resolve().parent
shell = (root / "src/console.src.html").read_text(encoding="utf-8")
for script in re.findall(r'<script src="/console/([^"]+)"></script>', shell):
    if not (root / script).is_file():
        raise FileNotFoundError(script)

(root / "index.html").write_text("""<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>A2A Merchant · 回程运输</title>
<style>body{background:#10111a;color:#eee;font:17px/1.8 system-ui;max-width:640px;margin:14vh auto;padding:24px}a{color:#4ade9f}code{color:#c2baff}</style>
<h1>回程运输控制台</h1>
<p>在项目目录运行 <code>npm run backhaul:start</code>，再用终端显示的角色令牌连接。临时联调可运行 <code>npm run backhaul:console</code>。</p>
<a href="http://127.0.0.1:4312/" rel="noreferrer">打开本机控制台 →</a>
</html>
""", encoding="utf-8")

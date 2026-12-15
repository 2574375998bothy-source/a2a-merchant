"""Opt-in end-to-end check: python test/backhaul-browser.py (Playwright + Chromium)."""
import os
from pathlib import Path
import re
import subprocess
import sys
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

asynchronous = "--async-planning" in sys.argv


def check(browser, url, buyer, merchant):
    page = browser.new_page(viewport={"width": 1440, "height": 980})
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    page.goto(url)
    guest = page.locator("#guest")
    fleet = page.locator("#main")

    def connect(pane, token):
        pane.locator("[name=token]").fill(token)
        pane.locator("[data-login] button").click()
        expect(pane.locator("[data-out]")).to_be_visible()

    def action(pane, name):
        return pane.locator(f"button[value='{name}']")

    def verify(version, amount):
        for pane in [guest, fleet]:
            expect(pane.locator(".tag").first).to_contain_text("V" + str(version))
            expect(pane.locator(".live-price").first).to_contain_text(amount)
        print("V", version, amount, flush=True)

    def approve():
        note = "已核对月台及本版费用"
        fleet.locator("[name=note]").fill(note)
        action(fleet, "approve").click()
        expect(action(guest, "confirm")).to_be_visible()
        expect(guest).not_to_contain_text(note)
        expect(fleet).to_contain_text(note)
        expect(guest.locator(".live-private")).to_have_count(0)

    connect(guest, buyer)
    connect(fleet, merchant)
    guest.locator("[data-choose]").select_option("new")
    page.route("**/a2a/tasks", lambda route: route.abort())
    guest.locator("[data-refresh]").click()
    expect(action(guest, "start")).to_be_disabled()
    expect(guest.locator("[role=alert]")).to_be_visible()
    page.unroute("**/a2a/tasks")
    guest.locator("[data-refresh]").click()
    expect(action(guest, "start")).to_be_enabled()
    # Expected request failure during the offline check.
    errors[:] = [err for err in errors if "net::ERR_FAILED" not in err]
    action(guest, "start").click()
    verify(1, "$2,950.00")
    expect(guest.locator("[data-advice]")).to_contain_text("预约月台")
    guest.locator("[name=dock]").select_option("reserved")
    guest.locator("[name=bid]").fill("2450")
    action(guest, "revise").click()
    verify(2, "$2,550.00")
    page.locator('#nav a[href="#/approvals"]').click()
    approve()
    guest.locator("[name=assist]").check()
    action(guest, "revise").click()
    verify(3, "$2,625.00")
    expect(action(guest, "confirm")).to_have_count(0)
    guest.locator("[name=dock]").select_option("guaranteed")
    guest.locator("[name=bid]").fill("2400")
    action(guest, "revise").click()
    verify(4, "$2,550.00")
    page.locator('#nav a[href="#/overview"]').click()
    approve()
    action(guest, "confirm").click()
    expect(guest.locator(".live-private")).to_contain_text("V4")
    booking = guest.locator(".live-private code").first.inner_text()
    assert booking
    expect(fleet).to_contain_text(booking)
    expect(guest.locator("form[data-key]")).to_have_count(0)
    events = 15 if asynchronous else 7
    expect(guest.locator(".live-log > div")).to_have_count(events)
    expect(fleet.locator(".live-log").first.locator("div")).to_have_count(events)
    expect(guest.locator(".live-log")).to_contain_text("$2,950.00")
    expect(guest.locator(".live-log")).to_contain_text("-$400.00")
    expect(guest.locator(".live-log")).to_contain_text("已采纳建议")
    if os.environ.get("CONSOLE_SCREENSHOT"):
        page.set_viewport_size({"width": 1650, "height": 1230})
        page.locator("#console").evaluate("el => el.scrollTop = 0")
        page.locator("#guest").evaluate("el => el.scrollTop = 0")
        page.screenshot(path=os.environ["CONSOLE_SCREENSHOT"])
    print("Same V4 booking on both sides", booking, flush=True)

    page.reload()
    expect(guest.locator("[name=token]")).to_have_value("")
    connect(guest, buyer)
    expect(guest).to_contain_text(booking)
    guest.locator("[data-choose]").select_option("new")
    action(guest, "start").click()
    expect(guest).to_contain_text("该班次已有预订")
    expect(action(guest, "confirm")).to_have_count(0)
    connect(fleet, merchant)
    for name in ("orders", "activity", "services"):
        page.locator(f'#nav a[href="#/{name}"]').click()
    expect(fleet).to_contain_text("apple-backhaul")
    page.set_viewport_size({"width": 390, "height": 844})
    page.locator("[data-m=guest]").click()
    expect(page.locator("#console")).to_be_hidden()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    print("Reload, single-run limit, discovery and mobile layout passed")
    page.close()


def separate_roles(browser, url, buyer, merchant):
    # No shared page state. The two clients must observe changes through HTTP polling.
    ship = browser.new_page()
    carrier = browser.new_page()
    for tab, view, token in [(ship, "shipper", buyer), (carrier, "fleet", merchant)]:
        tab.goto(url + "/?view=" + view)
        tab.locator("input[name=token]:visible").fill(token)
        tab.locator("[data-login]:visible button").click()
        expect(tab.locator("[data-out]:visible")).to_be_visible()
    ship.locator("button[value=start]").click()
    carrier.locator("#main [name=note]").fill("private <b>note</b>")
    carrier.locator("button[value=request-revision]").click()
    expect(ship.locator("#guest .tag")).to_contain_text("需修改条件", timeout=9000)
    expect(ship.locator("#guest")).not_to_contain_text("private")
    expect(carrier.locator("#main .live-log b")).to_have_count(0)
    ship.locator("button[value=cancel]").click()
    expect(carrier.locator("#main .tag").first).to_contain_text("已取消", timeout=9000)
    for tab in (ship, carrier):
        tab.locator("[data-out]:visible").click()
        expect(tab.locator("[name=token]:visible")).to_have_value("")
        tab.close()
    print("Isolated shipper and fleet polling, revision, cancellation and disconnect passed")


if __name__ == "__main__":
    tokens = {"A2A_BUYER_TOKEN": uuid4().hex, "A2A_MERCHANT_TOKEN": uuid4().hex}
    with subprocess.Popen(
        ["node", "src/main.ts", "backhaul", "--memory"] + (["--async-planning"] if asynchronous else []),
        cwd=Path(__file__).resolve().parents[1],
        env={**os.environ, **tokens, "BACKHAUL_PORT": "0"},
        stdout=subprocess.PIPE, text=True, encoding="utf-8"
    ) as server:
        try:
            url = re.search(r"http://127\.0\.0\.1:\d+", server.stdout.readline()).group()
            with sync_playwright() as pw:
                chromium = pw.chromium.launch()
                separate_roles(chromium, url, tokens["A2A_BUYER_TOKEN"], tokens["A2A_MERCHANT_TOKEN"])
                check(chromium, url, tokens["A2A_BUYER_TOKEN"], tokens["A2A_MERCHANT_TOKEN"])
                chromium.close()
        finally:
            server.terminate()

"""Opt-in end-to-end check: python test/backhaul-browser.py (Playwright + Chromium)."""
import os
from pathlib import Path
import re
import subprocess
import sys
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

asynchronous = "--async-planning" in sys.argv


def login(page, buyer=None, merchant=None):
    for role, value in [('buyer', buyer), ('merchant', merchant)]:
        field = page.locator(f'#login [name={role}]')
        expect(field).to_have_value('')
        if value:
            field.fill(value)
    page.locator('#login [data-demo]').click()
    expect(page.locator('#login')).to_have_count(0, timeout=12000)


def check(browser, url, buyer, merchant):
    page = browser.new_page(viewport={"width": 1440, "height": 980}, has_touch=True, reduced_motion="reduce")
    page.set_default_timeout(10000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    page.goto(url)
    guest, fleet = page.locator('#guest'), page.locator('#main')
    login(page, buyer, merchant)
    guest.locator('.inquiry summary').click()
    guest.locator('[data-choose]').select_option('new')
    page.route("**/a2a/tasks", lambda route: route.abort())
    guest.locator(".inquiry [data-refresh]").click()
    expect(guest.locator('[value=start]')).to_be_disabled()
    expect(guest.locator('[role=alert]')).to_be_visible()
    page.unroute("**/a2a/tasks")
    guest.locator('.inquiry [data-refresh]').click()
    expect(guest.locator('[value=start]')).to_be_enabled()
    errors[:] = [err for err in errors if "net::ERR_FAILED" not in err]

    def verify(version, amount):
        expect(guest.locator('.quote')).to_contain_text(amount)
        expect(guest.locator('.quote')).to_contain_text(f'V{version}')
        expect(fleet.locator('.decide .bigp')).to_contain_text(amount)
        expect(fleet.locator('.decide [data-act=approve]')).to_have_attribute('data-version', str(version))
        print('V', version, amount, flush=True)

    def approve():
        page.locator('#nav [data-k=approvals]').click()
        history = fleet.locator('[data-hist]')
        if history.get_attribute("aria-expanded") == "false":
            history.click()
        expect(fleet.locator('.histbox')).not_to_contain_text('undefined')
        note = 'private <b>note</b>'
        fleet.locator('[name=note]').fill(note)
        fleet.locator('[data-act=approve]').click()
        expect(guest.locator('[value=confirm]')).to_be_visible()
        expect(guest).not_to_contain_text('private')
        expect(fleet.locator('.ev')).to_contain_text(note)
        expect(fleet.locator('.ev b')).to_have_count(0)
        expect(guest.locator('[data-status=completed]')).to_have_count(0)
        page.locator('#nav [data-k=overview]').click()

    guest.locator('[value=start]').click()
    verify(1, '$2,950')
    expect(guest.locator('[data-advice]')).to_contain_text('预约月台')
    guest.locator('[name=dock]').select_option('reserved')
    guest.locator('[name=bid]').fill('2450')
    guest.locator('[value=revise]').click()
    verify(2, '$2,550')
    approve()
    guest.locator('[name=assist]').check()
    guest.locator('[value=revise]').click()
    verify(3, '$2,625')
    expect(guest.locator('[value=confirm]')).to_have_count(0)
    guest.locator('[name=dock]').select_option('guaranteed')
    guest.locator('[name=bid]').fill('2400')
    guest.locator('[value=revise]').click()
    verify(4, '$2,550')
    approve()
    guest.locator('[value=confirm]').click()
    expect(guest.locator('[data-status=completed]')).to_contain_text('V4')
    booking = guest.locator('.msg [title]').first.get_attribute('title')
    assert booking
    ref = booking[:8].upper()
    expect(guest.locator('.msg').last).to_contain_text(ref)
    expect(fleet).to_contain_text(ref)
    expect(guest.locator('form[data-key]')).to_have_count(0)
    events = 15 if asynchronous else 7
    expect(guest.locator('.event-list > div')).to_have_count(events)
    expect(guest.locator('.steps .neg')).to_have_count(4)
    expect(guest).to_contain_text('-$400')
    expect(guest).to_contain_text('已采纳建议')
    expect(fleet.locator('.hero.solo')).to_be_visible()
    fleet.evaluate("location.hash='#/orders'")
    fleet.locator('a[href^="#/orders/"]').first.click()
    expect(fleet.locator('.ev > div')).to_have_count(events)
    expect(fleet).to_contain_text(ref)
    if os.environ.get("CONSOLE_SCREENSHOT"):
        page.screenshot(path=os.environ["CONSOLE_SCREENSHOT"])
    print("Same V4 booking on both sides", booking, flush=True)
    page.reload()
    login(page, buyer, merchant)
    expect(guest).to_contain_text(ref)
    guest.locator('.inquiry summary').click()
    guest.locator('[data-choose]').select_option('new')
    guest.locator('[value=start]').click()
    expect(guest).to_contain_text('该班次已有预订')
    expect(guest.locator('[value=confirm]')).to_have_count(0)
    for name in ('orders','activity','services'):
        page.locator(f'#nav [data-k={name}]').click()
    fleet.locator('[data-tab=try]').click()
    fleet.locator('[data-tryex="2"]').click()
    expect(fleet.locator('.pout')).to_be_visible()
    fleet.locator('[data-tab=card]').click()
    expect(fleet).to_contain_text('apple-backhaul')
    page.set_viewport_size({"width":390,"height":844})
    page.locator('[data-m=guest]').tap()
    expect(page.locator('#console')).to_be_hidden()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    print("Reload, single-run limit, discovery and mobile layout passed")
    page.close()


def separate_roles(browser, url, buyer, merchant):
    ship = browser.new_page(reduced_motion='reduce')
    carrier = browser.new_page(reduced_motion='reduce')
    ship.goto(url+'/?view=shipper')
    carrier.goto(url+'/?view=fleet')
    login(ship, buyer=buyer)
    login(carrier, merchant=merchant)
    expect(ship.locator('.gsug')).to_have_count(3)
    ship.locator('.inquiry summary').click()
    ship.locator('[value=start]').click()
    carrier.locator('#main .decide details summary').click(timeout=12000)
    carrier.locator('#main [name=note]').fill('private <b>note</b>')
    carrier.locator('#main [data-act=request-revision]').click()
    expect(ship.locator('#guest [data-status=needs_revision]')).to_be_visible(timeout=9000)
    expect(ship.locator('#guest')).not_to_contain_text('private')
    ship.locator('[value=cancel]').click()
    # nothing left to act on: the overview drops the side card and widens the route scene
    expect(carrier.locator('#main .hero.solo')).to_be_visible(timeout=9000)
    carrier.evaluate("location.hash='#/orders'")
    expect(carrier.locator('#main')).to_contain_text('已关闭',timeout=9000)
    for tab in (ship, carrier):
        tab.locator('[data-m=console]').click()
        tab.locator('#gearbtn').click()
        tab.locator('[data-signout]').click()
        expect(tab.locator('#login [name=buyer]')).to_have_value('')
        expect(tab.locator('#login [name=merchant]')).to_have_value('')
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

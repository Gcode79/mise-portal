# Drawer modal scenario — runs the five modal behaviors TOGETHER as
# one scenario at a genuine 390x844 viewport against the harness build
# of the real AppSidebar, and reports the G1 close set SEPARATELY.
# Requires: python playwright + chromium (seat tooling). Not CI.
# Usage: python3 run_scenario.py [dist_dir]
import os, sys, json
for v in ("https_proxy","HTTPS_PROXY","http_proxy","HTTP_PROXY","all_proxy","ALL_PROXY"):
    os.environ.pop(v, None)
from playwright.sync_api import sync_playwright

DIST = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "dist")
# file:// cannot load module scripts (CORS) — serve dist on localhost.
import http.server, functools, threading
_server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST))
threading.Thread(target=_server.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{_server.server_address[1]}/index.html"
R = {}
def check(name, ok, detail=""):
    R[name] = {"pass": bool(ok), "detail": detail}
    print(("PASS " if ok else "FAIL "), name, detail)

with sync_playwright() as p:
    b = p.chromium.launch(args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": 390, "height": 844})
    pg.goto(URL); pg.wait_for_selector(".app-sidebar", timeout=15000); pg.wait_for_timeout(400)
    aside_x = lambda: pg.evaluate("() => document.querySelector('.app-sidebar').getBoundingClientRect().x")
    inert = lambda: pg.evaluate("() => document.querySelector('.app-sidebar').inert")
    expanded = lambda: pg.evaluate("() => document.querySelector('.sb-burger').getAttribute('aria-expanded')")
    active_in_aside = lambda: pg.evaluate("() => !!document.activeElement?.closest('.app-sidebar')")
    active_is_burger = lambda: pg.evaluate("() => document.activeElement?.classList.contains('sb-burger')")
    active_desc = lambda: pg.evaluate("() => (document.activeElement?.tagName + ':' + (document.activeElement?.textContent || document.activeElement?.getAttribute('aria-label') || '').trim().slice(0, 30))")

    # -- closed state: off-canvas + inert + Tab cannot reach its links
    check("closed: drawer off-canvas at 390px", aside_x() < -200, f"x={aside_x():.0f}")
    check("closed: aside is inert", inert() is True)
    seen = []
    pg.keyboard.press("Tab")
    for _ in range(6):
        seen.append(active_desc()); pg.keyboard.press("Tab")
    check("closed: Tab never lands inside the drawer", not any(s.startswith(("A:", "INPUT:")) and "sb-" not in s for s in seen) and pg.evaluate("() => !document.activeElement?.closest('.app-sidebar')"), "tab stops: " + " | ".join(seen))

    # -- open: focus entry + scroll lock (MODAL)
    pg.click(".sb-burger"); pg.wait_for_timeout(650)
    check("G1: aria-expanded=true when open", expanded() == "true")
    check("open: drawer on-canvas", aside_x() > -10, f"x={aside_x():.0f}")
    check("MODAL focus entry: focus moved inside the drawer", active_in_aside(), active_desc())
    check("MODAL scroll lock: body overflow hidden", pg.evaluate("() => document.body.style.overflow") == "hidden")
    pg.mouse.wheel(0, 600); pg.wait_for_timeout(250)
    check("MODAL scroll lock: page did not scroll", pg.evaluate("() => window.scrollY") == 0)

    # -- containment (MODAL): cycle Tab through all stops, never leaves
    stops = []
    for _ in range(16):
        pg.keyboard.press("Tab"); pg.wait_for_timeout(60)
        stops.append(active_in_aside())
    check("MODAL containment: 16 Tabs stay inside the drawer", all(stops))
    # shift+tab from the first focusable wraps to the last
    pg.evaluate("() => { const f = document.querySelector('.app-sidebar').querySelectorAll('a[href], button:not([disabled]), input:not([disabled])'); f[0].focus(); }")
    pg.keyboard.press("Shift+Tab"); pg.wait_for_timeout(80)
    on_last = pg.evaluate("""() => { const els = [...document.querySelector('.app-sidebar').querySelectorAll('a[href], button:not([disabled]), input:not([disabled])')].filter((el) => el.offsetParent !== null); return document.activeElement === els[els.length - 1]; }""")
    check("MODAL containment: Shift+Tab wraps first -> LAST eligible element", on_last is True, active_desc())

    # -- G1: Esc closes; MODAL: restoration + lock release
    pg.keyboard.press("Escape"); pg.wait_for_timeout(650)
    check("G1: Esc closes the drawer", aside_x() < -200 and expanded() == "false")
    check("MODAL restoration: focus returned to the menu trigger", active_is_burger())
    # exact-value restoration: seed a sentinel prior overflow, reopen, close
    pg.evaluate("() => { document.body.style.overflow = 'auto'; }")
    pg.click(".sb-burger"); pg.wait_for_timeout(650)
    locked = pg.evaluate("() => document.body.style.overflow")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(650)
    restored = pg.evaluate("() => document.body.style.overflow")
    check("MODAL scroll lock: exact prior overflow value restored", locked == "hidden" and restored == "auto", f"locked={locked!r} restored={restored!r}")
    pg.evaluate("() => { document.body.style.overflow = ''; }")
    check("closed again: aside inert", inert() is True)

    # -- G1: scrim closes
    pg.click(".sb-burger"); pg.wait_for_timeout(650)
    pg.mouse.click(360, 300); pg.wait_for_timeout(650)
    check("G1: scrim tap closes the drawer", aside_x() < -200, f"x={aside_x():.0f}")
    check("MODAL restoration after scrim close", active_is_burger())

    # -- G1: destination tap closes (navigation intercepted)
    # Prevent the link's default navigation WITHOUT stopping the
    # component's own click handler (preventDefault does not stop
    # propagation) — the drawer's close-on-destination still runs.
    pg.evaluate("() => document.addEventListener('click', (e) => { if (e.target.closest('a[href]')) e.preventDefault(); }, true)")
    pg.click(".sb-burger"); pg.wait_for_timeout(650)
    pg.click(".app-sidebar a[href$='#invoices']"); pg.wait_for_timeout(650)
    check("G1: destination tap closes the drawer", aside_x() < -200 and expanded() == "false", f"x={aside_x():.0f}")

    # -- BREAKPOINT TRANSITION (one continuous run): open at phone,
    #    widen past 900px, verify desktop is free; narrow back, verify
    #    a coherent closed inert drawer that reopens normally.
    pg.click(".sb-burger"); pg.wait_for_timeout(650)
    check("TRANSITION: drawer open at 390 before widening", aside_x() > -10 and pg.evaluate("() => document.body.style.overflow") == "hidden")
    pg.set_viewport_size({"width": 1280, "height": 900}); pg.wait_for_timeout(700)
    check("TRANSITION: sidebar is the desktop sidebar (x=0)", aside_x() == 0, f"x={aside_x():.0f}")
    check("TRANSITION: scroll lock released on widening", pg.evaluate("() => document.body.style.overflow") != "hidden")
    check("TRANSITION: trigger hidden on desktop", pg.evaluate("() => getComputedStyle(document.querySelector('.sb-burger')).display") == "none")
    check("TRANSITION: drawer-open class reset", pg.evaluate("() => document.querySelector('.app-sidebar').classList.contains('drawer-open')") is False)
    check("TRANSITION: not inert on desktop", inert() is False)
    pg.evaluate("() => document.querySelector('.app-sidebar a[href=\"/dashboard\"]').focus()")
    for _ in range(30):
        pg.keyboard.press("Tab"); pg.wait_for_timeout(40)
        if pg.evaluate("() => document.activeElement?.id") == "page-button":
            break
    check("TRANSITION: desktop Tab is NOT trapped (focus reached the page button)", pg.evaluate("() => document.activeElement?.id") == "page-button")
    pg.set_viewport_size({"width": 390, "height": 844}); pg.wait_for_timeout(700)
    check("TRANSITION back: drawer closed + off-canvas at 390", aside_x() < -200, f"x={aside_x():.0f}")
    check("TRANSITION back: closed drawer is inert again", inert() is True)
    pg.click(".sb-burger"); pg.wait_for_timeout(650)
    check("TRANSITION back: drawer reopens normally (focus entry)", aside_x() > -10 and active_in_aside(), active_desc())
    pg.keyboard.press("Escape"); pg.wait_for_timeout(650)
    b.close()

fails = [k for k, v in R.items() if not v["pass"]]
print(json.dumps({"total": len(R), "failed": fails}))
sys.exit(1 if fails else 0)

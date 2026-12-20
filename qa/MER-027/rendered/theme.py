from playwright.sync_api import sync_playwright
import sys
label,port=sys.argv[1:]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium')
 pg=b.new_page(reduced_motion='reduce')
 pg.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1:') and r.request.method=='GET' else r.abort())
 pg.on('pageerror',lambda e: print('error',str(e)[:140]))
 pg.add_init_script("localStorage.setItem('mise-theme','dark')")
 pg.goto('http://127.0.0.1:'+port,wait_until='domcontentloaded',timeout=120000)
 pg.wait_for_timeout(11000)
 pg.evaluate('document.fonts.ready')
 for mode in ['dark','light']:
  if pg.evaluate('document.documentElement.dataset.theme')!=mode:
   pg.locator('button[title="Toggle color theme"]').click()
   pg.wait_for_timeout(500)
  assert pg.evaluate('document.documentElement.dataset.theme')==mode
  for w in [390,1440,360,768,1024,1100,1280]:
   pg.set_viewport_size(dict(width=w,height=844 if w<600 else 940))
   pg.evaluate("window.scrollTo({top:0,behavior:'instant'})")
   pg.wait_for_timeout(340)
   print(label,mode,w,pg.evaluate("""()=>[document.documentElement.scrollWidth,...['nav.topnav','.hero-copy','.hero-vault-demo','header.hero'].map(s=>{const r=document.querySelector(s)?.getBoundingClientRect();return [r?.x,r?.y,r?.width,r?.height].map(Math.round)})]"""),flush=True)
   pg.screenshot(path=f'theme/{label}-{mode}-{w}.png',timeout=60000)
   if w in [390,1440]:
    pg.locator('#pricing').evaluate("el=>el.scrollIntoView({behavior:'instant'})")
    pg.wait_for_timeout(500)
    pg.screenshot(path=f'theme/{label}-{mode}-{w}-pricing.png',timeout=60000)
 b.close()

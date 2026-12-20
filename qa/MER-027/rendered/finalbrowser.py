from playwright.sync_api import sync_playwright
import sys
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium')
 for motion in ['no-preference','reduce']:
  pg=b.new_page(reduced_motion=motion)
  pg.set_default_timeout(10000)
  errors=[]
  pg.on('pageerror',lambda e: errors.append(str(e)))
  pg.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1:') and r.request.method=='GET' else r.abort())
  pg.goto('http://127.0.0.1:'+sys.argv[1],wait_until='domcontentloaded',timeout=60000)
  pg.wait_for_timeout(1500)
  pg.evaluate('document.fonts.ready')
  print(motion,pg.evaluate('performance.getEntriesByType("paint").map(e=>[e.name,e.startTime])'))
  for w in [390,1440,360,768,1024,1100,1280]:
   pg.set_viewport_size(dict(width=w,height=844 if w<600 else 940))
   pg.evaluate("window.scrollTo({top:0,behavior:'instant'})")
   pg.wait_for_timeout(450)
   assert pg.locator('header.hero').count()==1
   assert pg.evaluate("""()=>{let [n,h,d]=['nav.topnav','.hero-copy','.hero-vault-demo'].map(s=>document.querySelector(s).getBoundingClientRect());return document.documentElement.scrollWidth<=innerWidth && n.bottom<=Math.min(h.top,d.top)&&d.width>290&&d.right<=innerWidth&&(h.right<=d.left||h.bottom<=d.top)}"""),w
   pg.screenshot(path=f'visuals/{motion}{w}.png')
   demo=pg.locator('.hero-vault-demo button')
   demo.click()
   assert 'Paid' in pg.locator('.hero-vault-demo').inner_text()
   demo.press('Enter')
   assert 'Due' in pg.locator('.hero-vault-demo').inner_text()
   pg.locator('.hero-copy .hero-cta-pri').first.click()
   dialog=pg.get_by_role('dialog')
   dialog.wait_for()
   assert not dialog.locator('form[action*=signup]').count()
   dialog.get_by_role('button',name='Join the access list').click()
   dialog.locator('input').first.wait_for()
   pg.keyboard.press('Escape')
   dialog.wait_for(state='hidden')
   pg.locator('nav.topnav').get_by_text('Sign in').first.click()
   dialog.wait_for()
   assert not dialog.locator('form[action*=signup]').count()
   pg.keyboard.press('Escape')
   dialog.wait_for(state='hidden')
   assert '$29' in pg.locator('#pricing').inner_text()
   assert not errors,errors
   print(w,'PASS',flush=True)
  pg.close()
 b.close()

from playwright.sync_api import sync_playwright
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium')
 pg=b.new_page(viewport={'width':390,'height':844},reduced_motion="reduce")
 print('Chromium', b.version)
 pg.route('**/*',lambda r:r.continue_() if r.request.method=='GET' and r.request.url.startswith('http://127.0.0.1:5174/') else r.abort())
 errors=[]
 pg.on('pageerror',lambda e: errors.append(str(e)))
 pg.set_default_timeout(15000)
 pg.goto('http://127.0.0.1:5174/',wait_until='domcontentloaded',timeout=90000)
 pg.wait_for_timeout(9500)
 pg.evaluate('document.fonts.ready')
 print(pg.locator(".hero-micro, .plan-context, .mq-cta.primary, .final .lede").all_text_contents()); assert "Start the 7-day free trial" not in pg.locator("body").text_content()
 for w in [390,360,768,1024,1100,1280,1440]:
  pg.set_viewport_size({'width':w,'height':844})
  pg.wait_for_timeout(150)
  metrics=pg.evaluate("""()=>{const [n,h,d]=['nav.topnav','.hero-copy','.hero-vault-demo'].map(s=>document.querySelector(s).getBoundingClientRect());return [document.documentElement.scrollWidth, h.top-n.bottom, Math.max(d.left-h.right,d.top-h.bottom),d.width, getComputedStyle(document.querySelector('.hero-bg')).visibility]}""")
  print('width/scrollWidth, nav gap, demo gap, demo width, reduced video visibility',w,metrics)
  assert metrics[0]==w and min(metrics[1:4])>0 and metrics[4]=='hidden'
  if w not in (390,1440):continue
  a=pg.locator('.hero-cta-pri')
  a.focus(); pg.keyboard.press('Enter')
  dialog=pg.get_by_role('dialog')
  dialog.wait_for()
  assert 'paused' in dialog.inner_text() and not dialog.locator('form').count()
  assert dialog.locator('.card-x:focus').count()
  pg.keyboard.press('Shift+Tab')
  assert dialog.locator('a:focus').inner_text()=='Compare plans'
  pg.keyboard.press('Tab')
  assert dialog.locator('.card-x:focus').count()
  pg.keyboard.press('Tab')
  pg.keyboard.press('Enter')
  dialog.locator('#fw-email').wait_for()
  assert dialog.locator('input[type=radio]').count()==4
  pg.keyboard.press('Escape')
  dialog.wait_for(state='hidden')
  assert a.evaluate('el=>el===document.activeElement')
  print('pass paused signup, focus loop, keyboard access-list, Escape restore')
  pg.locator('.proof button').press('Enter')
  assert 'Final files available' in pg.locator('.proof').inner_text()
  pg.locator('.proof button').press('Space')
  assert 'Final files locked' in pg.locator('.proof').inner_text()
  print('pass hero toggle and reset')
 pg.set_viewport_size({'width':360,'height':844})
 stage=pg.locator('#product')
 for text in ['Client View','Request revision','Undo request','Approve','Pay now']:
  stage.get_by_role('button',name=text,exact=True).press('Enter')
  print('activated',text)
  assert pg.evaluate('document.documentElement.scrollWidth')==360
 with pg.expect_download() as d: stage.get_by_text('Download finals',exact=True).press('Enter')
 assert d.value.suggested_filename=='sample-artwork.svg' and d.value.failure() is None
 print('downloaded',d.value.suggested_filename)
 print('pageerrors',errors)
 assert not errors
 b.close()

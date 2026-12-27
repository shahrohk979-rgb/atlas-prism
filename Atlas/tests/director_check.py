from pathlib import Path
from playwright.sync_api import sync_playwright
import json
root=Path(__file__).resolve().parents[1]
with sync_playwright() as p:
 b=p.chromium.launch(args=['--no-sandbox','--disable-dev-shm-usage'])
 tab=b.new_page(viewport={'width':1440,'height':900})
 errors=[];tab.on('pageerror',lambda e:errors.append(str(e)))
 tab.goto((root/'dist/Atlas.html').as_uri())
 tab.wait_for_function('window.AtlasStudio?.ready')
 tab.on('dialog',lambda d:d.accept())
 def state():
  with tab.expect_download(timeout=8000) as d:tab.locator('#btn-export-json').click()
  return json.loads(d.value.path().read_text())
 tab.evaluate("AtlasStudio.loadScenario('citadel_turnover')")
 before=state()
 a=tab.evaluate('AtlasStudio.setTime(9)')
 tab.evaluate("AtlasStudio.setCamera(100,100,2);AtlasStudio.setTime(1)")
 z=tab.evaluate('AtlasStudio.setTime(9)')
 assert a==z
 assert 'undefined' not in tab.locator('body').inner_text()
 print('PASS alternate camera, seek, same outcome and event labels')
 tab.locator('[data-tab=army]').first.click()
 tab.locator('#btn-add-group').click()
 after=state()
 assert len(after['groups'])==1+len(before['groups'])
 tab.locator('#btn-save-local').click()
 tab.locator('#btn-undo').click()
 assert len(state()['groups'])==len(before['groups'])
 tab.locator('#btn-redo').click()
 assert len(state()['groups'])==len(after['groups'])
 tab.reload();tab.wait_for_function('window.AtlasStudio?.ready')
 tab.locator('#btn-load-local').click()
 assert state()['groups']==after['groups']
 assert not errors,errors
 print('PASS UI new group, undo, redo, save, reload, export JSON')
 b.close()

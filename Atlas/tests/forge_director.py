from pathlib import Path
from playwright.sync_api import sync_playwright
import json
base=Path(__file__).resolve().parents[1]
(base/'proof').mkdir(exist_ok=True)
with sync_playwright() as p:
    b=p.chromium.launch(args=['--disable-dev-shm-usage'])
    tab=b.new_page(viewport={'width':1366,'height':768})
    tab.set_default_timeout(12000)
    errors=[]
    tab.on('pageerror',lambda e:errors.append(str(e)))
    tab.on('dialog',lambda d:d.accept())
    tab.goto((base/'dist'/'Atlas.html').as_uri())
    tab.wait_for_function('window.AtlasStudio?.ready')
    def read():
        with tab.expect_download() as d: tab.click('#btn-export-json')
        return json.loads(d.value.path().read_text())
    def select(name):
        assert tab.evaluate('n=>AtlasStudio.loadScenario(n)',name)==name
    def run(t):
        return tab.evaluate('t=>AtlasStudio.setTime(t)',t)
    select('river_works')
    a=run(5.3)
    tab.screenshot(path=str(base/'proof'/'editor.png'))
    tab.evaluate('AtlasStudio.setCamera(254,298,2)')
    run(.5)
    assert run(5.3)==a
    print('PASS river seek and camera independence',flush=True)
    tab.click('[data-tab=mod]')
    scene=read()
    tab.locator('#link-list [data-tog]').first.click()
    run(1)
    altered=read()
    assert altered['links'][0]['active']!=scene['links'][0].get('active',True)
    print('PASS network edit via UI',flush=True)
    tab.select_option('#orb-scale','massive')
    tab.fill('#orb-ships','5')
    tab.fill('#orb-rooms','12')
    tab.fill('#orb-seed','309')
    tab.click('#btn-gen-orbital')
    shot=read()
    assert len(shot['orbitalShips'])==5 and shot['seed']==309
    print('PASS generate 5 massive fleet, 12 requested rooms, JSON export',flush=True)
    tab.click('[data-tab=camera]')
    tab.click('#cam-room')
    run(1.5)
    tab.screenshot(path=str(base/'proof'/'editor-orbit.png'))
    select('orbital_showcase')
    a=run(7)
    run(.1)
    assert run(7)==a
    assert not errors,errors
    print('PASS orbit seek and replay, no browser exceptions')
    tab.set_input_files('#file-import-json',str(base/'examples'/'district.json'))
    tab.wait_for_function("document.querySelector('#json-cmd-status').textContent.includes('Imported')")
    assert len(read()['structures'])==789
    tab.evaluate('AtlasStudio.setCleanMode(true);AtlasStudio.setShowLabels(false);AtlasStudio.setCamera(515,242.5,1.9)')
    run(.5)
    tab.screenshot(path=str(base/'proof'/'district.png'))
    assert not errors,errors
    print('PASS district import and full-scene export')
    b.close()

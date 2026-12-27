"""Record a silent shot list from Atlas. Usage: python3 tools/takes.py examples/reel.json out.mp4"""
import sys,subprocess,json,base64
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
cuts=json.loads(Path(sys.argv[1]).read_text())
w,h=1280,720
fps=30
errors=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(args=['--disable-dev-shm-usage'])
    page=browser.new_page(viewport=dict(width=w,height=h),device_scale_factor=1)
    page.on('pageerror',lambda err:errors.append(str(err)))
    page.goto((root/'dist'/'Atlas.html').as_uri())
    page.wait_for_function("window.AtlasStudio?.ready")
    page.evaluate('''() => {
        const a=window.AtlasStudio
        a.setCleanMode(true)
        window.grab=t=>{
            a.setTime(t)
            return document.querySelector('#stage-canvas').toDataURL('image/png').split(',')[1]
        }
    }''')
    page.wait_for_timeout(250)
    enc=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','image2pipe','-framerate',str(fps),'-vcodec','png','-i','pipe:0','-vf',f'scale={w}:{h}:flags=neighbor','-an','-c:v','libx264','-threads','2','-preset','veryfast','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart',sys.argv[2]],stdin=subprocess.PIPE)
    try:
        for cut in cuts:
            name=cut['scene']
            if cut.get('district'):
                assert name=='canal_district_base'
                page.set_input_files('#file-import-json',str(root/'examples'/'district.json'))
                page.wait_for_function("document.querySelector('#json-cmd-status').textContent.includes('canal_district_base')")
            loaded=page.evaluate('''c=>{
              const a=window.AtlasStudio,id=c.district?c.scene:a.loadScenario(c.scene)
              if(c.realm&&a.setRealm)a.setRealm(c.realm)
              a.setRealm(c.realm || 'tide')
              a.setShowLabels(false)
              a.setShowPaths(false)
              a.setShowTerritory(false)
              a.setShowMaterials(false)
              a.setShowLinks(!!c.links)
              a.setAutoCamera(!c.camera)
              if(c.camera)a.setCamera(...c.camera)
              return id
            }''',cut)
            assert loaded==name,loaded
            print(name,cut['start'],cut['length'],flush=True)
            for i in range(round(fps*cut['length'])):
                img=page.evaluate('t=>grab(t)',cut['start']+i/fps)
                enc.stdin.write(base64.b64decode(img))
                if errors:raise RuntimeError(errors[:3])
    finally:
        enc.stdin.close()
        rc=enc.wait()
        browser.close()
    assert rc==0
    print("OK")


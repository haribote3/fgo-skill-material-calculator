"""Browser integration test. No real FGO data, no external network."""
import base64, functools, hashlib, http.server, json, os, pathlib, re, struct, threading, zlib
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
# Synthetic Japanese label, rendered once so browser CI needs no CJK font.
ITEM_LABEL_PNG=(
    'iVBORw0KGgoAAAANSUhEUgAAAHgAAAAYBAMAAADDviS7AAAAElBMVEUmIRsmIRsmIRsmIRsmIRsmIRtRukivAAAABX'
    'RSTlMDYfT7nc1q4IQAAAIhSURBVDjLjVRBdqswDJQdH8AheA8k3gdo99CIfaH4/lf5kmxDaPLfqxYKMTP2aCQD8NdQ'
    '9vgQf3R1AJ2q9+QNZlr5cYOgKStEHP9PVufz+VJT4tPMvJFNoFg5LwBhi8jJO7q8PB/JCqcbruYboAFYED0iZ+F6gt'
    'evsucn2c5CJq8AV1D0cuIXU+jm0guGFBcs+4U8EXwndxtZh5GW9coYv1UjZaL8uUOEb2S1CpmPmGbQtOztQbbCx4Jn'
    '8jfcBlFhMpkgdyETQf1Ycd5VYnZ0m+0+SatUYNn0Ut/NithJDUOWrefUjjlKjUELToCaH1VPxgypVVBQUuR2I5uyl1'
    'xI8ifpf/RcgGMnTQ1mzKP3EC1f0qDJRt8i2ZAXSwR1La800e2nqfrKCxCJTSZfrwNXJMV+tPRk2hfyc/jEk2Q6Sz2T'
    'NmtsyXg3bOMZfjiRTkwRJcs4RNnF2tl4titnqrJL44lIRTID9uG2UrMIigOlPofYPWh4gVrhkk8X3++6cwm0M3smfe'
    '5D6Jsr5ZVngshkdapZNae6eyHr2Yi93BLMQzJZVxGZZzaRp+pUXdrfZBVCmzpPgTyeIyjQXAcXH8nlwgQ//na+WEh1'
    'GarUZl0pL/eTviQm3ypDg0EEE959SXz4EPyn5ZOV3E9zh3STiVRHQhGHdJ9hmRrZUY7kWyUu5G8Yj26dTyulbXujn4'
    'IxOmIS+dKHDDFH7NvYP728i76Rpn8VeXelKtKkKwAAAABJRU5ErkJggg=='
)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def png(variant=0,size=32):
    def chunk(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
    rows=b''.join(b'\0'+bytes(((x*7+y*3) if variant==0 else (x*3+y*7) if variant==1 else (x*7+y*3+11))%256 for x in range(size)) for y in range(size))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,0,0,0,0))+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b'')

def audit_image(page, filename):
    return page.get_by_role('region',name=filename,exact=True)

def audit_repair(page, card):
    card.get_by_role('button',name='修正',exact=True).click()
    return page.locator('#auditRepair')

server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(ROOT)))
threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}'
try:
    with sync_playwright() as p:
        executable=os.environ.get('CHROMIUM_PATH')
        b=p.chromium.launch(headless=True,**({'executable_path':executable} if executable else {}))
        ctx=b.new_context(accept_downloads=True)
        requests=[]; errors=[]; ctx.on('request',lambda r: requests.append(r.url))
        page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
        # Block all external connections by default. Mock only explicit probe URLs later.
        def intercept(route):
            u=route.request.url
            if u.startswith(origin+'/'): route.continue_()
            elif u=='https://api.atlasacademy.io/info': route.fulfill(status=200,headers={'access-control-allow-origin':'*','content-type':'application/json'},body='{"synthetic":true}')
            elif u=='https://static.atlasacademy.io/test.png': route.fulfill(status=200,headers={'access-control-allow-origin':'*','content-type':'image/png'},body=png())
            elif u=='https://static.atlasacademy.io/blocked.png': route.abort()
            else: route.abort()
        ctx.route('**/*',intercept)
        page.goto(origin+'/dist/lab.html')
        expect(page).to_have_title('FGOスキル素材計算')
        expect(page.locator('h1')).to_have_text('FGOスキル素材計算')
        # Use identical artificial image buffers; no reference data.
        image={'name':'synthetic.png','mimeType':'image/png','buffer':png()}
        page.locator('#imageA').set_input_files(image);page.locator('#imageB').set_input_files(image)
        page.locator('#compare').click();expect(page.locator('#hashresult')).to_contain_text('pHash距離: 0 / 63')
        page.locator('#cache').click();expect(page.locator('#cacheresult')).to_contain_text('特徴量のみ保存')
        page.reload();page.locator('#readcache').click();expect(page.locator('#cacheresult')).to_contain_text('"distance": 0')
        page.locator('#clearcache').click();expect(page.locator('#cacheresult')).to_contain_text('消去');page.locator('#readcache').click();expect(page.locator('#cacheresult')).to_have_text('保存なし')
        print('PASS browser image compare, Worker, IndexedDB persistence and deletion')
        data={'version':4,'users':[{'servants':{'101':{'cur':{'skills':[4,8,6],'appendSkills':[0,5,1,0,0],'favorite':True}}},'plans':[{'servants':{'101':{'skills':[10,10,10],'appendSkills':[0,10,1,0,0]}}}],'items':{'6501':200}}]}
        page.locator('#backup').set_input_files({'name':'synthetic.json','mimeType':'application/json','buffer':json.dumps(data).encode()})
        page.locator('#preview').click();expect(page.locator('#patchresult')).to_contain_text('"after": 120');expect(page.locator('#download')).to_be_enabled()
        with page.expect_download() as d: page.locator('#download').click()
        out=json.loads(d.value.path().read_text());assert out['users'][0]['plans']==data['users'][0]['plans'];assert out['users'][0]['items']['6501']==120;assert out['users'][0]['servants']['101']['cur']['skills']==[10,8,6]
        page.locator('#patch').fill('{"userIndex":0,"servants":{"101":{"appendSkills":[1,null,null,null,null]}}}');expect(page.locator('#download')).to_be_disabled();page.locator('#preview').click();expect(page.locator('#patchresult')).to_contain_text('出力を停止');expect(page.locator('#download')).to_be_disabled()
        # PoC-02: reference variants, local cache, crop batches and manual review.
        page.locator('#recognitionLink').click()
        expect(page.locator('h1')).to_have_text('認識候補の検証')
        for kind,variant,buf in [('101','base',png()),('101','alternate',png()),('102','base',png(1))]:
            page.locator('#refId').fill(kind);page.locator('#refVariant').fill(variant)
            page.locator('#refFile').set_input_files({'name':'synthetic.png','mimeType':'image/png','buffer':buf})
            page.locator('#addRef').click()
            expect(page.locator('#referenceStatus')).to_contain_text('登録しました')
        expect(page.locator('#referenceList')).to_contain_text('3画像 / 2種類')
        page.locator('#saveLibrary').click();expect(page.locator('#referenceStatus')).to_contain_text('保存しました')
        page.reload();expect(page.locator('#referenceList')).to_contain_text('0画像 / 0種類')
        page.locator('#loadLibrary').click();expect(page.locator('#referenceList')).to_contain_text('3画像 / 2種類')
        page.locator('#queryFile').set_input_files(image);expect(page.locator('#queryDimensions')).to_contain_text('32 × 32 px')
        page.locator('#cropRects').fill('0,0,32,32\n16,16,16,16')
        page.locator('#runMatch').click();expect(page.locator('#queryStatus')).to_contain_text('2領域')
        expect(page.locator('.match-row')).to_have_count(2)
        expect(page.locator('.match-row').first.locator('.candidate-table').nth(1).locator('tr').nth(1)).to_contain_text('101')
        expect(page.locator('.review-select').first).to_have_value('unreviewed')
        page.locator('.review-select').first.select_option('101')
        page.locator('.review-select').nth(1).select_option('unknown')
        with page.expect_download() as d: page.locator('#exportReview').click()
        review=json.loads(d.value.path().read_text())
        assert review['rows'][0]['selectedId']=='101' and review['rows'][0]['review']=='selected'
        assert review['rows'][1]['selectedId'] is None and review['rows'][1]['review']=='unknown'
        assert len(review['sourceSha256'])==64 and review['featureVersion']=='phash-spatial-rgb-v1'
        page.locator('.review-select').first.select_option('manual')
        page.locator('#exportReview').click();expect(page.locator('#exportStatus')).to_contain_text('手入力')
        page.locator('.match-row').first.locator('input').fill('900')
        with page.expect_download() as d: page.locator('#exportReview').click()
        assert json.loads(d.value.path().read_text())['rows'][0]['selectedId']=='900'
        page.locator('#cropRects').fill('31,31,2,2');expect(page.locator('#exportReview')).to_be_disabled()
        page.locator('#runMatch').click();expect(page.locator('#queryStatus')).to_contain_text('fully inside')
        expect(page.locator('.match-row')).to_have_count(0)
        # Independent synthetic validation on a distinct input image.
        page.locator('#queryFile').set_input_files({'name':'independent-synthetic.png','mimeType':'image/png','buffer':png(2)})
        expect(page.locator('#queryDimensions')).to_contain_text('32 × 32 px')
        page.locator('#cropRects').fill('0,0,32,32')
        with page.expect_download() as d: page.locator('#truthTemplate').click()
        truth=json.loads(d.value.path().read_text());assert truth['samples'][0]['expectedId']==''
        truth['samples'][0]['expectedId']='101'
        page.locator('#runMatch').click();expect(page.locator('#queryStatus')).to_contain_text('1領域')
        page.locator('.review-select').first.select_option('101')
        with page.expect_download() as d: page.locator('#exportReview').click()
        evaluated_report=json.loads(d.value.path().read_text())
        assert evaluated_report['schemaVersion']==2 and len(evaluated_report['referenceFingerprint'])==64
        assert len(evaluated_report['referenceManifest'])==3
        page.locator('#clearLibrary').click();expect(page.locator('#referenceList')).to_contain_text('0画像 / 0種類')
        page.reload();page.locator('#loadLibrary').click();expect(page.locator('#referenceStatus')).to_contain_text('ありません')
        print('PASS recognition variants, crop boundaries, local cache, candidate review and manual correction')
        page.locator('a[href="./evaluation.html"]').click()
        expect(page.locator('h1')).to_have_text('認識精度評価')
        page.locator('#reports').set_input_files({'name':'review.json','mimeType':'application/json','buffer':json.dumps(evaluated_report).encode()})
        page.locator('#truths').set_input_files({'name':'truth.json','mimeType':'application/json','buffer':json.dumps(truth).encode()})
        page.locator('#evaluate').click();expect(page.locator('#evaluationStatus')).to_contain_text('集計しました')
        with page.expect_download() as d: page.locator('#exportEval').click()
        metrics=json.loads(d.value.path().read_text())
        assert metrics['counts']['holdout']['known']==1 and metrics['rates']['holdout']['reviewAccuracyPct']==100
        print('PASS independent truth template and local evaluation JSON')
        page.goto(origin+'/dist/lab.html')
        # Layout: artificial cards, not actual game images.
        page.locator('#layoutLink').click()
        expect(page.locator('h1')).to_have_text('画面レイアウト検証')
        def layout_png(patterned=False):
            w,h=1536,707
            rows=bytearray()
            for y in range(h):
                rows.append(0)
                line=bytearray([20,55,130]*w)
                if any(top<=y<top+128 for top in [185,324,463,602]):
                    for c in range(7):
                        x=int(211+130.8*c)
                        line[x*3:(x+116)*3]=bytes([220,205,160])*116
                        if patterned and y%139>15:
                            line[(x+18)*3:(x+64)*3]=bytes([15,110,165])*46
                rows.extend(line)
            def chunk(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
            return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b'')
        page.locator('#layoutFile').set_input_files({'name':'synthetic-layout.png','mimeType':'image/png','buffer':layout_png()})
        page.locator('#detect').click();expect(page.locator('#layoutStatus')).to_contain_text('完全カード: 21 / 不完全カード: 7')
        with page.expect_download() as d: page.locator('#layoutExport').click()
        geometry=json.loads(d.value.path().read_text())
        assert len(geometry['cells'])==28 and geometry['coordinateSystem']=='original-image-pixels'
        assert len(page.locator('#layoutCoords').input_value().splitlines())==21
        page.locator('#screen').select_option('append');expect(page.locator('#layoutExport')).to_be_disabled()
        page.goto(origin+'/dist/lab.html')
        print('PASS local layout detection, partial cards, crop coordinate export')
        # Independent material planner: synthetic Atlas-shaped data and local persistence.
        page.locator('#plannerLink').click()
        expect(page.locator("#demoPlanner")).to_be_enabled()
        expect(page.locator('h1')).to_have_text('素材管理・育成計画')

        def json_input(value):
            return {'name':'plan.json','mimeType':'application/json','buffer':json.dumps(value).encode()}

        def exported_plan():
            with page.expect_download() as event:
                page.locator('#exportPlan').click()
            return json.loads(event.value.path().read_bytes())

        empty={'schemaVersion':1,'individuals':[],'stock':{},'qp':None}
        stock={str(100+i):i for i in range(21)}
        patch={'schemaVersion':1,'kind':'verified-item-stock','sourceSha256':'b'*64,
               'entries':[{'id':key,'count':value,'row':value,'column':0} for key,value in stock.items()]}
        page.locator('#ownedQp').fill('12345')
        page.locator('#stockPatchFile').set_input_files(json_input(patch))
        expect(page.locator('.review-list label')).to_have_count(21)
        expect(page.locator('.review-list label').last).to_contain_text('#120')
        assert page.locator('.review-list').evaluate('list => list.scrollHeight > list.clientHeight')
        page.locator('.review-list label').last.scroll_into_view_if_needed()
        expect(page.locator('.review-list label').last).to_be_in_viewport()
        page.locator('#selectChanges').uncheck()
        expect(page.locator('#applyChanges')).to_be_disabled()
        page.locator('#selectChanges').check()
        page.locator('#applyChanges').click()
        expected={**empty,'qp':12345,'stock':stock}
        assert exported_plan()==expected
        for bad in [json_input({'schemaVersion':1}),{**json_input({}),'buffer':b'{'}]:
            page.locator('#planFile').set_input_files(bad)
            assert exported_plan()==expected
        prompts=[]
        page.once('dialog',lambda d:(prompts.append(d.message),d.dismiss()))
        page.locator('#planFile').set_input_files(json_input(empty))
        assert exported_plan()==expected and len(prompts)==1
        page.once('dialog',lambda d:d.accept())
        page.locator('#planFile').set_input_files(json_input(empty))
        assert exported_plan()==empty
        page.once('dialog',lambda d:d.accept())
        page.locator('#undoImport').click()
        assert exported_plan()==expected
        page.reload()
        for only in [{'qp':0},{'stock':{'123':0}}]:
            page.locator('#planFile').set_input_files(json_input({**empty,**only}))
            assert exported_plan()=={**empty,**only}
            page.once('dialog',lambda d:d.dismiss())
            page.locator('#planFile').set_input_files(json_input(empty))
            assert exported_plan()=={**empty,**only}
            page.reload()
        print('PASS review all 21 entries, cancel, failed import, zero balances and undo')
        page.locator('#demoPlanner').click()
        expect(page.locator('#calculationStatus')).to_contain_text('5/5枠')
        with page.expect_download() as d: page.locator('#exportResult').click()
        result=json.loads(d.value.path().read_text())
        assert result['qp']['required']==22000
        coin=next(x for x in result['resources'] if x['id']=='90002')
        assert coin['required']==120 and coin['shortage']==20
        page.locator('input[data-item-id="90002"]').fill('130')
        expect(page.locator('#exportResult')).to_be_disabled()
        page.locator('#calculate').click()
        with page.expect_download() as d: page.locator('#exportResult').click()
        result=json.loads(d.value.path().read_text());assert next(x for x in result['resources'] if x['id']=='90002')['shortage']==0
        with page.expect_download() as d: page.locator('#saveCatalog').click()
        exported_master=d.value.path().read_bytes()
        page.locator('#saveLocal').click();expect(page.locator('#persistenceStatus')).to_have_text('保存しました')
        names_page=ctx.new_page()
        names_page.goto(origin+'/dist/skills.html')
        names_page.locator('#loadServantNames').click()
        expect(names_page.locator('#servantNameStatus')).to_contain_text('1種類の名前')
        names_page.close()
        page.reload();page.locator('#loadLocal').click();expect(page.locator('#persistenceStatus')).to_have_text('保存内容を復元しました')
        page.locator('#calculate').click();expect(page.locator('input[data-item-id="90002"]')).to_have_value('130')
        page.locator('#ownedQp').fill('456')
        page.once('dialog',lambda d:d.dismiss())
        page.locator('#loadLocal').click()
        page.locator('main:not([inert])').wait_for()
        expect(page.locator('#ownedQp')).to_have_value('456')
        page.once('dialog',lambda d:d.dismiss())
        page.locator('#demoPlanner').click()
        expect(page.locator('#ownedQp')).to_have_value('456')
        page.locator('#servantSelect').select_option('90001');page.locator('#addIndividual').click()
        expect(page.locator('#planStatus')).to_contain_text('2')
        # Round-trip plan with a duplicate kind kept as a distinct individual.
        with page.expect_download() as d: page.locator('#exportPlan').click()
        plan=json.loads(d.value.path().read_text());assert len(plan['individuals'])==2 and len({x['individualId'] for x in plan['individuals']})==2
        page.locator('#individualList select[data-field="normalTarget"]').last.select_option('9')
        page.locator('#calculate').click();expect(page.locator('#calculationStatus')).to_contain_text('未確定の枠あり')
        # Changes after recalculation/export must update the same owned individual.
        page.locator('#individualList select[data-field="normalCurrent"]').last.select_option('8')
        page.locator('#calculate').click();expect(page.locator('#calculationStatus')).to_contain_text('6/6枠')
        with page.expect_download() as d: page.locator('#exportPlan').click()
        updated=json.loads(d.value.path().read_text());assert updated['individuals'][1]['normal'][2]==8 and updated['individuals'][1]['normalTargets'][2]==9
        page.once('dialog',lambda d:d.accept())
        page.locator('#clearLocal').click();expect(page.locator('#persistenceStatus')).to_have_text('保存内容を削除しました')
        # A verified stock patch imports only on explicit confirmation.
        patch={'schemaVersion':1,'kind':'verified-item-stock','sourceSha256':'b'*64,'entries':[{'id':'90002','count':0,'row':0,'column':0}]}
        page.locator('#stockPatchFile').set_input_files({'name':'stock.json','mimeType':'application/json','buffer':json.dumps(patch).encode()})
        page.locator('#cancelChanges').click()
        expect(page.locator('#stockImportStatus')).to_have_text('反映を中止しました')
        page.locator('#stockPatchFile').set_input_files([])
        page.locator('#stockPatchFile').set_input_files({'name':'stock.json','mimeType':'application/json','buffer':json.dumps(patch).encode()})
        expect(page.locator('.review-list')).to_contain_text('所持数が半分以下になります')
        page.locator('#applyChanges').click()
        expect(page.locator('#stockImportStatus')).to_contain_text('1件')
        page.locator('#calculate').click()
        with page.expect_download() as d: page.locator('#exportResult').click()
        imported=json.loads(d.value.path().read_text());assert next(x for x in imported['resources'] if x['id']=='90002')['owned']==0
        page.goto(origin+'/dist/lab.html')
        print('PASS independent planner, materials/coins/QP, unknown stock, local persistence and duplicate individuals')

        # Exercise all replacements with an empty roster and no catalog in the editor.
        planner_url=origin+'/dist/planner.html'
        page.goto(planner_url)
        page.locator('#demoPlanner').click()
        page.locator('#ownedQp').fill('9876')
        page.locator('#saveLocal').click()
        expect(page.locator('#persistenceStatus')).to_have_text('保存しました')

        def saved_planner():
            return page.evaluate("""async () => {
                const {openPlannerDb, PLANNER_STORE, PLANNER_ENTRY} = await import('./planner-storage.js');
                const db = await openPlannerDb();
                try {
                    const request = db.transaction(PLANNER_STORE).objectStore(PLANNER_STORE).get(PLANNER_ENTRY);
                    return await new Promise((resolve, reject) => {
                        request.onsuccess = () => resolve(request.result);
                        request.onerror = () => reject(request.error);
                    });
                } finally {
                    db.close();
                }
            }""")

        saved=saved_planner()
        assert saved['plan']['qp']==9876 and len(saved['plan']['individuals'])==1
        replacements=[
            ('JSON',lambda:page.locator('#planFile').set_input_files(json_input(empty)),
             '編集中の育成計画',empty),
            ('復元',lambda:page.locator('#loadLocal').click(),
             '保存内容で置き換え',saved['plan']),
            ('架空データ',lambda:page.locator('#demoPlanner').click(),
             'サンプルで置き換え',{**saved['plan'],'qp':5000}),
        ]
        for label,replace,prompt,after in replacements:
            for case in [{'qp':12345},{'qp':0},{'stock':{'111':7,'222':0}}]:
                before={**empty,**case}
                qp_text=str(case['qp']) if 'qp' in case else ''
                for accept in [False,True]:
                    page.goto(planner_url)
                    expect(page.locator('#demoPlanner')).to_be_enabled()
                    expect(page.locator('#masterStatus')).to_have_text('マスタ未設定')
                    expect(page.locator('#individualList article')).to_have_count(0)
                    if 'qp' in case:
                        # Leave the typed value in the input field without saving or calculating.
                        page.locator('#ownedQp').fill(qp_text)
                    else:
                        entries=[{'id':key,'count':value,'row':i,'column':0}
                                 for i,(key,value) in enumerate(case['stock'].items())]
                        page.locator('#stockPatchFile').set_input_files(json_input({**patch,'entries':entries}))
                        page.locator('#applyChanges').click()
                        expect(page.locator('#stockImportStatus')).to_contain_text('2件を反映')
                    messages=[]

                    def decide_replacement(dialog):
                        messages.append(dialog.message)
                        if accept:
                            dialog.accept()
                        else:
                            dialog.dismiss()

                    page.once('dialog',decide_replacement)
                    try:
                        replace()
                        page.locator('main:not([inert])').wait_for()
                    finally:
                        page.remove_listener('dialog',decide_replacement)
                    assert len(messages)==1 and prompt in messages[0],(label,case,messages)
                    if accept:
                        assert exported_plan()==after,(label,case)
                        with page.expect_event('dialog') as undo_dialog:
                            # Handle the blocking dialog in the event callback.
                            page.once('dialog',lambda dialog:dialog.accept())
                            page.locator('#undoImport').click()
                        assert '戻しますか' in undo_dialog.value.message
                    expect(page.locator('#ownedQp')).to_have_value(qp_text)
                    expect(page.locator('#masterStatus')).to_have_text('マスタ未設定')
                    assert exported_plan()==before and saved_planner()==saved,(label,case,accept)

        # An old plan record can contain stock placeholders with no known quantities.
        page.goto(planner_url)
        page.locator('#planFile').set_input_files(json_input({**empty,'stock':{'111':None}}))
        expect(page.locator('#persistenceStatus')).to_have_text('育成計画を読み込みました')
        assert exported_plan()=={**empty,'stock':{'111':None}}
        page.locator('#planFile').set_input_files(json_input(empty))
        assert exported_plan()==empty
        page.once('dialog',lambda dialog:dialog.accept())
        page.locator('#clearLocal').click()
        expect(page.locator('#persistenceStatus')).to_have_text('保存内容を削除しました')
        assert saved_planner() is None
        page.locator('#ownedQp').fill('12345')
        page.locator('#loadLocal').click()
        expect(page.locator('#persistenceStatus')).to_have_text('保存データなし')
        assert exported_plan()=={**empty,'qp':12345}
        print('PASS all nine planner replacement cases, cancellation, undo, preserved IndexedDB and missing save')
        page.goto(origin+'/dist/lab.html')

        # Item count UI with artificial cards and generated glyphs.
        page.locator('#countLink').click()
        expect(page.locator('h1')).to_have_text('素材所持数認識')
        def count_image(strings):
            w,h=1536,707;rgb=bytearray([20,55,130]*(w*h))
            patterns={
              '0':['01110','11011','10001','10001','10001','11011','01110'],
              '1':['010','110','010','010','010','010','111'],
              '2':['01110','10001','00001','00010','00100','01000','11111'],
              '3':['11110','00001','00001','01110','00001','00001','11110'],
              '4':['00010','00110','01010','10010','11111','00010','00010'],
              '5':['11111','10000','10000','11110','00001','10001','01110'],
              '6':['01110','10000','10000','11110','10001','10001','01110'],
              '7':['11111','00001','00010','00100','01000','01000','01000'],
              '8':['01110','10001','10001','01110','10001','10001','01110'],
              '9':['01110','10001','10001','01111','00001','00001','01110'],
              ',':['11','11','01','10']}
            for col,s in enumerate(strings):
                x0=319+436*col;y0=124
                for y in range(y0+4,y0+126):rgb[(y*w+x0)*3:(y*w+x0+420)*3]=bytes([40,75,145])*420
                x=x0+139+15
                for ch in s:
                    pattern=patterns[ch];sy=2 if ch==',' else 3;y=y0+78+(20 if ch==',' else 3)
                    for j,line in enumerate(pattern):
                        for k,pixel in enumerate(line):
                            if pixel=='1':
                                for dy in range(sy):
                                    for dx in range(2):
                                        a=((y+j*sy+dy)*w+x+k*2+dx)*3
                                        rgb[a:a+3]=bytes([240,240,240])
                    x+=len(pattern[0])*2+3
            raw=b''.join(b'\0'+rgb[y*w*3:(y+1)*w*3] for y in range(h))
            def chunk(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
            return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw))+chunk(b'IEND',b'')
        page.locator('#countImage').set_input_files({'name':'artificial.png','mimeType':'image/png','buffer':count_image(['1,234,567,890','90,172'])})
        page.locator('#extractCounts').click();expect(page.locator('#countStatus')).to_contain_text('完全カード 2件')
        page.locator('.count-label').first.fill('1,234,567,890')
        page.locator('#trainCounts').click();expect(page.locator('#templateStatus')).to_contain_text('全11文字あり')
        with page.expect_download() as d: page.locator('#exportTemplates').click()
        templates=json.loads(d.value.path().read_text())
        page.reload();page.locator('#templateFile').set_input_files({'name':'templates.json','mimeType':'application/json','buffer':json.dumps(templates).encode()})
        expect(page.locator('#templateStatus')).to_contain_text('全11文字あり')
        page.locator('#countImage').set_input_files({'name':'artificial-test.png','mimeType':'image/png','buffer':count_image(['90,172','8,765'])})
        page.locator('#extractCounts').click();expect(page.locator('#countStatus')).to_contain_text('完全カード 2件')
        page.locator('#recognizeCounts').click();expect(page.locator('#countRows')).to_contain_text('認識候補: 90,172')
        first=page.locator('#countRows article').first
        expect(first.locator('.count-confirm')).not_to_be_checked()
        first.get_by_text('候補を個数欄に転記').click()
        first.locator('.count-item').fill('90002');first.locator('.count-confirm').check()
        with page.expect_download() as d: page.locator('#exportStock').click()
        stock=json.loads(d.value.path().read_text());assert len(stock['entries'])==1 and stock['entries'][0]['count']==90172
        first.locator('.count-label').fill('0');expect(first.locator('.count-confirm')).not_to_be_checked()
        first.locator('.count-label').fill('90,172')
        first.locator('.count-confirm').check()
        first.get_by_role('button',name='確認した素材IDでアイコン参照を登録').click()
        expect(page.locator('#itemRefStatus')).to_contain_text('1件')
        assets=[{'name':f'count-{i}.png','mimeType':'image/png','buffer':count_image(v)}
                for i,v in enumerate([['90,172','8,765'],['90,172','7,654']])]
        page.locator('#countImage').set_input_files(assets+[assets[0]])
        page.locator('#extractCounts').click()
        expect(page.locator('#countStatus')).to_contain_text('同一ファイルの除外 1件')
        page.locator('#suggestItems').click()
        for image in ['0','1']:
            page.locator('#countCapture').select_option(image)
            row=page.locator('#countRows article').first
            row.locator('.item-candidates').select_option('90002')
            expect(row.locator('.count-confirm')).not_to_be_checked()
            row.locator('.count-label').fill('90,172')
            row.locator('.count-confirm').check()
        with page.expect_download() as d: page.locator('#exportStockBatch').click()
        item_batch=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert len(item_batch['captures'])==2
        expect(page.locator('#stockStatus')).to_contain_text('素材 1種類')
        for action in ['train','reload','clear']:
            for image in ['0','1']:
                page.locator('#countCapture').select_option(image)
                page.locator('#recognizeCounts').click()
                expect(page.locator('#countRows')).to_contain_text('認識候補: 90,172')
            if action!='train':
                page.once('dialog',lambda d:d.accept())
            if action=='train':
                page.locator('#trainCounts').click()
                expect(page.locator('#countStatus')).to_contain_text('テンプレートを追加しました')
            elif action=='clear':
                page.locator('#clearTemplates').click()
                expect(page.locator('#templateStatus')).to_contain_text('0テンプレート')
            else:
                page.locator('#templateFile').set_input_files(json_input(templates))
            for image in ['0','1']:
                page.locator('#countCapture').select_option(image)
                expect(page.locator('#countRows')).not_to_contain_text('認識候補:')
                expect(page.locator('.count-label').first).to_have_value('90,172')
                expect(page.locator('.count-confirm').first).to_be_checked()
        page.goto(origin+'/dist/planner.html')
        page.locator('#demoPlanner').click()
        page.locator('#stockPatchFile').set_input_files({
            'name':'batch-stock.json','mimeType':'application/json','buffer':json.dumps(item_batch).encode()
        })
        page.locator('#applyChanges').click()
        expect(page.locator('#stockImportStatus')).to_contain_text('1件')
        print('PASS item icon references and equal stock from overlapping captures')
        page.goto(origin+'/dist/lab.html')
        print('PASS local count glyph training, template round trip, manual verification and stock export')
        # Normal skill recognition: train on artificial labels, then classify a different image.
        page.locator('#skillsLink').click()
        expect(page.locator('h1')).to_have_text('通常スキルの数字認識')
        page.locator('#skillMode').select_option('append')
        coins={'algorithm':'outlined-coin-v1','examples':[{'char':str(i),'pixels':[0]*168} for i in range(10)]}
        page.locator('#coinTemplateFile').set_input_files(json_input(coins))
        expect(page.locator('#coinStatus')).to_contain_text('10件 ／ 不足数字 なし ／ カンマ未登録')
        page.locator('#skillFormat').select_option('boxes')
        expect(page.locator('#coinStatus')).to_contain_text('0件 ／ 不足文字')
        page.reload()
        page.locator('#skillFormat').select_option('boxes')
        def skill_image(values):
            return bytes(page.evaluate("""values => {
                const canvas = document.createElement('canvas');
                canvas.width = 1536; canvas.height = 707;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#143782'; ctx.fillRect(0, 0, 1536, 707);
                const shapes = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg',
                                'acdefg', 'abc', 'abcdefg', 'abcdfg'];
                const rects = {
                    a: [1,0,8,2], b: [7,2,3,6], c: [7,10,3,6], d: [1,16,8,2],
                    e: [0,10,3,6], f: [0,2,3,6], g: [1,8,8,2]
                };
                for (let col = 0; col < 7; col++) {
                    const x = Math.floor(211 + col * 130.8);
                    ctx.fillStyle = '#2b476e'; ctx.fillRect(x, 189, 116, 124);
                    for (let slot = 0; slot < 3; slot++) {
                        const level = values[col]?.[slot];
                        if (level == null) continue;
                        const left = x + 29 + Math.round(slot * 82 / 3);
                        ctx.fillStyle = '#f5f5f5';
                        if (level === 0) {
                            ctx.fillRect(left + 8, 274, 8, 2);
                        } else {
                            const digits = String(level);
                            const start = left + (digits.length === 2 ? 3 : 8);
                            Array.from(digits).forEach((digit, i) => {
                                for (const key of shapes[Number(digit)]) {
                                    const [dx,dy,w,h] = rects[key];
                                    ctx.fillRect(start + i * 12 + dx, 264 + dy, w, h);
                                }
                            });
                        }
                    }
                }
                return Array.from(atob(canvas.toDataURL().split(',')[1]), c => c.charCodeAt(0));
            }""", values))
        train_levels=[[1,2,3],[4,5,6],[7,8,9],[10,0,None]]
        def open_skills(values):
            page.locator('#skillImage').set_input_files({
                'name':'synthetic-skills.png','mimeType':'image/png','buffer':skill_image(values)
            })
            page.locator('#extractSkills').click()
            expect(page.locator('#skillStatus')).to_contain_text('完全カード 7件')
        open_skills(train_levels)
        expect(page.locator('#suggestSkills')).to_be_disabled()
        for i, levels in enumerate(train_levels):
            card=page.locator('#skillCards article').nth(i)
            for j, level in enumerate(levels):
                if level is not None:
                    card.locator('.skill-value').nth(j).select_option(str(level))
                    card.locator('.skill-confirm').nth(j).check()
        page.locator('#trainSkills').click()
        expect(page.locator('#skillTemplateStatus')).to_contain_text('11件')
        with page.expect_download() as d: page.locator('#saveSkillTemplates').click()
        skill_pack=json.loads(d.value.path().read_text(encoding='utf-8'))
        page.reload()
        page.locator('#skillFormat').select_option('boxes')
        page.locator('#skillTemplateFile').set_input_files({
            'name':'skill-template.json','mimeType':'application/json','buffer':json.dumps(skill_pack).encode()
        })
        expect(page.locator('#skillTemplateStatus')).to_contain_text('Lv.1～10 あり')
        open_skills([[10,0,1],[10,None,1]])
        expect(page.locator('#exportSkills')).to_be_disabled()
        page.locator('#suggestSkills').click()
        first_card,second_card=[page.locator('#skillCards article').nth(i) for i in range(2)]
        expect(first_card.locator('.skill-candidate')).to_have_text(['候補 Lv.10','候補 未解放（−）','候補 Lv.1'])
        expect(second_card.locator('.skill-candidate')).to_have_text(['候補 Lv.10','候補 不明','候補 Lv.1'])
        first_card.get_by_role('button',name='候補を転記').nth(1).click()
        expect(first_card.locator('.skill-confirm').nth(1)).not_to_be_checked()
        expect(page.locator('#exportSkills')).to_be_disabled()
        first_card.locator('.skill-confirm').nth(1).check()
        second_card.get_by_role('button',name='候補を転記').first.click()
        second_card.locator('.skill-confirm').first.check()
        with page.expect_download() as d: page.locator('#exportSkills').click()
        skills=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert skills['entries']==[
            {'row':0,'column':0,'normal':[None,0,None]},
            {'row':0,'column':1,'normal':[10,None,None]}
        ], skills
        second_card.locator('.skill-value').first.select_option('9')
        expect(second_card.locator('.skill-confirm').first).not_to_be_checked()
        open_skills([[1,2,3]])
        expect(page.locator('#exportSkills')).to_be_disabled()
        page.goto(origin+'/dist/lab.html')
        print('PASS normal skill recognition, template round trip, locked versus unknown and manual review')
        page.locator('#skillsLink').click()
        page.locator('#skillMode').select_option('append')
        page.locator('#skillFormat').select_option('boxes')
        expect(page.locator('h1')).to_have_text('アペンドスキル・コイン認識')
        def append_image(levels, counts, variant):
            return bytes(page.evaluate("""([levels, counts, variant]) => {
                const canvas = document.createElement('canvas');
                canvas.width = 1536; canvas.height = 707;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#143782'; ctx.fillRect(0, 0, 1536, 707);
                ctx.fillStyle = '#12345' + variant; ctx.fillRect(0, 0, 5, 5);
                const glyphs = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];
                const rects = {
                    a: [1,0,8,2], b: [7,2,3,6], c: [7,10,3,6], d: [1,16,8,2],
                    e: [0,10,3,6], f: [0,2,3,6], g: [1,8,8,2]
                };
                function digit(ch, left, top, sx, sy, coin) {
                    const shape = ch === '1' && coin ? 'bcd' : glyphs[Number(ch)];
                    for (const key of shape) {
                        const [x,y,w,h] = rects[key];
                        ctx.fillRect(left + Math.round(x*sx), top + Math.round(y*sy),
                                     Math.max(1, Math.round(w*sx)), Math.max(1, Math.round(h*sy)));
                    }
                }
                for (let col = 0; col < 8; col++) {
                    const x = Math.floor(232 + col * 137.2);
                    ctx.fillStyle = '#2b476e'; ctx.fillRect(x, 189, 122, 130);
                    if (col === 3 && variant === 3) {
                        ctx.fillStyle = '#ffeedd'; ctx.fillRect(x + 17, 215, 91, 33);
                    }
                    ctx.fillStyle = '#f5f5f5';
                    for (let slot = 0; slot < 5; slot++) {
                        const value = levels[col]?.[slot];
                        if (value == null) continue;
                        const left = x + 14 + Math.round(slot * 103 / 5);
                        if (value === 0) ctx.fillRect(left + 6, 273, 8, 2);
                        else Array.from(String(value)).forEach((ch, i) =>
                            digit(ch, left + (value === 10 ? 2 : 6) + i*8, 265, .7, 1, false));
                    }
                    let left = x + 13;
                    for (const ch of counts[col] ?? '') {
                        if (ch === ',') {
                            ctx.fillRect(left + 1, 296, 3, 4);
                            ctx.fillRect(left, 299, 3, 2);
                            left += 5;
                        } else {
                            digit(ch, left, 285, .7, .85, true);
                            left += 9;
                        }
                    }
                }
                return Array.from(atob(canvas.toDataURL().split(',')[1]), c => c.charCodeAt(0));
            }""", [levels,counts,variant]))
        def append_file(name, levels, counts, variant):
            return {'name':name,'mimeType':'image/png','buffer':append_image(levels,counts,variant)}
        all_levels=[[1,2,3,4,5],[6,7,8,9,10],[0]]
        sample=append_file('append-training.png',all_levels,['1,234,567,890'],1)
        page.locator('#skillImage').set_input_files(sample)
        page.locator('#extractSkills').click()
        expect(page.locator('#skillStatus')).to_contain_text('完全カード 8件')
        for i, levels in enumerate(all_levels):
            card=page.locator('#skillCards article').nth(i)
            for j, level in enumerate(levels):
                card.locator('.skill-value').nth(j).select_option(str(level))
                card.locator('.skill-confirm').nth(j).check()
        page.locator('#trainSkills').click()
        expect(page.locator('#skillTemplateStatus')).to_contain_text('11件')
        card=page.locator('#skillCards article').first
        card.locator('.skill-coins').fill('1,234,567,890')
        card.locator('.skill-coins-confirm').check()
        page.locator('#trainCoins').click()
        expect(page.locator('#coinStatus')).to_contain_text('不足文字 なし')
        card.locator('.skill-kind').fill('90001')
        card.locator('.skill-kind-confirm').check()
        card.get_by_role('button',name='この図鑑番号で顔画像の参照を登録').click()
        expect(page.locator('#servantRefStatus')).to_contain_text('1件')
        with page.expect_download() as d: page.locator('#saveServantRefs').click()
        face_pack=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert face_pack['schemaVersion']==2 and face_pack['centered'][0]['id']=='90001' and not face_pack['legacy']

        common_levels=[10,0,2,3,1]
        left=append_file('left.png',[[]]*7+[common_levels],['']*7+['90,172'],2)
        right=append_file('right.png',[common_levels],['90,172'],3)
        page.locator('#skillImage').set_input_files([left,right,right])
        page.locator('#extractSkills').click()
        expect(page.locator('#skillStatus')).to_contain_text('同一ファイルの除外 1件')
        page.locator('#suggestSkills').click()
        page.locator('#suggestCoins').click()
        last_card=page.locator('#skillCards article').nth(7)
        expect(last_card.locator('.coin-candidate')).to_have_text('コイン候補 90,172')
        slider=last_card.locator('input[type=range]')
        for trim, expected_coin in [(30,'不明'),(0,'90,172')]:
            slider.evaluate("(el,t)=>{el.value=t;el.dispatchEvent(new Event('input'))}",trim)
            page.locator('#suggestCoins').click()
            expect(last_card.locator('.coin-candidate')).to_have_text('コイン候補 '+expected_coin)
        page.locator('#suggestServants').click()
        page.locator('#servantNamesFile').set_input_files({
            'name':'exported-master.json','mimeType':'application/json','buffer':exported_master
        })
        expect(page.locator('#servantNameStatus')).to_contain_text('1種類の名前')
        page.locator('#skillCapture').select_option('1')
        expect(page.locator('#skillCards article').nth(3).locator('.skill-kind-no-match')).to_be_visible()
        for image, position in [('0',7),('1',0)]:
            page.locator('#skillCapture').select_option(image)
            card=page.locator('#skillCards article').nth(position)
            expect(card.locator('.skill-candidate')).to_have_text(['候補 Lv.10','候補 未解放（−）','候補 Lv.2','候補 Lv.3','候補 Lv.1'])
            expect(card.locator('.coin-candidate')).to_have_text('コイン候補 90,172')
            expect(card.locator('.skill-kind-candidates option[value="90001"]')).to_have_text('No.90001 架空サーヴァント')
            card.locator('.skill-kind-candidates').select_option('90001')
            expect(card.locator('.skill-kind-name')).to_have_text('No.90001 架空サーヴァント')
            expect(card.locator('.skill-kind-confirm')).not_to_be_checked()
            card.locator('.skill-kind-confirm').check()
            for j, level in enumerate(common_levels):
                card.locator('.skill-value').nth(j).select_option(str(level))
                card.locator('.skill-confirm').nth(j).check()
            card.get_by_role('button',name='コイン候補を転記').click()
            expect(card.locator('.skill-coins-confirm')).not_to_be_checked()
            card.locator('.skill-coins-confirm').check()
        page.locator('#suggestOverlaps').click()
        page.locator('.skill-overlap').select_option('1')
        with page.expect_download() as d: page.locator('#exportSkillBatch').click()
        append_batch=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert len(append_batch['entries'])==1 and len(append_batch['entries'][0]['observations'])==2
        assert append_batch['entries'][0]['coins']==90172

        page.goto(origin+'/dist/planner.html')
        page.locator('#demoPlanner').click()
        page.locator('#servantSelect').select_option('90001')
        page.locator('#addIndividual').click()
        page.locator('#skillBatchFile').set_input_files({
            'name':'append-review.json','mimeType':'application/json','buffer':json.dumps(append_batch).encode()
        })
        assignment=page.locator('#skillAssignments select').first
        expect(assignment).to_have_value('')
        second_id=assignment.locator('option').last.get_attribute('value')
        assignment.select_option(second_id)
        page.locator('#applySkills').click()
        page.locator('#cancelChanges').click()
        expect(page.locator('#skillImportStatus')).to_have_text('反映を中止しました')
        page.locator('#applySkills').click()
        expect(page.locator('.review-list label')).to_have_count(6)
        expect(page.locator('.review-list')).to_contain_text('コイン（共有）')
        page.locator('.review-list input').nth(2).uncheck()
        page.locator('#applyChanges').click()
        expect(page.locator('#skillImportStatus')).to_contain_text('反映しました')
        expect(page.locator('#individualList article').first.locator('select[data-field="appendCurrent"]').first).to_have_value('0')
        expect(page.locator('#individualList article').last.locator('select[data-field="appendCurrent"]').first).to_have_value('10')
        with page.expect_download() as d: page.locator('#exportPlan').click()
        after_batch=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert after_batch['stock']['90002']==90172
        assert after_batch['individuals'][0]['appendTargets']==[2,None,10,None,None]
        assert after_batch['individuals'][1]['append']==[10,0,None,3,1]
        page.once('dialog',lambda d:d.accept())
        page.locator('#undoImport').click()
        expect(assignment).to_have_value(second_id)
        assert exported_plan()['individuals'][1]['append']==[None]*5
        print('PASS append level and coin candidates, portrait references, duplicate capture review and per-copy planner import')
        page.goto(origin+'/dist/skills.html')
        page.locator('#skillMode').select_option('append')
        page.locator('#skillFormat').select_option('boxes')
        page.locator('#skillMode').select_option('exchange')
        expect(page.locator('#skillNumbers')).to_be_visible()
        expect(page.locator('#skillFormatRow')).to_be_hidden()
        expect(page.locator('#skillTemplateStatus')).to_contain_text('登録済み')
        expect(page.locator('#coinTools')).to_be_hidden()
        page.locator('#skillImage').set_input_files(sample)
        page.locator('#extractSkills').click()
        expect(page.locator('#skillCards article')).to_have_count(8)
        expect(page.locator('.skill-value')).to_have_count(40)
        expect(page.locator('.skill-coins')).to_have_count(0)
        page.get_by_text('図鑑の顔アイコンを参照に追加',exact=True).click()
        page.locator('#atlasPortraitId').fill('90001')
        page.locator('#atlasPortraitFile').set_input_files({'name':'not-an-icon.png','mimeType':'image/png','buffer':png()})
        page.locator('#addAtlasPortrait').click()
        expect(page.locator('#servantRefStatus')).to_contain_text('正方形の顔アイコン')
        page.locator('#atlasPortraitFile').set_input_files({'name':'local-icon.png','mimeType':'image/png','buffer':png(size=64)})
        page.locator('#addAtlasPortrait').click()
        expect(page.locator('#servantRefStatus')).to_contain_text('1件の顔参照')
        with page.expect_download() as d: page.locator('#saveServantRefs').click()
        assert json.loads(d.value.path().read_text())['centered'][0]['id']=='90001'
        page.locator('#suggestServants').click()
        assert not any(value for value in page.locator('.skill-kind-confirm').evaluate_all('els=>els.map(e=>e.checked)'))
        expect(page.locator('#exportSkillBatch')).to_be_disabled()
        card=page.locator('#skillCards article').first
        card.locator('.skill-kind').fill('90001')
        card.locator('.skill-kind-confirm').check()
        card.locator('.skill-value').nth(0).select_option('0')
        card.locator('.skill-confirm').nth(0).check()
        card.locator('.skill-value').nth(1).select_option('10')
        expect(card.locator('.skill-confirm').nth(1)).not_to_be_checked()
        with page.expect_download() as d: page.locator('#exportSkillBatch').click()
        exchange_file=d.value.path().read_bytes()
        exchange_batch=json.loads(exchange_file)
        assert exchange_batch['mode']=='append' and len(exchange_batch['entries'])==1
        assert exchange_batch['entries'][0]['levels']==[0,None,None,None,None] and exchange_batch['entries'][0]['coins'] is None
        page.locator('#skillMode').select_option('append')
        expect(page.locator('#skillFormat')).to_have_value('boxes')
        expect(page.locator('#skillTemplateStatus')).to_contain_text('不足レベル')
        page.goto(origin+'/dist/planner.html')
        page.locator('#demoPlanner').click()
        page.locator('#servantSelect').select_option('90001')
        page.locator('#addIndividual').click()
        second=page.locator('#individualList article').last.locator('select[data-field="appendCurrent"]')
        expect(second.nth(0)).to_have_value('')
        page.locator('#skillBatchFile').set_input_files({'name':'exchange-review.json','mimeType':'application/json','buffer':exchange_file})
        assignment=page.locator('#skillAssignments select').first
        expect(assignment).to_have_value('')
        assignment.select_option(assignment.locator('option').last.get_attribute('value'))
        page.locator('#applySkills').click()
        page.locator('#applyChanges').click()
        expect(page.locator('#skillImportStatus')).to_contain_text('反映しました')
        expect(second.nth(0)).to_have_value('0')
        expect(second.nth(1)).to_have_value('')
        print('PASS exchange portrait and slot review, local catalog icon import, and confirmed-only planner import')
        # Old, indented 4,096-entry exports exceed the former 12 MiB reader.
        refs=[{'id':'99','variant':'a'*64+':'+str(i),'label':'99','sourceSha256':'a'*64,
               'feature':{'hash':'0'*64,'rgb':[255]*192}} for i in range(4096)]
        for kind,screen,field,status,save in [
            ('item','count','itemRefsFile','itemRefStatus','saveItemRefs'),
            ('servant','skills','servantRefsFile','servantRefStatus','saveServantRefs'),
        ]:
            page.goto(origin+'/dist/'+screen+'.html')
            indent=json.dumps({'schemaVersion':1,'kind':kind,'references':refs},indent=2).encode()
            assert len(indent)>12*1024*1024
            page.locator('#'+field).set_input_files({**json_input({}),'buffer':indent})
            expect(page.locator('#'+status)).to_contain_text('4096件')
            with page.expect_download() as d:
                page.locator('#'+save).click()
            packed=d.value.path().read_bytes()
            assert len(packed)<12*1024*1024
            assert json.loads(packed)['legacy' if kind=='servant' else 'references']==refs
            page.reload()
            page.locator('#'+field).set_input_files({**json_input({}),'buffer':packed})
            expect(page.locator('#'+status)).to_contain_text('4096件')
        print('PASS full face/item libraries round-trip in old and new JSON')
        page.goto(origin+'/dist/lab.html')
        assert all(u.startswith(origin+'/') or u.startswith('blob:') for u in requests),requests
        print('PASS browser JSON preview, download, warning block; zero external requests during private processing')
        page.locator('#probe').click();expect(page.locator('#proberesult')).to_contain_text('取得条件');assert not any('atlasacademy.io' in u for u in requests)
        page.locator('#permission').check();page.locator('#probe').click();expect(page.locator('#proberesult')).to_contain_text('JSON解析成功')
        page.locator('#probeurl').fill('https://static.atlasacademy.io/test.png');page.locator('#probe').click();expect(page.locator('#proberesult')).to_contain_text('Canvasピクセル読み取り成功')
        page.locator('#probeurl').fill('https://static.atlasacademy.io/blocked.png');page.locator('#probe').click();expect(page.locator('#proberesult')).to_contain_text('取得失敗')
        assert not errors,errors
        print('PASS explicit external probe opt-in, mocked JSON/image success, mocked connection failure')
        # Public app: local screenshots through review, calculation, and portable storage.
        workflow=b.new_context(accept_downloads=True,viewport={'width':1200,'height':900})
        api='https://api.atlasacademy.io'
        asset_host='https://static.atlasacademy.io'
        atlas_faces={}
        atlas_catalog=None
        atlas_directory_blocked=False
        material={'id':701,'name':'架空の素材','type':'skillLvUp','uses':['skill'],'background':'bronze'}
        silver={'id':7030,'name':'架空の銀素材','type':'skillLvUp','uses':['skill'],'background':'silver'}
        gold={'id':7020,'name':'架空の金素材','type':'skillLvUp','uses':['skill'],'background':'gold'}
        piece={'id':7001,'name':'セイバーピース','type':'tdLvUp','uses':['ascension'],'background':'silver'}
        monument={'id':7101,'name':'セイバーモニュメント','type':'tdLvUp','uses':['ascension'],'background':'gold'}
        unrelated={'id':7999,'name':'聖杯','type':'tdLvUp','uses':[],'background':'gold'}
        coin={'id':801,'name':'架空のコイン','type':'svtCoin'}
        normal={str(level):{'qp':100,'items':[{'item':material,'amount':1}]} for level in range(1,10)}
        normal['9']['items'].extend({'item':entry,'amount':1} for entry in [gold,silver,piece,monument,unrelated])
        append={str(level):{'qp':200,'items':[]} for level in range(1,10)}
        early_servants=[{'id':i,'collectionNo':i,'name':f'テスト{i}','type':'normal'} for i in range(1,141)]
        early_servants[65].update(name='アン・ボニー＆メアリー・リード',className='rider')
        early_servants[130].update(name='アン・ボニー＆メアリー・リード',className='archer')
        early_servants[136].update(name='テスト・アルトリア137',className='archer')
        routes={
            '/export/JP/basic_servant.json':early_servants+[{'id':100100,'collectionNo':268,'name':'検証サーヴァント','className':'saber','type':'normal'}],
            '/export/JP/nice_item.json':[material,coin,silver,gold,piece,monument,unrelated],
            '/nice/JP/servant/268':{'id':501,'collectionNo':268,'name':'検証サーヴァント',
                                   'skillMaterials':normal,'appendSkillMaterials':append,
                                   'appendPassive':[{'num':slot,'unlockMaterials':[{'item':coin,'amount':120}]} for slot in range(100,105)],
                                   'coin':{'item':coin}},
            '/nice/JP/servant/137':{'id':137,'collectionNo':137,'name':'テスト・アルトリア137',
                                   'skillMaterials':normal,'appendSkillMaterials':append,'appendPassive':[]},
            '/nice/JP/servant/139':{'id':139,'collectionNo':139,'name':'テスト139',
                                   'skillMaterials':normal,'appendSkillMaterials':append,'appendPassive':[]},
        }
        for code,name,klass in [
            (284,'アルトリア・キャスター','caster'),(386,'アルトリア・キャスター','berserker'),
            (314,'光のコヤンスカヤ','assassin'),(334,'闇のコヤンスカヤ','foreigner'),
            (216,'ジャンヌ・ダルク','archer'),(219,'ジャンヌ・ダルク〔オルタ〕','berserker'),
            (247,'アルジュナ〔オルタ〕','berserker'),(357,'スカサハ＝スカディ','ruler'),
            (261,'宮本武蔵','berserker'),
            (501,'同名候補','saber'),(502,'同名候補','saber'),
        ]:
            routes['/export/JP/basic_servant.json'].append(
                {'id':code,'collectionNo':code,'name':name,'className':klass,'type':'normal'})
            routes[f'/nice/JP/servant/{code}']={
                'id':code,'collectionNo':code,'name':name,'skillMaterials':normal,
                'appendSkillMaterials':append,'appendPassive':[],
            }

        def check_servant_search(name, choices):
            for query in ('水す','水ｽｶ','水スカ'):
                name.fill(query)
                expect(choices.locator('option')).to_have_text(['裁 スカサハ＝スカディ'])
            name.fill('ジュナオ')
            expect(choices.locator('option')).to_have_text(['狂 アルジュナ〔オルタ〕'])
            name.fill('アンメア')
            expect(choices.locator('option')).to_have_text(['騎 アン・ボニー＆メアリー・リード','弓 アン・ボニー＆メアリー・リード'])
            name.fill('水着じゃんぬ')
            expect(choices.locator('option')).to_have_text(['弓 ジャンヌ・ダルク','狂 ジャンヌ・ダルク〔オルタ〕'])
            name.fill('水着武')
            expect(choices.locator('option')).to_have_text(['狂 宮本武蔵'])
            for query in ('光のコヤンスカヤ','光コヤン'):
                name.fill(query)
                expect(choices.locator('option')).to_have_text(['殺 光のコヤンスカヤ'])
            name.fill('同名候補')
            expect(choices.locator('option')).to_have_text(['剣 同名候補（No.501）','剣 同名候補（No.502）'])
            choices.select_option('502')
            expect(name).to_have_value('同名候補')
            name.fill('テスト140')
            expect(choices.locator('option')).to_have_text(['クラス不明 テスト140'])
            for query in ('あるとりあ・きゃすたー','アルトリア・キャスター','ｱﾙﾄﾘｱ・ｷｬｽﾀｰ'):
                name.fill(query)
                expect(choices.locator('option')).to_have_text(['術 アルトリア・キャスター','狂 アルトリア・キャスター'])
            name.fill('きゃすと')
            expect(choices.locator('option')).to_have_text(['術 アルトリア・キャスター'])
            name.fill('ｺﾔﾝ')
            expect(choices.locator('option')).to_have_text(['殺 光のコヤンスカヤ','降 闇のコヤンスカヤ'])
            choices.select_option('334')
            expect(name).to_have_value('闇のコヤンスカヤ')
            name.fill('Ｎｏ．２６８')
            expect(choices.locator('option')).to_have_text(['剣 検証サーヴァント'])
        api_calls=[]
        unexpected_external=[]
        def app_route(route):
            url=route.request.url
            if url==origin+'/dist/atlas-face-catalog.json':
                if atlas_catalog is None:
                    route.fulfill(status=404)
                else:
                    route.fulfill(json=atlas_catalog)
            elif url.startswith(origin+'/'):
                route.continue_()
            elif url.startswith(api) and url[len(api):] in routes:
                api_calls.append((route.request.method,url[len(api):],route.request.post_data))
                if atlas_directory_blocked and url.endswith('/basic_servant.json'):
                    route.fulfill(status=503,headers={'access-control-allow-origin':'*'})
                else:
                    route.fulfill(json=routes[url[len(api):]],headers={'access-control-allow-origin':'*'})
            elif url in atlas_faces:
                api_calls.append((route.request.method,url,route.request.post_data))
                asset=atlas_faces[url]
                route.fulfill(status=200 if asset else 404,body=asset or b'',content_type='image/png',
                              headers={'access-control-allow-origin':'*'})
            elif url.startswith(asset_host+'/JP/ClassIcons/'):
                route.fulfill(status=404,headers={'access-control-allow-origin':'*'})
            else:
                unexpected_external.append(url)
                route.abort()
        workflow.route('**/*',app_route)
        app=workflow.new_page()
        errors=[]
        app.on('pageerror',lambda e:errors.append(str(e)))
        app.goto(origin+'/dist/index.html')
        expect(app.locator('#pick')).to_be_enabled()
        expect(app.locator('#openReview')).to_be_hidden()
        assert app.evaluate("Boolean(document.querySelector('#openReview').compareDocumentPosition(document.querySelector('#captures')) & Node.DOCUMENT_POSITION_FOLLOWING)")
        synthetic={'name':'cards.png','mimeType':'image/png','buffer':layout_png(patterned=True)}
        plain={'name':'unknown-layout.png','mimeType':'image/png','buffer':png()}
        app.locator('#screenshots').set_input_files([synthetic,plain])
        expect(app.locator('#intakeStatus')).to_contain_text('2枚を追加',timeout=15000)
        expect(app.locator('#openReview')).to_be_enabled()
        expect(app.locator('#intakeSummary')).to_have_text('読み取り完了 1枚 ／ 要確認 1枚')
        expect(app.locator('#captures select')).to_have_count(2)
        capture_type=app.get_by_label('cards.pngの画面種別')
        expect(capture_type).to_have_value('normal')
        expect(capture_type.locator('option')).to_have_text(
            ['通常スキル','アペンドスキル','素材所持数','自動判定で読み直す'])
        expect(app.get_by_label('unknown-layout.pngの画面種別')).to_have_value('')
        assert api_calls==[]
        app.locator('#openReview').click()
        expect(app.locator('#reviewTable th.desktop-only')).to_have_count(3)
        expect(app.locator('#reviewTable').get_by_alt_text('サーヴァントの切り出し').first).to_be_visible()
        expect(app.locator('#reviewTable').get_by_alt_text('スキルレベルの切り出し').first).to_be_visible()
        thumbs=app.locator('#reviewTable .reading-thumbnails').first
        portrait=thumbs.locator('.portrait').bounding_box()
        levels=thumbs.locator('.levels').bounding_box()
        assert portrait['width'] >= 60 and portrait['height'] > levels['height']
        assert abs(levels['height'] - 21.6) < 0.1
        app.set_viewport_size({'width':320,'height':740})
        expect(app.locator('#reviewTable td.compact-cell').first).to_be_visible()
        expect(app.locator('#reviewTable th.desktop-only').first).to_be_hidden()
        tab_positions=[tab.bounding_box()['y'] for tab in app.locator('#reviewTabs button').all()]
        assert tab_positions[0] == tab_positions[1] < tab_positions[2] == tab_positions[3]
        assert app.locator('#quickCalculate').bounding_box()['y'] < app.locator('#reviewTable').bounding_box()['y']
        calc_button=app.locator('#quickCalculate').bounding_box()
        goal_link=app.get_by_role('link',name='育成目標を設定').bounding_box()
        assert calc_button['y']==goal_link['y'] and calc_button['x']+calc_button['width'] <= goal_link['x']
        expect(app.locator('#reviewCounts')).to_contain_text('要確認')
        assert app.evaluate('document.documentElement.scrollWidth===innerWidth')
        app.set_viewport_size({'width':1200,'height':900})
        pack=app.evaluate("""async encoded => {
            const {inspectScreenshot,emptyLearning} = await import('./workflow-images.js');
            const bytes=Uint8Array.from(atob(encoded), b=>b.charCodeAt(0));
            const capture=await inspectScreenshot(new File([bytes],'fixture.png'), '1'.repeat(64), emptyLearning());
            return {schemaVersion:1,kind:'servant',references:[{id:'268',variant:'synthetic-legacy',label:'268',
                sourceSha256:'1'.repeat(64), feature:capture.rows[0].portrait.legacy}]};
        }""",base64.b64encode(synthetic['buffer']).decode())
        app.locator('#settings').click()
        expect(app.locator('#preferences').get_by_role('link',name='X（Twitter）で連絡する @syosinsya_3')).to_have_attribute(
            'href','https://x.com/syosinsya_3')
        app.get_by_text('サーヴァント識別データ',exact=True).click()
        app.locator('#servantRefsIn').set_input_files({'name':'references.json','mimeType':'application/json','buffer':json.dumps(pack).encode()})
        expect(app.locator('#servantRefsStatus')).to_contain_text('1件追加')
        app.locator('#closeSettings').click()
        expect(app.locator('#reviewTable tbody button').first).to_have_text('剣 検証サーヴァント（候補）')
        expect(app.get_by_role('button',name='「剣 検証サーヴァント」で名前を確定').first).to_be_visible()
        app.locator('#quickCalculate').click()
        expect(app.locator('#rowEditor')).to_be_visible()
        expect(app.locator('#rowEditor').get_by_alt_text('スキルレベルの切り出し')).to_be_visible()
        expect(app.locator('#editStatus')).to_contain_text('確認後に計算が始まります')
        servant=app.get_by_label('サーヴァント',exact=True)
        choices=app.get_by_label('サーヴァントの候補')
        expect(choices.locator('option')).to_have_count(len(routes['/export/JP/basic_servant.json']))
        expect(servant).to_have_value('検証サーヴァント')
        expect(choices).to_have_value('268')
        check_servant_search(servant, choices)
        servant.fill('すとりあ')
        expect(choices).to_be_disabled()
        servant.fill('Ｎｏ．２６８')
        choices.select_option('268')
        expect(app.get_by_label('通常スキル 3',exact=True).locator('option')).to_have_count(11)
        app.get_by_label('通常スキル 1',exact=True).select_option('7')
        app.get_by_label('通常スキル 2',exact=True).select_option('5')
        app.get_by_label('通常スキル 3',exact=True).select_option('1')
        with app.expect_request(f'{api}/nice/JP/servant/268'):
            app.get_by_role('button',name='この内容で確定').click()
        expect(app.locator('#resultData')).to_contain_text('計算対象 通常スキルのみ')
        expect(app.locator('#resultData .table-panel tbody tr td:first-child')).to_have_text(
            ['架空の素材','セイバーピース','架空の銀素材','架空の金素材','セイバーモニュメント'])
        expect(app.locator('#modeBreakdown')).not_to_have_attribute('open','')
        app.locator('#modeBreakdown summary').click()
        expect(app.locator('#modeBreakdown th').last).to_have_text('アペンド')
        app.locator('#servantBreakdown summary').click()
        expect(app.locator('#servantBreakdown h3')).to_have_text('剣 検証サーヴァント')
        expect(app.locator('#servantBreakdown dl')).to_contain_text('架空の素材')
        assert '聖杯' not in app.locator('#resultData').text_content()
        app.locator('a[data-view="review"]').click()
        expect(app.locator('#reviewTable')).to_contain_text('剣 検証サーヴァント')
        with app.expect_file_chooser() as extra:
            app.locator('#moreScreenshots').click()
        extra.value.set_files([synthetic,{'name':'extra.png','mimeType':'image/png','buffer':png(variant=1)}])
        expect(app.locator('#reviewStatus')).to_contain_text('同じ画像1枚を除外')
        expect(app.locator('#reviewTable')).to_contain_text('確認済み')
        app.locator('#reviewOnlyPending').check()
        expect(app.locator('#reviewTable .flag:not(.review)')).to_have_count(0)
        assert app.evaluate("""() => {
            const count = Number(document.getElementById('reviewCounts').textContent.match(/要確認 ([0-9]+)件/)[1]);
            return document.querySelectorAll('#reviewTable tbody tr').length === count;
        }""")
        app.locator('#reviewOnlyPending').uncheck()
        expect(app.locator('#reviewTable')).to_contain_text('確認済み')
        app.locator('#quickCalculate').click()
        expect(app.locator('#resultData')).to_contain_text('不足素材 0種類')
        expect(app.locator('#resultData')).to_contain_text('必要QP 1,700')
        expect(app.locator('#resultData')).to_contain_text('計算対象 通常スキルのみ')
        assert len([call for call in api_calls if call[1]=='/nice/JP/servant/268'])==1
        app.locator('a[data-view="review"]').click()
        app.locator('#reviewScope').select_option('both')
        app.locator('#quickCalculate').click()
        expect(app.locator('#resultData')).to_contain_text('必要QP 1,700')
        expect(app.locator('#calculationStatus')).to_contain_text('未読・未入力の5枠は要確認')
        app.locator('#estimateUnread').click()
        expect(app.locator('#resultData')).to_contain_text('必要QP 10,700')
        expect(app.locator('#resultData')).to_contain_text('計算対象 通常スキルとアペンドスキル')
        expect(app.locator('#resultData')).not_to_contain_text('コイン')
        expect(app.locator('#resultData')).to_contain_text('所持数未入力 5種類')
        app.set_viewport_size({'width':375,'height':812})
        assert app.evaluate('document.documentElement.scrollWidth===innerWidth')
        app.locator('#servantBreakdown summary').click()
        count=app.get_by_label('架空の素材の所持数')
        expect(count).to_have_value('')
        count.fill('0')
        count.press('Tab')
        expect(app.locator('#resultData')).to_contain_text('不足素材 1種類')
        expect(app.locator('#resultData')).to_contain_text('所持数未入力 4種類')
        expect(app.locator('#servantBreakdown')).to_have_attribute('open','')
        expect(app.locator('#resultData .shortage')).to_have_text('17')
        expect(app.locator('#resultData .table-panel input').last).to_have_attribute('aria-label','架空の素材の所持数')
        gold_count=app.get_by_label('架空の金素材の所持数')
        gold_count.fill('0')
        gold_count.press('Tab')
        app.get_by_label('並び順').select_option('shortage')
        app.get_by_label('不足素材だけ表示').check()
        displayed=app.locator('.stock-panel tbody tr:visible td:first-child')
        expect(displayed).to_have_text(['架空の素材','架空の金素材'])
        expect(app.locator('#resultData')).to_contain_text('所持数未入力 3種類')
        count.fill('99')
        count.press('Tab')
        expect(displayed).to_have_text(['架空の金素材'])
        gold_count.fill('99')
        gold_count.press('Tab')
        expect(displayed).to_have_count(0)
        expect(app.locator('.stock-panel .empty')).to_be_visible()
        app.get_by_label('不足素材だけ表示').uncheck()
        app.get_by_label('並び順').select_option('material')
        gold_count.fill('')
        gold_count.press('Tab')
        count.fill('0')
        count.press('Tab')
        expect(app.locator('#resultData')).to_contain_text('所持数未入力 4種類')

        unavailable_context=b.new_context()
        unavailable_context.route('**/*',app_route)
        unavailable=unavailable_context.new_page()
        unavailable.route(api+'/nice/JP/servant/140',lambda route: route.fulfill(
            status=503,headers={'access-control-allow-origin':'*'}))
        unavailable.goto(origin+'/dist/index.html#goals')
        expect(unavailable.locator('#goalServant')).to_be_disabled()
        unavailable.locator('#addServant').click()
        unavailable.get_by_role('searchbox',name='サーヴァント').fill('140')
        unavailable.get_by_role('button',name='この内容で確定').click()
        unavailable.locator('#calculate').click()
        expect(unavailable.locator('#calculationStatus')).to_contain_text('計算結果を表示できません')
        expect(unavailable.locator('#resultData .metric')).to_have_count(0)
        expect(unavailable.locator('#retryCalculation')).to_have_text('再試行')
        unavailable.locator('a[data-view="goals"]').click()
        unavailable.locator('#addServant').click()
        unavailable.get_by_role('searchbox',name='サーヴァント').fill('268')
        unavailable.get_by_role('button',name='この内容で確定').click()
        for slot in (1,2,3):
            unavailable.get_by_label(f'通常スキル {slot} 現在',exact=True).select_option('1')
        unavailable.locator('#calculate').click()
        expect(unavailable.locator('#calculationStatus')).to_contain_text('3 / 6 枠')
        unavailable.locator('#servantBreakdown summary').click()
        expect(unavailable.locator('.servant-result').filter(has_text='テスト140')).to_have_text('テスト140 · 3枠未計算')
        unavailable_context.close()

        app.locator('a[data-view="import"]').click()
        app.once('dialog',lambda d:d.dismiss())
        capture_type.select_option('auto')
        expect(capture_type).to_be_enabled()
        expect(capture_type).to_have_value('normal')
        app.locator('#openReview').click()
        expect(app.locator('#reviewTable .table-row-button').filter(has_text='剣 検証サーヴァント')).to_be_visible()
        app.locator('a[data-view="import"]').click()
        app.locator('#captures article').filter(has_text='unknown-layout.png').locator('select').select_option('items')
        app.get_by_role('button',name='画像を見て手入力').click()
        material_search=app.get_by_label('素材',exact=True)
        material_choices=app.get_by_label('素材の候補')
        expect(material_choices.locator('option')).to_have_text(['架空の素材','セイバーピース','架空の銀素材','架空の金素材','セイバーモニュメント'])
        material_search.fill('701')
        app.get_by_label('所持数',exact=True).fill('0')
        app.get_by_role('button',name='この内容で確定').click()
        expect(app.locator('#editStatus')).to_contain_text('素材名を検索')
        material_search.fill('架空')
        material_choices.select_option('701')
        expect(material_search).to_have_value('架空の素材')
        app.get_by_role('button',name='この内容で確定').click()
        app.locator('a[data-view="review"]').click()
        app.locator('#reviewTabs button[data-kind="items"]').click()
        expect(app.locator('#reviewTable')).to_contain_text('架空の素材')
        expect(app.locator('#reviewTable')).not_to_contain_text('701')
        expect(app.locator('#review')).to_contain_text('未開放のアペンドは開放後のLv.1から計算します。')
        app.locator('a[data-view="goals"]').click()
        app.locator('#addServant').click()
        expect(app.get_by_label('サーヴァントの候補').locator('option')).to_have_count(len(routes['/export/JP/basic_servant.json']))
        app.locator('#closeEditor').click()
        expect(app.get_by_label('通常スキル 1 現在')).to_have_value('7')
        unread_append=app.get_by_label('アペンドスキル 5 現在')
        expect(unread_append).to_have_value('')
        expect(unread_append.locator('option:checked')).to_have_text('未読・未入力')
        expect(app.get_by_label('アペンドスキル 5 目標')).to_have_value('10')
        app.get_by_label('通常スキル 1 目標').select_option('8')
        expect(app.locator('#saveStatus')).to_have_text('自動保存済み')
        app.reload()
        expect(app.get_by_label('通常スキル 1 目標')).to_have_value('8')
        app.locator('#settings').click()
        app.get_by_text('サーヴァント識別データ',exact=True).click()
        with app.expect_download() as reference_backup:
            app.locator('#servantRefsOut').click()
        reference_json=json.loads(reference_backup.value.path().read_bytes())
        assert reference_json.keys()=={'schemaVersion','kind','centered','legacy'}
        assert [ref['id'] for ref in reference_json['centered']]==['268']
        assert reference_json['legacy']==pack['references']
        with app.expect_download() as backup:
            app.locator('#backupOut').click()
        plan_backup=json.loads(backup.value.path().read_bytes())
        assert plan_backup['stock']=={'701':0,'7020':None} and len(plan_backup['individuals'])==1
        assert set(plan_backup)=={'schemaVersion','stock','individuals','qp'}
        plan_backup['individuals'][0]['appendTargets'][4]=9
        plan_backup['individuals'][0]['append'][0]=0
        app.once('dialog',lambda d:d.accept())
        app.locator('#backupIn').set_input_files({'name':'backup.json','mimeType':'application/json','buffer':json.dumps(plan_backup).encode()})
        expect(app.locator('#settingsStatus')).to_have_text('計画を読み込みました。')
        app.locator('#closeSettings').click()
        expect(app.get_by_label('アペンドスキル 5 目標')).to_have_value('9')
        append_current=app.get_by_label('アペンドスキル 1 現在')
        expect(append_current).to_have_value('0')
        expect(append_current.locator('option:checked')).to_have_text('－')
        app.set_viewport_size({'width':375,'height':812})
        for target in ['import','review','goals','results']:
            app.locator(f'a[data-view="{target}"]').click()
            expect(app.locator(f'#{target}')).to_be_visible()
            assert app.evaluate('document.documentElement.scrollWidth===innerWidth'),target
        saved_face_count=app.evaluate("""async ref => {
            const {emptyLearning}=await import('./workflow-images.js');
            const {readWorkflow}=await import('./workflow-data.js');
            const {applyVerifiedLearning}=await import('./verification-learning.js');
            await applyVerifiedLearning({...emptyLearning(), legacyServants:[ref], items:[{...ref,id:'701'}]});
            const {learning}=await readWorkflow();
            return learning.servants.length+learning.legacyServants.length;
        }""",pack['references'][0])
        assert saved_face_count>0
        app.locator('#settings').click()
        app.once('dialog',lambda d:d.accept())
        app.locator('#deleteSaved').click()
        expect(app.locator('#settingsStatus')).to_have_text('保存データを削除しました。')
        app.reload()
        app.locator('a[data-view="goals"]').click()
        expect(app.locator('#goalServant')).to_be_disabled()
        assert app.evaluate("""async count => {
            const {readWorkflow}=await import('./workflow-data.js');
            const {readVerifiedLearning}=await import('./verification-learning.js');
            const {learning}=await readWorkflow(), verified=await readVerifiedLearning();
            return learning.servants.length+learning.legacyServants.length>=count
                && verified.legacyServants.some(ref=>ref.id==='268') && verified.items.length===0;
        }""",saved_face_count)
        app.locator('a[data-view="import"]').click()
        widescreen=app.evaluate("""async labelPng => {
            const label=new Image();
            label.src='data:image/png;base64,'+labelPng;
            await label.decode();
            const image=document.createElement('canvas');
            image.width=1258; image.height=707;
            const ctx=image.getContext('2d');
            ctx.fillStyle='#162a4a'; ctx.fillRect(0,0,1257,707);
            ctx.font='25px Arial'; ctx.textAlign='right';
            for (const [x, value] of [[180,'98'],[616,'56']]) {
                ctx.fillStyle='#cec6a5';ctx.fillRect(x,114,420,126);
                ctx.fillStyle='#435b83';ctx.fillRect(x+130,165,278,65);
                ctx.fillStyle='#fff';ctx.fillText(value,x+361,216);
                ctx.drawImage(label,x+137,119);
            }
            return image.toDataURL().split(',')[1];
        }""",ITEM_LABEL_PNG)
        app.locator('#screenshots').set_input_files({'name':'16-9-items.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)})
        expect(app.locator('#captures')).to_contain_text('素材所持数')
        app.locator('#openReview').click()
        expect(app.locator('#reviewTable')).to_contain_text('98')
        expect(app.locator('#reviewTable')).to_contain_text('56')
        expect(app.locator('#reviewTable').get_by_alt_text('素材アイコンの切り出し').first).to_be_visible()
        expect(app.locator('#reviewTable').get_by_alt_text('所持数の切り出し').first).to_be_visible()
        expect(app.locator('#reviewTable .table-row-button').first).to_have_text('架空の素材（候補）',timeout=25000)
        app.locator('#reviewTable tbody button').first.click()
        expect(app.locator('#rowEditor').get_by_alt_text('所持数の切り出し')).to_be_visible()
        expect(app.get_by_label('所持数',exact=True)).to_have_value('98')
        expect(app.get_by_label('素材',exact=True)).to_have_value('架空の素材')
        expect(app.get_by_label('素材の候補',exact=True)).to_have_value('701')
        app.locator('#closeEditor').click()
        app.locator('#settings').click()
        app.get_by_text('サーヴァント識別データ',exact=True).click()
        app.locator('#servantFacesIn').set_input_files({'name':'f_1001002.png','mimeType':'image/png','buffer':png(size=128)})
        expect(app.locator('#servantRefsStatus')).to_contain_text('1件追加')
        with app.expect_download() as imported_face:
            app.locator('#servantRefsOut').click()
        saved_faces=json.loads(imported_face.value.path().read_bytes())['centered']
        assert any(face['id']=='268' and face['variant'].startswith('face-icon:') for face in saved_faces)

        # Dedicated verification page: input independent answers, export, then resume with the same files.
        routes['/export/JP/nice_item.json'].extend([
            {'id':702,'name':'共通の素材　','type':'item'},
            {'id':703,'name':'共通の素材','type':'item'},
        ])
        verification=workflow.new_page()
        verification.on('pageerror',lambda e:errors.append(str(e)))
        verification.set_viewport_size({'width':375,'height':812})
        verification.goto(origin+'/dist/verification.html')
        verification.get_by_text('照合・検証の設定',exact=True).click()
        verification.locator('#auditStartBlank').check()
        verification.locator('#auditScreenshots').set_input_files([synthetic,plain])
        expect(verification.locator('#auditStatus')).to_contain_text('2枚を追加')
        normal_section=audit_image(verification,synthetic['name'])
        expect(normal_section.locator('[data-audit="detection"]')).to_contain_text('通常スキルでカード')
        expect(normal_section.locator('.audit-readout:visible')).to_have_count(0)
        normal_section.locator('[data-audit="screen"]').select_option('normal')
        card=normal_section.locator('.audit-card').first
        expect(card.locator('.audit-card-source')).to_have_text(synthetic['name'])
        expect(card.get_by_label('スキル1')).to_have_value('')
        check_servant_search(card.get_by_label('画像に写っているサーヴァント'),
                             card.get_by_label('サーヴァントの候補'))
        card.get_by_label('サーヴァントの候補').select_option('268')
        card.get_by_label('スキル1').fill('0')
        card.get_by_label('スキル1').press('Enter')
        expect(card.get_by_label('スキル2')).to_be_focused()
        card.get_by_label('スキル2').fill('10')
        card.get_by_label('スキル2').press('Enter')
        expect(normal_section.locator('[data-audit="show-read"]')).to_be_disabled()
        assert verification.evaluate('document.documentElement.scrollWidth===innerWidth')
        with verification.expect_download() as exported_truth:
            verification.locator('#auditTruthOut').click()
        original_truth=exported_truth.value.path().read_bytes()
        truth_row=json.loads(original_truth)['images'][0]['cards'][0]
        assert truth_row['servant']=='268' and truth_row['levels']==[0,10,None]
        assert b'data:image' not in original_truth and b'cards.png' not in original_truth
        with verification.expect_download() as exported_report:
            verification.locator('#auditReportOut').click()
        results=json.loads(exported_report.value.path().read_bytes())
        assert len(results['images'])==2 and results['images'][0]['cards'][0]['servant'] is None
        with verification.expect_download() as exported_summary:
            verification.locator('#auditSummaryOut').click()
        summary_export=json.loads(exported_summary.value.path().read_bytes())
        assert summary_export['splits']['holdout']['servant']['blank']==1
        assert summary_export['splits']['holdout']['servantAssigned']['blank']==1
        expect(verification.locator('#auditSummary')).to_contain_text('比較できた画像 1／1枚')
        expect(verification.locator('#auditSummary')).to_contain_text('サーヴァント名（第1候補）')
        expect(verification.locator('#auditSummary')).to_contain_text('サーヴァント名（自動判定）')
        assert isinstance(results['images'][0]['elapsedMs'],int)
        for image in results['images']:
            image.pop('elapsedMs',None)
        verification.get_by_text('前回の読み取り結果と比較',exact=True).click()
        verification.locator('#auditBaselineIn').set_input_files({
            'name':'previous-results.json','mimeType':'application/json','buffer':json.dumps(results).encode()
        })
        expect(verification.locator('#auditBaseline')).to_contain_text('比較できた画像')
        expect(verification.locator('#auditBaseline')).to_contain_text('画像解析時間')
        assert verification.evaluate('document.documentElement.scrollWidth===innerWidth')
        with verification.expect_download() as compared_summary:
            verification.locator('#auditSummaryOut').click()
        assert json.loads(compared_summary.value.path().read_bytes())['previousVersion']['images']==1
        verification.reload()
        verification.locator('#auditTruthIn').set_input_files({'name':'truth.json','mimeType':'application/json','buffer':original_truth})
        expect(verification.locator('#auditStatus')).to_contain_text('1枚分')
        verification.locator('#auditScreenshots').set_input_files(synthetic)
        expect(normal_section.locator('.audit-card').first.get_by_label('スキル1')).to_have_value('－')
        expect(normal_section.locator('.audit-card').first.get_by_label('スキル2')).to_have_value('10')
        verification.locator('#auditScreenshots').set_input_files(sample)
        append_section=audit_image(verification,sample['name'])
        expect(verification.locator('.audit-image')).to_have_count(2)
        expect(normal_section.locator('.audit-card').first.get_by_label('スキル2')).to_have_value('10')
        append_section.locator('[data-audit="screen"]').select_option('append')
        expect(append_section.locator('[data-audit="detection"]')).to_contain_text('アペンドスキルでカード')
        append_editor=audit_repair(verification,append_section.locator('.audit-card').first)
        expect(append_editor.get_by_label('スキル5')).to_be_enabled()
        append_editor.get_by_role('button',name='戻る').click()
        expect(append_section.locator('.audit-card-source').first).to_have_text(sample['name'])
        expect(verification.get_by_role('navigation',name='画像へ移動').get_by_role('link',name=sample['name'])).to_be_visible()
        append_section.locator('.audit-crop').first.click()
        expect(verification.locator('#auditZoom')).to_be_visible()
        verification.get_by_role('button',name='閉じる').click()
        expect(verification.locator('#auditZoom')).not_to_be_visible()

        # A correct zero balance is distinct from an empty quantity, and material OCR stays local.
        verification_items={'name':'verification-items.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)}
        verification.locator('#auditScreenshots').set_input_files(verification_items)
        item_section=audit_image(verification,verification_items['name'])
        expect(item_section.locator('[data-audit="detection"]')).to_contain_text('素材所持数でカード')
        expect(item_section.locator('[data-audit="screen"]')).to_have_value('items')
        expect(verification.locator('#auditMaterials option',has_text='架空の素材')).to_have_count(1)
        item_card=item_section.locator('.audit-card').first
        expect(item_card.locator('.audit-overview h3')).to_have_text('架空の素材',timeout=25000)
        expect(item_card.locator('.audit-value')).to_have_text('98個')
        expect(item_section.locator('[data-audit="candidate-status"]')).to_contain_text('名前 2/2件',timeout=25000)
        assert verification.evaluate("""async data => {
            const {inspectScreenshot,emptyLearning}=await import('./workflow-images.js?fixed-stock-templates');
            const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
            const font=CanvasRenderingContext2D.prototype.fillText;
            CanvasRenderingContext2D.prototype.fillText=()=>{throw new Error('Do not render stock templates using system fonts');};
            try {
                const capture=await inspectScreenshot(new File([bytes],'count.png'),'0'.repeat(64),emptyLearning(),'items');
                return capture.rows[0].count;
            } finally { CanvasRenderingContext2D.prototype.fillText=font; }
        }""",widescreen)==98
        item_editor=audit_repair(verification,item_card)
        item_editor.get_by_label('画像に写っている所持数').fill('0')
        item_editor.get_by_role('button',name='戻る').click()
        item_sha=hashlib.sha256(verification_items['buffer']).hexdigest()
        draft_key=f'fgo-reading-draft-v1/{item_sha}'
        assert verification.evaluate('key => localStorage.getItem(key)',draft_key) is None
        legacy_draft=json.dumps({'answer':{'sha':item_sha,'screen':'items','split':'holdout','cards':[],'missed':0},
                                 'pending':True,'cards':[]})
        verification.evaluate('([key,value]) => localStorage.setItem(key,value)',[draft_key,legacy_draft])
        resumed_verification=workflow.new_page()
        resumed_verification.goto(origin+'/dist/verification.html')
        resumed_verification.locator('#auditScreenshots').set_input_files(verification_items)
        expect(resumed_verification.locator('#auditStatus')).to_contain_text('1枚を追加')
        expect(resumed_verification.locator('.audit-card').first.locator('.audit-value')).to_have_text('98個')
        expect(resumed_verification.locator('#auditTruthOut')).to_be_disabled()
        assert resumed_verification.evaluate('key => localStorage.getItem(key)',draft_key)==legacy_draft
        resumed_verification.close()
        item_section.get_by_text('この画像の検証設定',exact=True).click()
        with verification.expect_download() as stock_diagnostics:
            item_section.get_by_role('button',name='素材所持数の診断JSONを保存').click()
        stock_diagnostic_bytes=stock_diagnostics.value.path().read_bytes()
        stock_trace=json.loads(stock_diagnostic_bytes)
        assert stock_trace['kind']=='fgo-item-count-diagnostics' and len(stock_trace['build'])==64
        assert stock_trace['templateVersion']=='fixed-item-count-masks-1' and stock_trace['detectedScreen']=='items'
        stock_card=stock_trace['cards'][0]
        assert stock_card['row']>=1 and stock_card['column']>=1
        assert '701' in [stock_card['materialId'],*stock_card['materialCandidates']]
        assert stock_card['count']==98 and stock_card['crops'][0]['source']['w']>0
        assert any(p['result']['display']=='98' for p in stock_card['passes'])
        assert b'data:image' not in stock_diagnostic_bytes and b'verification-items.png' not in stock_diagnostic_bytes
        item_section.locator('[data-audit="show-read"]').check()
        expect(item_section.locator('.audit-readout').first).to_contain_text('素材名：架空の素材',timeout=25000)
        expect(item_section.locator('.audit-readout').first).to_contain_text('所持数：98')
        expect(append_section.locator('.audit-readout:visible')).to_have_count(0)
        expect(item_card.locator('.audit-value')).to_have_text('0個')
        expect(verification.locator('#auditMaterials option',has_text='共通の素材')).to_have_count(2)
        selected_material=verification.locator('#auditMaterials option[value="共通の素材（No.703）"]')
        next_item=item_section.locator('.audit-card').nth(1)
        next_editor=audit_repair(verification,next_item)
        chosen_field=next_editor.get_by_label('画像に写っている素材名')
        chosen_field.fill('共通の素材')
        chosen_field.press('Tab')
        assert '同名の素材' in chosen_field.evaluate('input => input.validationMessage')
        chosen_field.fill(selected_material.get_attribute('value'))
        chosen_field.press('Tab')
        assert chosen_field.evaluate('input => input.validity.valid')
        next_editor.get_by_role('button',name='戻る').click()
        item_card.locator('.audit-confirm-card').click()
        expect(item_card.locator('.audit-confirm-card')).to_have_count(0)
        expect(item_card).to_be_hidden()
        expect(next_item.locator('.audit-confirm-card')).to_be_focused()
        expect(verification.get_by_role('tab',name='確認済み 1件')).to_be_visible()
        next_editor=audit_repair(verification,next_item)
        chosen_field=next_editor.get_by_label('画像に写っている素材名')
        expect(chosen_field).to_have_value(selected_material.get_attribute('value'))
        next_editor.get_by_role('button',name='戻る').click()
        item_section.locator('[data-audit="confirm"]').click()
        with verification.expect_download() as item_truth:
            verification.locator('#auditSaveTop').click()
        saved_images=json.loads(item_truth.value.path().read_bytes())['images']
        assert json.loads(original_truth)['images'][0] in saved_images
        expect(verification.locator('#auditTruthOut')).to_contain_text(f'（{len(saved_images)}枚）')
        item_values=next(image for image in saved_images if image['screen']=='items')['cards']
        assert item_values[0]['item']=='701' and item_values[0]['count']==0 and item_values[1]['item']=='703'
        with verification.expect_download() as item_report:
            verification.locator('#auditReportOut').click()
        read_item=next(image for image in json.loads(item_report.value.path().read_bytes())['images'] if image['screen']=='items')['cards'][0]
        assert read_item['candidates']==['701'] and read_item['count']==98
        with verification.expect_download() as item_summary:
            verification.locator('#auditSummaryOut').click()
        material_summary=json.loads(item_summary.value.path().read_bytes())['splits']['tuning']
        assert material_summary['material']['correct']>=1 and material_summary['quantities']['wrong']==1,material_summary

        # The default review uses saved faces and reads dashes before any local number training.
        locked_grid=verification.evaluate("""async () => {
            const {imageDigest,addLocalReference}=await import('./local-references.js');
            const {inspectScreenshot,loadLearning}=await import('./workflow-images.js');
            const {readWorkflow,saveWorkflow}=await import('./workflow-data.js');
            const canvas=document.createElement('canvas');
            canvas.width=1536; canvas.height=707;
            const ctx=canvas.getContext('2d');
            ctx.fillStyle='#132c63'; ctx.fillRect(0,0,1536,707);
            for(let col=0;col<8;col++){
                const x=Math.floor(232+137.2*col);
                ctx.fillStyle='#a9a4de'; ctx.fillRect(x,190,122,130);
                ctx.fillStyle='#172039'; ctx.fillRect(x+4,198,114,114);
                ctx.fillStyle='#d9a45d'; ctx.fillRect(x+23,226,32,18);
                ctx.fillStyle='#459afa'; ctx.fillRect(x+62,235,27,16);
                if(col===7) continue;
                ctx.fillStyle='#fff'; ctx.strokeStyle='#fff'; ctx.lineWidth=1.6;
                for(let slot=0;slot<5;slot++){
                    const center=x+110-(4-slot)*18.5;
                    ctx.fillRect(Math.round(center)-3,277,7,2);
                    if(slot<4){ctx.beginPath();ctx.moveTo(center+8,280);ctx.lineTo(center+12,274);ctx.stroke();}
                }
            }
            const original=new File([await new Promise(resolve=>canvas.toBlob(resolve))],'reference.png');
            const sha=await imageDigest(original);
            const {plan,learning}=await readWorkflow();
            const pack=loadLearning(learning);
            const {rows}=await inspectScreenshot(original,sha,pack,'append');
            pack.servants=addLocalReference(pack.servants,'139',rows[0].portrait.centered,sha,0,0);
            await saveWorkflow(plan,pack);
            ctx.fillStyle='#df6700'; ctx.fillRect(0,0,6,6);
            return canvas.toDataURL().split(',')[1];
        }""")
        verification.locator('#auditScreenshots').set_input_files({
            'name':'locked-append.png','mimeType':'image/png','buffer':base64.b64decode(locked_grid)
        })
        locked_section=audit_image(verification,'locked-append.png')
        expect(locked_section.locator('[data-audit="screen"]')).to_have_value('append')
        locked_card=locked_section.locator('.audit-card').first
        expect(locked_card.locator('.audit-overview h3')).to_contain_text('テスト139')
        expect(locked_card.locator('.audit-value').first).to_have_text('－')
        expect(locked_card.get_by_alt_text('スクショのスキルレベル')).to_be_visible()
        expect(locked_section.locator('.audit-card').last.locator('.audit-value').first).to_have_text('要確認')
        assert verification.evaluate("""async data => {
            const {emptyLearning,inspectScreenshot}=await import('./workflow-images.js?append-template-test');
            const file=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'append.png');
            const proto=CanvasRenderingContext2D.prototype;
            const drawText=proto.fillText;
            proto.fillText=()=>{throw new Error('Append recognition must not rasterize an operating system font');};
            try {
                const capture=await inspectScreenshot(file,'0'.repeat(64),emptyLearning(),'append');
                const first=capture.rows[0];
                return first?.readLevels.every(level=>level===0);
            } finally { proto.fillText=drawText; }
        }""",locked_grid)
        weak_append_grid=verification.evaluate("""async data => {
            const source=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))]));
            const {CONFIG}=await import('./layout-core.js');
            const {x,dx,w}=CONFIG.append;
            const canvas=document.createElement('canvas');
            canvas.width=source.width; canvas.height=source.height;
            const ctx=canvas.getContext('2d');
            ctx.drawImage(source,0,0);
            ctx.fillStyle='#132c63';
            ctx.fillRect(Math.floor(x+2*dx),190,w,130);
            ctx.fillStyle='rgba(19,44,99,.93)';
            ctx.fillRect(Math.floor(x+3*dx),190,w,130);
            for (let column=0;column<3;column++) {
                const left=Math.floor(x+column*dx);
                ctx.drawImage(source,left,190,w,130,left,336,w,130);
                ctx.fillRect(left,336,w,130);
            }
            source.close();
            return canvas.toDataURL().split(',')[1];
        }""",locked_grid)
        assert verification.evaluate("""async data => {
            const {emptyLearning,inspectScreenshot}=await import('./workflow-images.js');
            const file=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'faint-append-frames.png');
            const expected=['0:0','0:1','0:3','0:4','0:5','0:6','0:7','1:0','1:1','1:2'];
            for (const flags of [{recoverSkillDigits:true},{recheckSkillDigits:true}]) {
                const capture=await inspectScreenshot(file,'b'.repeat(64),emptyLearning(),undefined,true,flags);
                const actual=capture.rows.map(row=>row.row+':'+row.column);
                if (capture.screen!=='append' || actual.join()!==expected.join()) throw new Error(JSON.stringify(actual));
            }
            return true;
        }""",weak_append_grid)
        print('PASS faint append cards and sparse last row appear without creating a card in an empty column')
        assert verification.evaluate("""async () => {
            const {CONFIG,detectScreenLayout,W,H}=await import('./layout-core.js');
            const {appendAngularTemplates,appendDigitTemplates}=await import('./append-digit-templates.js');
            const {emptyLearning,inspectScreenshot}=await import('./workflow-images.js');
            const {x,dx,cols,w,h}=CONFIG.append;
            const canvas=document.createElement('canvas');
            canvas.width=W; canvas.height=H;
            const ctx=canvas.getContext('2d');
            ctx.fillStyle='#132c63'; ctx.fillRect(0,0,W,H);
            for (const top of [190,336]) for (let column=0;column<cols;column++) {
                const left=Math.floor(x+dx*column);
                ctx.fillStyle='#a9a4de'; ctx.fillRect(left,top,w,130);
                ctx.fillStyle='#172039'; ctx.fillRect(left+4,top+8,w-8,114);
                ctx.fillStyle='#d9a45d'; ctx.fillRect(left+23,top+36,32,18);
                ctx.fillStyle='#459afa'; ctx.fillRect(left+62,top+45,27,16);
            }
            const {cells}=detectScreenLayout(ctx.getImageData(0,0,W,H).data,'append');
            const ten=appendAngularTemplates.find(example=>example.level===10).pixels;
            const commonTen=appendDigitTemplates.find(example=>example.level===10).pixels;
            const one=appendAngularTemplates.find(example=>example.level===1).pixels;
            for (const {card,row,column} of cells) {
                const patch=document.createElement('canvas');
                patch.width=w; patch.height=h;
                const digits=patch.getContext('2d');
                if (row===1 && column>=4) {
                    const bright=column===4;
                    const mixed=column===5;
                    const levels=bright?[1,1,1,1,1]:mixed?[10,1,10,1,10]:[10,10,10,10,10];
                    const pitch=bright||mixed?18.5:21.5;
                    const base=91;
                    if (bright) {
                        const light=digits.createLinearGradient(0,0,w,h);
                        light.addColorStop(0,'#adcfe3');
                        light.addColorStop(.54,'#9de1e2');
                        light.addColorStop(1,'#4d788b');
                        digits.fillStyle=light;
                        digits.fillRect(4,4,w-8,h-8);
                    }
                    let center=110;
                    for (let slot=levels.length-1;slot>=0;slot--) {
                        const level=levels[slot];
                        const step=pitch+(mixed&&level===10?9:0);
                        const shift=bright||mixed?0:[0,1,-1,1,0][slot];
                        const verticalShift=bright||mixed?0:[0,1,0,-1,0][slot];
                        const scale=bright||mixed?1:.85;
                        const paint=(mask,width,skip=()=>false)=>mask.forEach((pixel,i)=>{
                            if (pixel && !skip(i)) digits.fillRect(Math.round(center+shift+(i%width+6-width)*scale),
                                Math.round(base+verticalShift+(Math.floor(i/width)-6)*scale),1,1);
                        });
                        if (bright && slot%2===0) {
                            // Highlights behind a gold one can resemble an open, white zero.
                            digits.fillStyle='#f6ffff';
                            paint(ten,20,i=>i%20===16 || Math.floor(i/20)===1);
                        }
                        if (slot && !(column===7 && slot===2)) {
                            digits.fillStyle='#fff';
                            for (let dy=-3;dy<=3;dy++) digits.fillRect(Math.round(center-step+pitch/2-(column>=6?4:0)-dy*.53),base+dy,1,1);
                        }
                        digits.fillStyle=level===10?'#fff':'#ffe341';
                        paint(level===10?ten:one,level===10?20:11);
                        center-=step;
                    }
                    ctx.drawImage(patch,card.x,card.y,card.w,card.h);
                    if (column>=6) {
                        ctx.fillStyle='rgba(0,0,0,.48)';
                        ctx.fillRect(card.x+4,card.y+4,card.w-8,card.h-8);
                    }
                    continue;
                }
                const scale=row===1 || column===6?.85:column===7?.92:1;
                const baseline=row===1 ? column===2?96:91 : column===6?88:column===7?94:91;
                const pitch=row===1 ? 21.5 : column===4?27.5:column===5?18.5:column===6?21.5:column===7?22.5:24;
                if (row===1 && column===0) {
                    // The regular single-digit layout can match colored portrait details in this card.
                    digits.fillStyle='#ffe344';
                    for (let slot=1;slot<5;slot++) for (let i=0;i<one.length;i++) if (one[i]) {
                        digits.fillRect(Math.round(110-slot*18.5)+i%11-5,94+Math.floor(i/11)-6,1,1);
                    }
                }
                for (let slot=0;slot<5;slot++) {
                    const center=110-(4-slot)*pitch;
                    digits.fillStyle='#fff';
                    const separator=center-(column===5?pitch:(pitch+8))/2;
                    if (slot) for (let dy=-3;dy<=3;dy++)
                        digits.fillRect(Math.round(separator-dy*.53),baseline+dy,1,1);
                    if (row===0 && column===2 && slot===2) continue;
                    const isOne=row===0 && column===5 || row===1 && column===3 && slot===2;
                    if (isOne) digits.fillStyle='#ffe341';
                    const mask=isOne?one:row===0 && column===7?commonTen:ten, width=isOne?11:20;
                    for (let i=0;i<mask.length;i++) if (mask[i] && !(column===3 && slot===2 && i%width>=9)) {
                        digits.fillRect(Math.round(center+(i%width+6-width)*scale),
                            Math.round(baseline+(Math.floor(i/width)-6)*scale),1,1);
                    }
                }
                ctx.imageSmoothingEnabled=false;
                ctx.drawImage(patch,card.x,card.y,card.w,card.h);
                if (row===1 || column!==1 && column!==5) {
                    const shade=row===0?.48:[.38,.59,.72,.52][column]??.48;
                    ctx.fillStyle=`rgba(0,0,0,${shade})`;
                    ctx.fillRect(card.x+4,card.y+4,card.w-8,card.h-8);
                }
                if (row===1 && column===1) {
                    ctx.fillStyle='#979388';
                    ctx.fillRect(card.x+7,card.y+18,card.w-14,55);
                }
            }
            const file=new File([await new Promise(resolve=>canvas.toBlob(resolve))],'dimmed-append-row.png');
            const isMaxed=row=>row.values.join(',')==='10,10,10,10,10';
            for (const flags of [{recoverSkillDigits:true},{recheckSkillDigits:true}]) {
                const capture=await inspectScreenshot(file,'a'.repeat(64),emptyLearning(),undefined,true,{...flags,traceAppend:true});
                if (capture.screen!=='append' || capture.rows.length!==16 ||
                    ![0,1,6,7].every(index=>isMaxed(capture.rows[index])) ||
                    capture.rows.slice(2,5).some(isMaxed) || capture.rows[5].values.join(',')!=='1,1,1,1,1' ||
                    !capture.rows.slice(8,11).every(isMaxed) || isMaxed(capture.rows[11]) ||
                    !capture.rows[8].appendTrace.maxed?.competing || capture.rows[8].levelCandidates.some(Boolean) ||
                    capture.rows[12].values.join(',')!=='1,1,1,1,1' || capture.rows[12].levelCandidates.some(Boolean) ||
                    capture.rows[13].values.join(',')!=='10,1,10,1,10' ||
                    !isMaxed(capture.rows[14]) || isMaxed(capture.rows[15])) {
                    throw new Error(JSON.stringify(capture.rows.map(row=>[row.values,row.appendTrace.maxed])));
                }
            }
            return true;
        }""")
        print('PASS read five compact tens on dim append cards without upgrading incomplete glyphs or level ones')
        locked_section.get_by_text('この画像の検証設定',exact=True).click()
        with verification.expect_download() as append_diagnostics:
            locked_section.get_by_role('button',name='アペンド数字の診断JSONを保存').click()
        diagnostic_bytes=append_diagnostics.value.path().read_bytes()
        diagnostics=json.loads(diagnostic_bytes)
        assert diagnostics['kind']=='fgo-append-digit-diagnostics' and len(diagnostics['build'])==64
        assert diagnostics['imageSize']=={'width':1536,'height':707} and diagnostics['detectedScreen']=='append'
        left_top=diagnostics['cards'][0]
        assert left_top['levels']==[0]*5 and left_top['row']==1 and left_top['column']==1
        assert len(left_top['passes'][0]['slots'][0]['mask'])==143
        assert b'data:image' not in diagnostic_bytes and b'locked-append.png' not in diagnostic_bytes
        assert verification.evaluate('document.documentElement.scrollWidth===innerWidth')
        # Built-in templates distinguish the footless numerals, a dash, and background on the default review page.
        ten_grid=verification.evaluate("""() => {
            const canvas = document.createElement('canvas');
            canvas.width=1536; canvas.height=707;
            const ctx=canvas.getContext('2d');
            ctx.fillStyle='#132c63'; ctx.fillRect(0,0,1536,707);
            for (let col=0; col<7; col++) {
                const x=Math.floor(211+130.8*col);
                ctx.fillStyle='#a9a4de'; ctx.fillRect(x,190,116,125);
                ctx.fillStyle='#172039'; ctx.fillRect(x+4,195,108,115);
                if (col===0) {
                    ctx.fillStyle='#9878c2'; ctx.fillRect(x+24,214,31,19);
                    ctx.fillStyle='#de8b38'; ctx.fillRect(x+61,231,29,14);
                }
                if (col===6) continue;
                if (col===1) {
                    ctx.strokeStyle='#fff'; ctx.lineWidth=1.8;
                    for (const slash of [x+78,x+95]) {
                        ctx.beginPath(); ctx.moveTo(slash-2,278); ctx.lineTo(slash+2,268); ctx.stroke();
                    }
                    ctx.strokeStyle='#ffe341';
                    ctx.beginPath(); ctx.moveTo(x+67,270.5); ctx.lineTo(x+70,267.5);
                    ctx.lineTo(x+70,277.5); ctx.stroke();
                    ctx.beginPath(); ctx.ellipse(x+86.5,270.5,2.6,2.7,0,0,Math.PI*2); ctx.stroke();
                    ctx.beginPath(); ctx.moveTo(x+89,270.5); ctx.quadraticCurveTo(x+90,279,x+84.5,277); ctx.stroke();
                    ctx.fillStyle='#fff'; ctx.fillRect(x+101,271,5,2);
                    continue;
                }
                ctx.fillStyle='#fff'; ctx.strokeStyle='#fff'; ctx.lineWidth=2;
                for (const center of [x+51, x+77, x+104]) {
                    ctx.beginPath();
                    ctx.moveTo(center-11,270);
                    ctx.lineTo(center-7,267);
                    ctx.lineTo(center-7,278);
                    ctx.lineTo(center-10,278);
                    ctx.lineTo(center-10,272);
                    ctx.lineTo(center-11,272);
                    ctx.fill();
                    ctx.beginPath();
                    ctx.ellipse(center,272.5,3.3,4.5,0,0,Math.PI*2);
                    ctx.stroke();
                }
                if (col===2) {
                    ctx.fillRect(x+64,272,4,10);
                    ctx.fillRect(x+72,272,2,8);
                }
                for (const slash of [x+60,x+86]) {
                    ctx.beginPath();ctx.moveTo(slash-2,278);ctx.lineTo(slash+2,268);ctx.stroke();
                }
            }
            ctx.drawImage(canvas,0,182,1120,142,0,321,1120,142);
            ctx.drawImage(canvas,205,182,128,142,205,460,128,142);
            return canvas.toDataURL().split(',')[1];
        }""")
        assert verification.evaluate("""async data => {
            const file=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'normal-numerals.png');
            const expectedReadings=async module=>Promise.all([{recoverSkillDigits:true},{recheckSkillDigits:true}].map(async options=>{
                const {rows}=await module.inspectScreenshot(file,'a'.repeat(64),module.emptyLearning(),'normal',true,options);
                return rows.map(row=>[row.readLevels,row.levelCandidates]);
            }));
            const original=await expectedReadings(await import('./workflow-images.js?normal-template-default'));
            const proto=CanvasRenderingContext2D.prototype;
            const font=Object.getOwnPropertyDescriptor(proto,'font'), drawText=proto.fillText, stroke=proto.stroke;
            const digitCanvas=ctx=>[11,20].includes(ctx.canvas.width) && ctx.canvas.height===13;
            try {
                for (const family of ['serif','monospace']) {
                    Object.defineProperty(proto,'font',{...font,set(value) {
                        font.set.call(this,digitCanvas(this) ? 'bold 14px '+family : value);
                    }});
                    proto.fillText=function(...args) {
                        if (digitCanvas(this)) throw new Error('Skill templates must not render text');
                        return drawText.apply(this,args);
                    };
                    proto.stroke=function(...args) {
                        if (digitCanvas(this)) throw new Error('Skill templates must not render paths');
                        return stroke.apply(this,args);
                    };
                    const readings=await expectedReadings(await import('./workflow-images.js?normal-template-'+family));
                    if (JSON.stringify(readings)!==JSON.stringify(original)) return false;
                }
                return original.every(rows=>rows[0][0].every(level=>level===10) && rows[1][0].join(',')==='1,9,0');
            } finally {
                Object.defineProperty(proto,'font',font);
                proto.fillText=drawText;proto.stroke=stroke;
            }
        }""",ten_grid)
        shifted_ten_grid=verification.evaluate("""async data => {
            const source=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))]));
            const canvas=document.createElement('canvas');
            canvas.width=source.width; canvas.height=source.height;
            const ctx=canvas.getContext('2d');
            ctx.drawImage(source,0,0);
            for (const [y,columns] of [[258,7],[397,7],[536,1]]) for (let col=0;col<columns;col++) {
                const x=Math.floor(211+130.8*col)+(columns===1?-6:26);
                ctx.fillStyle='#172039'; ctx.fillRect(x-2,y-5,87,35);
                ctx.drawImage(source,x,y,83,28,x,y-4,83,28);
            }
            source.close();
            return canvas.toDataURL().split(',')[1];
        }""",ten_grid)
        comparison_page=workflow.new_page()
        comparison_page.goto(origin+'/dist/verification.html')
        comparison_page.locator('#auditScreenshots').set_input_files({
            'name':'shifted-normal.png','mimeType':'image/png','buffer':base64.b64decode(shifted_ten_grid)})
        comparison=audit_image(comparison_page,'shifted-normal.png')
        comparison.get_by_text('この画像の検証設定',exact=True).click()
        comparison.locator('[data-audit="compare-calculator"]').click()
        expect(comparison.locator('[data-audit="calculator-comparison-status"]')).to_have_text('判定差 2枠')
        expect(comparison.locator('[data-audit="calculator-comparison"] tbody tr').first.locator('td')).to_have_text([
            '1行 2列・第3枠','－','未読'])
        comparison_page.close()
        print('PASS ordinary skill verification compares calculator-mode discrepancies by slot')
        assert verification.evaluate("""async data => {
            const {inspectScreenshot,loadLearning}=await import('./workflow-images.js');
            const {addOutlineExamples,trainOutlinedRow}=await import('./outlined-numbers.js');
            const {readWorkflow,saveWorkflow}=await import('./workflow-data.js');
            const file=new File([Uint8Array.from(atob(data),x=>x.charCodeAt(0))],'normal-numerals.png');
            const sha='a'.repeat(64), {plan, learning}=await readWorkflow();
            const pack=loadLearning(learning);
            const {rows}=await inspectScreenshot(file,sha,pack,'normal');
            pack.normal=addOutlineExamples(pack.normal,trainOutlinedRow(rows[1].outline,'normal',[4,4,0]));
            const trained=await inspectScreenshot(file,sha,pack,'normal');
            if (!trained.rows[1].values.includes(4)) return false;
            await saveWorkflow(plan,pack);
            return true;
        }""",ten_grid)
        verification.locator('#auditScreenshots').set_input_files({
            'name':'normal-numerals.png','mimeType':'image/png','buffer':base64.b64decode(ten_grid)
        })
        numerals=audit_image(verification,'normal-numerals.png')
        expect(numerals.locator('[data-audit="screen"]')).to_have_value('normal')
        expect(numerals.locator('.audit-card')).to_have_count(15)
        for index,values in [(0,['10']*3),(1,['1','9','－']),(2,['10']*3),(6,['要確認']*3),(14,['10']*3)]:
            expect(numerals.locator('.audit-card').nth(index).locator('.audit-value')).to_have_text(values)
        plan_before=verification.evaluate("""async () =>
            (await (await import('./workflow-data.js')).readWorkflow()).plan""")
        edit_numeral=audit_repair(verification,numerals.locator('.audit-card').first)
        named=edit_numeral.get_by_label('画像に写っているサーヴァント')
        named.fill('137')
        named.press('Tab')
        edit_numeral.get_by_role('button',name='戻る').click()
        numerals.locator('[data-audit="confirm"]').click()
        # The planner already has a different file with the same card open.
        isolated=workflow.new_page()
        isolated.on('pageerror',lambda e:errors.append(str(e)))
        isolated.goto(origin+'/dist/index.html')
        expect(isolated.locator('#pick')).to_be_enabled()
        data=base64.b64decode(ten_grid)
        metadata=b'test\0different screenshot'
        block=b'tEXt'+metadata
        different=data[:-12]+struct.pack('>I',len(metadata))+block+struct.pack('>I',zlib.crc32(block)&0xffffffff)+data[-12:]
        isolated.locator('#screenshots').set_input_files({
            'name':'new-screenshot.png','mimeType':'image/png','buffer':different
        })
        expect(isolated.locator('#intakeStatus')).to_contain_text('1枚を追加')
        isolated.locator('#openReview').click()
        expect(isolated.locator('#reviewTable')).not_to_contain_text('テスト・アルトリア137')
        saved_examples=verification.evaluate("""async () =>
            (await (await import('./verification-learning.js')).readVerifiedLearning())""")
        with verification.expect_download() as exported_examples:
            verification.locator('#auditExamplesOut').click()
        expect(verification.locator('#auditApplyStatus')).to_contain_text('読み取り用データを書き出しました',timeout=15000)
        samples=exported_examples.value.path().read_bytes()
        assert verification.evaluate("""async () =>
            (await (await import('./verification-learning.js')).readVerifiedLearning())""")==saved_examples
        expect(isolated.locator('#reviewTable')).not_to_contain_text('テスト・アルトリア137')
        settings_page=workflow.new_page()
        settings_page.goto(origin+'/dist/index.html')
        expect(settings_page.locator('#pick')).to_be_enabled()
        settings_page.locator('#settings').click()
        settings_page.locator('#readingExamplesIn').set_input_files({
            'name':'examples.json','mimeType':'application/json','buffer':samples
        })
        expect(settings_page.locator('#readingExamplesStatus')).to_contain_text('読み取り用データを適用しました')
        expect(isolated.locator('#reviewTable')).to_contain_text('テスト・アルトリア137',timeout=15000)
        verified=verification.evaluate("""async () =>
            (await (await import('./verification-learning.js')).readVerifiedLearning())""")
        training_sha=json.loads(original_truth)['images'][0]['sha']
        assert any(ref['id']=='137' for ref in verified['servants'])
        assert all(ref['sourceSha256']!=training_sha for ref in verified['servants'])
        assert {example['level'] for example in verified['normal']['examples']} >= {0,1,9,10}
        assert {ref['id'] for ref in verified['items']} >= {'701','703'}
        settings_page.close()
        assert verification.evaluate("""async () =>
            (await (await import('./workflow-data.js')).readWorkflow()).plan""")==plan_before
        # A newly loaded planner also uses the stored references.
        isolated.locator('a[data-view="import"]').click()
        isolated.reload()
        expect(isolated.locator('#pick')).to_be_enabled()
        isolated.locator('#screenshots').set_input_files({
            'name':'new-screenshot.png','mimeType':'image/png','buffer':different
        })
        expect(isolated.locator('#intakeStatus')).to_contain_text('1枚を追加')
        isolated.locator('#openReview').click()
        expect(isolated.locator('#reviewTable')).to_contain_text('テスト・アルトリア137',timeout=15000)
        print('PASS verifier ignores saved digit examples and drafts; explicit main import updates faces across tabs')
        def duplicate_grid(index):
            block=b'tEXt'+f'test\0bulk screenshot {index}'.encode()
            buffer=data[:-12]+struct.pack('>I',len(block)-4)+block+struct.pack('>I',zlib.crc32(block)&0xffffffff)+data[-12:]
            return {'name':f'batch-{index}.png','mimeType':'image/png','buffer':buffer}
        unified=workflow.new_page()
        unified.set_viewport_size({'width':375,'height':812})
        unified.goto(origin+'/dist/verification.html')
        last_filename='source-'+'longfilename'*7+'.png'
        verification_batch=[duplicate_grid(index) for index in range(14)]
        verification_batch[-1]['name']=last_filename
        unified.locator('#auditScreenshots').set_input_files(verification_batch)
        expect(unified.locator('.audit-image')).to_have_count(14,timeout=60000)
        expect(unified.locator('.audit-card')).to_have_count(14*15)
        first_card=audit_image(unified,'batch-0.png').locator('.audit-card').first
        first_editor=audit_repair(unified,first_card)
        first_editor.get_by_label('スキル1').fill('3')
        first_editor.get_by_role('button',name='戻る').click()
        first_card.evaluate('(card) => { window.previousImageCard = card; }')
        unified.get_by_role('link',name=last_filename,exact=True).click()
        last_section=audit_image(unified,last_filename)
        expect(last_section.locator('.audit-card-source').first).to_have_text(last_filename)
        last_section.locator('[data-audit="confirm"]').click()
        expect(first_card.locator('.audit-value').first).to_have_text('3')
        assert first_card.evaluate('card => card === window.previousImageCard')
        assert unified.evaluate('document.documentElement.scrollWidth===innerWidth')
        with unified.expect_download() as selected_truth:
            unified.locator('#auditTruthOut').click()
        assert [image['sha'] for image in json.loads(selected_truth.value.path().read_bytes())['images']]==[
            hashlib.sha256(verification_batch[-1]['buffer']).hexdigest()
        ]
        unified.close()
        print('PASS 14 images share one verification page, with filenames and confirmation scoped to each image')
        with isolated.expect_file_chooser() as bulk:
            isolated.locator('#moreScreenshots').click()
        bulk.value.set_files([duplicate_grid(index) for index in range(14)])
        expect(isolated.locator('#reviewStatus')).to_contain_text('14枚を追加',timeout=60000)
        expect(isolated.locator('#captures article')).to_have_count(15)
        duplicate_servant=isolated.locator('#reviewTable tbody tr').filter(has=isolated.locator('.table-row-button',has_text='テスト・アルトリア137'))
        expect(duplicate_servant).to_have_count(1)
        expect(duplicate_servant.locator('.read-levels')).to_have_text('101010')
        duplicate_servant.locator('.table-row-button').click()
        isolated.get_by_label('通常スキル 3',exact=True).select_option('1')
        isolated.get_by_role('button',name='この内容で確定').click()
        expect(duplicate_servant.locator('.read-levels')).to_have_text('101010')
        isolated.locator('a[data-view="goals"]').click()
        isolated.locator('#addServant').click()
        isolated.get_by_label('サーヴァント',exact=True).fill('268')
        isolated.get_by_role('button',name='この内容で確定').click()
        expect(isolated.locator('#goalServant option')).to_have_text(['剣 検証サーヴァント','弓 テスト・アルトリア137'])
        goal_search=isolated.locator('#goalSearch')
        goal_class=isolated.locator('#goalClass')
        for query in ('あるとりあ','あ\u00ad\u00adるとりあ','アルトリア','ｱﾙﾄﾘｱ','テスト・アルトリア１３７'):
            goal_search.fill(query)
            expect(isolated.locator('#goalServant option')).to_have_text(['弓 テスト・アルトリア137'])
        goal_search.fill('あるとりあ')
        goal_class.select_option('剣')
        expect(isolated.locator('#goalServant')).to_be_disabled()
        expect(isolated.locator('#bulkApply')).to_be_disabled()
        expect(isolated.locator('#calculate')).to_be_enabled()
        goal_class.select_option('弓')
        expect(isolated.locator('#goalServant option')).to_have_text(['弓 テスト・アルトリア137'])
        expect(isolated.locator('#goalFilterCount')).to_have_text('1騎 ／ 全2騎')
        isolated.locator('.bulk-options summary').click()
        isolated.locator('#bulkFields').get_by_label('通常',exact=True).select_option('9')
        expect(isolated.locator('#bulkApply')).to_have_text('表示中の1騎に適用')
        isolated.locator('#bulkApply').click()
        expect(isolated.locator('#saveStatus')).to_have_text('自動保存済み')
        assert isolated.evaluate("""async () => Object.fromEntries((await (await import('./workflow-data.js')).readWorkflow())
          .plan.individuals.map(person=>[person.collectionNo,person.normalTargets]))""")=={'268':[10]*3,'137':[9]*3}
        isolated.locator('#clearGoalFilters').click()
        expect(isolated.locator('#goalServant option')).to_have_text(['剣 検証サーヴァント','弓 テスト・アルトリア137'])
        isolated.set_viewport_size({'width':320,'height':740})
        assert isolated.evaluate('document.documentElement.scrollWidth===innerWidth')
        isolated.set_viewport_size({'width':375,'height':812})
        isolated.locator('#goalServant').select_option('137')
        expect(isolated.get_by_label('通常スキル 3 現在')).to_have_value('10')
        isolated.get_by_label('通常スキル 3 目標').select_option('9')
        expect(isolated.locator('#saveStatus')).to_have_text('自動保存済み')
        assert isolated.evaluate("""async () => (await (await import('./workflow-data.js')).readWorkflow())
          .plan.individuals.find(person=>person.collectionNo==='137').normal""")==[None,None,None]
        isolated.locator('#calculate').click()
        expect(isolated.locator('#resultData li').filter(has_text='テスト・アルトリア137')).to_have_text('弓 テスト・アルトリア137 · 0 QP')
        expect(isolated.locator('#calculationStatus')).to_contain_text('まだ育成計画に保存されていません')
        isolated.locator('a[data-view="review"]').click()
        print('PASS 14 screenshots in one batch and maximum duplicate skill levels in review and calculation')
        with isolated.expect_file_chooser() as append_image:
            isolated.locator('#moreScreenshots').click()
        append_image.value.set_files({'name':'append-name.png','mimeType':'image/png','buffer':base64.b64decode(locked_grid)})
        expect(isolated.locator('#reviewStatus')).to_contain_text('1枚を追加')
        isolated.locator('#reviewTabs button[data-kind="append"]').click()
        append_row=isolated.locator('#reviewTable tbody tr').filter(has_text='テスト139')
        expect(append_row.locator('.table-row-button')).to_have_text('クラス不明 テスト139')
        expect(append_row.locator('.review-confirm')).to_have_count(0)
        isolated.locator('#reviewTabs button[data-kind="items"]').click()
        expect(isolated.locator('#reviewCounts')).to_have_text('要確認 0件 ／ 全0件')
        isolated.locator('#reviewTabs button[data-kind="append"]').click()
        isolated.locator('a[data-view="import"]').click()
        mixed_items=isolated.evaluate("""async encoded => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + encoded;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(image, 0, 0);
            ctx.drawImage(image, 616, 114, 420, 126, 180, 255, 420, 126);
            ctx.fillStyle = '#435b83';
            ctx.fillRect(310, 165, 278, 65);
            ctx.fillStyle = '#cec6a5';
            ctx.fillRect(746, 115, 278, 50);
            ctx.fillStyle = '#2fadcf';
            ctx.fillRect(625, 125, 98, 100);
            ctx.fillStyle = '#7537a2';
            ctx.fillRect(188, 265, 98, 100);
            const mixed = canvas.toDataURL().split(',')[1];
            const bytes = Uint8Array.from(atob(mixed), byte => byte.charCodeAt(0));
            const file = new File([bytes], 'mixed-items.png');
            const {imageDigest} = await import('./local-references.js');
            const {inspectScreenshot, emptyLearning} = await import('./workflow-images.js');
            const {applyVerifiedLearning} = await import('./verification-learning.js');
            const sha = await imageDigest(file);
            const first = (await inspectScreenshot(file, sha, emptyLearning(), 'items')).rows[0];
            await applyVerifiedLearning({...emptyLearning(), items: [
                {id:'701', label:'701', variant:first.key, sourceSha256:sha, feature:first.icon}
            ]});
            return mixed;
        }""",widescreen)
        isolated.locator('#screenshots').set_input_files({
            'name':'mixed-items.png','mimeType':'image/png','buffer':base64.b64decode(mixed_items)
        })
        expect(isolated.locator('#reviewNavUpdate')).to_be_visible()
        isolated.locator('a[data-view="review"]').click()
        items_tab=isolated.locator('#reviewTabs button[data-kind="items"]')
        expect(items_tab).to_have_attribute('aria-pressed','false')
        expect(items_tab).to_have_attribute('aria-label',re.compile('うち追加'))
        items_tab.click()
        expect(isolated.locator('#reviewUpdates')).to_contain_text('あとから要確認になった項目')
        review_items=isolated.locator('#reviewTable tbody tr')
        expect(review_items).to_have_count(3)
        expect(review_items.first.locator('.review-added')).to_have_text('追加')
        expect(review_items.last.locator('td').nth(1)).to_have_text('')
        expect(review_items.locator('.table-row-button')).to_have_text(
            ['素材を選ぶ','架空の素材（候補）','架空の素材'],timeout=25000)
        expect(review_items.nth(1).locator('.flag.review')).to_have_css('background-color','rgb(179, 38, 30)')
        expect(review_items.last.locator('.review-missing')).to_have_text('所持数未読')
        review_items.nth(1).locator('.review-operations').get_by_role('button',name='「架空の素材」で名前を確定').click()
        expect(isolated.locator('#rowEditor')).to_be_hidden()
        expect(review_items.locator('.table-row-button')).to_have_text(['素材を選ぶ','架空の素材'])
        print('PASS review puts items without a name candidate before candidate-only and missing-quantity rows')
        face_root=asset_host+'/JP/Faces/'
        atlas_catalog={'schemaVersion':1,'servants':{
            '268':['f_1001000.png','f_1001001.png','f_10013000.png'],
            '137':['f_2001000.png','f_2001001.png'],
        }}
        atlas_faces.update({
            face_root+'f_1001000.png':png(size=128),
            face_root+'f_1001001.png':png(variant=1,size=128),
            face_root+'f_10013000.png':png(variant=2,size=128),
            face_root+'f_2001000.png':png(size=128),
            face_root+'f_2001001.png':None,
        })
        start=len(api_calls)
        def import_for_atlas():
            isolated.locator('a[data-view="import"]').click()
            isolated.reload()
            expect(isolated.locator('#pick')).to_be_enabled()
            isolated.locator('#screenshots').set_input_files(synthetic)
            expect(isolated.locator('#openReview')).to_be_enabled()
            isolated.locator('#openReview').click()
        import_for_atlas()
        expect(isolated.locator('#atlasFaceStatus')).to_contain_text('顔見本1枚を取得できませんでした。')
        images=[url for _,url,_ in api_calls[start:] if url.startswith(face_root)]
        assert sorted(images)==sorted(atlas_faces),images
        atlas_faces[face_root+'f_2001001.png']=png(variant=1,size=128)
        start=len(api_calls)
        isolated.locator('#atlasFaceRetry').click()
        expect(isolated.locator('#atlasFaceStatus')).to_contain_text('Atlas Academyの顔見本を読み込みました。')
        assert [url for _,url,_ in api_calls[start:] if url.startswith(face_root)]==[face_root+'f_2001001.png']
        start=len(api_calls)
        import_for_atlas()
        expect(isolated.locator('#atlasFaceStatus')).to_contain_text('Atlas Academyの顔見本を読み込みました。')
        assert not [url for _,url,_ in api_calls[start:] if url.startswith(face_root)]
        assert isolated.evaluate("""async () => {
            const {readWorkflow}=await import('./workflow-data.js');
            return !(await readWorkflow()).learning.servants.some(ref=>ref.variant.startsWith('atlas-face:'));
        }""")
        isolated.locator('#settings').click()
        isolated.once('dialog',lambda d:d.accept())
        isolated.locator('#deleteSaved').click()
        expect(isolated.locator('#settingsStatus')).to_have_text('保存データを削除しました。')
        start=len(api_calls)
        isolated.reload()
        expect(isolated.locator('#importAtlasFaceStatus')).to_contain_text('Atlas Academyの顔見本を読み込みました。')
        assert not [url for _,url,_ in api_calls[start:] if url.startswith(face_root)]
        print('PASS Atlas gallery fetches ascensions and costumes automatically, retries failures and restores its own cache')

        simultaneous=b.new_context()
        simultaneous.route('**/*',app_route)
        first_tab,second_tab=simultaneous.new_page(),simultaneous.new_page()
        start=len(api_calls)
        for client in [first_tab,second_tab]:
            client.goto(origin+'/dist/index.html')
            expect(client.locator('#pick')).to_be_enabled()
        assert not [url for _,url,_ in api_calls[start:] if url.startswith(face_root)]
        for client in [first_tab,second_tab]:
            client.locator('#prepareAtlasFaces').click()
        for client in [first_tab,second_tab]:
            expect(client.locator('#importAtlasFaceStatus')).to_contain_text('顔見本を読み込みました')
        assert sorted(url for _,url,_ in api_calls[start:] if url.startswith(face_root))==sorted(atlas_faces)
        def loaded_faces(page):
            return page.evaluate("""async () => {
                const {loadAtlasFaceGallery}=await import('./atlas-face-gallery.js');
                const value=await loadAtlasFaceGallery(()=>{},new AbortController().signal);
                return [value.missing,value.partial,value.references.toSorted((a,b)=>a.variant.localeCompare(b.variant))];
            }""")
        original_faces=loaded_faces(first_tab)
        assert original_faces[:2]==[0,False] and len(original_faces[2])==5
        pack_catalog=json.dumps(atlas_catalog,ensure_ascii=False,separators=(',',':'))
        packed_bytes=base64.b64decode(first_tab.evaluate("""async ({catalog,images}) => {
            const {faceIconReference}=await import('./workflow-images.js');
            const {encodeAtlasFacePack}=await import('./atlas-face-pack.js');
            const faces=await Promise.all(images.map(async ([filename,data])=>{
                const file=new File([Uint8Array.from(atob(data),char=>char.charCodeAt(0))],filename);
                const {sourceSha256,feature}=await faceIconReference(file,'1');
                return {filename,sourceSha256,feature};
            }));
            const bytes=await encodeAtlasFacePack(catalog,faces);
            return btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(''));
        }""",{'catalog':pack_catalog, 'images':[
            [url.rsplit('/',1)[1],base64.b64encode(image).decode()] for url,image in atlas_faces.items()
        ]}))
        simultaneous.close()
        print('PASS cold access transfers no faces and concurrent tabs share one download')

        for served_pack in [packed_bytes,packed_bytes[:-1]]:
            packed_context=b.new_context()
            pack_requests=[]
            def pack_route(route):
                path=route.request.url
                if path==origin+'/dist/atlas-face-catalog.json':
                    route.fulfill(body=pack_catalog,content_type='application/json')
                elif path==origin+'/dist/atlas-face-pack.bin':
                    pack_requests.append(path)
                    route.fulfill(body=served_pack,content_type='application/octet-stream')
                else:
                    app_route(route)
            packed_context.route('**/*',pack_route)
            packed_page=packed_context.new_page()
            packed_page.goto(origin+'/dist/index.html')
            expect(packed_page.locator('#pick')).to_be_enabled()
            assert not pack_requests
            start=len(api_calls)
            assert loaded_faces(packed_page)==original_faces
            transferred=[url for _,url,_ in api_calls[start:] if url.startswith(face_root)]
            assert sorted(transferred)==([] if served_pack==packed_bytes else sorted(atlas_faces))
            packed_page.reload()
            assert loaded_faces(packed_page)==original_faces
            assert len(pack_requests)==1
            assert [url for _,url,_ in api_calls[start:] if url.startswith(face_root)]==transferred
            packed_context.close()
        print('PASS packed face references match full image downloads, cache correctly and fall back when corrupt')

        # Simulate a partial gallery selecting the wrong face until a missing costume arrives.
        atlas_faces[face_root+'f_2001001.png']=None
        recheck=b.new_context()
        recheck.route('**/*',app_route)
        recheck.route(origin+'/dist/review-work.js',lambda route:route.fulfill(
            content_type='text/javascript',body="""
            import {reviewInWorker as review} from './review-work.js?fixture';
            export * from './review-work.js?fixture';
            export async function reviewInWorker(job) {
                if (!job.servantNamesOnly || !job.atlasFaces?.length) return review(job);
                const code=job.atlasFacesPartial ? '137' : '268';
                return {learning:job.learning,pending:job.pending.map(row =>
                    ({...row,code:'',suggestedCode:code,candidateIds:[code]}))};
            }
            """))
        retry_faces=recheck.new_page()
        retry_faces.goto(origin+'/dist/index.html')
        expect(retry_faces.locator('#pick')).to_be_enabled()
        retry_faces.locator('#screenshots').set_input_files(synthetic)
        retry_faces.locator('#openReview').click()
        auto_faces=retry_faces.locator('#reviewTable .table-row-button')
        expect(auto_faces.first).to_have_text('弓 テスト・アルトリア137')
        atlas_faces[face_root+'f_2001001.png']=png(variant=1,size=128)
        retry_faces.locator('#atlasFaceRetry').click()
        expect(auto_faces.first).to_have_text('剣 検証サーヴァント')
        expect(auto_faces).to_have_count(1)
        recheck.close()
        print('PASS automatic identities are rechecked when a partial face gallery is completed')

        matching_atlas_face=isolated.evaluate("""async encoded => {
            const {inspectScreenshot, emptyLearning} = await import('./workflow-images.js');
            const {atlasPortraitRegion, portraitRegion} = await import('./servant-references.js');
            const bytes = Uint8Array.from(atob(encoded), byte => byte.charCodeAt(0));
            const file = new File([bytes], 'atlas-match.png');
            const {rows} = await inspectScreenshot(file, '0'.repeat(64), emptyLearning(), 'normal');
            const portrait = await createImageBitmap(file);
            const crop = portraitRegion(rows[0].bounds);
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 128;
            const {x,y,w,h} = atlasPortraitRegion(canvas.width);
            canvas.getContext('2d').drawImage(portrait,crop.x,crop.y,crop.w,crop.h,x,y,w,h);
            portrait.close();
            return canvas.toDataURL().split(',')[1];
        }""",base64.b64encode(synthetic['buffer']).decode())
        sample_inventory=isolated.evaluate("""async encoded => {
            const image=new Image();
            image.src='data:image/png;base64,'+encoded;
            await image.decode();
            const canvas=document.createElement('canvas');
            canvas.width=image.width;
            canvas.height=image.height;
            const ctx=canvas.getContext('2d');
            ctx.drawImage(image,0,0);
            ctx.fillStyle='#02a148';
            ctx.fillRect(185,119,110,116);
            const screenshot=canvas.toDataURL().split(',')[1];
            ctx.fillStyle='#ae2b84';
            ctx.fillRect(185,119,110,116);
            const openerShot=canvas.toDataURL().split(',')[1];
            canvas.width=canvas.height=128;
            ctx.fillStyle='#02a148';
            ctx.fillRect(0,0,128,128);
            const skillIcon=canvas.toDataURL().split(',')[1];
            ctx.fillStyle='#ae2b84';
            ctx.fillRect(0,0,128,128);
            return [screenshot,skillIcon,openerShot,canvas.toDataURL().split(',')[1]];
        }""",widescreen)
        material['icon']=asset_host+'/JP/Items/701.png'
        atlas_faces[material['icon']]=base64.b64decode(sample_inventory[1])
        atlas_directory_blocked=True
        variants=[f'f_{number}.png' for number in range(2002000,2002050)]
        atlas_catalog={'schemaVersion':1,'servants':{'137':variants},
                       'names':{'137':{'name':'カタログの名前','className':'archer'}}}
        atlas_faces.update({face_root+filename:base64.b64decode(matching_atlas_face) for filename in variants[:-1]})
        atlas_faces[face_root+variants[-1]]=None
        sparse_items=[{**material,'id':8100+i,'icon':f'{asset_host}/JP/Items/{8100+i}.png'} for i in range(19)]
        for entry in sparse_items:
            atlas_faces[entry['icon']]=png(size=64) if entry['id'] in {8105,8113} else None
        opener={'id':5000,'name':'クイック・コード・オープナー','type':'skillLvUp','uses':[],
                'background':'gold','icon':asset_host+'/JP/Items/5000.png'}
        atlas_faces[opener['icon']]=base64.b64decode(sample_inventory[3])
        routes['/export/JP/nice_item.json']=[*sparse_items,*routes['/export/JP/nice_item.json'],opener]
        fallback_workflow=b.new_context(viewport={'width':1200,'height':900})
        fallback_workflow.route('**/*',app_route)
        fallback_workflow.add_init_script('AbortSignal.any = undefined; AbortSignal.timeout = undefined; Worker = undefined;')
        fallback_app=fallback_workflow.new_page()
        fallback_app.on('pageerror',lambda e:errors.append(str(e)))
        fallback_app.goto(origin+'/dist/index.html')
        fallback_app.locator('#prepareAtlasFaces').click()
        expect(fallback_app.locator('#importAtlasFaceStatus')).to_contain_text('顔見本1枚を取得できませんでした。')
        expect(fallback_app.locator('#captures article')).to_have_count(0)
        start=len(api_calls)
        fallback_app.reload()
        expect(fallback_app.locator('#importAtlasFaceStatus')).to_contain_text('顔見本1枚を取得できませんでした。')
        assert [url for _,url,_ in api_calls[start:] if url.startswith(face_root)]==[face_root+variants[-1]]
        fallback_app.locator('#screenshots').set_input_files([synthetic, {
            'name':'inventory.png','mimeType':'image/png','buffer':base64.b64decode(sample_inventory[0])
        }])
        expect(fallback_app.locator('#openReview')).to_be_enabled()
        fallback_app.locator('#openReview').click()
        expect(fallback_app.locator('#atlasFaceStatus')).to_contain_text('顔見本1枚を取得できませんでした。')
        expect(fallback_app.locator('#reviewTable .table-row-button').filter(has_text='弓 カタログの名前').first).to_have_text('弓 カタログの名前')
        fallback_app.locator('#reviewTabs button[data-kind="items"]').click()
        item_rows=fallback_app.locator('#reviewTable tbody tr')
        expect(item_rows.locator('.table-row-button')).to_have_text(['素材を選ぶ','架空の素材'],timeout=25000)
        expect(item_rows.last).to_contain_text('自動照合')
        fallback_app.locator('a[data-view="goals"]').click()
        expect(fallback_app.locator('#goalServant')).to_have_value('137')
        expect(fallback_app.locator('#calculate')).to_be_enabled()
        fallback_app.locator('#calculate').click()
        expect(fallback_app.locator('#rowEditor')).to_be_hidden()
        expect(fallback_app.locator('#calculationStatus')).to_contain_text('計算できる枠がありません')
        fallback_app.locator('#estimateUnread').click()
        expect(fallback_app.locator('#resultData')).to_contain_text('計算対象 通常スキルのみ')
        expect(fallback_app.locator('#resultData li')).to_contain_text('弓 カタログの名前')
        expect(fallback_app.get_by_label('架空の素材の所持数',exact=True)).to_have_value('98')
        expect(fallback_app.locator('#retryCalculation')).to_have_text('再計算')
        fallback_app.locator('#retryCalculation').click()
        expect(fallback_app.locator('#resultData .metric')).to_have_count(0)
        fallback_app.get_by_role('button',name='未読をLv.1として見積もる').click()
        expect(fallback_app.locator('#resultData li')).to_contain_text('弓 カタログの名前')
        assert fallback_app.evaluate("""async () => {
            const {readWorkflow}=await import('./workflow-data.js');
            return !(await readWorkflow()).plan.individuals.length;
        }""")
        fallback_app.locator('a[data-view="review"]').click()
        confirm_name=fallback_app.get_by_role('button',name='「弓 カタログの名前」で名前を確定')
        fallback_app.locator('#reviewTabs button[data-kind="servant"]').click()
        expect(confirm_name).to_have_count(0)
        fallback_app.locator('#reviewTabs button[data-kind="normal"]').click()
        expect(confirm_name).to_have_count(0)
        expect(fallback_app.locator('#reviewTable .table-row-button').filter(has_text='弓 カタログの名前')).to_have_count(1)
        fallback_app.locator('#reviewTabs button[data-kind="items"]').click()
        confirm_material=fallback_app.get_by_role('button',name='「架空の素材」で名前を確定')
        expect(confirm_material).to_have_count(0)
        expect(item_rows.last).to_contain_text('自動照合')
        expect(item_rows.last.locator('td').nth(1)).to_have_text('98')
        with fallback_app.expect_file_chooser() as opener_image:
            fallback_app.locator('#moreScreenshots').click()
        opener_image.value.set_files({'name':'opener.png','mimeType':'image/png','buffer':base64.b64decode(sample_inventory[2])})
        opener_row=item_rows.filter(has_text=opener['name'])
        expect(opener_row).to_contain_text('自動照合')
        expect(opener_row.locator('td').nth(1)).to_have_text('98')
        expect(opener_row.locator('.review-confirm')).to_have_count(0)
        fallback_app.locator('#quickCalculate').click()
        fallback_app.locator('#estimateUnread').click()
        expect(fallback_app.locator('#resultData li')).to_contain_text('弓 カタログの名前')
        expect(fallback_app.locator('#resultData')).not_to_contain_text(opener['name'])
        atlas_verification=fallback_workflow.new_page()
        atlas_verification.goto(origin+'/dist/verification.html')
        atlas_verification.locator('#auditScreenshots').set_input_files(synthetic)
        atlas_editor=audit_repair(atlas_verification,atlas_verification.locator('.audit-card').first)
        expect(atlas_editor.locator('.audit-candidates').get_by_role('button',name='弓 カタログの名前').first).to_be_visible()
        fallback_workflow.close()
        print('PASS Atlas matches calculate without selecting a name, even with the name API unavailable')

        # The checker can finish filling the shared face cache after the main page's download fails.
        shared_workflow=b.new_context(viewport={'width':390,'height':844})
        faces_unavailable=True
        def shared_route(route):
            if faces_unavailable and route.request.url.startswith(face_root):
                route.abort()
            else:
                app_route(route)
        shared_workflow.route('**/*',shared_route)
        shared_main=shared_workflow.new_page()
        shared_main.goto(origin+'/dist/index.html')
        expect(shared_main.locator('#pick')).to_be_enabled()
        shared_main.locator('#screenshots').set_input_files(synthetic)
        expect(shared_main.locator('#openReview')).to_be_enabled()
        shared_main.locator('#openReview').click()
        expect(shared_main.locator('#atlasFaceRetry')).to_be_visible()
        shared_main.locator('#reviewTabs [data-kind="normal"]').click()
        shared_main.locator('#reviewTable .table-row-button').first.click()
        edit=shared_main.locator('#rowEditor')
        name=edit.get_by_label('サーヴァント',exact=True)
        level=edit.get_by_label('通常スキル 1',exact=True)
        name.fill('手入力')
        level.select_option('7')
        candidate=edit.get_by_role('button',name='弓 カタログの名前',exact=True)
        expect(candidate).to_have_count(0)
        faces_unavailable=False
        atlas_faces[face_root+variants[-1]]=base64.b64decode(matching_atlas_face)
        shared_check=shared_workflow.new_page()
        shared_check.goto(origin+'/dist/verification.html')
        shared_check.locator('#auditScreenshots').set_input_files(synthetic)
        shared_editor=audit_repair(shared_check,shared_check.locator('.audit-card').first)
        expect(shared_editor.locator('.audit-candidates').get_by_role('button',name='弓 カタログの名前').first).to_be_visible()
        expect(candidate).to_be_visible()
        expect(name).to_have_value('手入力')
        expect(level).to_have_value('7')
        candidate.click()
        expect(name).to_have_value('カタログの名前')
        expect(level).to_have_value('7')
        shared_workflow.close()
        print('PASS checker cache recovery refreshes candidates in the open main editor and keeps manual edits')

        atlas_directory_blocked=False
        quick_workflow=b.new_context(viewport={'width':375,'height':812},accept_downloads=True)
        quick_workflow.route('**/*',app_route)
        quick_workflow.route(origin+'/dist/review-work.js',lambda route:route.fulfill(
            content_type='text/javascript',body="""
            import {reviewInWorker as review} from './review-work.js?fixture';
            export * from './review-work.js?fixture';
            export async function reviewInWorker(input) {
                if (input.edits.length && window.holdReviewEdit) {
                    window.holdReviewEdit=false;
                    await new Promise(resolve=>{window.finishReviewEdit=resolve;});
                }
                return review(input);
            }
            """))
        quick_workflow.route(origin+'/dist/workflow-data.js',lambda route:route.fulfill(
            content_type='text/javascript',body="""
            import {saveWorkflow as write} from './workflow-data.js?fixture';
            export * from './workflow-data.js?fixture';
            export async function saveWorkflow(...args) {
                window.workflowWriteAttempts=(window.workflowWriteAttempts ?? 0)+1;
                if (window.holdNextWorkflowWrite) {
                    window.holdNextWorkflowWrite=false;
                    window.heldWorkflowWrites=(window.heldWorkflowWrites ?? 0)+1;
                    const accept=await new Promise(resolve=>{window.finishWorkflowWrite=resolve;});
                    if (!accept) {
                        const put=IDBObjectStore.prototype.put;
                        IDBObjectStore.prototype.put=function(...entry) {
                            const request=put.apply(this,entry);
                            if (entry[1]==='skill-workflow-v1') this.transaction.abort();
                            return request;
                        };
                        try { return await write(...args); }
                        finally { IDBObjectStore.prototype.put=put; }
                    }
                }
                return write(...args);
            }
            """))
        quick_workflow.route(origin+'/dist/workflow-images.js',lambda route:route.fulfill(
            content_type='text/javascript',body="""
            import {inspectScreenshot as inspect} from './workflow-images.js?fixture';
            export * from './workflow-images.js?fixture';
            export async function inspectScreenshot(file,...args) {
                const capture=await inspect(file,...args);
                if (file.name==='approve-stock.png') capture.rows.forEach(row => {
                    Object.assign(row,{code:'701',count:null,countCandidate:0});
                });
                if (file.name==='sequence-stock.png') capture.rows.forEach((row,i) => {
                    Object.assign(row,{code:i===0?'701':'7030',count:null,countCandidate:undefined,
                        numberOptions:[],enlargedNumberOptions:[],glyphs:undefined});
                });
                if (file.name==='check-candidates.png' || file.name==='calculate-candidates.png') {
                    capture.rows.length=1;
                    const calculator=file.name==='calculate-candidates.png';
                    Object.assign(capture.rows[0],{code:calculator?'268':'',suggestedCode:undefined,
                        exactReference:calculator,candidateIds:['268','140'],
                        values:[4,null,9],readLevels:[4,null,9],levelCandidates:[null,[6,8],null]});
                    if (calculator) {
                        const row=capture.rows[0];
                        capture.rows.push({...row,key:row.key+':second',column:row.column+1,
                            values:[4,4,9],readLevels:[4,4,9],levelCandidates:[]});
                    }
                }
                if (file.name==='unread-levels.png') {
                    capture.rows.length=1;
                    Object.assign(capture.rows[0],{code:'268',suggestedCode:undefined,exactReference:true,
                        values:[null,null,9],readLevels:[null,null,9],levelCandidates:[]});
                }
                const comparisonLevels={'saved-lower.png':[9,9,9,6,5], 'saved-other.png':[9,9,9,5,5],
                    'saved-higher.png':[9,9,9,8,8]};
                const observed=comparisonLevels[file.name];
                if (observed) {
                    capture.screen='append';
                    capture.rows.length=1;
                    Object.assign(capture.rows[0],{screen:'append',code:'268',suggestedCode:undefined,exactReference:true,
                        values:observed,readLevels:[...observed],levelCandidates:[]});
                }
                if (file.name==='saved-stock.png') {
                    capture.rows.length=1;
                    Object.assign(capture.rows[0],{code:'701',count:2});
                }
                if (file.name==='provisional-levels.png') {
                    capture.rows.length=1;
                    Object.assign(capture.rows[0],{code:'',suggestedCode:'268',portrait:undefined,
                        values:[6,4,9],readLevels:[6,4,9],levelCandidates:[]});
                }
                if (file.name==='reached-levels.png' || file.name==='other-unknown-levels.png') {
                    const reached=file.name==='reached-levels.png';
                    const values=reached ? [10,7,6] : [null,null,null];
                    capture.rows.length=1;
                    Object.assign(capture.rows[0],{code:'',suggestedCode:reached?'268':'137',portrait:undefined,
                        values,readLevels:values,levelCandidates:[]});
                }
                if (file.name==='reading-fill-current.png') {
                    const values=[10,7,6];
                    capture.rows.length=1;
                    Object.assign(capture.rows[0],{code:'',suggestedCode:'268',exactReference:false,portrait:undefined,
                        values,readLevels:values,levelCandidates:[]});
                }
                if (file.name==='provisional-stock.png') {
                    capture.rows.length=1;
                    Object.assign(capture.rows[0],{code:'',suggestedCode:'701',count:0,icon:undefined});
                }
                if (file.name==='stock-update-a.png' && window.holdStockRead)
                    await new Promise(resolve=>{window.finishStockRead=resolve;});
                const update={
                    'stock-pending-only.png': [['7101',null]],
                    'stock-update-a.png': [['701',4],['7030',2],['7020',0],['7001',100],['7101',null,2],['7021',5]],
                    'stock-update-b.png': [['7021',8],['7022',9],['7023',8,8,true],['7024',9],['7025',12],['',17],['701',4]],
                    'stock-equal-a.png': [['7001',100],['701',4],['7024',9]],
                    'stock-equal-b.png': [['7001',80]],
                    'stock-update-new.png': [['701',2]],
                }[file.name];
                if (update && capture.screen==='items') {
                    const row=capture.rows[0];
                    capture.rows=update.map(([code,count,countCandidate,countDisagrees],column)=>({...row,
                        key:row.key+':update:'+column,column,code,count,countCandidate,countDisagrees,
                        suggestedCode:undefined,materialCandidateIds:[],atlasIcon:undefined,namePreview:undefined}));
                }
                return capture;
            }
            """))
        quick=quick_workflow.new_page()
        quick.on('pageerror',lambda e:errors.append(str(e)))
        quick.goto(origin+'/dist/index.html')
        quick.locator('#screenshots').set_input_files({
            'name':'approve-stock.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)
        })
        quick.locator('#openReview').click()
        approve=quick.get_by_role('button',name='「架空の素材」の所持数 0 を確定')
        expect(approve).to_be_visible()
        expect(quick.locator('#reviewTable')).to_contain_text('0（候補）')
        approve.click()
        expect(quick.locator('#rowEditor')).to_be_hidden()
        expect(quick.locator('#reviewTable .flag')).to_have_text('確認済み')
        expect(quick.locator('#reviewTable td').nth(1)).to_have_text('0')
        expect(approve).to_have_count(0)

        quick.locator('a[data-view="import"]').click()
        quick.locator('#screenshots').set_input_files({**synthetic,'name':'calculate-candidates.png'})
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 2枚')
        quick.locator('#openPendingReview').click()
        expect(quick.locator('#reviewOnlyPending')).to_be_checked()
        expect(quick.locator('#reviewTabs button[data-kind="normal"]')).to_have_attribute('aria-pressed','true')
        quick.locator('#quickCalculate').click()
        expect(quick.locator('#calculationStatus')).to_contain_text('計算できた枠は 2 / 3 枠です')
        expect(quick.locator('#calculationStatus')).to_contain_text('確認待ちの通常スキル1枠は集計外です')
        expect(quick.locator('#resultData')).to_contain_text('必要QP 700')
        expect(quick.get_by_role('button',name='表示した読取値を育成計画に保存')).to_have_count(0)
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み',use_inner_text=False)
        assert quick.evaluate("""async () => (await (await import('./workflow-data.js')).readWorkflow())
          .plan.individuals.find(person=>person.collectionNo==='268').normal""")==[4,None,9]
        quick.locator('#reviewCalculation').click()
        expect(quick.locator('#reviewOnlyPending')).to_be_checked()
        quick.locator('#reviewTabs button[data-kind="normal"]').click()
        quick.locator('#reviewTable .table-row-button').first.click()
        editor=quick.locator('#rowEditor')
        editor.get_by_label('通常スキル 2',exact=True).select_option('6')
        quick.evaluate('window.holdReviewEdit=true')
        editor.get_by_role('button',name='確定して再計算').click()
        quick.wait_for_function('typeof window.finishReviewEdit === "function"')
        expect(quick.locator('#reviewStatus')).to_contain_text('修正内容を反映しています')
        expect(quick.locator('#results')).to_be_hidden()
        quick.evaluate('window.finishReviewEdit()')
        expect(quick.locator('#resultData')).to_contain_text('必要QP 1,100')
        expect(quick.locator('#calculationStatus')).to_have_text('')

        # One absent value and one saved value, both unread in the new image.
        quick.goto(origin+'/dist/index.html')
        quick.locator('#settings').click()
        quick.once('dialog',lambda dialog:dialog.accept())
        unread_plan={**empty,'individuals':[{'individualId':'svt-268','collectionNo':'268',
            'normal':[None,6,9],'normalTargets':[10,10,10],
            'append':[0,None,None,None,None],'appendTargets':[10]*5}]}
        quick.locator('#backupIn').set_input_files(json_input(unread_plan))
        expect(quick.locator('#settingsStatus')).to_contain_text('計画を読み込みました')
        quick.keyboard.press('Escape')
        quick.locator('#screenshots').set_input_files({**synthetic,'name':'unread-levels.png'})
        quick.locator('#openReview').click()
        quick.locator('#quickCalculate').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 500')
        expect(quick.locator('#calculationStatus')).to_contain_text('部分集計。計算できた枠は 2 / 3 枠です')
        expect(quick.locator('#calculationStatus')).to_contain_text('未読・未入力の1枠は要確認')
        expect(quick.locator('#calculationStatus')).to_contain_text('画像で未読の1枠は、保存済みレベル')
        quick.get_by_role('button',name='現在レベルを確認').click()
        expect(quick.get_by_label('通常スキル 1 現在',exact=True)).to_be_focused()
        quick.locator('a[data-view="results"]').click()
        quick.get_by_role('button',name='未読をLv.1として見積もる').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 1,400')
        expect(quick.locator('#calculationStatus')).to_contain_text('見積もり。現在レベルが未読・未入力の1枠')
        quick.locator('#settings').click()
        with quick.expect_download() as backup:
            quick.locator('#backupOut').click()
        assert json.loads(backup.value.path().read_bytes())['individuals'][0]['normal']==[None,6,9]
        quick.keyboard.press('Escape')
        quick.get_by_role('button',name='見積もりをやめる').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 500')
        expect(quick.locator('#calculationStatus')).to_contain_text('部分集計')
        quick.locator('a[data-view="import"]').click()
        quick.locator('#screenshots').set_input_files({
            'name':'additional-stock.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)
        })
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 2枚')
        quick.locator('a[data-view="results"]').click()
        expect(quick.locator('#calculationStatus')).to_contain_text('もう一度計算してください')
        expect(quick.locator('#resultData .metric')).to_have_count(0)
        quick.locator('a[data-view="goals"]').click()
        quick.locator('#goalScope').select_option('append')
        quick.locator('#calculate').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 1,800')
        expect(quick.locator('#calculationStatus')).to_contain_text('計算できた枠は 1 / 5 枠です')
        quick.get_by_role('button',name='現在レベルを確認').click()
        expect(quick.get_by_label('アペンドスキル 2 現在',exact=True)).to_be_focused()
        quick.get_by_label('アペンドスキル 1 現在',exact=True).select_option('')
        quick.locator('#calculate').click()
        expect(quick.locator('#calculationStatus')).to_contain_text('計算できる枠がありません')
        expect(quick.locator('#resultData .metric')).to_have_count(0)
        quick.locator('#estimateUnread').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 9,000')
        expect(quick.locator('#calculationStatus')).to_contain_text('未読・未入力の5枠は、Lv.1と仮定')
        print('PASS partial calculation, explicit Lv.1 estimate, saved levels and review navigation')

        # Saved append levels and stock stay authoritative until explicitly changed.
        servant_path='/nice/JP/servant/268'
        previous_catalog=routes[servant_path]
        routes[servant_path]={**previous_catalog,'appendSkillMaterials':{
            level:{**step,'items':[{'item':material,'amount':2}]} for level,step in append.items()
        }}
        saved_plan={**empty,'stock':{'701':3},'individuals':[{
            **unread_plan['individuals'][0],'append':[9,9,9,8,8],'appendTargets':[9]*5
        }]}
        def saved_totals(required, owned, shortage):
            row=quick.locator('#resultData .stock-panel tbody tr').filter(has_text='架空の素材')
            expect(row.locator('td').nth(1)).to_have_text(str(required))
            expect(row.locator('input')).to_have_value(str(owned))
            expect(row.locator('td').nth(3)).to_have_text(str(shortage))
        def saved_photo(name, marker, base=synthetic):
            data=base['buffer']
            tag=b'case\0'+marker
            chunk=b'tEXt'+tag
            return {**base,'name':name,'buffer':data[:-12]+struct.pack('>I',len(tag))+chunk+
                    struct.pack('>I',zlib.crc32(chunk)&0xffffffff)+data[-12:]}
        first=saved_photo('saved-lower.png',b'one')
        other=saved_photo('saved-other.png',b'two')
        higher=saved_photo('saved-higher.png',b'three')
        duplicate={**first,'name':'same-screenshot.png'}
        quick.goto(origin+'/dist/index.html')
        quick.locator('#settings').click()
        quick.once('dialog',lambda dialog:dialog.accept())
        quick.locator('#backupIn').set_input_files(json_input(saved_plan))
        expect(quick.locator('#settingsStatus')).to_contain_text('計画を読み込みました')
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み')
        quick.keyboard.press('Escape')
        for images in [[first,other,duplicate], [other,first,duplicate]]:
            quick.goto(origin+'/dist/index.html')
            expect(quick.locator('#pick')).to_be_enabled()
            quick.locator('#screenshots').set_input_files(images)
            expect(quick.locator('#intakeStatus')).to_contain_text('同じ画像1枚を除外')
            quick.locator('#openPendingReview').click()
            expect(quick.locator('#reviewTable')).to_contain_text('保存 Lv.8 ／ 画像 Lv.6')
            expect(quick.locator('#reviewTable')).to_contain_text('保存 Lv.8 ／ 画像 Lv.5')
            quick.locator('#quickCalculate').click()
            expect(quick.locator('#calculationStatus')).to_contain_text('画像と値が異なるスキル2枠')
            saved_totals(4,3,1)
            expect(quick.locator('#saveStatus')).to_have_text('自動保存済み',use_inner_text=False)
        quick.locator('#reviewCalculation').click()
        quick.get_by_role('button',name='育成目標で確認').click()
        expect(quick.get_by_label('アペンドスキル 4 現在')).to_have_value('8')
        quick.get_by_label('アペンドスキル 4 現在').select_option('6')
        quick.get_by_label('アペンドスキル 5 現在').select_option('5')
        expect(quick.get_by_label('アペンドスキル 4 目標')).to_have_value('9')
        quick.locator('#calculate').click()
        saved_totals(14,3,11)
        quick.get_by_label('架空の素材の所持数').fill('4')
        quick.get_by_label('架空の素材の所持数').press('Tab')
        saved_totals(14,4,10)
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み',use_inner_text=False)

        quick.goto(origin+'/dist/index.html#goals')
        expect(quick.get_by_label('アペンドスキル 4 現在')).to_have_value('6')
        expect(quick.get_by_label('アペンドスキル 5 現在')).to_have_value('5')
        expect(quick.get_by_label('アペンドスキル 4 目標')).to_have_value('9')
        expect(quick.locator('#goalScope option').first).to_have_text('自動（アペンドスキルのみ）')
        quick.locator('a[data-view="import"]').click()
        quick.locator('#screenshots').set_input_files([higher,{
            'name':'saved-stock.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)
        }])
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 2枚')
        quick.locator('#openPendingReview').click()
        expect(quick.locator('#reviewTable')).to_contain_text('保存 Lv.6 ／ 画像 Lv.8')
        quick.locator('#reviewTabs button[data-kind="items"]').click()
        expect(quick.locator('#reviewTable')).to_contain_text('保存 4 ／ 画像 2')
        quick.locator('#quickCalculate').click()
        expect(quick.locator('#calculationStatus')).to_contain_text('画像と値が異なる素材1件')
        saved_totals(14,4,10)
        quick.locator('#reviewCalculation').click()
        quick.locator('#reviewTabs button[data-kind="items"]').click()
        quick.locator('#reviewTable .table-row-button').click()
        expect(quick.locator('#rowEditor')).to_contain_text('確定すると保存済みの所持数を更新します')
        quick.get_by_role('button',name='確定して再計算').click()
        saved_totals(14,2,12)
        routes[servant_path]=previous_catalog
        print('PASS saved level and stock differences, duplicate and reversed imports, deliberate edits and restore')

        quick.goto(origin+'/dist/index.html#goals')
        quick.reload()
        quick.locator('#settings').click()
        quick.once('dialog',lambda dialog:dialog.accept())
        owned_plan={**empty,'stock':{'701':3},'individuals':[{
            **unread_plan['individuals'][0],'normal':[6,10,10],'append':[1,10,10,10,10]
        }]}
        quick.locator('#backupIn').set_input_files(json_input(owned_plan))
        expect(quick.locator('#settingsStatus')).to_contain_text('計画を読み込みました')
        quick.keyboard.press('Escape')
        quick.set_viewport_size({'width':320,'height':740})
        owned_panel=quick.locator('#ownedServantControls')
        owned_panel.locator('details.owned-servants > summary').click()
        quick.once('dialog',lambda dialog:dialog.accept())
        owned_panel.get_by_role('button',name='現在値で1騎目を登録').click()
        quick.once('dialog',lambda dialog:dialog.accept())
        owned_panel.get_by_role('button',name='別個体を追加').click()
        owned_checks=owned_panel.locator('[data-owned-copy]')
        expect(owned_checks).to_have_count(2)
        expect(owned_checks.first).not_to_be_checked()
        expect(owned_panel).to_contain_text('育成する個体を選んでください')
        second_editor=owned_panel.locator('[data-owned-editor]').nth(1)
        for mode,values in [('normal',[8,10,10]),('append',[10]*5)]:
            for slot,value in enumerate(values,1):
                second_editor.locator(f'[data-owned-mode="{mode}"][data-owned-slot="{slot}"][data-owned-field="current"]').select_option(str(value))
        second_editor.get_by_role('button',name='個体を保存').click()
        expect(owned_checks.nth(1)).to_be_checked()
        expect(owned_checks.first).not_to_be_checked()
        assert quick.evaluate('document.documentElement.scrollWidth===innerWidth')
        quick.locator('#calculate').click()
        saved_totals(2,3,0)
        expect(quick.locator('#resultData')).to_contain_text('必要QP 200')
        expect(quick.locator('#servantBreakdown')).to_contain_text('（2騎目）',use_inner_text=False)

        quick.locator('a[data-view="goals"]').click()
        owned_checks.first.check()
        owned_checks.nth(1).uncheck()
        quick.locator('#calculate').click()
        saved_totals(4,3,1)
        expect(quick.locator('#resultData')).to_contain_text('必要QP 2,200')
        quick.locator('a[data-view="goals"]').click()
        owned_checks.nth(1).check()
        quick.locator('#calculate').click()
        saved_totals(6,3,3)
        expect(quick.locator('#resultData')).to_contain_text('必要QP 2,400')
        expect(quick.locator('#servantBreakdown .servant-result')).to_have_count(2)
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み',use_inner_text=False)
        quick.reload()
        quick.locator('a[data-view="goals"]').click()
        owned_panel.locator('details.owned-servants > summary').click()
        expect(owned_checks.first).to_be_checked()
        expect(owned_checks.nth(1)).to_be_checked()
        second_editor.locator('summary').click()
        second_editor.get_by_label('2騎目 通常スキルの個体別目標').check()
        second_editor.locator('[data-owned-mode="normal"][data-owned-slot="1"][data-owned-field="target"]').select_option('9')
        second_editor.get_by_role('button',name='個体を保存').click()
        quick.locator('#calculate').click()
        saved_totals(5,3,2)

        quick.locator('a[data-view="import"]').click()
        quick.locator('#screenshots').set_input_files([first,duplicate,
            saved_photo('provisional-levels.png',b'owned-normal')])
        expect(quick.locator('#intakeStatus')).to_contain_text('同じ画像1枚を除外')
        quick.locator('a[data-view="goals"]').click()
        expect(owned_checks).to_have_count(2)
        first_editor=owned_panel.locator('[data-owned-editor]').first
        first_editor.locator('summary').click()
        for mode,filename in [('normal','provisional-levels.png'),('append','saved-lower.png')]:
            source=first_editor.locator(f'[data-owned-source="{mode}"]')
            chosen=source.locator('option').filter(has_text=filename).get_attribute('value')
            source.select_option(chosen)
            source.locator('xpath=ancestor::fieldset').get_by_role('button',name='画像の値を反映').click()
        first_editor.get_by_role('button',name='個体を保存').click()
        for mode in ['normal','append']:
            expect(second_editor.locator(f'[data-owned-source="{mode}"] option')).to_have_count(0)
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み')
        quick.locator('#settings').click()
        with quick.expect_download() as owned_download:
            quick.locator('#backupOut').click()
        owned_backup=json.loads(owned_download.value.path().read_bytes())
        assert len(owned_backup['ownedGroups']['268']['selected'])==2
        restored_copy=owned_backup['ownedGroups']['268']['copies'][0]
        assert restored_copy['normal']==[6,4,9] and restored_copy['append']==[9,9,9,6,5]
        assert 'normalSource' in restored_copy and 'appendSource' in restored_copy
        quick.once('dialog',lambda dialog:dialog.accept())
        quick.locator('#backupIn').set_input_files(json_input(owned_backup))
        expect(quick.locator('#settingsStatus')).to_contain_text('計画を読み込みました')
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み')
        quick.keyboard.press('Escape')
        quick.reload()
        expect(owned_panel.locator('summary').first).to_contain_text('計算対象 2騎')
        quick.set_viewport_size({'width':375,'height':812})
        print('PASS per-servant copy selection, shared stock, separate image assignments, targets and plan restore')

        def persisted_skill_plan():
            return quick.evaluate("""async () => (await (await import('./workflow-data.js')).readWorkflow()).plan""")

        quick.locator('a[data-view="import"]').click()
        quick.locator('#screenshots').set_input_files(saved_photo('saved-higher.png',b'direct copy update'))
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 1枚')
        quick.locator('#openReview').click()
        quick.locator('#reviewTable').get_by_role('button',name='現在レベルを更新').click()
        update=quick.locator('#skillUpdateDialog')
        expect(update.get_by_role('button',name='更新して保存')).to_be_disabled()
        update.get_by_label('反映先の個体').select_option(owned_backup['ownedGroups']['268']['copies'][0]['id'])
        expect(update.locator('tbody tr').first.locator('td')).to_have_text(['4枠','Lv.6','Lv.8'])
        quick.evaluate('window.holdNextWorkflowWrite=true; window.finishWorkflowWrite=undefined;')
        update.get_by_role('button',name='更新して保存').click()
        quick.wait_for_function('typeof window.finishWorkflowWrite === "function"')
        quick.evaluate('window.finishWorkflowWrite(false)')
        expect(update.locator('#skillUpdateStatus')).to_contain_text('現在レベルを保存できませんでした')
        assert persisted_skill_plan()['ownedGroups']['268']==owned_backup['ownedGroups']['268']
        update.get_by_role('button',name='更新して保存').click()
        expect(update).to_be_hidden()
        expect(quick.locator('#reviewStatus')).to_contain_text('2枠の現在レベルを保存しました')
        expect(quick.locator('#reviewTable').get_by_role('button',name='現在レベルを更新')).to_have_count(0)
        quick.reload()
        restored=persisted_skill_plan()['ownedGroups']['268']
        assert restored['copies'][0]['append']==[9,9,9,8,8]
        assert restored['copies'][1]==owned_backup['ownedGroups']['268']['copies'][1]
        assert restored['selected']==owned_backup['ownedGroups']['268']['selected']
        print('PASS update a selected existing copy from Review, retry failed save and reject source reuse')

        quick.goto(origin+'/dist/index.html')
        quick.locator('#settings').click()
        quick.once('dialog',lambda dialog:dialog.accept())
        fill_plan={**empty,'individuals':[{
            **unread_plan['individuals'][0],'normal':[8,3,9],'normalTargets':[9,7,10]
        }]}
        quick.locator('#backupIn').set_input_files(json_input(fill_plan))
        expect(quick.locator('#settingsStatus')).to_contain_text('計画を読み込みました')
        quick.keyboard.press('Escape')
        quick.locator('#screenshots').set_input_files(saved_photo('reading-fill-current.png',b'fill cleared slot'))
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 1枚')
        quick.locator('a[data-view="goals"]').click()
        quick.get_by_label('通常スキル 1 現在',exact=True).select_option('')
        quick.get_by_role('button',name='画像の値で空欄を埋める').click()
        expect(update.locator('tbody tr')).to_have_count(1)
        expect(update.locator('tbody tr td')).to_have_text(['1枠','未入力','Lv.10'])
        expect(update.get_by_role('button',name='更新して保存')).to_be_disabled()
        update.get_by_label('画像のサーヴァント名を確認しました').check()
        update.get_by_role('button',name='更新して保存').click()
        expect(update).to_be_hidden()
        quick.reload()
        restored=persisted_skill_plan()['individuals'][0]
        assert restored['normal']==[10,3,9] and restored['normalTargets']==[9,7,10]
        assert quick.evaluate("""async () => !(await (await import('./workflow-data.js')).readWorkflow()).clearedSlots.includes('268:normal:1')""")
        print('PASS fill a cleared slot from Goals without overwriting other levels or targets')

        quick.goto(origin+'/dist/index.html')
        quick.locator('#settings').click()
        quick.once('dialog',lambda dialog:dialog.accept())
        reached_plan={**empty,'individuals':[{
            **unread_plan['individuals'][0],'normal':[None]*3,'normalTargets':[9,7,10]
        }]}
        quick.locator('#backupIn').set_input_files(json_input(reached_plan))
        expect(quick.locator('#settingsStatus')).to_contain_text('計画を読み込みました')
        quick.keyboard.press('Escape')
        quick.locator('#screenshots').set_input_files([
            saved_photo('reached-levels.png',b'reached goals'), saved_photo('other-unknown-levels.png',b'unknown servant levels'),
            {'name':'provisional-stock.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)},
        ])
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 3枚')
        quick.locator('a[data-view="goals"]').click()
        quick.locator('#calculate').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 400')
        expect(quick.locator('#calculationStatus')).to_contain_text('計算できた枠は 3 / 6 枠です')
        saved_totals(4,0,4)
        reached_save=quick.locator('#resultReadingSave')
        reached_save.get_by_text('目標到達済みの読取値（スキル2枠）',exact=True).click()
        expect(reached_save.locator('li')).to_have_count(2)
        expect(reached_save.locator('li').first).to_contain_text('通常スキル 1　Lv.10')
        expect(reached_save.locator('li').nth(1)).to_contain_text('通常スキル 2　Lv.7')
        reached_save.get_by_role('button',name='表示した読取値を育成計画に保存').click()
        expect(reached_save).to_contain_text('スキル2枠を育成計画に保存しました')
        assert quick.evaluate("""async () => (await (await import('./workflow-data.js')).readWorkflow()).plan.stock['701'] == null""")
        expect(quick.locator('#calculationStatus')).to_contain_text('画像から計算した1枠のレベルは、まだ育成計画に保存されていません。')
        expect(quick.locator('#resultData')).to_contain_text('必要QP 400')
        quick.locator('a[data-view="goals"]').click()
        quick.reload()
        quick.locator('#goalServant').select_option('268')
        for slot,value in enumerate(['10','7',''],1):
            expect(quick.get_by_label(f'通常スキル {slot} 現在',exact=True)).to_have_value(value)
        print('PASS current levels at and above the goal can be saved during a partial calculation')

        quick.goto(origin+'/dist/index.html')
        quick.locator('#settings').click()
        quick.once('dialog',lambda dialog:dialog.accept())
        partial_plan={**empty,'individuals':[{**unread_plan['individuals'][0],'normal':[8,None,9]}]}
        quick.locator('#backupIn').set_input_files(json_input(partial_plan))
        expect(quick.locator('#settingsStatus')).to_contain_text('計画を読み込みました')
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み')
        quick.keyboard.press('Escape')
        quick.locator('#screenshots').set_input_files(saved_photo('provisional-levels.png',b'mixed'))
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 1枚')
        quick.locator('a[data-view="goals"]').click()
        expect(quick.get_by_label('通常スキル 2 現在')).to_have_value('4')
        quick.get_by_label('通常スキル 1 現在').select_option('')
        quick.locator('a[data-view="review"]').click()
        quick.locator('a[data-view="goals"]').click()
        expect(quick.get_by_label('通常スキル 1 現在')).to_have_value('')
        expect(quick.get_by_label('通常スキル 2 現在')).to_have_value('4')
        quick.locator('#calculate').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 700')
        expect(quick.locator('#calculationStatus')).to_contain_text('未読・未入力の1枠')
        quick.locator('a[data-view="import"]').click()
        quick.locator('#screenshots').set_input_files([
            saved_photo('provisional-levels.png',b'mixed again'),
            {'name':'provisional-stock.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)},
        ])
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 3枚')
        quick.locator('a[data-view="goals"]').click()
        expect(quick.get_by_label('通常スキル 1 現在')).to_have_value('')
        expect(quick.get_by_label('通常スキル 2 現在')).to_have_value('4')
        print('PASS clearing one current-level slot preserves other unsaved levels and calculation')

        quick.locator('#calculate').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 700')
        saved_totals(7,0,7)
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み',use_inner_text=False)
        def stored_readings():
            return quick.evaluate("""async () => (await (await import('./workflow-data.js')).readWorkflow()).plan""")
        assert stored_readings()['individuals'][0]['normal']==[None,None,9]
        assert stored_readings()['stock'].get('701') is None
        save_readings=quick.locator('#resultReadingSave')
        save_readings.get_by_text('未保存の読取値（スキル1枠・素材1種類）').click()
        expect(save_readings).to_contain_text('通常スキル 2　Lv.4')
        expect(save_readings).to_contain_text('架空の素材　0個')
        expect(save_readings).not_to_contain_text('通常スキル 1')
        assert quick.evaluate('document.documentElement.scrollWidth===innerWidth')
        save_button=save_readings.get_by_role('button',name='表示した読取値を育成計画に保存')
        def hold_reading_save():
            attempts=quick.evaluate('window.workflowWriteAttempts')
            quick.evaluate('window.holdNextWorkflowWrite=true; window.finishWorkflowWrite=undefined;')
            save_button.evaluate('button => { button.click(); button.click(); }')
            quick.wait_for_function('typeof window.finishWorkflowWrite === "function"')
            expect(save_readings.get_by_role('button',name='保存中…')).to_be_disabled()
            return attempts
        attempts=hold_reading_save()
        quick.evaluate('window.finishWorkflowWrite(false)')
        expect(save_readings).to_contain_text('読取値を保存できませんでした')
        assert quick.evaluate('window.workflowWriteAttempts')==attempts+1
        quick.locator('a[data-view="goals"]').click()
        expect(quick.get_by_label('通常スキル 2 現在')).to_have_value('4')
        quick.locator('#calculate').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 700')
        expect(save_readings).to_contain_text('スキル1枠・素材1種類')
        assert stored_readings()['individuals'][0]['normal']==[None,None,9]
        assert stored_readings()['stock'].get('701') is None

        quick.reload()
        quick.locator('a[data-view="goals"]').click()
        expect(quick.get_by_label('通常スキル 2 現在')).to_have_value('')
        expect(quick.locator('#captures article')).to_have_count(0)
        quick.locator('a[data-view="import"]').click()
        quick.locator('#screenshots').set_input_files([
            saved_photo('provisional-levels.png',b'after failed save'),
            {'name':'provisional-stock.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)},
        ])
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 2枚')
        quick.locator('a[data-view="goals"]').click()
        quick.locator('#calculate').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 700')
        save_readings.get_by_text('未保存の読取値（スキル1枠・素材1種類）').click()
        hold_reading_save()
        quick.evaluate('window.finishWorkflowWrite(false)')
        expect(save_readings).to_contain_text('読取値を保存できませんでした')
        save_readings.get_by_role('button',name='表示した読取値を育成計画に保存').click()
        expect(save_readings).to_contain_text('スキル1枠・素材1種類を育成計画に保存しました')
        expect(quick.locator('#calculationStatus')).not_to_contain_text('まだ育成計画に保存されていません')
        assert stored_readings()['individuals'][0]['normal']==[None,4,9]
        assert stored_readings()['stock']['701']==0

        quick.goto(origin+'/dist/index.html#goals')
        quick.reload()
        expect(quick.locator('#captures article')).to_have_count(0)
        expect(quick.get_by_label('通常スキル 1 現在')).to_have_value('')
        expect(quick.get_by_label('通常スキル 2 現在')).to_have_value('4')
        expect(quick.get_by_label('通常スキル 2 目標')).to_have_value('10')
        quick.locator('a[data-view="import"]').click()
        expect(quick.locator('#savedPlanCount')).to_have_text('登録済み 1騎')
        quick.get_by_role('button',name='保存済みの計画で再計算').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 700')
        saved_totals(7,0,7)
        expect(quick.locator('#calculationStatus')).to_contain_text('未読・未入力の1枠')
        expect(quick.locator('#resultReadingSave')).to_be_empty()
        quick.locator('a[data-view="import"]').click()
        quick.locator('#screenshots').set_input_files(saved_photo('provisional-levels.png',b'after reload'))
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 1枚')
        expect(quick.locator('#savedPlanCount')).to_be_visible()
        expect(quick.locator('#calculateSavedPlan')).to_be_hidden()
        quick.locator('a[data-view="goals"]').click()
        expect(quick.get_by_label('通常スキル 1 現在')).to_have_value('')
        expect(quick.get_by_label('通常スキル 2 現在')).to_have_value('4')
        print('PASS explicit reading save persists only used values and reproduces costs and shortage without screenshots')

        quick.set_viewport_size({'width':1200,'height':900})
        for committed in [False,True]:
            quick.goto(origin+'/dist/index.html#goals')
            quick.reload()
            quick.locator('#settings').click()
            quick.once('dialog',lambda dialog:dialog.accept())
            concurrent_plan={**empty,'individuals':[{**partial_plan['individuals'][0],'normal':[8,None,None]}]}
            quick.locator('#backupIn').set_input_files(json_input(concurrent_plan))
            expect(quick.locator('#settingsStatus')).to_contain_text('計画を読み込みました')
            expect(quick.locator('#saveStatus')).to_have_text('自動保存済み')
            quick.keyboard.press('Escape')
            quick.locator('a[data-view="import"]').click()
            quick.locator('#screenshots').set_input_files([
                saved_photo('provisional-levels.png',b'concurrent save'),
                {'name':'provisional-stock.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)},
            ])
            expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 2枚')
            quick.locator('#openReview').click()
            quick.get_by_role('link',name='育成目標を設定').click()
            quick.get_by_label('通常スキル 2 目標').select_option('9')
            quick.locator('#calculate').click()
            expect(quick.locator('#resultData')).to_contain_text('必要QP 800')
            expect(quick.locator('#saveStatus')).to_have_text('自動保存済み',use_inner_text=False)
            save_readings.get_by_text('未保存の読取値（スキル2枠・素材1種類）').click()
            assert quick.evaluate('document.documentElement.scrollWidth===innerWidth')
            hold_reading_save()
            stock_input=quick.get_by_label('架空の素材の所持数')
            stock_input.fill('2')
            stock_input.press('Tab')
            quick.locator('a[data-view="goals"]').click()
            quick.get_by_label('通常スキル 3 現在').select_option('8')
            quick.evaluate('(ok) => window.finishWorkflowWrite(ok)',committed)
            expect(quick.locator('#saveStatus')).to_have_text('自動保存済み')
            restored=stored_readings()
            assert restored['individuals'][0]['normal']==[8,4 if committed else None,8]
            assert restored['individuals'][0]['normalTargets']==[10,9,10]
            assert restored['stock']['701']==2
            quick.reload()
            quick.locator('#calculate').click()
            expected=9 if committed else 4
            expect(quick.locator('#resultData')).to_contain_text(f'必要QP {expected*100:,}')
            saved_totals(expected,2,expected-2)
        print('PASS failed and successful staged saves preserve edits queued during the write at desktop width')

        quick.goto(origin+'/dist/index.html')
        expect(quick.locator('#calculateSavedPlan')).to_be_visible()
        quick.locator('#screenshots').set_input_files({
            'name':'sequence-stock.png','mimeType':'image/png','buffer':base64.b64decode(widescreen),
        })
        quick.locator('#openPendingReview').click()
        expect(quick.locator('#reviewCounts')).to_have_text('要確認 2件 ／ 全2件')
        quick.locator('#reviewTable .table-row-button').first.click()
        form=quick.locator('#rowEditor')
        material_name=form.get_by_label('素材',exact=True)
        expect(material_name).to_have_value('架空の素材')
        form.get_by_label('所持数').fill('15')
        form.get_by_role('button',name='確定して次へ').click()
        expect(material_name).to_have_value('架空の銀素材')
        expect(form.get_by_role('button',name='確定して次へ')).to_have_count(0)
        form.get_by_label('所持数').fill('7')
        form.get_by_role('button',name='この内容で確定').click()
        expect(form).to_be_hidden()
        expect(quick.locator('#reviewCounts')).to_have_text('要確認 0件 ／ 全2件')
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み',use_inner_text=False)
        stock=stored_readings()['stock']
        assert stock['701']==15 and stock['7030']==7
        print('PASS sequential repair follows the pending queue and persists both confirmed stock counts')

        quick.goto(origin+'/dist/verification.html')
        quick.locator('#auditScreenshots').set_input_files({**synthetic,'name':'check-candidates.png'})
        candidate_card=quick.locator('.audit-card')
        for width,height in [(1280,800),(375,812)]:
            quick.set_viewport_size({'width':width,'height':height})
            portrait=candidate_card.locator('.audit-overview-identity img').bounding_box()
            name=candidate_card.locator('.audit-overview h3').bounding_box()
            preview=candidate_card.get_by_alt_text('スクショのスキルレベル').bounding_box()
            read_level=candidate_card.locator('.audit-values').bounding_box()
            assert portrait and name and preview and read_level
            assert portrait['width'] > preview['width'] and preview['height'] > 0
            assert portrait['x']+portrait['width'] <= name['x']
            assert portrait['y'] < name['y']+name['height'] and name['y'] < portrait['y']+portrait['height']
            assert max(portrait['y']+portrait['height'],name['y']+name['height']) <= min(preview['y'],read_level['y'])
            assert preview['x']+preview['width'] <= read_level['x']
            assert preview['y'] < read_level['y']+read_level['height'] and read_level['y'] < preview['y']+preview['height']
            assert quick.evaluate('document.documentElement.scrollWidth===innerWidth')
        candidate_card.get_by_role('button',name='スクショのスキルレベルを拡大').click()
        expect(quick.locator('#auditZoom')).to_be_visible()
        quick.locator('#auditZoomClose').click()
        candidate_editor=audit_repair(quick,candidate_card)
        candidate_editor.get_by_role('button',name='クラス不明 テスト140',exact=True).click()
        candidate_editor.get_by_role('button',name='2枠の候補 Lv.6').click()
        expect(candidate_editor.get_by_label('スキル2',exact=True)).to_have_value('6')
        candidate_editor.get_by_role('button',name='この内容で確定').click()
        expect(candidate_editor).to_be_hidden()
        expect(candidate_card).to_be_hidden()
        expect(candidate_card.locator('.audit-confirm-card')).to_have_count(0)
        expect(quick.get_by_role('tab',name='確認待ち 0件')).to_be_focused()
        quick.get_by_role('tab',name='確認待ち 0件').press('ArrowRight')
        expect(quick.get_by_role('tab',name='確認済み 1件')).to_be_focused()
        expect(candidate_card).to_be_visible()
        confirmed_editor=audit_repair(quick,candidate_card)
        check_servant_search(confirmed_editor.get_by_label('画像に写っているサーヴァント'),
                             confirmed_editor.get_by_label('サーヴァントの候補'))
        confirmed_editor.get_by_label('画像に写っているサーヴァント').fill('コヤン')
        confirmed_editor.get_by_role('button',name='この内容で確定').click()
        expect(confirmed_editor).to_be_visible()
        confirmed_editor.get_by_label('スキル2',exact=True).fill('7')
        confirmed_editor.get_by_role('button',name='戻る').click()
        expect(candidate_card.locator('.audit-value').nth(1)).to_have_text('6')
        with quick.expect_download() as quick_truth:
            quick.locator('#auditTruthOut').click()
        accepted=json.loads(quick_truth.value.path().read_bytes())['images'][0]['cards'][0]
        assert accepted['servant']=='140' and accepted['levels']==[4,6,9]
        assert quick.evaluate('document.documentElement.scrollWidth===innerWidth')
        print('PASS confirmed zero stock inline and recorded named skill candidates with one confirmation')

        routes['/export/JP/nice_item.json'].extend(
            {'id':item,'name':name,'type':'skillLvUp','uses':['skill']} for item,name in
            [(7021,'画像間で相違する素材'),(7022,'登録前の素材'),(7023,'桁欠け疑いの素材'),(7024,'今回は選択しない素材'),(7025,'未選択の新規素材')]
        )
        initial_stock={'701':1,'7030':5,'7020':4,'7001':100,'7101':3,'7021':10,'7023':2,'7024':1,'99990':20}
        stock_plan={**empty,'stock':initial_stock,'individuals':[{**partial_plan['individuals'][0],'normal':[9,9,9]}]}
        quick.goto(origin+'/dist/index.html')
        expect(quick.locator('#calculateSavedPlan')).to_be_visible()
        quick.locator('#settings').click()
        quick.once('dialog',lambda dialog:dialog.accept())
        quick.locator('#backupIn').set_input_files(json_input(stock_plan))
        expect(quick.locator('#settingsStatus')).to_contain_text('計画を読み込みました')
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み',use_inner_text=False)
        quick.keyboard.press('Escape')
        material_image={'mimeType':'image/png','buffer':base64.b64decode(widescreen)}
        quick.locator('#screenshots').set_input_files({**material_image,'name':'saved-stock.png'})
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 1枚')

        upload_a=saved_photo('stock-update-a.png',b'current stock a',material_image)
        upload_b=saved_photo('stock-update-b.png',b'current stock b',material_image)
        quick.locator('a[data-view="review"]').click()
        inline_stock=quick.get_by_role('region',name='素材所持数の更新')
        expect(quick.locator('[data-kind="servant"]')).to_have_attribute('aria-pressed','true')
        pending_only=saved_photo('stock-pending-only.png',b'pending only',material_image)
        quick.locator('#screenshots').set_input_files(pending_only)
        expect(inline_stock.locator('#stockUpdateSummary')).to_contain_text('確認が必要な素材があります。')
        expect(inline_stock.get_by_role('button',name='更新して保存')).to_have_count(0)
        quick.evaluate('window.holdStockRead=true')
        with quick.expect_file_chooser() as update_picker:
            quick.get_by_role('button',name='スクショを追加').click()
        update_picker.value.set_files([upload_a,{**upload_a,'name':'duplicate-stock.png'},upload_b])
        expect(inline_stock.locator('#stockUpdateSummary')).to_have_text('素材所持数を読み取り中…')
        quick.wait_for_function('typeof window.finishStockRead === "function"')
        quick.evaluate('window.holdStockRead=false; window.finishStockRead()')
        stock_dialog=quick.get_by_role('dialog',name='素材所持数の更新')
        stock_panel=inline_stock
        summary=stock_panel.locator('#stockUpdateSummary')
        expect(stock_panel.locator('#stockUpdateImages')).to_have_text('今回の素材画像 2枚')
        expect(stock_panel.locator('#stockUpdateCounts')).to_have_text('増加 2件減少 2件要確認 4件新規 2件')
        expect(summary).to_contain_text('重複画像1枚を除外')
        expect(stock_panel.locator('#stockUpdatePendingSummary')).to_be_visible()
        expect(stock_panel.locator('#stockUpdatePendingList')).to_contain_text('画像間で不一致（5 ／ 8）')
        expect(stock_panel.locator('#stockUpdatePendingList')).to_contain_text('セイバーモニュメント')
        expect(stock_panel.locator('#stockUpdatePendingList')).to_contain_text('桁欠け疑いの素材')
        expect(stock_panel.locator('#stockUpdatePendingList')).to_contain_text('素材名が未確定 1行')
        expect(stock_dialog).to_have_count(0)
        for width in (1200,375,320):
            quick.set_viewport_size({'width':width,'height':880})
            assert inline_stock.locator('#stockUpdateTable').evaluate('el => el.scrollWidth === el.clientWidth')
            assert quick.evaluate('document.documentElement.scrollWidth===innerWidth')
        quick.locator('[data-kind="normal"]').click()
        expect(inline_stock.locator('#stockUpdateImages')).to_have_text('今回の素材画像 2枚')
        def stock_change(label):
            return stock_panel.get_by_role('row').filter(has=quick.get_by_role('cell',name=label,exact=True))
        expect(stock_change('架空の素材').locator('td').nth(2)).to_have_text('1')
        expect(stock_change('架空の素材').locator('td').nth(3)).to_have_text('4')
        expect(stock_change('架空の素材').locator('td').nth(4)).to_have_text('+3')
        expect(stock_change('架空の銀素材').locator('td').nth(4)).to_have_text('−3')
        expect(stock_change('架空の金素材').locator('td').nth(3)).to_have_text('0')
        expect(stock_change('登録前の素材').locator('td').nth(4)).to_have_text('新規')
        expect(stock_change('セイバーピース')).to_have_count(0)
        assert stored_readings()['stock']==initial_stock
        stock_panel.get_by_role('button',name='全解除').click()
        expect(stock_panel.get_by_role('button',name='0件を更新して保存')).to_be_disabled()
        stock_panel.get_by_role('button',name='全選択').click()
        stock_panel.get_by_role('checkbox',name='今回は選択しない素材を更新').uncheck()
        stock_panel.get_by_role('checkbox',name='未選択の新規素材を更新').uncheck()
        apply_stock=stock_panel.get_by_role('button',name='選択した4件を更新して保存')
        undo_stock=stock_panel.get_by_role('button',name='直前の更新を取り消す')

        def abort_stock_save(action):
            quick.evaluate('window.holdNextWorkflowWrite=true; window.finishWorkflowWrite=undefined;')
            action.click()
            quick.wait_for_function('typeof window.finishWorkflowWrite === "function"')
            quick.evaluate('window.finishWorkflowWrite(false)')
            expect(stock_panel.locator('#stockUpdateStatus')).to_contain_text('所持数を保存できませんでした')
        abort_stock_save(apply_stock)
        assert stored_readings()['stock']==initial_stock
        quick.locator('[data-kind="append"]').click()
        expect(stock_panel.get_by_role('checkbox',name='今回は選択しない素材を更新')).not_to_be_checked()
        apply_stock.click()
        expect(stock_panel.locator('#stockUpdateStatus')).to_have_text('4件の所持数を保存しました。')
        expect(undo_stock).to_be_visible()
        expected_stock={**initial_stock,'701':4,'7030':2,'7020':0,'7022':9}
        assert stored_readings()['stock']==expected_stock
        undo_stock.click()
        expect(stock_panel.locator('#stockUpdateStatus')).to_have_text('4件の所持数を更新前に戻しました。')
        assert stored_readings()['stock']==initial_stock
        apply_stock.click()
        expect(stock_panel.locator('#stockUpdateStatus')).to_have_text('4件の所持数を保存しました。')
        stock_panel.get_by_role('button',name='再計算').click()
        saved_totals(3,4,0)
        expect(quick.get_by_label('架空の銀素材の所持数')).to_have_value('2')
        expect(quick.get_by_label('架空の金素材の所持数')).to_have_value('0')
        expect(quick.locator('#saveStatus')).to_have_text('自動保存済み',use_inner_text=False)
        assert stored_readings()['stock']==expected_stock

        quick.goto(origin+'/dist/index.html#goals')
        quick.reload()
        expect(quick.locator('#captures article')).to_have_count(0)
        quick.locator('#calculate').click()
        saved_totals(3,4,0)
        assert stored_readings()['stock']==expected_stock
        quick.get_by_role('button',name='素材所持数を更新').click()
        stock_panel=stock_dialog
        undo_stock=stock_dialog.get_by_role('button',name='直前の更新を取り消す')
        expect(undo_stock).to_be_visible()
        summary=stock_dialog.locator('#stockUpdateSummary')
        newer=saved_photo('stock-update-new.png',b'newer stock',material_image)
        stock_dialog.locator('#stockUpdateFiles').set_input_files([upload_a,newer])
        expect(summary).to_contain_text('反映済みの読み取り4行を除外')
        expect(stock_change('架空の素材').locator('td').nth(3)).to_have_text('2')
        expect(stock_dialog.locator('#stockUpdatePendingList')).not_to_contain_text('画像間で不一致（2 ／ 4）')
        abort_stock_save(undo_stock)
        assert stored_readings()['stock']==expected_stock
        undo_stock.click()
        expect(stock_dialog.locator('#stockUpdateStatus')).to_have_text('4件の所持数を更新前に戻しました。')
        expect(undo_stock).to_have_count(0)
        assert stored_readings()['stock']==initial_stock
        stock_dialog.get_by_role('button',name='更新後の所持数で再計算').click()
        saved_totals(3,1,2)
        quick.reload()
        expect(quick.get_by_role('button',name='必要素材を計算')).to_be_visible()
        quick.get_by_role('button',name='必要素材を計算').click()
        saved_totals(3,1,2)
        assert stored_readings()['stock']==initial_stock
        quick.get_by_role('button',name='素材所持数を更新').click()
        equal_a=saved_photo('stock-equal-a.png',b'equal a',material_image)
        equal_b=saved_photo('stock-equal-b.png',b'equal b',material_image)
        picker=stock_dialog.locator('#stockUpdateFiles')
        save_one=stock_dialog.get_by_role('button',name='1件を更新して保存')
        picker.set_input_files(equal_a)
        expect(summary).to_contain_text('差分2件 ／ 変更なし1件')
        stock_dialog.get_by_role('checkbox',name='今回は選択しない素材を更新').uncheck()
        save_one.click()
        expect(summary).to_contain_text('反映済みの読み取り2行を除外')
        picker.set_input_files(equal_b)
        expect(stock_change('セイバーピース')).to_contain_text('−20')
        save_one.click()
        expect(summary).to_contain_text('差分0件')
        picker.set_input_files(equal_a)
        expect(summary).to_contain_text('差分1件')
        expect(stock_change('セイバーピース')).to_have_count(0)
        expect(stock_change('今回は選択しない素材')).to_contain_text('+8')
        save_one.click()
        expect(summary).to_contain_text('差分0件')
        assert stored_readings()['stock']=={**initial_stock,'7001':80,'701':4,'7024':9}
        print('PASS matched stock stays excluded after a decrease while deselected changes remain available')
        stock_dialog.get_by_role('button',name='閉じる').click()
        no_difference=saved_photo('stock-equal-b.png',b'already the same',material_image)
        quick.locator('#screenshots').set_input_files(no_difference)
        quick.locator('a[data-view="review"]').click()
        expect(inline_stock.locator('#stockUpdateSummary')).to_contain_text('更新する差分はありません。')
        quick_workflow.close()
        print('PASS stock update previews, isolated batches, partial apply, durable undo, failed saves and recalculation')

        retry_context=b.new_context(viewport={'width':1200,'height':900})
        retry_context.route('**/*',app_route)
        retry_context.route(origin+'/dist/workflow-images.js',lambda route:route.fulfill(
            content_type='text/javascript',body="""
            import {inspectScreenshot as inspect} from './workflow-images.js?fixture';
            export * from './workflow-images.js?fixture';
            export async function inspectScreenshot(...args) {
                (globalThis.recoveryCalls ??= []).push([args[0].name, args[3] ?? null, args[5]?.recoverSkillDigits === true]);
                return inspect(...args);
            }
            """))
        retry_app=retry_context.new_page()
        retry_app.on('pageerror',lambda e:errors.append(str(e)))
        retry_app.goto(origin+'/dist/index.html')
        two_layouts=retry_app.evaluate("""() => {
            const canvas=document.createElement('canvas');
            canvas.width=1536; canvas.height=707;
            const ctx=canvas.getContext('2d');
            ctx.fillStyle='#143782'; ctx.fillRect(0,0,1536,707);
            ctx.fillStyle='#ddd0ae';
            for (const x of [319,755]) ctx.fillRect(x,116,420,126);
            for (const y of [268,407,546]) for (let col=0;col<7;col++) {
                ctx.fillRect(Math.floor(211+130.8*col),y,116,128);
            }
            return canvas.toDataURL().split(',')[1];
        }""")
        retry_app.locator('#screenshots').set_input_files([synthetic,{
            'name':'retry.png','mimeType':'image/png','buffer':base64.b64decode(two_layouts)
        }])
        retry_type=retry_app.get_by_label('retry.pngの画面種別')
        retry_row=retry_app.locator('#captures article').filter(has_text='retry.png')
        expect(retry_type).to_have_value('normal')
        expect(retry_type).to_be_enabled()
        assert abs(retry_type.bounding_box()['y']-retry_row.get_by_role('button',name='削除').bounding_box()['y']) < 14
        retry_type.select_option('items')
        expect(retry_type).to_have_value('items')
        expect(retry_type).to_be_enabled()
        expect(retry_row.locator('.capture-type .status')).to_have_text('')
        expect(retry_app.get_by_label('cards.pngの画面種別')).to_have_value('normal')
        retry_type.select_option('append')
        expect(retry_row.locator('.capture-type .status')).to_have_text('読み直せませんでした。')
        expect(retry_type).to_have_value('items')
        expect(retry_app.locator('#intakeSummary')).to_have_text('読み取り完了 2枚')
        retry_app.set_viewport_size({'width':320,'height':740})
        assert retry_type.bounding_box()['y'] > retry_row.get_by_role('button',name='削除').bounding_box()['y']
        assert retry_app.evaluate('document.documentElement.scrollWidth===innerWidth')
        retry_type.select_option('auto')
        expect(retry_type).to_have_value('normal')
        expect(retry_type).to_be_enabled()
        expect(retry_row.locator('.capture-type .status')).to_have_text('')
        assert retry_app.evaluate("recoveryCalls.filter(([name]) => name === 'retry.png')")==[
            ['retry.png',None,True],['retry.png','items',True],['retry.png','append',True],['retry.png',None,True]
        ]
        retry_context.close()
        print('PASS per-screenshot type changes and retry fallback at desktop and mobile widths')

        assert all(method=='GET' and body is None for method,url,body in api_calls),api_calls
        assert not unexpected_external,unexpected_external
        assert not errors,errors
        counter=b.new_context(viewport={'width':320,'height':740})
        counter.route('**/*',app_route)
        plan_page=counter.new_page()
        plan_page.goto(origin+'/dist/index.html')
        count=plan_page.locator('#savedPlanCount')
        recalculate=plan_page.locator('#calculateSavedPlan')
        expect(plan_page.locator('#pick')).to_be_enabled()
        expect(count).to_be_hidden()
        expect(recalculate).to_be_hidden()
        for servants in [
            [{**partial_plan['individuals'][0],'individualId':'svt-268','collectionNo':'268'},
             {**partial_plan['individuals'][0],'individualId':'svt-137','collectionNo':'137'}],
            [],
        ]:
            plan_page.locator('#settings').click()
            plan_page.once('dialog',lambda dialog:dialog.accept())
            plan_page.locator('#backupIn').set_input_files(json_input({**empty,'individuals':servants}))
            expect(plan_page.locator('#settingsStatus')).to_contain_text('計画を読み込みました')
            expect(plan_page.locator('#saveStatus')).to_have_text('自動保存済み',use_inner_text=False)
            plan_page.keyboard.press('Escape')
            for reloaded in (False,True):
                if reloaded:
                    plan_page.reload()
                expect(plan_page.locator('#pick')).to_be_enabled()
                if servants:
                    expect(count).to_have_text('登録済み 2騎')
                    expect(count).to_be_visible()
                    expect(recalculate).to_be_visible()
                    assert plan_page.evaluate('document.documentElement.scrollWidth===innerWidth')
                else:
                    expect(count).to_be_hidden()
                    expect(recalculate).to_be_hidden()
        plan_page.locator('a[data-view="goals"]').click()
        plan_page.locator('#addServant').click()
        add_name=plan_page.get_by_label('サーヴァント',exact=True)
        add_choices=plan_page.get_by_label('サーヴァントの候補')
        check_servant_search(add_name,add_choices)
        add_name.fill('コヤン')
        plan_page.get_by_role('button',name='この内容で確定').click()
        expect(plan_page.locator('#editStatus')).to_contain_text('候補を選ぶ')
        add_choices.select_option('334')
        plan_page.get_by_role('button',name='この内容で確定').click()
        expect(plan_page.locator('#goalServant')).to_have_value('334')
        plan_page.locator('#addServant').click()
        add_name.fill('コヤン')
        add_choices.select_option('314')
        plan_page.get_by_role('button',name='この内容で確定').click()
        for alias,code in [('水着ジャンヌ','216'),('水着ジャンヌ','219'),('水スカ','357'),('ジュナオ','247')]:
            plan_page.locator('#addServant').click()
            add_name.fill(alias)
            add_choices.select_option(code)
            plan_page.get_by_role('button',name='この内容で確定').click()
        goals=plan_page.locator('#goalServant')
        goal_query=plan_page.locator('#goalSearch')
        for alias,label in [('水スカ','裁 スカサハ＝スカディ'),('ジュナオ','狂 アルジュナ〔オルタ〕')]:
            goal_query.fill(alias)
            expect(goals.locator('option')).to_have_text([label])
        goal_query.fill('水着ジャンヌ')
        expect(goals.locator('option')).to_have_text(['弓 ジャンヌ・ダルク','狂 ジャンヌ・ダルク〔オルタ〕'])
        for query in ('光のコヤンスカヤ','光コヤン'):
            goal_query.fill(query)
            expect(goals.locator('option')).to_have_text(['殺 光のコヤンスカヤ'])
        goal_query.fill('こや')
        expect(goals.locator('option')).to_have_text(['殺 光のコヤンスカヤ','降 闇のコヤンスカヤ'])
        plan_page.locator('#goalClass').select_option('降')
        expect(goals).to_have_value('334')
        goal_query.fill('Ｎｏ．３３４')
        expect(goals).to_have_value('334')
        expect(goals.locator('option')).to_have_count(1)
        counter.close()
        print('PASS shared servant search across goals, add, review and check with explicit ambiguous alias selection')
        print('PASS saved servant count follows plan imports and reloads and hides when empty')
        print('PASS public desktop/mobile workflow, screenshot isolation, Lv.10 calculation, stock zero, autosave and JSON restore')
        print('Chromium',b.version,'; actual Atlas Academy network NOT tested')
        b.close()
finally: server.shutdown();server.server_close()

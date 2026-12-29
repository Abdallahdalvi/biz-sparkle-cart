"""Run against a LOCAL PayDirect V2.1 server.py; uses an isolated temporary DB and loopback only."""
from pathlib import Path
import sys,os,tempfile,threading,json,urllib.request,urllib.error,importlib.util
from patch_store_api import patched
with tempfile.TemporaryDirectory() as temp:
    folder=Path(temp)
    path=folder/'server.py'
    path.write_text(patched(Path(sys.argv[1]).read_text(encoding='utf-8')),encoding='utf-8')
    os.environ.update(PAYDIRECT_DB=str(folder/'test.sqlite3'),BANK_ACCOUNT_LAST4='1234',MERCHANT_VPA='fictional@example',ADMIN_TOKEN='a'*40,SMS_RELAY_TOKEN='b'*40,PAYDIRECT_STORE_TOKEN='c'*40)
    spec=importlib.util.spec_from_file_location('isolated_paydirect',path)
    s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)
    s.init()
    server=s.ThreadingHTTPServer(('127.0.0.1',0),s.Handler)
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    origin='http://127.0.0.1:'+str(server.server_port)
    def post(data,key):
        req=urllib.request.Request(origin+'/api/store/orders',json.dumps(data).encode(),headers={'Authorization':'Bearer '+key,'Content-Type':'application/json'})
        try:
            with urllib.request.urlopen(req,timeout=5) as r:return r.status,json.load(r)
        except urllib.error.HTTPError as e:return e.code,json.load(e)
    try:
        data={'storeOrderId':'11111111-1111-4111-8111-111111111111','storeOrderNumber':'AGH-TEST-1','amountPaise':379900}
        assert post(data,'invalid')[0]==401
        assert post(data,'a'*40)[0]==401
        assert post(data,'b'*40)[0]==401
        code,created=post(data,'c'*40)
        assert code==201 and created['amount']==379900
        assert post(data,'c'*40)==(201,created)
        assert post({**data,'storeOrderId':'22222222-2222-4222-8222-222222222222'},'c'*40)[0]==409
        assert post({**data,'amountPaise':379899},'c'*40)[0]==400
        s.ingest('AX-INDUSB-S','A/C *XX1234 credited by Rs 3799.00 from fictional@example. RRN:123456789019')
        order=s.read_order(created['token'])
        assert order['state']=='pending' and order['rrn'] is None
        assert s.public_order(order)['state']=='candidate_received'
        print('PASS unauthorized, exact price, safe idempotency, collision, provisional alert')
    finally:
        server.shutdown();server.server_close();thread.join(timeout=2)

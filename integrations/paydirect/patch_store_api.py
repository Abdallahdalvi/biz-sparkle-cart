"""Add a scoped, unique-amount store checkout endpoint to PayDirect V2.1.
Run against a copy first. No route is enabled without PAYDIRECT_STORE_TOKEN.
The credit-alert and independent verification logic is deliberately unchanged.
"""
from pathlib import Path
import argparse
import datetime

def replace(s, a, b):
    if s.count(a) != 1:
        raise RuntimeError("Unexpected PayDirect source: " + a[:100])
    return s.replace(a, b, 1)

def patched(s):
    s=replace(s,"def parse_fragment(sender,fragment):", """        if 'store_order_id' not in cols:c.execute('ALTER TABLE orders ADD COLUMN store_order_id TEXT')
        c.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_store_order ON orders(store_order_id) WHERE store_order_id IS NOT NULL')
def parse_fragment(sender,fragment):""")
    s=replace(s,"def read_order(token):", """def new_store_order(store_id,number,paise):
    # The integration token authorizes creation only, never listing or verifying.
    if not isinstance(store_id,str) or not re.fullmatch(r'[a-f0-9-]{36}',store_id):raise ValueError('Invalid store order ID.')
    if not isinstance(number,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,64}',number):raise ValueError('Invalid store order number.')
    if type(paise) is not int or paise<100 or paise>10000000:raise ValueError('Invalid payment amount.')
    if not VPA:raise ValueError('Receiving account is not configured.')
    t=now()
    with conn() as c:
        c.execute('BEGIN IMMEDIATE')
        try:
            existing=c.execute('SELECT * FROM orders WHERE store_order_id=?',(store_id,)).fetchone()
            if existing:
                if existing['base_amount']!=paise:raise ValueError('Payment amount does not match.')
                c.execute('COMMIT')
                return existing['token'],existing['id'],existing['amount']
            # Reserve every payable amount across personal and storefront orders
            # for at least 24h after expiry, including paid/cancelled orders.
            reserved={r['amount'] for r in c.execute('SELECT amount FROM orders WHERE expires>=?',(t-86400,))}
            actual=next((p for p in range(paise,max(99,paise-100),-1) if p not in reserved),None)
            if actual is None:raise FileExistsError('No safe unique payment amount available.')
            token=secrets.token_urlsafe(32)
            while True:
                oid='PD'+secrets.token_hex(10).upper()
                if not c.execute('SELECT 1 FROM orders WHERE substr(id,-8)=?',(oid[-8:],)).fetchone():break
            c.execute('INSERT INTO orders(id,token,label,amount,created,expires,base_amount,store_order_id) VALUES(?,?,?,?,?,?,?,?)',(oid,token,'Aghanims '+number,actual,t,t+WINDOW,paise,store_id))
            c.execute('COMMIT')
            return token,oid,actual
        except Exception:
            if c.in_transaction:c.execute('ROLLBACK')
            raise

def read_order(token):""")
    s=replace(s,"            if path=='/api/admin/orders':\n", """            if path=='/api/store/orders':
                key=os.getenv('PAYDIRECT_STORE_TOKEN','')
                if len(key)<32 or key.startswith('REPLACE_') or key in (ADMIN,RELAY) or not self.auth(key):return self.js(401,{'error':'Unauthorized'})
                d=self.data()
                try:token,oid,paise=new_store_order(d.get('storeOrderId'),d.get('storeOrderNumber'),d.get('amountPaise'))
                except FileExistsError:return self.js(409,{'error':'No safe unique payment amount available'})
                return self.js(201,{'token':token,'id':oid,'amount':paise,'baseAmount':d.get('amountPaise')})
            if path=='/api/admin/orders':
""")
    compile(s,"server.py","exec")
    return s

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument("path",help="PayDirect V2.1 server.py")
    p.add_argument("--apply",action="store_true")
    args=p.parse_args()
    path=Path(args.path)
    source=path.read_text(encoding="utf-8")
    modified=patched(source)
    if args.apply:
        backup=path.with_name(path.name+".pre-store-"+datetime.datetime.now().strftime("%Y%m%d%H%M%S"))
        backup.write_text(source,encoding="utf-8")
        path.write_text(modified,encoding="utf-8")
        print("Patch applied; scoped endpoint stays disabled without PAYDIRECT_STORE_TOKEN.")
    else:
        print("Patch anchors and syntax validated; no changes made.")

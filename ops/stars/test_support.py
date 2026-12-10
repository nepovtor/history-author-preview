import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from supportbot import Support, Telegram, START

class Fake:
    def __init__(self):
        self.calls=[]
    def call(self,name,**kwargs):
        self.calls.append((name,kwargs))

class SupportTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.tg=Fake()
        self.now=200000
        self.db=os.path.join(self.tmp.name,'stars.db')
        self.app=Support(self.db,self.tg,'https://t.me/owner_contact',lambda:self.now)
    def msg(self,txt, uid=123, update=1):
        self.app.handle({'update_id':update,'message':{'chat':{'type':'private','id':uid},'from':{'id':uid},'text':txt}})
    def invoice(self,n=100,update=1):
        self.msg(f'/start support_{n}',update=update)
        name,invoice=self.tg.calls[-1]
        self.assertEqual(name,'sendInvoice')
        return invoice
    def test_bounds_and_format(self):
        for i,n in enumerate((100,137,10000),1):
            x=self.invoice(n,i)
            self.assertEqual(x['prices'],[{'label':'Поддержка HIStory','amount':n}])
            self.assertEqual(x['currency'],'XTR')
            self.assertEqual(x['provider_token'],'')
        for n in (99,10001):
            self.msg(f'/start support_{n}')
            self.assertEqual(self.tg.calls[-1][0],'sendMessage')
        self.assertIsNone(START.fullmatch('/start support_100.50'))
    def test_replayed_start_only_one_invoice(self):
        self.invoice()
        self.msg('/start support_100')
        self.assertEqual(len(self.tg.calls),1)
    def test_pre_checkout_and_replay(self):
        oid=self.invoice()['payload']
        for who,currency,amount in [(124,'XTR',100),(123,'TON',100),(123,'XTR',101),(123,'XTR',100.0)]:
            self.assertFalse(self.app.authorization(who,oid,currency,amount,'query'))
        self.assertTrue(self.app.authorization(123,oid,'XTR',100,'query'))
        self.assertTrue(self.app.authorization(123,oid,'XTR',100,'query'))
        self.assertFalse(self.app.authorization(123,oid,'XTR',100,'other'))
        with self.app.db() as c:
            self.assertEqual(c.execute('SELECT charge FROM donations').fetchone(),(None,))
    def test_success_only_after_checkout_and_idempotent_after_restart(self):
        oid=self.invoice()['payload']
        self.assertEqual(self.app.settle(123,oid,'XTR',100,'charge-1'),'rejected')
        self.assertTrue(self.app.authorization(123,oid,'XTR',100,'query'))
        self.assertEqual(self.app.settle(124,oid,'XTR',100,'charge-1'),'rejected')
        self.assertEqual(self.app.settle(123,oid,'XTR',100,'charge-1'),'settled')
        reopened=Support(self.db,self.tg,'https://t.me/owner_contact')
        self.assertEqual(reopened.settle(123,oid,'XTR',100,'charge-1'),'duplicate')
        self.assertEqual(reopened.settle(123,oid,'XTR',100,'charge-2'),'rejected')
        with reopened.db() as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM donations WHERE paid IS NOT NULL').fetchone(),(1,))
            self.assertEqual(c.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall(),[('donations',)])
    def test_two_simultaneous_checkout_queries_one_accepted(self):
        oid=self.invoice()['payload']
        with ThreadPoolExecutor(max_workers=2) as pool:
            result=list(pool.map(lambda q:self.app.authorization(123,oid,'XTR',100,q),('q1','q2')))
        self.assertEqual(sorted(result),[False,True])
    def test_success_receipt_only_once(self):
        oid=self.invoice()['payload']
        update={'pre_checkout_query':{'id':'q','from':{'id':123},'invoice_payload':oid,'currency':'XTR','total_amount':100}}
        self.app.handle(update)
        self.assertTrue(self.tg.calls[-1][1]['ok'])
        payment={'message':{'chat':{'type':'private','id':123},'from':{'id':123},
                            'successful_payment':{'invoice_payload':oid,'currency':'XTR','total_amount':100,
                                                  'telegram_payment_charge_id':'charge-1'}}}
        self.app.handle(payment)
        self.app.handle(payment)
        self.assertEqual([x[0] for x in self.tg.calls],['sendInvoice','answerPreCheckoutQuery','sendMessage'])
    def test_payment_support_and_environment_separation(self):
        self.msg('/paysupport')
        self.assertIn('https://t.me/owner_contact',self.tg.calls[-1][1]['text'])
        self.assertTrue(Telegram('123:invalid_example',True).url.endswith('/test/'))
        self.assertFalse(Telegram('123:invalid_example').url.endswith('/test/'))

if __name__=='__main__':
    unittest.main()

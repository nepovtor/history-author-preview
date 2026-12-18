"""HIStory Stars support webhook. Nothing in this service unlocks a chapter."""
import contextlib
import hmac
import json
import logging
import os
import re
import secrets
import sqlite3
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import build_opener, HTTPRedirectHandler, Request

MINIMUM, MAXIMUM = 100, 10000
CURRENCY = 'XTR'
ORDER = re.compile(r'support:[A-Za-z0-9_-]{32}')
START = re.compile(r'/start(?:@[A-Za-z0-9_]+)? support_([0-9]{1,5})')
MAX_AGE = 86400
log = logging.getLogger('history_support')

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

class Telegram:
    def __init__(self, token, test=False):
        if not re.fullmatch(r'[0-9]+:[A-Za-z0-9_-]+', token):
            raise ValueError('Invalid bot configuration')
        self.url = f'https://api.telegram.org/bot{token}/' + ('test/' if test else '')

    def call(self, method, **body):
        try:
            request = Request(self.url+method, json.dumps(body).encode(), {'Content-Type':'application/json'})
            with build_opener(NoRedirect()).open(request, timeout=4) as response:
                result = json.load(response)
            if result.get('ok') is True:
                return result['result']
        except Exception:
            pass
        raise RuntimeError(f'Telegram API request failed: {method}')

class Support:
    def __init__(self, database, telegram, support_url, clock=time.time):
        self.database, self.tg, self.contact, self.clock = database, telegram, support_url, clock
        with self.db() as c:
            c.execute('PRAGMA journal_mode=WAL')
            c.execute("""CREATE TABLE IF NOT EXISTS donations(
                         id TEXT PRIMARY KEY, uid INTEGER NOT NULL, amount INTEGER NOT NULL,
                         created INTEGER NOT NULL, checkout TEXT UNIQUE,
                         charge TEXT UNIQUE, paid INTEGER, update_id INTEGER UNIQUE NOT NULL)""")

    @contextlib.contextmanager
    def db(self):
        c = sqlite3.connect(self.database, timeout=1.5)
        try:
            with c:
                yield c
        finally:
            c.close()

    def invoice(self, uid, amount, update_id):
        if type(amount) is not int or not MINIMUM <= amount <= MAXIMUM:
            raise ValueError('invalid amount')
        pending = 'support:'+secrets.token_urlsafe(24)
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            now = int(self.clock())
            c.execute('DELETE FROM donations WHERE checkout IS NULL AND charge IS NULL AND created < ?', (now-MAX_AGE,))
            if c.execute('SELECT 1 FROM donations WHERE update_id=?',(update_id,)).fetchone():
                return
            recent = c.execute('SELECT COUNT(*) FROM donations WHERE uid=? AND created > ?', (uid, now-60)).fetchone()[0]
            if recent >= 5:
                return
            c.execute('INSERT INTO donations (id,uid,amount,created,update_id) VALUES(?,?,?,?,?)',
                      (pending,uid,amount,now,update_id))
        # A retry cannot send a duplicate invoice. If delivery fails, the user
        # can press Start again to request a new invoice.
        self.tg.call('sendInvoice', chat_id=uid, title='Поддержка HIStory',
                     description='Добровольная поддержка проекта. Доступ к главам не меняется.',
                     payload=pending, currency=CURRENCY, provider_token='',
                     prices=[{'label':'Поддержка HIStory', 'amount':amount}],
                     start_parameter=f'support_{amount}')

    def authorization(self, uid, oid, currency, amount, query):
        if currency != CURRENCY or type(amount) is not int or not isinstance(oid,str) or not ORDER.fullmatch(oid):
            return False
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            row=c.execute('SELECT created,checkout,charge FROM donations WHERE id=? AND uid=? AND amount=?',
                          (oid,uid,amount)).fetchone()
            if not row or row[2]:
                return False
            if row[1]:
                return row[1]==query
            if self.clock()-row[0] > MAX_AGE:
                return False
            c.execute('UPDATE donations SET checkout=? WHERE id=?', (query,oid))
            return True

    def settle(self,uid,oid,currency,amount,charge):
        if (currency != CURRENCY or type(amount) is not int or not isinstance(oid,str)
            or not ORDER.fullmatch(oid) or not isinstance(charge,str) or not 1<=len(charge)<=256):
            return 'rejected'
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            row=c.execute('SELECT charge FROM donations WHERE id=? AND uid=? AND amount=? AND checkout IS NOT NULL',
                          (oid,uid,amount)).fetchone()
            if not row:
                return 'rejected'
            if row[0]:
                return 'duplicate' if row[0]==charge else 'rejected'
            if c.execute('SELECT 1 FROM donations WHERE charge=?',(charge,)).fetchone():
                return 'rejected'
            c.execute('UPDATE donations SET charge=?,paid=? WHERE id=?',(charge,int(self.clock()),oid))
            return 'settled'

    def handle(self, update):
        q = update.get('pre_checkout_query')
        if isinstance(q,dict):
            ok = self.authorization(q['from']['id'],q['invoice_payload'],q['currency'],q['total_amount'],q['id'])
            extra = {} if ok else {'error_message':'Этот счёт недоступен. Создайте новый через кнопку поддержки.'}
            self.tg.call('answerPreCheckoutQuery',pre_checkout_query_id=q['id'],ok=ok,**extra)
            return
        msg=update.get('message')
        if not isinstance(msg,dict) or msg.get('chat',{}).get('type')!='private':
            return
        who=msg.get('from',{})
        uid=who.get('id')
        if type(uid) is not int or uid<=0 or uid!=msg['chat'].get('id') or who.get('is_bot'):
            return
        payment=msg.get('successful_payment')
        if isinstance(payment,dict):
            result=self.settle(uid,payment['invoice_payload'],payment['currency'],payment['total_amount'],
                               payment['telegram_payment_charge_id'])
            if result=='settled':
                try:
                    self.tg.call('sendMessage',chat_id=uid,text='Спасибо за поддержку HIStory! Звёзды получены.')
                except RuntimeError:
                    log.warning('Thanks message not delivered; donation already recorded')
            elif result=='rejected':
                log.error('A payment event did not match a confirmed invoice; reconcile in Telegram')
            return
        txt=msg.get('text','')
        match=START.fullmatch(txt)
        if match:
            amount=int(match[1])
            if MINIMUM<=amount<=MAXIMUM:
                self.invoice(uid,amount,update['update_id'])
            else:
                self.tg.call('sendMessage',chat_id=uid,text='Выбери от 100 до 10 000 ⭐ в анонсе HIStory.')
        elif re.fullmatch(r'/paysupport(?:@[A-Za-z0-9_]+)?',txt):
            self.tg.call('sendMessage', chat_id=uid,
                         text=f'Помощь с поддержкой HIStory: {self.contact}\nНе присылай пароли, коды или данные карты.',
                         link_preview_options={'is_disabled':True})

def make_server(handler, secret, port):
    class Webhook(BaseHTTPRequestHandler):
        def log_message(self,*args):
            pass
        def respond(self,status):
            self.send_response(status)
            self.send_header('Content-Length','0')
            self.send_header('Cache-Control','no-store')
            self.end_headers()
        def do_GET(self):
            self.respond(200 if self.path=='/healthz' else 404)
        def do_POST(self):
            if self.path!='/support-stars/webhook':
                return self.respond(404)
            given=self.headers.get('X-Telegram-Bot-Api-Secret-Token','')
            if not re.fullmatch(r'[A-Za-z0-9_-]{43,128}',given) or not hmac.compare_digest(secret,given):
                return self.respond(403)
            try:
                size=int(self.headers.get('Content-Length','0'))
                if not 1<=size<=131072:
                    return self.respond(400)
                self.connection.settimeout(4)
                handler.handle(json.loads(self.rfile.read(size)))
            except (TypeError,KeyError,ValueError,AttributeError):
                return self.respond(400)
            except Exception:
                log.error('Webhook processing failed; inspect service state')
                return self.respond(503)
            self.respond(200)
    return ThreadingHTTPServer(('127.0.0.1',port),Webhook)

def main():
    os.umask(0o077)
    expected=os.environ['HISTORY_STARS_BOT'].removeprefix('@').lower()
    test=os.environ.get('HISTORY_STARS_MODE')=='test'
    if os.environ.get('HISTORY_STARS_MODE') not in ('test','live'):
        raise ValueError('Explicit test or live mode required')
    secret=os.environ['HISTORY_STARS_WEBHOOK_SECRET']
    contact=os.environ['HISTORY_STARS_SUPPORT_URL']
    if not re.fullmatch(r'[A-Za-z0-9_-]{43,128}',secret) or not re.fullmatch(r'https://t\.me/[A-Za-z0-9_]{5,32}',contact):
        raise ValueError('Webhook secret and a support contact are required')
    tg=Telegram(os.environ['HISTORY_STARS_TOKEN'],test)
    profile=tg.call('getMe')
    if not profile.get('is_bot') or profile.get('username','').lower()!=expected:
        raise ValueError('Token belongs to a different bot')
    if test and expected=='history_three_years_bot':
        raise ValueError('Production/test identity does not match')
    handler=Support(os.environ['HISTORY_STARS_DB'],tg,contact)
    make_server(handler,secret,int(os.environ.get('HISTORY_STARS_PORT','8800'))).serve_forever()

if __name__=='__main__':
    main()

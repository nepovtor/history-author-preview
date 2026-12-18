"""One Telegram update from the validated PHP gateway, outside the web root."""
import json
import logging
import os
import re
import sys
from pathlib import Path
from supportbot import Support, Telegram, START

def main():
    os.umask(0o077)
    root=Path(__file__).resolve().parent
    with (root/'credentials.json').open() as f:
        cfg=json.load(f)
    if cfg.get('bot')!='history_three_years_bot' or not re.fullmatch(r'https://t\.me/[A-Za-z0-9_]{5,32}',cfg['contact']):
        return 2
    update=json.loads(sys.stdin.buffer.read(131073))
    if not isinstance(update,dict):
        return 2
    txt=update.get('message',{}).get('text','')
    if not cfg.get('accept_new',False) and isinstance(txt,str) and START.fullmatch(txt):
        return 0
    tg=Telegram(cfg['token'], bool(cfg.get('test')))
    Support(str(root/'donations.sqlite3'),tg,cfg['contact']).handle(update)
    return 0

if __name__=='__main__':
    try:
        sys.exit(main())
    except Exception:
        logging.error('HIStory could not process Telegram update; inspect application state')
        sys.exit(1)

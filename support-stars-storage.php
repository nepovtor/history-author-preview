<?php
declare(strict_types=1);
// Keep the on-disk PHP Stars schema and transaction boundaries compatible with deployed databases.
function stars_db(string $file): PDO {
    $db = new PDO('sqlite:'.$file, null, null, [PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
    $db->exec('PRAGMA busy_timeout=1000');
    $db->exec('CREATE TABLE IF NOT EXISTS donations(id TEXT PRIMARY KEY, uid INTEGER NOT NULL,
        amount INTEGER NOT NULL, created INTEGER NOT NULL, checkout TEXT UNIQUE,
        charge TEXT UNIQUE, paid INTEGER, update_id INTEGER UNIQUE NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS support_tickets(id TEXT PRIMARY KEY, uid INTEGER NOT NULL,
        created INTEGER NOT NULL, update_id INTEGER UNIQUE NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS donation_input(uid INTEGER PRIMARY KEY, expires INTEGER NOT NULL)');
    return $db;
}
function stars_query(PDO $db, string $sql, array $params = []): PDOStatement {
    $s = $db->prepare($sql);
    $s->execute($params);
    return $s;
}
function stars_atomic(PDO $db, callable $fn): mixed {
    $db->exec('BEGIN IMMEDIATE');
    try { $out=$fn(); $db->exec('COMMIT'); return $out; }
    catch (Throwable $e) { $db->exec('ROLLBACK'); throw $e; }
}
final class StarsStorage {
    public function __construct(private readonly PDO $db) {}

    /** Same checkout can be acknowledged again; a different checkout cannot reserve it. */
    public function reserveCheckout(string $payload,int $uid,int $amount,string $checkoutId,int $ttl,callable $clock):bool {
        return stars_atomic($this->db,function()use($payload,$uid,$amount,$checkoutId,$ttl,$clock){
            $row=stars_query($this->db,'SELECT created,checkout,charge FROM donations WHERE id=? AND uid=? AND amount=?',
                [$payload,$uid,$amount])->fetch(PDO::FETCH_ASSOC);
            if(!$row||$row['charge']!==null)return false;
            if($row['checkout']!==null)return hash_equals($row['checkout'],$checkoutId);
            if($clock()-(int)$row['created']>$ttl)return false;
            stars_query($this->db,'UPDATE donations SET checkout=? WHERE id=?',[$checkoutId,$payload]);
            return true;
        });
    }

    /** Mark a matching reserved invoice paid exactly once, including at the charge level. */
    public function recordPayment(string $payload,int $uid,int $amount,string $charge,callable $clock):bool {
        return stars_atomic($this->db,function()use($payload,$uid,$amount,$charge,$clock){
            $row=stars_query($this->db,'SELECT charge FROM donations WHERE id=? AND uid=? AND amount=? AND checkout IS NOT NULL',
                [$payload,$uid,$amount])->fetch(PDO::FETCH_ASSOC);
            if(!$row||$row['charge']!==null||stars_query($this->db,'SELECT 1 FROM donations WHERE charge=?',[$charge])->fetchColumn())return false;
            stars_query($this->db,'UPDATE donations SET charge=?,paid=? WHERE id=?',[$charge,$clock(),$payload]);
            return true;
        });
    }

    public function createTicket(int $uid,int $updateId,int $window,int $limit,callable $clock,callable $makeId):?string {
        return stars_atomic($this->db,function()use($uid,$updateId,$window,$limit,$clock,$makeId){
            if(stars_query($this->db,'SELECT 1 FROM support_tickets WHERE update_id=?',[$updateId])->fetchColumn())return null;
            if((int)stars_query($this->db,'SELECT COUNT(*) FROM support_tickets WHERE uid=? AND created > ?',[$uid,$clock()-$window])->fetchColumn()>=$limit)return null;
            $id=$makeId();
            stars_query($this->db,'INSERT INTO support_tickets(id,uid,created,update_id) VALUES(?,?,?,?)',[$id,$uid,$clock(),$updateId]);
            return $id;
        });
    }

    public function ticketRecipient(string $ticket):?int {
        $recipient=stars_query($this->db,'SELECT uid FROM support_tickets WHERE id=?',[$ticket])->fetchColumn();
        return $recipient===false?null:(int)$recipient;
    }

    public function pruneCustomAmounts(int $now):void {
        stars_query($this->db,'DELETE FROM donation_input WHERE expires<=?',[$now]);
    }

    public function clearCustomAmount(int $uid):void {
        stars_query($this->db,'DELETE FROM donation_input WHERE uid=?',[$uid]);
    }

    public function rememberCustomAmount(int $uid,int $expires):void {
        stars_query($this->db,'INSERT INTO donation_input(uid,expires) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET expires=excluded.expires',
            [$uid,$expires]);
    }

    public function hasCustomAmount(int $uid,int $now):bool {
        return (bool)stars_query($this->db,'SELECT 1 FROM donation_input WHERE uid=? AND expires>?',[$uid,$now])->fetchColumn();
    }

    public function createInvoice(int $uid,int $amount,int $updateId,int $ttl,int $window,int $limit,callable $clock,callable $makeId):?string {
        return stars_atomic($this->db,function()use($uid,$amount,$updateId,$ttl,$window,$limit,$clock,$makeId){
            $now=$clock();
            stars_query($this->db,'DELETE FROM donations WHERE checkout IS NULL AND charge IS NULL AND created < ?',[$now-$ttl]);
            if(stars_query($this->db,'SELECT 1 FROM donations WHERE update_id=?',[$updateId])->fetchColumn())return null;
            if((int)stars_query($this->db,'SELECT COUNT(*) FROM donations WHERE uid=? AND created > ?',[$uid,$now-$window])->fetchColumn()>=$limit)return null;
            $id=$makeId();
            stars_query($this->db,'INSERT INTO donations (id,uid,amount,created,update_id) VALUES(?,?,?,?,?)',[$id,$uid,$amount,$now,$updateId]);
            return $id;
        });
    }
}

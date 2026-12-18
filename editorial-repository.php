<?php
declare(strict_types=1);

/** SQLite persistence for the private editorial questionnaire; no Telegram or publication logic. */
final class HistoryEditorialRepository {
    public function __construct(private PDO $db) {}

    public static function connect(string $path):PDO {
        $db=new PDO('sqlite:'.$path,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
        $db->exec('PRAGMA busy_timeout=1000');
        $db->exec("CREATE TABLE IF NOT EXISTS editorial_roles (role TEXT PRIMARY KEY, uid INTEGER UNIQUE NOT NULL);
            CREATE TABLE IF NOT EXISTS editorial_invite (singleton INTEGER PRIMARY KEY CHECK(singleton=1), digest TEXT NOT NULL, expires INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS editorial_answers (step INTEGER PRIMARY KEY, body TEXT NOT NULL, received INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS editorial_updates (id INTEGER PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS editorial_question_bank (step INTEGER PRIMARY KEY, body TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS editorial_archive (batch INTEGER NOT NULL, step INTEGER NOT NULL, question TEXT NOT NULL, body TEXT NOT NULL, received INTEGER NOT NULL, PRIMARY KEY(batch,step))");
        return $db;
    }

    public static function query(PDO $db,string $sql,array $args=[]):PDOStatement {
        $q=$db->prepare($sql);
        foreach($args as $key=>$arg){
            $parameter=is_int($key)?$key+1:':'.ltrim($key,':');
            $type=match(true){is_int($arg)=>PDO::PARAM_INT,is_bool($arg)=>PDO::PARAM_BOOL,$arg===null=>PDO::PARAM_NULL,default=>PDO::PARAM_STR};
            $q->bindValue($parameter,$arg,$type);
        }
        $q->execute();
        return $q;
    }

    private function run(string $sql,array $args=[]):PDOStatement {return self::query($this->db,$sql,$args);}

    public function atomic(callable $fn):mixed {
        $this->db->exec('BEGIN IMMEDIATE');
        try{$result=$fn();$this->db->exec('COMMIT');return $result;}
        catch(Throwable $e){$this->db->exec('ROLLBACK');throw $e;}
    }

    public function role(int $uid):?string {
        $role=$this->run('SELECT role FROM editorial_roles WHERE uid=?',[$uid])->fetchColumn();
        return $role===false?null:(string)$role;
    }

    public function user(string $role):?int {
        $uid=$this->run('SELECT uid FROM editorial_roles WHERE role=?',[$role])->fetchColumn();
        return $uid===false?null:(int)$uid;
    }

    public function addRole(string $role,int $uid):void {
        $this->run('INSERT INTO editorial_roles(role,uid) VALUES(?,?)',[$role,$uid]);
    }

    public function removeRole(string $role):bool {
        return $this->run('DELETE FROM editorial_roles WHERE role=?',[$role])->rowCount()===1;
    }

    public function invite():?array {
        $row=$this->run('SELECT digest,expires FROM editorial_invite WHERE singleton=1')->fetch(PDO::FETCH_ASSOC);
        return $row===false?null:$row;
    }

    public function saveInvite(string $digest,int $expires):void {
        $this->run('INSERT INTO editorial_invite(singleton,digest,expires) VALUES(1,?,?)
            ON CONFLICT(singleton) DO UPDATE SET digest=excluded.digest,expires=excluded.expires',[$digest,$expires]);
    }

    public function clearInvite():void {$this->run('DELETE FROM editorial_invite');}

    public function markUpdate(int $id):bool {
        return $this->run('INSERT OR IGNORE INTO editorial_updates(id) VALUES(?)',[$id])->rowCount()===1;
    }

    public function questions():array {
        return $this->run('SELECT body FROM editorial_question_bank ORDER BY step')->fetchAll(PDO::FETCH_COLUMN);
    }

    public function replaceQuestions(array $questions):void {
        $this->run('DELETE FROM editorial_question_bank');
        foreach(array_values($questions) as $i=>$q)$this->run('INSERT INTO editorial_question_bank(step,body) VALUES(?,?)',[$i+1,$q]);
    }

    public function nextAnswerStep():int {
        return 1+(int)$this->run('SELECT COALESCE(MAX(step),0) FROM editorial_answers')->fetchColumn();
    }

    public function addAnswer(int $step,string $text,int $received):void {
        $this->run('INSERT INTO editorial_answers(step,body,received) VALUES(?,?,?)',[$step,$text,$received]);
    }

    public function answerCount(bool $skipped):int {
        return (int)$this->run($skipped?"SELECT COUNT(*) FROM editorial_answers WHERE body=''":"SELECT COUNT(*) FROM editorial_answers WHERE body<>''")->fetchColumn();
    }

    public function answers(int $page):array {
        return $this->run('SELECT step,body FROM editorial_answers ORDER BY step LIMIT 10 OFFSET ?',[($page-1)*10])->fetchAll(PDO::FETCH_ASSOC);
    }

    public function archiveCurrentAnswers(array $questions):bool {
        $rows=$this->run('SELECT step,body,received FROM editorial_answers ORDER BY step')->fetchAll(PDO::FETCH_ASSOC);
        if(!$rows)return false;
        $batch=1+$this->latestBatch();
        foreach($rows as $row)$this->run('INSERT INTO editorial_archive(batch,step,question,body,received) VALUES(?,?,?,?,?)',
            [$batch,(int)$row['step'],$questions[(int)$row['step']-1]??'',(string)$row['body'],(int)$row['received']]);
        $this->run('DELETE FROM editorial_answers');
        return true;
    }

    public function latestBatch():int {
        return (int)$this->run('SELECT COALESCE(MAX(batch),0) FROM editorial_archive')->fetchColumn();
    }

    public function archiveCount(int $batch):int {
        return (int)$this->run('SELECT COUNT(*) FROM editorial_archive WHERE batch=?',[$batch])->fetchColumn();
    }

    public function archive(int $batch,int $page):array {
        return $this->run('SELECT step,question,body FROM editorial_archive WHERE batch=? ORDER BY step LIMIT 10 OFFSET ?',
            [$batch,($page-1)*10])->fetchAll(PDO::FETCH_ASSOC);
    }
}

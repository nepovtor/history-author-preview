<?php
declare(strict_types=1);
require __DIR__.'/../../editorial-core.php';

function need(bool $condition,string $message):void {if(!$condition)throw new RuntimeException($message);}
$file=tempnam(sys_get_temp_dir(),'history-editorial-old-');
try{
    $legacy=new PDO('sqlite:'.$file,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
    // The pre-refactor on-disk layout: no migrations or new columns are needed.
    $legacy->exec("CREATE TABLE editorial_roles (role TEXT PRIMARY KEY, uid INTEGER UNIQUE NOT NULL);
        CREATE TABLE editorial_invite (singleton INTEGER PRIMARY KEY CHECK(singleton=1), digest TEXT NOT NULL, expires INTEGER NOT NULL);
        CREATE TABLE editorial_answers (step INTEGER PRIMARY KEY, body TEXT NOT NULL, received INTEGER NOT NULL);
        CREATE TABLE editorial_updates (id INTEGER PRIMARY KEY);
        CREATE TABLE editorial_question_bank (step INTEGER PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE editorial_archive (batch INTEGER NOT NULL, step INTEGER NOT NULL, question TEXT NOT NULL, body TEXT NOT NULL, received INTEGER NOT NULL, PRIMARY KEY(batch,step));
        INSERT INTO editorial_roles VALUES('owner',101),('author',202);
        INSERT INTO editorial_answers VALUES(1,'Старый ответ',42),(2,'',43);
        INSERT INTO editorial_question_bank VALUES(1,'Первый вопрос'),(2,'Второй вопрос'),(3,'Третий вопрос');
        INSERT INTO editorial_updates VALUES(7);
        INSERT INTO editorial_archive VALUES(5,1,'Архивный вопрос','Архивный ответ',41)");
    $schema=static fn(PDO $db)=>$db->query("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name")->fetchAll(PDO::FETCH_ASSOC);
    $before=$schema($legacy);$legacy=null;
    $db=editorial_db($file);$repo=new HistoryEditorialRepository($db);
    need($schema($db)===$before,'existing SQLite schema untouched');
    need($repo->role(202)==='author'&&$repo->user('owner')===101,'existing account roles');
    need($repo->answerCount(false)===1&&$repo->answerCount(true)===1&&$repo->nextAnswerStep()===3,'existing and skipped answers preserved');
    need($repo->questions()[0]==='Первый вопрос'&&$repo->archive(5,1)[0]['body']==='Архивный ответ','question bank and archive preserved');
    need(!$repo->markUpdate(7),'old replay ID recognized');
    try{$repo->atomic(function()use($repo){$repo->markUpdate(8);$repo->addAnswer(3,'Не коммитить',44);throw new RuntimeException('intentional rollback');});}
    catch(RuntimeException $e){need($e->getMessage()==='intentional rollback','expected transaction failure');}
    need($repo->nextAnswerStep()===3&&$repo->markUpdate(8),'failed transaction rolls back both answer and replay marker');
    need(str_contains((string)editorial_remove_author($repo,9),'ответы сохранены'),'legacy responses can still be archived');
    need($repo->latestBatch()===6&&$repo->archive(6,1)[0]['body']==='Старый ответ','new archive uses prior numbering');
    need($repo->archive(5,1)[0]['body']==='Архивный ответ'&&$repo->role(202)===null&&$repo->nextAnswerStep()===1,'old archive remains, author access revoked');
    echo "PASS editorial repository opens pre-refactor SQLite unchanged; roles, notes, archives, replay and rollback preserved\n";
}finally{unset($repo,$db,$legacy);@unlink($file);}

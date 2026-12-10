<?php
declare(strict_types=1);
require __DIR__.'/../../editorial-core.php';
function ed_need(bool $condition,string $message):void {if(!$condition)throw new RuntimeException($message);}
$db=editorial_db(':memory:');
$key=str_repeat('a',32);
$cfg=['owner_digest'=>hash('sha256',$key)];
$sent=[];
$api=function($method,$data)use(&$sent){
    ed_need($method==='sendMessage','no unrelated Telegram method');
    $sent[]=$data;
};
$update=function($id,$uid,$text,$chat='private')use($db,$cfg,$api){
    editorial_handle($db,$cfg,['update_id'=>$id,'message'=>['from'=>['id'=>$uid],'chat'=>['id'=>$uid,'type'=>$chat],'text'=>$text]],$api);
};
$update(1,604,'/answers');
$update(2,604,'Ответ без приглашения');
$update(3,604,'/start owner_'.str_repeat('b',32));
ed_need(count($sent)===1&&str_contains($sent[0]['text'],'недействительна'),'reject outsiders and wrong owner key');
$update(4,101,'/start owner_'.$key,'group');
ed_need($db->query('SELECT COUNT(*) FROM editorial_roles')->fetchColumn()===0,'ignore groups');
$update(5,101,'/start owner_'.$key);
$update(6,604,'/start owner_'.$key);
ed_need((int)$db->query("SELECT uid FROM editorial_roles WHERE role='owner'")->fetchColumn()===101,'bind owner once');
$update(7,101,'/questions');
ed_need(str_contains($sent[array_key_last($sent)]['text'],'1. Какой сценой'),'owner can inspect questions');
$update(8,101,'/invite');
preg_match('/start=author_([A-Za-z0-9_-]{32})/',$sent[array_key_last($sent)]['text'],$m);
ed_need(isset($m[1]),'issue one-time invite');
$update(9,303,'/start author_'.$m[1]);
$update(10,604,'/start author_'.$m[1]);
ed_need((int)$db->query("SELECT uid FROM editorial_roles WHERE role='author'")->fetchColumn()===303,'bind invited author only');
$update(11,604,'Посторонний текст');
$update(12,303,'Первая сцена');
$update(12,303,'Первый ответ повторно');
$update(13,303,'Второе событие');
$update(14,303,'Третья деталь');
$update(15,303,'Четвёртая пометка');
$update(16,303,'Последний кадр');
ed_need($db->query('SELECT COUNT(*) FROM editorial_answers')->fetchColumn()===5,'save five exact replies');
ed_need($db->query('SELECT body FROM editorial_answers WHERE step=1')->fetchColumn()==='Первая сцена','no overwrite or duplicate');
ed_need($sent[array_key_last($sent)]['chat_id']===101&&str_contains($sent[array_key_last($sent)]['text'],'завершил анкету'),'private notification');
$n=count($sent);
$update(17,604,'/answers');
$update(18,303,'/answers');
ed_need(count($sent)===$n+1&&!str_contains($sent[array_key_last($sent)]['text'],'Первая сцена'),'no full export outside owner chat');
$update(19,101,'/answers');
ed_need(count($sent)===$n+7&&$sent[array_key_last($sent)]['chat_id']===101&&$sent[array_key_last($sent)]['protect_content'],'private owner export');
echo "PASS editorial access, one-time invite, five answers, replay, and private export\n";

$update(20,604,"/setquestions\nNot allowed");
$update(21,101,"/setquestions\nNo group access",'group');
ed_need(count(editorial_bank($db))===5,'outsider or group cannot edit questions');
$update(22,101,"/setquestions\nУточнение сцены\nВторое уточнение");
ed_need(count(editorial_bank($db))===7,'append after author joined');
$update(22,101,"/setquestions\nУточнение сцены\nВторое уточнение");
ed_need(count(editorial_bank($db))===7,'replayed question list does not duplicate');
$update(23,303,'/question');
ed_need(str_contains($sent[array_key_last($sent)]['text'],"Вопрос 6 из 7:\nУточнение сцены"),'existing author resumes at next question');
$update(24,101,'/preview');
ed_need($sent[array_key_last($sent)]['protect_content']&&str_contains($sent[array_key_last($sent)]['text'],'Вопрос 1 из 7'),'owner gets private preview');
$update(25,101,'/answers');
ed_need(str_contains($sent[count($sent)-5]['text'],'Первая сцена'),'prior answer retained after append');

$db=editorial_db(':memory:');
$update=function($id,$uid,$text)use($db,$cfg,$api){
    editorial_handle($db,$cfg,['update_id'=>$id,'message'=>['from'=>['id'=>$uid],'chat'=>['id'=>$uid,'type'=>'private'],'text'=>$text]],$api);
};
$update(1,101,'/start owner_'.$key);
$update(2,101,"/setquestions\nПервый новый вопрос?\nВторой новый вопрос?");
ed_need(editorial_bank($db)===['Первый новый вопрос?','Второй новый вопрос?'],'replace generic prompts before author joins');
$update(3,101,'/preview');
ed_need(str_contains($sent[array_key_last($sent)]['text'],"Вопрос 1 из 2:\nПервый новый вопрос?"),'preview exact author card');
$update(4,101,'/invite');
preg_match('/start=author_([A-Za-z0-9_-]{32})/',$sent[array_key_last($sent)]['text'],$m);
$update(5,303,'/start author_'.$m[1]);
ed_need(str_contains($sent[array_key_last($sent)]['text'],"Вопрос 1 из 2:\nПервый новый вопрос?"),'author gets private custom prompt');
echo "PASS private editing, previews, append and replace behavior\n";

for($i=0;$i<4;$i++){
    $extra=array_map(static fn($n)=>"Дополнительный вопрос $n?",range($i*25+1,($i+1)*25));
    $update(20+$i,101,"/setquestions\n".implode("\n",$extra));
}
ed_need(count(editorial_bank($db))===102,'long bank keeps original questions');
$update(30,303,'/skip');
$update(30,303,'/skip');
ed_need($db->query('SELECT COUNT(*) FROM editorial_answers')->fetchColumn()===1,'skip advances once');
ed_need($db->query('SELECT body FROM editorial_answers WHERE step=1')->fetchColumn()==='','skip is not counted as an answer');
$update(31,303,'/question');
ed_need(str_contains($sent[array_key_last($sent)]['text'],"Вопрос 2 из 102")&&str_contains($sent[array_key_last($sent)]['text'],'/skip'),'resume shows progress and skip command');
$update(32,101,'/questions 5');
ed_need(str_contains($sent[array_key_last($sent)]['text'],'100. Дополнительный вопрос 98?'),'long bank is paginated');
$update(33,101,'/answers');
ed_need(str_contains($sent[count($sent)-2]['text'],'Пропущено: 1')&&str_contains($sent[array_key_last($sent)]['text'],'Пропущен.'),'owner can distinguish skips from replies');
echo "PASS long bank, pagination, and optional questions\n";

$update(34,303,'/removeauthor');
ed_need($db->query("SELECT COUNT(*) FROM editorial_roles WHERE role='author'")->fetchColumn()===1,'author cannot revoke own or others access');
$update(35,303,'Ответ для архива');
$update(36,101,'/removeauthor');
ed_need($db->query("SELECT COUNT(*) FROM editorial_roles WHERE role='author'")->fetchColumn()===0,'owner revokes author');
ed_need($db->query('SELECT COUNT(*) FROM editorial_answers')->fetchColumn()===0,'clean progress for future author');
ed_need($db->query('SELECT body FROM editorial_archive WHERE step=2')->fetchColumn()==='Ответ для архива','answers archived before clearing');
ed_need(count(editorial_bank($db))===102,'question bank remains unchanged');
$update(37,303,'/question');
ed_need($sent[array_key_last($sent)]['chat_id']===101,'revoked author cannot receive private prompts');
$update(38,101,'/authorstatus');
ed_need(str_contains($sent[array_key_last($sent)]['text'],'Активного автора нет. Активных приглашений нет.'),'status exposes no personal data');
$update(39,101,'/archive');
ed_need($sent[array_key_last($sent)]['protect_content']&&str_contains($sent[array_key_last($sent)]['text'],'Ответ для архива'),'owner can access private archive');
$update(40,101,'/invite');
preg_match('/start=author_([A-Za-z0-9_-]{32})/',$sent[array_key_last($sent)]['text'],$m);
$update(41,404,'/start author_'.$m[1]);
$update(36,101,'/removeauthor');
ed_need((int)$db->query("SELECT uid FROM editorial_roles WHERE role='author'")->fetchColumn()===404,'replayed removal does not affect a successor');
$update(42,404,'/question');
ed_need(str_contains($sent[array_key_last($sent)]['text'],'Вопрос 1 из 102'),'new author starts at first question');
echo "PASS owner-only revocation, private archive, progress reset, replay protection\n";

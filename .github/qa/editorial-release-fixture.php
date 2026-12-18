<?php
declare(strict_types=1);
// CLI-only fixture. It never uses the webhook or calls Telegram.
if(PHP_SAPI!=='cli')exit(1);
require __DIR__.'/../../editorial-core.php';
require __DIR__.'/../../editorial-publication.php';
[$self,$root,$node,$command]=$argv;
$ownerId=101;
$db=editorial_db($root.'/private/responses-test.sqlite');
editorial_query($db,"INSERT OR IGNORE INTO editorial_roles(role,uid) VALUES ('owner',101),('author',202)");
editorial_query($db,"INSERT OR IGNORE INTO editorial_answers(step,body,received) VALUES(1,'PRIVATE FIXTURE ANSWER',1)");
$id=(int)file_get_contents($root.'/sequence')+1;
file_put_contents($root.'/sequence',(string)$id);
$cfg=['owner_digest'=>str_repeat('a',64)];
$factory=static fn()=>new HistoryPublication([
    'enabled'=>true,'owner_id'=>(string)$ownerId,'private_root'=>$root.'/private',
    'target_root'=>$root.'/site','node'=>$node,
]);
$sent=[];
$send=static function(string $method,array $params)use(&$sent):void{$sent[]=[$method,$params];};
$source=isset($argv[4])?file_get_contents($argv[4]):null;
$read=static fn(string $id,int $limit)=>$source;
$msg=['from'=>['id'=>$ownerId],'chat'=>['id'=>$ownerId,'type'=>'private']];
if($source===null)$msg['text']=$command;
else{
    $msg['caption']=$command;
    $msg['document']=['file_id'=>'test_pack','file_size'=>strlen($source),'file_name'=>'preview.json','mime_type'=>'application/json'];
}
editorial_handle($db,$cfg,['update_id'=>$id,'message'=>$msg],$send,$factory,$read);
if(count($sent)!==1)throw new RuntimeException('Expected exactly one private Telegram response');
echo json_encode($sent[0],JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);

<?php
declare(strict_types=1);
require __DIR__.'/../../editorial-core.php';

function need(bool $ok,string $why):void {if(!$ok)throw new RuntimeException($why);}
$db=editorial_db(':memory:');
editorial_query($db,"INSERT INTO editorial_roles(role,uid) VALUES ('owner',101),('author',202)");
editorial_query($db,"INSERT INTO editorial_answers(step,body,received) VALUES(1,'PRIVATE ANSWER',1)");
$cfg=['owner_digest'=>str_repeat('a',64)];
$sent=[];
$send=static function(string $method,array $params)use(&$sent):void{$sent[]=[$method,$params];};
$pack=['index'=>['version'=>1,'chapters'=>[]],'editions'=>['part.json'=>['parts'=>[]]],'compatibility'=>['version'=>1,'chapters'=>[]]];
$bytes=json_encode($pack,JSON_THROW_ON_ERROR);
$file=['file_id'=>'test_json_1','file_name'=>'reader.json','file_size'=>strlen($bytes),'mime_type'=>'application/json'];
$readCount=0;
$read=static function(string $id,int $limit)use(&$readCount,$bytes):string {
    need($id==='test_json_1'&&$limit===524288,'fixed Telegram input bounds');
    ++$readCount;
    return $bytes;
};
$fake=new class {
    public array $calls=[];
    private string $digest='b000000000000000000000000000000000000000000000000000000000000000';
    private array $state=[];
    private array $pack=[];
    private function seen(string $name,string $owner):void {need($owner==='101','owner identity is verified Telegram UID');$this->calls[]=$name;}
    private function summary(string $v,string $state):array {return ['version'=>$v,'digest'=>$this->digest,'state'=>$state];}
    public function begin(string $v,array $pack,string $owner):array {
        $this->seen('begin',$owner);$this->pack=$pack;
        return $this->state=$this->summary($v,'draft');
    }
    public function preview(string $v,string $owner):array {
        $this->seen('preview',$owner);$this->state=$this->summary($v,'previewed');
        return $this->state+['pack'=>$this->pack];
    }
    public function approve(string $v,string $digest,string $owner):array {
        $this->seen('approve',$owner);need($digest===$this->digest,'approve exact digest');
        return $this->state=$this->summary($v,'approved');
    }
    public function publish(string $v,string $digest,string $owner):array {
        $this->seen('publish',$owner);need($digest===$this->digest,'publish exact digest');
        return $this->state=$this->summary($v,'published');
    }
    public function rollback(string $v,string $digest,string $owner):array {
        $this->seen('rollback',$owner);need($digest===$this->digest,'rollback exact digest');
        return $this->summary($v,'published');
    }
    public function status(string $owner):array {
        $this->seen('status',$owner);return ['active'=>$this->state?:null,'versions'=>$this->state?[$this->state]:[]];
    }
};
$factoryCalls=0;
$factory=static function()use(&$factoryCalls,$fake):object{++$factoryCalls;return $fake;};
$run=static function(int $id,int $uid,string $text,?array $doc=null,string $type='private',bool $enabled=true)use($db,$cfg,$send,$factory,$read):void {
    $msg=['from'=>['id'=>$uid],'chat'=>['id'=>$uid,'type'=>$type]];
    if($doc===null)$msg['text']=$text;
    else {$msg['caption']=$text;$msg['document']=$doc;}
    editorial_handle($db,$cfg,['update_id'=>$id,'message'=>$msg],$send,$enabled?$factory:null,$read);
};
$run(1,101,'/draft v1',$file,'private',false);
need($factoryCalls===0&&$readCount===0&&str_contains($sent[array_key_last($sent)][1]['text'],'не подключена'),'disabled config never reads uploaded document');
$run(2,202,'/draft v1',$file);
$run(3,303,'/draft v1',$file);
$run(4,101,'/draft v1',$file,'group');
need($factoryCalls===0&&$readCount===0,'non-owner/group cannot access publication');
$oversized=$file;$oversized['file_size']=524289;
$run(5,101,'/draft v1',$oversized);
need($readCount===0&&$fake->calls===[],'large file denied before any fetch');
$run(6,101,'/draft@history_editorial_bot v1',$file);
$run(6,101,'/draft v1',$file);
need($readCount===1&&$fake->calls===['begin'],'owner stages once, duplicate delivery ignored');
$run(7,101,'/review v1');
[$method,$review]=$sent[array_key_last($sent)];
need($method==='sendDocument'&&$review['chat_id']===101&&$review['protect_content'],'closed preview document');
need(json_decode($review['publication_document']['bytes'],true,64,JSON_THROW_ON_ERROR)===$pack,'preview shows exact reviewed payload');
need(!str_contains($review['publication_document']['bytes'],'PRIVATE ANSWER'),'never copies questionnaire responses');
preg_match('/SHA256 ([a-f0-9]{64})/',$review['caption'],$match);
need(isset($match[1]),'exact review digest visible');
$run(8,101,'/approve v1 '.$match[1]);
$run(9,101,'/publish v1 '.$match[1]);
$run(9,101,'/publish v1 '.$match[1]);
$run(10,101,'/rollback v0 '.$match[1]);
$run(11,101,'/release');
need($fake->calls===['begin','preview','approve','publish','rollback','status'],'separate, deduplicated owner actions');
need(editorial_query($db,'SELECT body FROM editorial_answers')->fetchColumn()==='PRIVATE ANSWER','private data untouched');
echo "PASS editorial publication Telegram routing: owner-only, disabled default, bounded upload, exact private preview, replay guard\n";

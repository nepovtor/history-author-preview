<?php
declare(strict_types=1);
// Run with PHP -d disable_functions=proc_open,proc_get_status,proc_close,proc_terminate,symlink.
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
define('HISTORY_ADMIN_APP',true);
require dirname(__DIR__,2).'/admin/server.php';

function verify(bool $condition,string $message):void {
    if(!$condition)throw new RuntimeException($message);
}
function copy_draft(object $source):object {
    return json_decode(history_admin_encode($source),false,64,JSON_THROW_ON_ERROR);
}
function reject_draft(object $before,callable $edit,string $label):void {
    $after=copy_draft($before);$edit($after);
    try{history_admin_validate([],history_admin_encode($after),history_admin_encode($before));}
    catch(HistoryAdminError $e){
        verify($e->status===422&&$e->getMessage()==='invalid_pack_or_immutable_ids',$label.' rejected for wrong reason');return;
    }
    throw new RuntimeException($label.' was not rejected');
}
verify(!function_exists('proc_open')&&!function_exists('symlink'),'Test must run in restricted PHP');
$base=history_admin_validate([]);$new=copy_draft($base);
verify(count($base->index->chapters)===2,'trusted template did not load');
$new->index->chapters[1]->range='';
$new->index->chapters[1]->parts[0]->title='';
$new->editions->{'chapter-2.json'}->parts[0]->title='';
$new->editions->{'chapter-2.json'}->parts[0]->date='';
$new->editions->{'chapter-2.json'}->parts[0]->place='';
$new->editions->{'chapter-2.json'}->parts[0]->text[0]='';
$new->editions->{'chapter-2.json'}->parts[0]->frames->{'0'}->alt='';
$catalog=(object)['id'=>'part-13','alias'=>13,'title'=>'','date'=>'','available'=>true];
$new->index->chapters[]=(object)['id'=>'chapter-3','number'=>3,'title'=>'','range'=>'','cover'=>'','file'=>'chapter-3.json','parts'=>[$catalog]];
$new->editions->{'chapter-3.json'}=(object)['id'=>'chapter-3','parts'=>[
    (object)['id'=>'part-13','title'=>'','date'=>'','place'=>'','frames'=>(object)[],'text'=>[''],'filmStarts'=>[0]]
]];
$new->compatibility->chapters[]=(object)['id'=>'chapter-3','number'=>3,'parts'=>[(object)['id'=>'part-13','alias'=>13]]];
$result=history_admin_validate([],history_admin_encode($new),history_admin_encode($base));
verify(history_admin_encode($result)===history_admin_encode($new),'Private blanks not preserved');
reject_draft($new,fn($a)=>$a->index->chapters[1]->parts[0]->alias=85,'catalog alias');
reject_draft($new,fn($a)=>$a->index->chapters[1]->parts[0]->available=false,'unavailable catalog part');
reject_draft($new,fn($a)=>$a->compatibility->chapters[1]->parts[0]->id='different-slot','compatibility floor');
reject_draft($new,function($a){
    $a->index->chapters[2]->id='renamed-chapter';
    $a->editions->{'chapter-3.json'}->id='renamed-chapter';
    $a->compatibility->chapters[2]->id='renamed-chapter';
},'saved chapter identity');
reject_draft($new,function($a){
    $a->index->chapters[2]->parts[0]->id='renamed-part';
    $a->editions->{'chapter-3.json'}->parts[0]->id='renamed-part';
    $a->compatibility->chapters[2]->parts[0]->id='renamed-part';
},'saved part identity');
reject_draft($new,function($a){
    $p=$a->editions->{'chapter-2.json'}->parts[0];
    unset($p->frames->{'1'},$p->cinemaY);
    $p->filmStarts=[0,2,3,4];
},'protected frame positions');
reject_draft($new,fn($a)=>$a->index->chapters[1]->profile='landscape','focal profile');
reject_draft($new,fn($a)=>$a->editions->{'chapter-2.json'}->parts[0]->frames->{'0'}->mobilePosition=[20,101],'frame offset bounds');
reject_draft($new,fn($a)=>$a->editions->{'chapter-2.json'}->parts[0]->frames->{'0'}->src='content/chapter-2.json','non-image path');
reject_draft($new,fn($a)=>$a->index->choices[0]->options[0]->part='unknown-part','missing choice reference');
reject_draft($new,fn($a)=>$a->index->choices[0]->aliases=[],'legacy choice alias');
reject_draft($new,fn($a)=>$a->index->chapters[1]->extra=true,'unknown metadata');
reject_draft($new,fn($a)=>$a->index->chapters[1]->file='content/chapter-2.json','invalid edition path');
reject_draft($new,function($a){$a->editions->{'unlisted.json'}=(object)['id'=>'stray','parts'=>[]];},'unlisted edition');
try{history_admin_validate([],str_repeat('x',HISTORY_ADMIN_LIMIT+1),history_admin_encode($new));throw new RuntimeException('Expected size rejection');}
catch(HistoryAdminError $e){verify($e->status===413,'Wrong size rejection');}
verify(history_admin_publication_enabled(['node'=>'/usr/bin/node','publication'=>['enabled'=>true,'node'=>'/usr/bin/node']])===false,'Publication should be disabled');
echo "PASS restricted PHP draft: template, incomplete private save, aliases, chapter identities, scene offsets, schema, size bounds, release off\n";

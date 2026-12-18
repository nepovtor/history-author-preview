<?php
declare(strict_types=1);
if(!defined('HISTORY_ADMIN_APP')){http_response_code(404);exit;}

/**
 * Data-only validation for the private working draft when PHP cannot start Node.
 * This does not build, review, approve, publish or activate a release.
 * Keep the accepted schema aligned with validate-draft.cjs, publication-bridge.cjs
 * and content.js. Validate raw input, including immutable old reading addresses.
 */
final class HistoryAdminPortableDraft {
    private const PART_SLUG='/\A[a-z][a-z0-9]*(?:-[a-z0-9]+)*\z/D';
    private const EDITION='/\A[a-z0-9-]+\.json\z/D';
    private const ART='/\A(?:assets|ui)\/[a-zA-Z0-9][a-zA-Z0-9_-]*\.(?:webp|png|jpe?g)\z/D';
    private const SHELL_ART='/\Aui\/[a-z0-9-]+-[a-f0-9]{10}\.webp\z/D';
    private const RESERVED_ROUTES=['home','chapters','chapter','film','map','diary','archive','bonus','uniform','bookmarks','settings','about','ending'];
    private const MAX_SAFE=9007199254740991;

    private static function expect(bool $ok):void {
        if(!$ok)throw new InvalidArgumentException('Invalid private draft structure');
    }
    private static function shape(mixed $v,array $required,array $optional=[]):object {
        self::expect($v instanceof stdClass);
        foreach($required as $key)self::expect(property_exists($v,$key));
        $allowed=array_fill_keys(array_merge($required,$optional),true);
        foreach(get_object_vars($v) as $key=>$_)self::expect(isset($allowed[$key]));
        return $v;
    }
    private static function items(mixed $v,bool $nonempty=false):array {
        self::expect(is_array($v)&&array_is_list($v)&&(!$nonempty||count($v)>0));
        return $v;
    }
    private static function text(mixed $value,bool $mayBeBlank=false):void {
        self::expect(is_string($value)&&($mayBeBlank||preg_match('/[^\s\x{FEFF}]/u',$value)===1));
    }
    private static function token(mixed $value,string $pattern):string {
        self::expect(is_string($value)&&preg_match($pattern,$value)===1);
        return $value;
    }
    private static function slug(mixed $value):string {return self::token($value,self::PART_SLUG);}
    private static function art(mixed $value,bool $blank=false):void {
        if($blank&&is_string($value)&&preg_match('/[^\s\x{FEFF}]/u',$value)===0)return;
        self::token($value,self::ART);
    }
    private static function integer(mixed $value,int $min,int $max=self::MAX_SAFE):int {
        self::expect((is_int($value)||is_float($value))&&is_finite((float)$value)&&floor((float)$value)===(float)$value&&$value>=$min&&$value<=$max);
        return (int)$value;
    }
    private static function percent(mixed $value):void {
        self::expect((is_int($value)||is_float($value))&&is_finite((float)$value)&&$value>=0&&$value<=100);
    }
    private static function fields(object $v,array $keys,bool $blank=false):void {
        foreach($keys as $key)if(property_exists($v,$key))self::text($v->{$key},$blank);
    }
    private static function maybeBool(object $v,array $keys):void {
        foreach($keys as $key)if(property_exists($v,$key))self::expect(is_bool($v->{$key}));
    }
    private static function route(mixed $value):string{
        $route=self::slug($value);self::expect(!in_array($route,self::RESERVED_ROUTES,true));return $route;
    }

    /** Returns only the structure required for identity and routing checks. */
    private static function check(object $pack):array {
        self::shape($pack,['index','editions','compatibility']);
        $index=self::shape($pack->index,['version','chapters','choices','archive'],['offlineShellArt']);
        self::integer($index->version,1,1);
        $chapters=self::items($index->chapters,true);
        $editions=$pack->editions;self::expect($editions instanceof stdClass);
        $chapterByKey=[];$chapterNumbers=[];$usedEdition=[];$partByKey=[];$slots=[];$floor=[];$bareEnding=false;$offline=false;
        foreach($chapters as $entry){
            $c=self::shape($entry,['id','number','title','range','cover','file','parts'],['profile','teaser','ending','legacyFilmMigration','legacyOffline','offlineExtras']);
            $id=self::slug($c->id);$number=self::integer($c->number,1);$file=self::token($c->file,self::EDITION);
            self::expect(!isset($chapterByKey[$id])&&!isset($chapterNumbers[$number])&&!isset($usedEdition[$file])&&property_exists($editions,$file));
            self::fields($c,['title','range'],true);self::art($c->cover,true);
            if(property_exists($c,'profile'))self::expect($c->profile==='portrait');
            if(property_exists($c,'teaser'))self::expect($c->teaser==='chapter-2.html');
            self::maybeBool($c,['legacyFilmMigration','legacyOffline']);
            if(($c->legacyOffline??false)===true){self::expect(!$offline);$offline=true;}
            if(property_exists($c,'ending')){
                $ending=self::shape($c->ending,[],['title','quote','bareAlias']);
                self::fields($ending,['title','quote'],true);self::maybeBool($ending,['bareAlias']);
                if(($ending->bareAlias??false)===true){self::expect(!$bareEnding);$bareEnding=true;}
            }
            if(property_exists($c,'offlineExtras'))foreach(self::items($c->offlineExtras) as $extra)self::art($extra);
            $usedEdition[$file]=true;$chapterNumbers[$number]=true;
            $chapterByKey[$id]=[$c->legacyOffline??null,$c->legacyFilmMigration??null,$c->profile??null,$c->teaser??null,$c->ending->bareAlias??null];
            $edition=self::shape($editions->{$file},['id','parts']);
            self::expect($edition->id===$id);
            $parts=[];
            foreach(self::items($edition->parts,true) as $entryPart){
                $p=self::shape($entryPart,['id','title','date','place','frames','text'],['image','filmStarts','cinemaY','filmArt','thumbnail','clarification','readerFigure','diaryText']);
                $pid=self::slug($p->id);self::expect(!isset($parts[$pid]));$parts[$pid]=$p;
            }
            $chapterFloor=['id'=>$id,'number'=>$number,'parts'=>[]];
            foreach(self::items($c->parts,true) as $entryRef){
                $ref=self::shape($entryRef,['id','alias','title','date','available']);
                $pid=self::slug($ref->id);$alias=self::integer($ref->alias,1);
                self::expect($ref->available===true&&$alias===count($slots)+1&&isset($parts[$pid])&&!isset($partByKey[$pid]));
                self::fields($ref,['title','date'],true);
                $p=$parts[$pid];unset($parts[$pid]);$partByKey[$pid]=true;
                $starts=self::checkPart($p);
                $slots[]=['id'=>$pid,'alias'=>$alias,'chapter'=>$id,'number'=>$number,'starts'=>$starts];
                $chapterFloor['parts'][]=['id'=>$pid,'alias'=>$alias];
            }
            self::expect($parts===[]);
            $floor[]=$chapterFloor;
        }
        self::expect(count(get_object_vars($editions))===count($usedEdition));

        $routeOwners=[];$usedSources=[];$usedDestinations=[];
        foreach(self::items($index->choices) as $entry){
            $q=self::shape($entry,['part','route','aliases','nextLabel','title','image','alt','copy','label','returnLabel','options']);
            $owner=self::slug($q->part);
            self::expect(isset($partByKey[$owner])&&!isset($usedSources[$owner]));$usedSources[$owner]=true;
            self::fields($q,['nextLabel','title','alt','copy','label','returnLabel']);
            self::art($q->image);
            foreach(array_merge([$q->route],self::items($q->aliases)) as $value){
                $route=self::route($value);self::expect(!isset($routeOwners[$route]));$routeOwners[$route]=$owner;
            }
            foreach(self::items($q->options,true) as $entryTarget){
                $o=self::shape($entryTarget,['part','label']);$target=self::slug($o->part);
                self::expect(isset($partByKey[$target])&&!isset($usedDestinations[$target]));$usedDestinations[$target]=true;
                self::text($o->label);
            }
        }
        foreach(self::items($index->archive) as $entry){
            $art=self::shape($entry,['src','title','caption']);self::art($art->src);self::fields($art,['title','caption']);
        }
        if(property_exists($index,'offlineShellArt'))foreach(self::items($index->offlineShellArt) as $path)self::token($path,self::SHELL_ART);

        $compat=self::shape($pack->compatibility,['version','chapters']);self::integer($compat->version,1,1);$declared=[];
        foreach(self::items($compat->chapters,true) as $entry){
            $c=self::shape($entry,['id','number','parts']);
            $cFloor=['id'=>self::slug($c->id),'number'=>self::integer($c->number,1),'parts'=>[]];
            foreach(self::items($c->parts,true) as $entryLink){
                $l=self::shape($entryLink,['id','alias']);
                $cFloor['parts'][]=['id'=>self::slug($l->id),'alias'=>self::integer($l->alias,1)];
            }
            $declared[]=$cFloor;
        }
        self::expect($floor===$declared);
        return ['slots'=>$slots,'chapters'=>$chapterByKey,'routes'=>$routeOwners];
    }

    private static function checkPart(object $p):array{
        self::fields($p,['title','date','place','clarification','diaryText'],true);
        foreach(['image','thumbnail'] as $key)if(property_exists($p,$key))self::art($p->{$key},true);
        $text=self::items($p->text,true);
        foreach($text as $chunk)self::text($chunk,true);
        $max=count($text)-1;$previous=-1;$starts=[];$startSet=[];
        foreach(property_exists($p,'filmStarts')?self::items($p->filmStarts,true):range(0,$max) as $step){
            $step=self::integer($step,0,$max);
            self::expect($step>$previous&&($previous>=0||$step===0));
            $starts[]=$step;$startSet[$step]=true;$previous=$step;
        }
        if(property_exists($p,'cinemaY')){
            $cinema=self::items($p->cinemaY);self::expect(count($cinema)===count($starts));
            foreach($cinema as $y)self::percent($y);
        }
        $frames=$p->frames;self::expect($frames instanceof stdClass||is_array($frames));
        foreach($frames as $key=>$entry){
            self::expect(preg_match('/\A(?:0|[1-9][0-9]*)\z/D',(string)$key)===1&&isset($startSet[$key]));
            $f=self::shape($entry,['src','alt'],['mobilePosition','title','focalY']);
            self::art($f->src);self::fields($f,['alt','title'],true);
            if(property_exists($f,'focalY'))self::percent($f->focalY);
            if(property_exists($f,'mobilePosition')){
                $offsets=self::items($f->mobilePosition);self::expect(count($offsets)===2);
                foreach($offsets as $offset)self::percent($offset);
            }
        }
        if(property_exists($p,'filmArt'))foreach(self::items($p->filmArt) as $entry){
            $f=self::shape($entry,['from','src','alt'],['style']);
            self::expect(isset($startSet[self::integer($f->from,0,$max)]));
            self::art($f->src);self::text($f->alt);
            if(property_exists($f,'style'))self::expect($f->style==='sparring');
        }
        if(property_exists($p,'readerFigure')){
            $f=self::shape($p->readerFigure,['after','alt','caption'],['style']);
            self::expect(property_exists($p,'image'));self::art($p->image);
            self::integer($f->after,0,$max);self::fields($f,['alt','caption']);
            if(property_exists($f,'style'))self::expect($f->style==='sparring');
        }
        return $starts;
    }

    private static function match(array $old,array $new,bool $baseline):void{
        foreach($old['slots'] as $i=>$previous){
            $slot=$new['slots'][$i]??null;
            self::expect(is_array($slot)&&$slot['id']===$previous['id']&&$slot['alias']===$previous['alias']
                &&$slot['chapter']===$previous['chapter']&&$slot['number']===$previous['number']
                &&array_slice($slot['starts'],0,count($previous['starts']))===$previous['starts']);
        }
        if($baseline){
            foreach($old['chapters'] as $id=>$privacy)self::expect(($new['chapters'][$id]??null)===$privacy);
            foreach($old['routes'] as $route=>$owner)self::expect(($new['routes'][$route]??null)===$owner);
        }
    }

    private static function decode(string $input):object{
        self::expect(strlen($input)<=HISTORY_ADMIN_LIMIT);
        $decoded=json_decode($input,false,64,JSON_THROW_ON_ERROR);
        self::expect($decoded instanceof stdClass);
        return $decoded;
    }
    private static function content(string $file):object{
        // Only the trusted checked-in index supplies edition filenames. Never
        // resolve an incoming or prior draft's paths on disk.
        self::token($file,self::EDITION);
        $dir=dirname(__DIR__).'/content';$path=$dir.'/'.$file;
        if(realpath($dir)!==$dir||realpath($path)!==$path||!is_file($path))throw new RuntimeException('Reader template unavailable');
        return self::decode(history_admin_read($path,HISTORY_ADMIN_LIMIT));
    }
    private static function baseline():object{
        $index=self::content('index.json');$editions=new stdClass;
        $root=self::shape($index,['version','chapters','choices','archive'],['offlineShellArt']);
        foreach(self::items($root->chapters,true) as $entry){
            self::expect($entry instanceof stdClass);
            $file=self::token($entry->file??null,self::EDITION);
            self::expect(!property_exists($editions,$file)&&!in_array($file,['index.json','compatibility.json'],true));
            $editions->{$file}=self::content($file);
        }
        return (object)['index'=>$index,'editions'=>$editions,'compatibility'=>self::content('compatibility.json')];
    }
    public static function validate(?string $incoming,?string $prior):object{
        $base=self::baseline();
        try{$floor=self::check($base);}catch(InvalidArgumentException $e){throw new RuntimeException('Invalid reader template',0,$e);}
        if(strlen(history_admin_encode($base))>HISTORY_ADMIN_LIMIT)throw new RuntimeException('Reader template too large');
        if($incoming===null&&$prior===null)return $base;
        if($incoming===null||$prior===null)throw new RuntimeException('Missing prior draft');
        if(strlen($incoming)>HISTORY_ADMIN_LIMIT||strlen($prior)>HISTORY_ADMIN_LIMIT)throw new HistoryAdminError(413,'pack_too_large');
        // If the server's on-disk working draft is invalid, fail closed without
        // trusting a proposed replacement or its own compatibility declaration.
        try{$previous=self::check(self::decode($prior));self::match($floor,$previous,true);}
        catch(InvalidArgumentException|JsonException $e){throw new RuntimeException('Invalid stored draft',0,$e);}
        try{
            $raw=self::decode($incoming);$candidate=self::check($raw);
            self::match($floor,$candidate,true);self::match($previous,$candidate,false);
            if(strlen(history_admin_encode($raw))>HISTORY_ADMIN_LIMIT)throw new HistoryAdminError(413,'pack_too_large');
            return $raw;
        }catch(InvalidArgumentException|JsonException){throw new HistoryAdminError(422,'invalid_pack_or_immutable_ids');}
    }
}

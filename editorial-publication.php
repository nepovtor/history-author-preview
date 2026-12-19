<?php
declare(strict_types=1);

/** Private publication workflow. Included by a trusted owner adapter, never a webhook itself. */
final class HistoryPublication {
    private string $private;
    private string $target;
    private string $node;
    private ?string $art;
    private string $owner;
    private ?string $staticAssets=null;
    private const UPLOAD='/\Aassets\/(history-admin-([a-f0-9]{32})\.webp)\z/D';
    private const VERSIONED=['app.js','content.js','offline.js','reader-analytics.js','storage.js','styles.css'];
    private const LIMIT=524288;
    private const VERSION='/\A[a-z0-9][a-z0-9-]{0,47}\z/D';
    private const DIGEST='/\A[a-f0-9]{64}\z/D';
    private const FILE='/\A(?:[a-z0-9-]+\.(?:html|js|css|json|webmanifest)|content\/[a-z0-9-]+\.json|(?:assets|ui|icons)\/[a-zA-Z0-9][a-zA-Z0-9_-]*\.(?:webp|png|jpe?g))\z/D';

    public function __construct(array $config) {
        if(($config['enabled']??false)!==true)throw new RuntimeException('Publication is disabled');
        $owner=$config['owner_id']??null;
        if(!is_string($owner)||!preg_match('/\A[1-9][0-9]{0,19}\z/D',$owner))throw new RuntimeException('Invalid publication owner');
        $this->owner=$owner;
        $this->private=self::existingDir($config['private_root']??null);
        $this->target=self::existingDir($config['target_root']??null);
        $this->art=isset($config['approved_art_dir'])?self::existingDir($config['approved_art_dir']):null;
        $node=$config['node']??null;
        if(!is_string($node)||!str_starts_with($node,'/')||!is_file($node)||!is_executable($node))
            throw new RuntimeException('Invalid publication builder');
        $this->node=$node;
        $doc=realpath($_SERVER['DOCUMENT_ROOT']??'');
        if((fileperms($this->private)&0077)!==0||self::overlap($this->private,$this->target)
            ||($this->art!==null&&self::overlap($this->art,$this->target))
            ||($doc!==false&&$doc!==''&&(self::inside($this->private,$doc)||self::inside($this->target,$doc)||($this->art!==null&&self::inside($this->art,$doc)))))
            throw new RuntimeException('Unsafe publication directories');
        if(array_key_exists('static_assets_dir',$config)){
            $this->staticAssets=self::existingDir($config['static_assets_dir']);
            $web=dirname($this->staticAssets);$app=dirname($web);
            $privateHtml=self::existingDir($app.'/private_html');
            if(PHP_SAPI!=='cli'||!function_exists('link')||basename($web)!=='public_html'
                ||basename($this->staticAssets)!=='assets'||!self::inside($this->private,$privateHtml)
                ||!self::inside($this->target,$privateHtml)||
                ($this->art!==null&&!self::inside($this->art,$privateHtml))
                ||(fileperms($this->target)&0777)!==0711
                ||stat($this->private)['dev']!==stat($this->staticAssets)['dev'])
                throw new RuntimeException('Unsafe static publication destination');
        }
    }

    private static function inside(string $candidate,string $parent):bool {
        return $candidate===$parent||str_starts_with($candidate,rtrim($parent,'/').'/');
    }
    private static function overlap(string $a,string $b):bool {return self::inside($a,$b)||self::inside($b,$a);}
    private static function existingDir(mixed $path):string {
        if(!is_string($path)||$path===''||$path[0]!=='/'||$path==='/'||realpath($path)!==$path||!is_dir($path))
            throw new RuntimeException('Invalid publication directory');
        return $path;
    }
    private static function mkdir(string $path,int $mode=0700):void {
        if(!is_dir($path)&&!@mkdir($path,$mode))throw new RuntimeException('Could not create release directory');
        if(is_link($path)||realpath($path)!==$path)throw new RuntimeException('Unsafe release directory');
    }
    private static function encode(mixed $value):string {
        return json_encode($value,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR);
    }
    private static function json(string $file,bool $arrays=true,int $limit=self::LIMIT):mixed {
        if(!is_file($file)||is_link($file))throw new RuntimeException('Missing release metadata');
        $bytes=@file_get_contents($file,false,null,0,$limit+1);
        if(!is_string($bytes)||strlen($bytes)>$limit)throw new RuntimeException('Invalid release metadata');
        return json_decode($bytes,$arrays,64,JSON_THROW_ON_ERROR);
    }
    private static function persist(string $path,string $value):void {
        $tmp=dirname($path).'/.write-'.bin2hex(random_bytes(12));
        $fp=@fopen($tmp,'xb');
        if($fp===false)throw new RuntimeException('Could not save release metadata');
        try {
            if(!chmod($tmp,0600)||fwrite($fp,$value)!==strlen($value)||!fflush($fp)||(function_exists('fsync')&&!fsync($fp)))
                throw new RuntimeException('Could not save release metadata');
            fclose($fp);$fp=null;
            if(!@rename($tmp,$path))throw new RuntimeException('Could not save release metadata');
        } finally {
            if(is_resource($fp))fclose($fp);
            if(is_file($tmp))@unlink($tmp);
        }
    }
    private static function removeTemp(string $dir):void {
        if(is_link($dir)||!is_dir($dir))return;
        foreach(new FilesystemIterator($dir) as $entry){
            if($entry->isDir()&&!$entry->isLink())self::removeTemp($entry->getPathname());
            else @unlink($entry->getPathname());
        }
        @rmdir($dir);
    }
    private function save(array $state):void {self::persist($this->private.'/state.json',self::encode($state));}
    private function current():?string {
        clearstatcache(true,$this->target.'/current');
        $path=$this->target.'/current';
        if(!is_link($path)){
            if(file_exists($path))throw new RuntimeException('Unmanaged reader target');
            return null;
        }
        $dest=readlink($path);
        if(!is_string($dest)||!preg_match('/\Areleases\/[a-z0-9][a-z0-9-]{0,47}--[a-f0-9]{64}\z/D',$dest)
            ||realpath($this->target.'/'.$dest)!==$this->target.'/'.$dest||!is_dir($this->target.'/'.$dest))
            throw new RuntimeException('Unmanaged reader target');
        return $dest;
    }
    private function withOwner(string $owner,callable $fn):mixed {
        if(!hash_equals($this->owner,$owner))throw new RuntimeException('Publication owner required');
        $lock=$this->private.'/publication.lock';
        if(is_link($lock))throw new RuntimeException('Invalid publication lock');
        $fp=@fopen($lock,'c');
        if($fp===false)throw new RuntimeException('Could not open publication lock');
        try{
            if(!flock($fp,LOCK_EX))throw new RuntimeException('Could not lock publication');
            chmod($lock,0600);
            self::mkdir($this->private.'/drafts');
            $file=$this->private.'/state.json';
            $state=file_exists($file)||is_link($file)?self::json($file,true,16*self::LIMIT):
                ['versions'=>[],'active'=>null,'slots'=>[],'pending'=>null];
            if(!is_array($state)||!is_array($state['versions']??null)||!is_array($state['slots']??null)
                ||!array_key_exists('pending',$state)||!array_key_exists('active',$state))throw new RuntimeException('Invalid publication state');
            $current=$this->current();
            if($state['pending']!==null){
                $pending=$state['pending'];
                if($current===$pending['target'])$this->complete($state,$pending);
                elseif($current===$pending['old']){$state['pending']=null;$this->save($state);}
                else throw new RuntimeException('Reader switch could not be reconciled');
            }
            $record=$this->active($state);
            if($current!==($record===null?null:self::targetName($record)))throw new RuntimeException('Reader target changed outside publication');
            return $fn($state);
        }finally{flock($fp,LOCK_UN);fclose($fp);}
    }
    private static function key(string $version):string {
        if(!preg_match(self::VERSION,$version))throw new RuntimeException('Invalid release version');
        return 'v:'.$version;
    }
    private static function summary(array $record):array {
        return ['version'=>$record['version'],'digest'=>$record['digest'],'state'=>$record['state']];
    }
    private function active(array $state):?array {
        return $state['active']===null?null:($state['versions'][$state['active']]??throw new RuntimeException('Missing active release'));
    }
    private static function record(array $state,string $version,?string $digest=null):array {
        $record=$state['versions'][self::key($version)]??throw new RuntimeException('Unknown release');
        if($digest!==null&&(!preg_match(self::DIGEST,$digest)||!hash_equals($record['digest'],$digest)))
            throw new RuntimeException('Release digest does not match');
        return $record;
    }
    private static function targetName(array $r):string {return 'releases/'.$r['version'].'--'.$r['digest'];}
    private function draftDir(array $r):string {
        return self::existingDir($this->private.'/drafts/'.$r['version']);
    }
    private static function readerFiles(string $root):array {
        self::existingDir($root);$actual=[];
        $tree=new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root,FilesystemIterator::SKIP_DOTS),RecursiveIteratorIterator::SELF_FIRST);
        foreach($tree as $entry){
            $file=$entry->getPathname();$relative=substr($file,strlen($root)+1);
            if($entry->isLink()||realpath($file)!==$file)throw new RuntimeException('Unsafe release artifact');
            if($entry->isDir()){
                if(!in_array($relative,['assets','content','icons','ui'],true))throw new RuntimeException('Unexpected release directory');
                continue;
            }
            if(!$entry->isFile()||!preg_match(self::FILE,$relative)||$entry->getSize()>16*1024*1024||count($actual)>=1024)
                throw new RuntimeException('Unexpected release artifact');
            $hash=hash_file('sha256',$file);
            if(!is_string($hash))throw new RuntimeException('Unreadable release artifact');
            $actual[$relative]=$hash;
        }
        ksort($actual,SORT_STRING);
        foreach(['index.html','sw.js','app.js','offline-assets.json','content/index.json','content/compatibility.json'] as $required)
            if(!isset($actual[$required]))throw new RuntimeException('Incomplete release artifact');
        return $actual;
    }
    private static function treeDigest(array $files):string {
        ksort($files,SORT_STRING);$ctx=hash_init('sha256');
        foreach($files as $file=>$digest)hash_update($ctx,$file."\t".$digest."\n");
        return hash_final($ctx);
    }
    private function verify(array $record):array {
        $dir=$this->draftDir($record);
        $files=self::readerFiles($dir.'/reader');
        $preview=self::json($dir.'/preview.json',false,2*self::LIMIT);
        $slots=self::json($dir.'/slots.json');
        if(!hash_equals($record['digest'],self::treeDigest($files))
            ||!hash_equals($record['packHash'],hash('sha256',self::encode($preview)))
            ||!hash_equals($record['slotsHash'],hash('sha256',self::encode($slots))))
            throw new RuntimeException('Release files no longer match the reviewed edition');
        return [$files,$preview,$slots];
    }
    private static function compatible(array $floor,array $candidate):void {
        foreach($floor as $old){
            $item=$candidate[$old['alias']-1]??null;
            if(!is_array($item)||$item['id']!==$old['id']||$item['chapter']!==$old['chapter']||$item['number']!==$old['number']||array_slice($item['starts'],0,count($old['starts']))!==$old['starts'])
                throw new RuntimeException('This edition cannot retain already published links or frames');
        }
    }
    private function builder(array $args):void {
        // Every argument is an internally allocated, absolute location or a fixed operation.
        $cmd=[$this->node,__DIR__.'/ops/publication-bridge.cjs',...$args];
        $props=[0=>['file','/dev/null','r'],1=>['file','/dev/null','w'],2=>['file','/dev/null','w']];
        $process=@proc_open($cmd,$props,$unused,__DIR__,['PATH'=>'/usr/bin:/bin','LANG'=>'C.UTF-8'],['bypass_shell'=>true]);
        if(!is_resource($process))throw new RuntimeException('Reader build is unavailable');
        $deadline=microtime(true)+30;$exit=null;
        while(true){
            $status=proc_get_status($process);
            if(!$status['running']){$exit=$status['exitcode'];break;}
            if(microtime(true)>$deadline){proc_terminate($process,9);break;}
            usleep(30000);
        }
        $closed=proc_close($process);
        if(($exit===-1?$closed:$exit)!==0)throw new RuntimeException('The reader build rejected this draft');
    }
    private function prepare(array &$state,string $version,?string $payload):array {
        $key=self::key($version);
        if(isset($state['versions'][$key])){
            $r=$state['versions'][$key];
            if($r['inputHash']!==($payload===null?null:hash('sha256',$payload)))
                throw new RuntimeException('Release version already names different content');
            return self::summary($r);
        }
        if(count($state['versions'])>=128)throw new RuntimeException('Release history capacity reached');
        $temp=$this->private.'/.draft-'.bin2hex(random_bytes(12));
        self::mkdir($temp);
        try{
            $input=$temp.'/input.json';$out=$temp.'/out';
            if($payload===null)$this->builder(['baseline',$input]);
            else self::persist($input,$payload);
            self::mkdir($out);
            $art=$this->art!==null&&$payload!==null?[$this->art]:[];
            $this->builder(['build',$input,$out,...$art]);
            $files=self::readerFiles($out.'/reader');
            $expected=self::json($out.'/hashes.json');
            if($files!==$expected)throw new RuntimeException('The reader build did not reproduce its manifest');
            $slots=self::json($out.'/slots.json');self::compatible($state['slots'],$slots);
            $preview=self::json($out.'/preview.json',false,2*self::LIMIT);
            $record=['version'=>$version,'digest'=>self::treeDigest($files),'state'=>'draft',
                'basedOn'=>$state['active'],'inputHash'=>$payload===null?null:hash('sha256',$payload),
                'packHash'=>hash('sha256',self::encode($preview)),'slotsHash'=>hash('sha256',self::encode($slots))];
            $destination=$this->private.'/drafts/'.$version;
            if(file_exists($destination)||is_link($destination)||!@rename($out,$destination))
                throw new RuntimeException('Could not preserve private draft');
            $state['versions'][$key]=$record;
            try{$this->save($state);}catch(Throwable $e){self::removeTemp($destination);throw $e;}
            return self::summary($record);
        }finally{self::removeTemp($temp);}
    }

    public function baseline(string $owner):array {
        return $this->withOwner($owner,fn(array &$state)=>$this->prepare($state,'baseline',null));
    }
    public function begin(string $version,array $approvedPack,string $owner):array {
        return $this->withOwner($owner,function(array &$state)use($version,$approvedPack){
            if($version==='baseline')throw new RuntimeException('Reserved release version');
            $bytes=self::encode($approvedPack);
            if(strlen($bytes)>self::LIMIT)throw new RuntimeException('Reader draft is too large');
            return $this->prepare($state,$version,$bytes);
        });
    }
    public function preview(string $version,string $owner):array {
        return $this->withOwner($owner,function(array &$state)use($version){
            $r=self::record($state,$version);[, $pack]=$this->verify($r);
            if($r['state']==='draft'){
                $r['state']='previewed';$state['versions'][self::key($version)]=$r;$this->save($state);
            }
            return self::summary($r)+['pack'=>$pack];
        });
    }
    public function approve(string $version,string $digest,string $owner):array {
        return $this->withOwner($owner,function(array &$state)use($version,$digest){
            $r=self::record($state,$version,$digest);
            if($r['state']==='draft')throw new RuntimeException('Review the exact draft before approving');
            $this->verify($r);
            if($r['state']==='previewed'){
                $r['state']='approved';$state['versions'][self::key($version)]=$r;$this->save($state);
            }
            return self::summary($r);
        });
    }
    private function stagePublic(array $record,array $files):void {
        $releases=$this->target.'/releases';
        $new=!is_dir($releases);
        self::mkdir($releases,0755);
        if($this->staticAssets!==null){
            // Worker umask is 0077. Only this dedicated immutable build tree,
            // not its siblings or private publication state, is traversable.
            if($new&&!chmod($releases,0711))
                throw new RuntimeException('Could not set static release permissions');
            clearstatcache(true,$releases);
            if((fileperms($releases)&0777)!==0711)
                throw new RuntimeException('Unsafe static release permissions');
        }
        $dest=$this->target.'/'.self::targetName($record);
        if(is_dir($dest)){
            if(self::readerFiles($dest)!==$files||($this->staticAssets!==null&&
                ((fileperms($dest)&0777)!==0711||(fileperms($dest.'/content')&0777)!==0711)))
                throw new RuntimeException('Existing release does not match its checked files or permissions');
            return;
        }
        if(file_exists($dest)||is_link($dest))throw new RuntimeException('Unsafe release target');
        $build=$this->target.'/releases/.incoming-'.bin2hex(random_bytes(12));
        self::mkdir($build);
        try{
            $from=$this->draftDir($record).'/reader/';
            foreach($files as $path=>$digest){
                $prefix=dirname($build.'/'.$path);
                if($prefix!==$build)self::mkdir($prefix,0755);
                $output=$build.'/'.$path;
                if(!copy($from.$path,$output)||!chmod($output,0644))throw new RuntimeException('Could not stage release file');
            }
            $mode=$this->staticAssets===null?0755:0711;
            if(self::readerFiles($build)!==$files||!chmod($build,$mode)
                ||($this->staticAssets!==null&&!chmod($build.'/content',0711))||!@rename($build,$dest))
                throw new RuntimeException('Could not seal complete release');
        }finally{self::removeTemp($build);}
    }
    private static function regularDigest(string $file,string $wanted):bool {
        clearstatcache(true,$file);
        return !is_link($file)&&is_file($file)&&hash_file('sha256',$file)===$wanted;
    }

    private static function alreadyProjected(string $file,string $digest):bool {
        return self::regularDigest($file,$digest)&&(fileperms($file)&0777)===0644;
    }

    /**
     * Static hosting serves historic artwork directly and does not validate ?v=.
     * A content release may never change these URL-versioned bytes, or make
     * existing unversioned artwork suddenly resolve to different bytes.
     * New uploads have one unambiguous, content-addressed public location.
     */
    private function staticRequirements(array $files):array {
        if($this->staticAssets===null)return [];
        $root=dirname($this->staticAssets);
        foreach(self::VERSIONED as $name){
            $path=$root.'/'.$name;clearstatcache(true,$path);
            // The deliberately managed shell names may already be symlinks.
            // Refuse a link resolving outside the verified release target.
            if(!isset($files[$name])||!is_file($path)
                ||(is_link($path)&&!self::inside(realpath($path)?:'',$this->target))
                ||hash_file('sha256',$path)!==$files[$name])
                throw new RuntimeException('Static reader code must stay byte-identical');
        }
        $uploads=[];
        foreach($files as $path=>$digest){
            if(preg_match(self::UPLOAD,$path,$parts)===1){
                if(!hash_equals($parts[2],substr($digest,0,32)))
                    throw new RuntimeException('Uploaded artwork name does not match digest');
                $uploads[$path]=$digest;
            }elseif(preg_match('/\A(?:assets|icons|ui)\//D',$path)===1){
                if(realpath($root.'/'.$path)!==$root.'/'.$path||!self::regularDigest($root.'/'.$path,$digest))
                    throw new RuntimeException('A static reader asset does not match its reviewed bytes');
            }
        }
        return $uploads;
    }

    /**
     * Stage all new files out of webroot. Expose each fully written file via a
     * no-clobber hard link only when publishing the already-approved manifest.
     * Return inode identities so a late controlled failure can unwind only
     * links created by this attempt, never a previous release's reference.
     */
    private function staticProjection(array $files,string $released,bool $allowNew):array {
        $uploads=$this->staticRequirements($files);
        if($uploads===[])return [];
        $stage=$this->private.'/.static-'.bin2hex(random_bytes(12));$plan=[];$added=[];
        try{
            foreach($uploads as $relative=>$digest){
                $name=basename($relative);
                $final=$this->staticAssets.'/'.$name;
                clearstatcache(true,$final);
                if(file_exists($final)||is_link($final)){
                    if(!self::alreadyProjected($final,$digest))throw new RuntimeException('Conflicting public upload');
                    continue;
                }
                if(!$allowNew)throw new RuntimeException('Published upload is missing');
                self::mkdir($stage);
                $tmp=$stage.'/'.$name;
                $input=$released.'/'.$relative;
                if(!self::regularDigest($input,$digest)||!copy($input,$tmp)||!chmod($tmp,0644)
                    ||!self::alreadyProjected($tmp,$digest))
                    throw new RuntimeException('Could not prepare reviewed static artwork');
                if(function_exists('fsync')){
                    $handle=fopen($tmp,'r+b');
                    if($handle===false)throw new RuntimeException('Could not persist reviewed static artwork');
                    try{if(!fsync($handle))throw new RuntimeException('Could not persist reviewed static artwork');}
                    finally{fclose($handle);}
                }
                $identity=lstat($tmp);
                if($identity===false)throw new RuntimeException('Could not check reviewed static artwork');
                $plan[]=[$tmp,$final,$digest,$identity];
            }
            foreach($plan as [$tmp,$final,$digest,$identity]){
                if(@link($tmp,$final))$added[$final]=$identity;
                if(!self::alreadyProjected($final,$digest))
                    throw new RuntimeException('Could not create reviewed artwork without clobber');
            }
            return $added;
        }catch(Throwable $e){
            self::unwindStaticProjection($added);
            throw $e;
        }finally{self::removeTemp($stage);}
    }
    private static function unwindStaticProjection(array $added):void {
        foreach($added as $file=>$identity){
            clearstatcache(true,$file);
            $current=@lstat($file);
            if($current!==false&&$current['ino']===$identity['ino']&&$current['dev']===$identity['dev'])
                @unlink($file);
        }
    }

    private function complete(array &$state,array $pending):void {
        $key=$pending['version'];
        $state['versions'][$key]['state']='published';
        $state['active']=$key;
        $state['slots']=$pending['slots'];
        $state['pending']=null;
        $this->save($state);
    }
    private function activate(array &$state,array $record,array $files,array $slots,bool $allowNew):array {
        self::compatible($state['slots'],$slots);
        $this->stagePublic($record,$files);
        $want=self::targetName($record);$old=$this->current();
        $added=$this->staticProjection($files,$this->target.'/'.$want,$allowNew);
        if($old===$want)return self::summary($record);
        $next=['version'=>self::key($record['version']),'old'=>$old,'target'=>$want,'slots'=>$slots];
        try{
            $state['pending']=$next;$this->save($state);
            // Persist intent first. Recovery never switches the pointer without an explicit request.
            $temp=$this->target.'/.next-'.bin2hex(random_bytes(12));
            try{
                if(!@symlink($want,$temp)||!@rename($temp,$this->target.'/current'))
                    throw new RuntimeException('Could not switch reader to the checked release');
            }finally{if(is_link($temp))@unlink($temp);}
            $this->complete($state,$next);
            return self::summary($state['versions'][$next['version']]);
        }catch(Throwable $e){
            // If the switch already happened, retain the uploads so a
            // journal reconciliation cannot activate a reader with missing art.
            try{if($this->current()===$old)self::unwindStaticProjection($added);}
            catch(Throwable){} // Unknown pointer: safer to retain reviewed immutable bytes.
            throw $e;
        }
    }
    public function publish(string $version,string $digest,string $owner):array {
        return $this->withOwner($owner,function(array &$state)use($version,$digest){
            $r=self::record($state,$version,$digest);
            if($state['active']===self::key($version)&&$r['state']==='published'){
                [$files]=$this->verify($r);
                if(self::readerFiles($this->target.'/'.self::targetName($r))!==$files)throw new RuntimeException('Active release no longer matches the review');
                $this->staticProjection($files,$this->target.'/'.self::targetName($r),true);
                return self::summary($r);
            }
            if($r['state']!=='approved')throw new RuntimeException('Release approval required');
            if(($state['active']===null&&$version!=='baseline')||$r['basedOn']!==$state['active'])
                throw new RuntimeException('Release base has changed; prepare a new draft');
            [$files,,$slots]=$this->verify($r);
            return $this->activate($state,$r,$files,$slots,true);
        });
    }
    public function rollback(string $version,string $digest,string $owner):array {
        return $this->withOwner($owner,function(array &$state)use($version,$digest){
            $r=self::record($state,$version,$digest);
            if($r['state']!=='published'||$state['active']===null)throw new RuntimeException('Rollback requires a previously published version');
            [$files,,$slots]=$this->verify($r);
            return $this->activate($state,$r,$files,$slots,false);
        });
    }
    public function status(string $owner):array {
        return $this->withOwner($owner,function(array &$state){
            $active=$this->active($state);
            return ['active'=>$active===null?null:self::summary($active),'versions'=>array_reverse(array_values(array_map(self::summary(...),$state['versions'])))];
        });
    }
}

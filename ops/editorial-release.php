<?php
declare(strict_types=1);
// Optional CLI for a trusted operator on a private host; never a web entry point.
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
require dirname(__DIR__).'/editorial-publication.php';
function releaseError():never {
    fwrite(STDERR,"Usage: php ops/editorial-release.php /absolute/config.json status|baseline|draft|preview|approve|publish|rollback OWNER [VERSION [JSON_FILE|DIGEST]]\n");
    exit(2);
}
try{
    if($argc<4)releaseError();
    [, $configPath,$verb,$owner]=$argv;
    if(!str_starts_with($configPath,'/')||!is_file($configPath)||is_link($configPath))throw new RuntimeException('Invalid operator configuration');
    $raw=file_get_contents($configPath,false,null,0,16385);
    if(!is_string($raw)||strlen($raw)>16384)throw new RuntimeException('Invalid operator configuration');
    $cfg=json_decode($raw,true,32,JSON_THROW_ON_ERROR);
    $svc=new HistoryPublication($cfg);
    $result=match($verb){
        'status','baseline'=>$argc===4?$svc->{$verb}($owner):releaseError(),
        'preview'=>$argc===5?$svc->preview($argv[4],$owner):releaseError(),
        'approve','publish','rollback'=>$argc===6?$svc->{$verb}($argv[4],$argv[5],$owner):releaseError(),
        'draft'=>(function()use($argc,$argv,$svc,$owner){
            if($argc!==6)releaseError();
            $raw=is_file($argv[5])&&!is_link($argv[5])?file_get_contents($argv[5],false,null,0,524289):false;
            if(!is_string($raw)||strlen($raw)>524288)throw new RuntimeException('Invalid reader draft');
            $pack=json_decode($raw,true,64,JSON_THROW_ON_ERROR);
            if(!is_array($pack))throw new RuntimeException('Invalid reader draft');
            return $svc->begin($argv[4],$pack,$owner);
        })(),
        default=>releaseError()
    };
    echo json_encode($result,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_PRETTY_PRINT)."\n";
}catch(Throwable){
    fwrite(STDERR,"Editorial release blocked. Check the operator configuration, authorization, edition and digest.\n");
    exit(1);
}

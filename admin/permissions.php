<?php
declare(strict_types=1);
if(!defined('HISTORY_ADMIN_APP')){http_response_code(404);exit;}

const HISTORY_AUTHOR_PERMISSIONS=['access','edit','publish','rollback','visits','donations'];

function history_admin_author_permissions(array $cfg):array {
    $file=$cfg['private_root'].'/author-permissions.json';
    if(is_link($file))throw new RuntimeException('Unsafe permission file');
    if(!file_exists($file))return [
        'version'=>'initial','access_epoch'=>'initial','grants'=>['access'=>true,'edit'=>true,'publish'=>true,'rollback'=>false,'visits'=>false,'donations'=>false],
    ];
    history_admin_private_path($file,false);
    $data=json_decode(history_admin_read($file,2048),true,8,JSON_THROW_ON_ERROR);
    if(!is_array($data)||!is_string($data['version']??null)||preg_match('/\A[a-f0-9]{32}\z/',$data['version'])!==1
        ||!is_string($data['access_epoch']??null)||preg_match('/\A(?:initial|[a-f0-9]{32})\z/',$data['access_epoch'])!==1
        ||!history_admin_valid_grants($data['grants']??null))throw new RuntimeException('Invalid saved permissions');
    return $data;
}
function history_admin_valid_grants(mixed $value):bool {
    if(!is_array($value)||count($value)!==count(HISTORY_AUTHOR_PERMISSIONS))return false;
    foreach(HISTORY_AUTHOR_PERMISSIONS as $key)if(!is_bool($value[$key]??null))return false;
    return true;
}
function history_admin_permissions_update(array $cfg,mixed $submitted,mixed $version):array {
    $grants=is_object($submitted)?(array)$submitted:null;
    if(!history_admin_valid_grants($grants)||!is_string($version))throw new HistoryAdminError(422,'invalid_permissions');
    $lock=$cfg['private_root'].'/author-permissions.lock';
    if(is_link($lock)||(file_exists($lock)&&(!is_file($lock)||(fileperms($lock)&0077)!==0)))
        throw new RuntimeException('Unsafe permission lock');
    $handle=fopen($lock,'c');
    if($handle===false)throw new RuntimeException('Permission lock unavailable');
    try{
        if(!flock($handle,LOCK_EX))throw new RuntimeException('Permission lock unavailable');
        $current=history_admin_author_permissions($cfg);
        if(!hash_equals($current['version'],$version))throw new HistoryAdminError(409,'permissions_changed');
        $epoch=$current['grants']['access']===$grants['access']?$current['access_epoch']:bin2hex(random_bytes(16));
        $data=['version'=>bin2hex(random_bytes(16)),'access_epoch'=>$epoch,'grants'=>$grants];
        history_admin_write($cfg['private_root'].'/author-permissions.json',history_admin_encode($data));
        return $data;
    }finally{fclose($handle);}
}
function history_admin_effective_grants(array $cfg,string $role):array {
    if($role==='owner')return array_fill_keys(HISTORY_AUTHOR_PERMISSIONS,true);
    if($role!=='author')return array_fill_keys(HISTORY_AUTHOR_PERMISSIONS,false);
    $grants=history_admin_author_permissions($cfg)['grants'];
    if(!$grants['access'])return array_fill_keys(HISTORY_AUTHOR_PERMISSIONS,false);
    // Rollback cannot be used outside the release area.
    $grants['rollback']=$grants['rollback']&&$grants['publish'];
    return $grants;
}
function history_admin_require_grant(array $grants,string $permission):void {
    if(($grants[$permission]??false)!==true)throw new HistoryAdminError(403,'forbidden');
}

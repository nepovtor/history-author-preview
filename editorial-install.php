<?php
declare(strict_types=1);
// Only one installation of the separate editorial inbox; does not touch Stars.
ini_set('display_errors','0');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
function ed_setup_end(int $code):never {http_response_code($code);exit;}
if(($_SERVER['HTTP_HOST']??'')!=='historyflota.dpdns.org'||($_SERVER['REQUEST_METHOD']??'')!=='POST'||time()>1796940843)ed_setup_end(404);
$root=realpath(dirname(__DIR__).'/private_html');
if(!$root||dirname($root)!==dirname(__DIR__))ed_setup_end(404);
$dest=$root.'/history-editorial';
if(is_link($dest)||file_exists($dest.'/config.json'))ed_setup_end(404);
$raw=file_get_contents('php://input',false,null,0,2049);
$signatureHeader=$_SERVER['HTTP_X_EDITORIAL_INSTALL_SIGNATURE']??'';
if(!is_string($raw)||strlen($raw)>2048||!is_string($signatureHeader)||strlen($signatureHeader)>180)ed_setup_end(404);
$sig=base64_decode($signatureHeader,true);
$key=<<<'KEY'
-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAETIIbMkgIxKiKEyVn1f8zAzItjkSt
rZvRthHZysu/inKXKaxhbs1Fc4F5xmGMEucmXZ60th1Y2K20evb+7WuxAw==
-----END PUBLIC KEY-----
KEY;
if(!$sig||openssl_verify($raw,$sig,$key,OPENSSL_ALGO_SHA256)!==1)ed_setup_end(404);
$data=json_decode($raw,true);
if(!is_array($data)||count($data)!==5||($data['bot']??'')!=='history_editorial_bot'||
   !is_int($data['issued_at']??null)||abs(time()-$data['issued_at'])>120||
   !preg_match('/\A[0-9]+:[A-Za-z0-9_-]+\z/',$data['token']??'')||
   !preg_match('/\A[A-Za-z0-9_-]{43,128}\z/',$data['secret']??'')||
   !preg_match('/\A[a-f0-9]{64}\z/',$data['owner_digest']??''))ed_setup_end(400);
if(!extension_loaded('pdo_sqlite')||!function_exists('curl_init'))ed_setup_end(503);
umask(0077);
if((!is_dir($dest)&&!@mkdir($dest,0700))||!is_writable($dest))ed_setup_end(503);
$l=@fopen($dest.'/.install.lock','c');
if(!$l||!flock($l,LOCK_EX|LOCK_NB)||file_exists($dest.'/config.json'))ed_setup_end(409);
unset($data['issued_at']);
$tmp=$dest.'/config.pending';
$f=@fopen($tmp,'xb');
if(!$f)ed_setup_end(503);
$json=json_encode($data,JSON_THROW_ON_ERROR);
$n=fwrite($f,$json);
fclose($f);
if($n!==strlen($json)||!@chmod($tmp,0600)||!@rename($tmp,$dest.'/config.json')){@unlink($tmp);ed_setup_end(503);}
ed_setup_end(204);

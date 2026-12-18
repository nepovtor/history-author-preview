<?php
declare(strict_types=1);
// Exercise the production HTTP entry point. The child has no real cURL functions.
function verifyStars(bool $condition,string $message):void{
    if(!$condition)throw new RuntimeException($message);
}
function removeStarsFixture(string $base):void{
    if(!is_dir($base))return;
    foreach(new FilesystemIterator($base) as $entry){
        if($entry->isDir()&&!$entry->isLink())removeStarsFixture($entry->getPathname());
        else unlink($entry->getPathname());
    }
    rmdir($base);
}
$base=sys_get_temp_dir().'/history-stars-web-'.bin2hex(random_bytes(6));
$web=$base.'/public_html';$private=$base.'/private_html/history-stars';
mkdir($web,0700,true);mkdir($private,0700,true);
$child=null;$socket=null;
try{
    $root=dirname(__DIR__,2);
    foreach(['support-stars.php','support-stars-core.php','support-stars-storage.php'] as $name){
        verifyStars(copy($root.'/'.$name,$web.'/'.$name),'copy handler');
    }
    $secret=str_repeat('a',46);
    $token='123:fixture-only';
    $cfg=['secret'=>$secret,'token'=>$token,'bot'=>'history_three_years_bot','support_admin_id'=>999,'accept_new'=>false];
    $credentials=$private.'/credentials.json';
    file_put_contents($credentials,json_encode($cfg,JSON_THROW_ON_ERROR));
    $db=new PDO('sqlite:'.$private.'/donations.sqlite3',null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
    // Fixture is initialized with the old on-disk schema, without using the new data layer.
    $db->exec('CREATE TABLE donations(id TEXT PRIMARY KEY, uid INTEGER NOT NULL,
        amount INTEGER NOT NULL, created INTEGER NOT NULL, checkout TEXT UNIQUE,
        charge TEXT UNIQUE, paid INTEGER, update_id INTEGER UNIQUE NOT NULL);
        CREATE TABLE support_tickets(id TEXT PRIMARY KEY, uid INTEGER NOT NULL,
        created INTEGER NOT NULL, update_id INTEGER UNIQUE NOT NULL);
        CREATE TABLE donation_input(uid INTEGER PRIMARY KEY, expires INTEGER NOT NULL)');
    $schema=$db->query("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name")->fetchAll(PDO::FETCH_ASSOC);
    $now=time();$legacyInvoice='support:'.str_repeat('b',48);$secondInvoice='support:'.str_repeat('c',48);
    $db->prepare('INSERT INTO donations(id,uid,amount,created,checkout,update_id) VALUES(?,?,?,?,?,?)')->execute([$legacyInvoice,42,7,$now-172800,'checkout-old',1]);
    $db->prepare('INSERT INTO donations(id,uid,amount,created,checkout,update_id) VALUES(?,?,?,?,?,?)')->execute([$secondInvoice,42,7,$now,'checkout-second',2]);
    $db->prepare('INSERT INTO support_tickets(id,uid,created,update_id) VALUES(?,?,?,?)')->execute(['abcdef123456',42,$now,13]);
    $db->prepare('INSERT INTO donation_input(uid,expires) VALUES(?,?)')->execute([84,$now+900]);

    $shim=$base.'/mock-curl.php';
    file_put_contents($shim,<<<'PHP'
<?php
// This fixture intentionally never performs network I/O.
foreach(['CURLOPT_POST','CURLOPT_RETURNTRANSFER','CURLOPT_POSTFIELDS','CURLOPT_HTTPHEADER',
    'CURLOPT_FOLLOWLOCATION','CURLOPT_IPRESOLVE','CURL_IPRESOLVE_V4','CURLOPT_CONNECTTIMEOUT_MS',
    'CURLOPT_TIMEOUT_MS','CURLINFO_RESPONSE_CODE'] as $i=>$c)if(!defined($c))define($c,$i+1000);
function curl_init(string $url):object{
    if(!preg_match('~\Ahttps://api\.telegram\.org/bot123:fixture-only/(sendInvoice|sendMessage|answerPreCheckoutQuery)\z~',$url,$match))
        throw new RuntimeException('Unexpected fixture Telegram method');
    return (object)['method'=>$match[1],'http'=>200];
}
function curl_setopt_array(object $handle,array $options):bool{
    $handle->payload=json_decode($options[CURLOPT_POSTFIELDS],true,64,JSON_THROW_ON_ERROR);
    return true;
}
function curl_exec(object $handle):string{
    file_put_contents(__DIR__.'/calls.jsonl',json_encode([$handle->method,$handle->payload],JSON_THROW_ON_ERROR)."\n",FILE_APPEND|LOCK_EX);
    if($handle->method==='sendInvoice'&&$handle->payload['prices'][0]['amount']===987654){
        $handle->http=400;
        return '{"ok":false,"error_code":400,"description":"invalid prices"}';
    }
    return '{"ok":true,"result":true}';
}
function curl_errno(object $handle):int{return 0;}
function curl_getinfo(object $handle,int $key):int{return $handle->http;}
function curl_close(object $handle):void{}
PHP);
    $socket=stream_socket_server('tcp://127.0.0.1:0',$err,$error);
    verifyStars(is_resource($socket),'allocate test loopback port');
    $listen=stream_socket_get_name($socket,false);
    fclose($socket);$socket=null;
    $php=getenv('HISTORY_PHP')?:PHP_BINARY;
    $log=$base.'/server.log';
    $child=proc_open([$php,
        '-d','disable_functions=curl_init,curl_setopt_array,curl_exec,curl_errno,curl_getinfo,curl_close',
        '-d','auto_prepend_file='.$shim,
        '-S',$listen,'-t',$web],
        [0=>['file','/dev/null','r'],1=>['file',$log,'a'],2=>['file',$log,'a']],$pipes);
    verifyStars(is_resource($child),'PHP test server started');
    $booted=false;
    for($i=0;$i<100;$i++){
        $conn=@stream_socket_client('tcp://'.$listen,$err,$error,0.1);
        if(is_resource($conn)){fclose($conn);$booted=true;break;}
        usleep(30000);
    }
    verifyStars($booted,'PHP test server ready');
    $request=static function(string $body='',string $key='',string $method='POST',string $path='/support-stars.php')use($listen):int{
        $ctx=stream_context_create(['http'=>['method'=>$method,'timeout'=>5,'ignore_errors'=>true,
            'header'=>"Content-Type: application/json\r\nX-Telegram-Bot-Api-Secret-Token: $key\r\n",
            'content'=>$body]]);
        @file_get_contents('http://'.$listen.$path,false,$ctx);
        preg_match('/^HTTP\/\S+ (\d{3})\b/',$http_response_header[0]??'',$match);
        return (int)($match[1]??0);
    };
    $update=static fn(array $payload):int=>$request(json_encode($payload,JSON_THROW_ON_ERROR),$secret);
    $message=static fn(int $id,int $uid,string $text):array=>['update_id'=>$id,'message'=>
        ['from'=>['id'=>$uid],'chat'=>['id'=>$uid,'type'=>'private'],'text'=>$text]];
    $payment=static fn(string $id,string $charge,int $uid=42):array=>['message'=>
        ['from'=>['id'=>$uid],'chat'=>['id'=>$uid,'type'=>'private'],'successful_payment'=>
            ['currency'=>'XTR','invoice_payload'=>$id,'total_amount'=>7,'telegram_payment_charge_id'=>$charge]]];
    $q=static fn(string $p,string $id):array=>['pre_checkout_query'=>
        ['id'=>$id,'from'=>['id'=>42],'currency'=>'XTR','invoice_payload'=>$p,'total_amount'=>7]];
    $calls=static fn():array=>array_map(static fn($v)=>json_decode($v,true,64,JSON_THROW_ON_ERROR),
        is_file($base.'/calls.jsonl')?file($base.'/calls.jsonl',FILE_IGNORE_NEW_LINES|FILE_SKIP_EMPTY_LINES):[]);

    verifyStars($request('', '', 'GET')===404,'method gate');
    verifyStars($request('{"test":true}','invalid')===403,'webhook secret gate');
    verifyStars($request('{broken',$secret)===400,'malformed JSON gate');
    verifyStars($request(str_repeat('x',131073),$secret)===400,'request size cap');
    verifyStars($request('', '', 'GET','/donations.sqlite3')===404,'database not in web root');
    verifyStars($calls()===[],'rejected updates did not call API');

    verifyStars($update($message(201,42,'/donate 7'))===200&&$calls()===[],'new invoices disabled');
    verifyStars($update($q($legacyInvoice,'checkout-old'))===200,'reserved checkout repeat accepted after old age');
    verifyStars($update($q($legacyInvoice,'wrong-checkout'))===200,'conflicting checkout answered');
    verifyStars($calls()[0][1]['ok']===true&&$calls()[1][1]['ok']===false,'checkout idempotence');
    verifyStars($update($payment($legacyInvoice,'old-charge'))===200,'existing invoice paid with feature off');
    $update($payment($legacyInvoice,'old-charge'));$update($payment($secondInvoice,'old-charge'));
    verifyStars(count($calls())===3&&$calls()[2][0]==='sendMessage','charge processed and receipt sent exactly once');
    $rows=$db->query('SELECT amount,charge,paid FROM donations ORDER BY update_id')->fetchAll(PDO::FETCH_ASSOC);
    verifyStars(count($rows)===2&&$rows[0]['amount']===7&&$rows[0]['charge']==='old-charge'&&$rows[0]['paid']!==null&&$rows[1]['paid']===null,'original ledger retained');

    $update($message(901,999,'/answer abcdef123456 Ответ из старой базы'));
    verifyStars($calls()[3][1]['chat_id']===42,'old support ticket opens for admin');
    $before=count($calls());$ticket=$message(902,71,'/support Первый вопрос');
    $update($ticket);$update($ticket);
    $update($message(903,71,'/support Второй'));
    $update($message(904,71,'/support Третий'));
    $update($message(905,71,'/support Четвёртый'));
    verifyStars(count($calls())===$before+6,'ticket duplicate and rate limit');
    verifyStars((int)$db->query('SELECT COUNT(*) FROM support_tickets WHERE uid=71')->fetchColumn()===3,'ticket writes stayed in same database');

    $cfg['accept_new']=true;file_put_contents($credentials,json_encode($cfg,JSON_THROW_ON_ERROR));
    $before=count($calls());
    $update($message(301,84,'99 000'));$update($message(301,84,'/donate 99000'));
    verifyStars(count($calls())===$before+1&&$calls()[$before][1]['prices'][0]['amount']===99000,'old custom state used with exact amount and update dedupe');
    verifyStars((int)$db->query('SELECT COUNT(*) FROM donation_input WHERE uid=84')->fetchColumn()===0,'custom prompt cleared');
    $update($message(302,84,'/donate 987654'));
    $last=$calls();
    verifyStars(str_contains($last[array_key_last($last)][1]['text'],'не принял эту сумму'),'provider reject path');
    $diagnostics=file_get_contents($private.'/delivery-error.json');
    verifyStars(is_string($diagnostics)&&!str_contains($diagnostics,$token),'delivery diagnostics private and redacted');
    verifyStars($db->query("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name")->fetchAll(PDO::FETCH_ASSOC)===$schema,'SQLite schema unchanged');
    echo "PASS Stars HTTP webhook with legacy SQLite, authenticated requests, checkout and receipt dedupe, private support, exact amounts and no Telegram traffic\n";
}finally{
    if(is_resource($socket))fclose($socket);
    if(is_resource($child)){proc_terminate($child);proc_close($child);}
    unset($db);
    removeStarsFixture($base);
}

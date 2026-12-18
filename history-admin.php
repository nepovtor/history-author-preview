<?php
declare(strict_types=1);
// Optional private admin entry point. Merely deploying the source does not enable it.
define('HISTORY_ADMIN_APP',true);
require __DIR__.'/admin/server.php';
ini_set('display_errors','0');
umask(0077);
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('X-Frame-Options: DENY');
header('X-Robots-Tag: noindex, nofollow, noarchive');
header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");

function history_admin_shell(bool $authed,string $error='',bool $telegram=false,?string $role=null):never {
    header('Content-Type: text/html; charset=utf-8');
    $escape=static fn(string $text):string=>htmlspecialchars($text,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8');
    $csrf=$escape($_SESSION['csrf']??'');
    echo '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Редакция HIStory</title><link rel="stylesheet" href="admin/admin.css">';
    if($authed)echo '<link rel="stylesheet" href="admin/image-editor.css">';
    echo '</head><body>';
    if($authed){
        echo '<header class="admin-topbar"><p>HIStory · Редакция</p><form method="post"><input type="hidden" name="action" value="logout"><input type="hidden" name="csrf" value="'.$csrf.'"><button type="submit">Выйти</button></form></header>';
        echo '<main id="admin-app" data-admin-role="'.$escape($role??'').'" aria-live="polite"><p>Загружаю редактор…</p></main><script type="module" src="admin/admin.js"></script>';
    }else{
        echo '<main id="admin-app" class="admin-login"><h1>Редакция HIStory</h1><p>Закрытый вход в редакцию.</p>';
        if($error!=='')echo '<p role="alert">'.$escape($error).'</p>';
        if($telegram){
            $challenge=$_SESSION['tg_challenge']??null;
            $hasChallenge=is_string($challenge)&&($_SESSION['tg_expires']??0)>time();
            if($hasChallenge){
                echo '<p><a class="admin-telegram-link" target="_blank" rel="noopener noreferrer" href="'.$escape(HISTORY_ADMIN_TG_BOT.$challenge).'">Открыть редакционного бота ↗</a></p>';
                echo '<p>Нажмите «Запустить» в Telegram, затем введите код здесь, в той же вкладке. Код действует до пяти минут. Никому его не пересылайте.</p>';
                echo '<form method="post"><input type="hidden" name="action" value="telegram_finish"><input type="hidden" name="csrf" value="'.$csrf.'"><label>Код из Telegram<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" maxlength="8" required></label><button type="submit">Подтвердить вход</button></form>';
            }else{
                echo '<form method="post"><input type="hidden" name="action" value="telegram_begin"><input type="hidden" name="csrf" value="'.$csrf.'"><button type="submit">Войти через Telegram</button></form>';
            }
            echo '<hr><p>Или войдите с паролем.</p>';
        }
        echo '<form method="post"><input type="hidden" name="action" value="login"><input type="hidden" name="csrf" value="'.$csrf.'"><label>Пароль<input name="password" type="password" autocomplete="current-password" maxlength="1024" required></label><button type="submit">Войти</button></form></main>';
    }
    echo '</body></html>';exit;
}
function history_admin_redirect():never {
    header('Location: history-admin.php',true,303);exit;
}
function history_admin_release_name(mixed $value):string {
    if(!is_string($value)||!preg_match('/\A[a-z0-9][a-z0-9-]{0,47}\z/D',$value))
        throw new HistoryAdminError(422,'invalid_release');
    return $value;
}
function history_admin_release_digest(mixed $value):string {
    if(!is_string($value)||!preg_match('/\A[a-f0-9]{64}\z/D',$value))
        throw new HistoryAdminError(422,'invalid_digest');
    return $value;
}
function history_admin_release_result(array $record):array {
    return ['release'=>$record['version'],'digest'=>$record['digest'],'state'=>$record['state']];
}
try{
    $cfg=history_admin_config();
}catch(Throwable){http_response_code(404);exit;}
$telegram=history_admin_tg_config($cfg);
$method=$_SERVER['REQUEST_METHOD']??'';
$api=$_GET['api']??null;
$image=$_GET['image']??null;
$type=strtolower(trim(explode(';',(string)($_SERVER['CONTENT_TYPE']??''),2)[0]));
$wantsJson=$api!==null||$type==='application/json'||($method==='POST'&&($_POST['action']??null)==='upload');
try{
    history_admin_session($cfg,history_admin_secure_transport($cfg));
    if($method==='GET'){
        if(!history_admin_authenticated()){
            if($wantsJson)throw new HistoryAdminError(401,'login_required');
            if($image!==null)throw new HistoryAdminError(404,'not_found');
            history_admin_shell(false,'',$telegram!==null);
        }
        $csrf=$_SESSION['csrf'];$role=history_admin_role();$grants=history_admin_effective_grants($cfg,$role);
        history_admin_require_grant($grants,'access');
        if($api==='permissions')history_admin_require_owner();
        session_write_close();
        if($image!==null){
            require_once __DIR__.'/admin/image-upload.php';
            if(!is_string($image))throw new HistoryAdminError(404,'not_found');
            history_admin_serve_image($cfg['approved_art_dir'],$image);
        }
        if($api==='state'){
            $draft=history_admin_draft($cfg,static fn(object $draft):object=>$draft);
            history_admin_json(['csrf'=>$csrf,'pack'=>$draft->pack,'version'=>$draft->version,
                'role'=>$role,'grants'=>$grants,'publicationEnabled'=>$grants['publish']&&history_admin_publication_enabled($cfg)]);
        }
        if($api==='permissions')history_admin_json(history_admin_author_permissions($cfg));
        if($api==='releases'){
            history_admin_require_grant($grants,'publish');
            $pub=history_admin_publication($cfg);
            history_admin_json($pub->status($cfg['publication']['owner_id']));
        }
        if(in_array($api,['reporting','report','stats','visits','donations'],true)){
            // Retain the old combined API for the owner. Delegated access reads only the requested source.
            if($api==='visits'||$api==='donations')history_admin_require_grant($grants,$api);
            elseif($role!=='owner')throw new HistoryAdminError(403,'owner_only');
            require_once __DIR__.'/admin/reporting.php';
            if($api==='visits')history_admin_json(['visits'=>history_reporting_visits($cfg)]);
            if($api==='donations')history_admin_json(['donations'=>history_reporting_donations($cfg)]);
            history_admin_json(history_admin_reporting($cfg));
        }
        if($api!==null)throw new HistoryAdminError(404,'not_found');
        history_admin_shell(true,'',false,$role);
    }
    if($method!=='POST')throw new HistoryAdminError(405,'method_not_allowed');
    if($type==='application/json'){
        $raw=file_get_contents('php://input',false,null,0,HISTORY_ADMIN_LIMIT+4097);
        if(!is_string($raw)||strlen($raw)>HISTORY_ADMIN_LIMIT+4096)throw new HistoryAdminError(413,'pack_too_large');
        try{$body=json_decode($raw,false,72,JSON_THROW_ON_ERROR);}catch(JsonException){throw new HistoryAdminError(400,'invalid_json');}
        if(!is_object($body))throw new HistoryAdminError(400,'invalid_json');
    }else $body=(object)$_POST;
    $action=$body->action??null;
    history_admin_csrf($body->csrf??null);
    if(in_array($action,['telegram_begin','telegram_finish'],true)){
        if($telegram===null||$api!==null||$image!==null)throw new HistoryAdminError(404,'not_found');
        if($type!=='application/x-www-form-urlencoded')throw new HistoryAdminError(400,'invalid_form');
        if(history_admin_authenticated())history_admin_redirect();
        try{
            if($action==='telegram_begin')history_admin_tg_begin($cfg,$telegram);
            else history_admin_tg_finish($cfg,$telegram,$body->code??null);
        }catch(HistoryAdminError $e){throw $e;}
        catch(Throwable){
            error_log('HIStory admin: Telegram login unavailable');
            throw new HistoryAdminError(503,'telegram_unavailable');
        }
        history_admin_redirect();
    }
    if($action==='login'){
        if($type==='application/json')throw new HistoryAdminError(400,'invalid_form');
        history_admin_login($cfg,$body->password??null);
        history_admin_redirect();
    }
    if(!history_admin_authenticated())throw new HistoryAdminError(401,'login_required');
    if($action==='logout'){
        history_admin_logout();
        if($wantsJson)history_admin_json(['ok'=>true]);
        history_admin_redirect();
    }
    $role=history_admin_role();$grants=history_admin_effective_grants($cfg,$role);
    history_admin_require_grant($grants,'access');
    if($action==='permissions_save'||$action==='baseline')history_admin_require_owner();
    if(in_array($action,['upload','save'],true))history_admin_require_grant($grants,'edit');
    if(in_array($action,['review','approve','publish','rollback'],true))history_admin_require_grant($grants,'publish');
    if($action==='rollback')history_admin_require_grant($grants,'rollback');
    session_write_close();
    if($action==='upload'){
        if(!str_starts_with($type,'multipart/form-data')||!is_array($_FILES['image']??null))
            throw new HistoryAdminError(422,'invalid_image');
        require_once __DIR__.'/admin/image-upload.php';
        try{history_admin_json(history_admin_store_image($cfg['approved_art_dir'],$_FILES['image']));}
        catch(InvalidArgumentException|RuntimeException){throw new HistoryAdminError(422,'invalid_image');}
    }
    if($type!=='application/json')throw new HistoryAdminError(415,'json_required');
    if($action==='permissions_save')history_admin_json(history_admin_permissions_update($cfg,$body->grants??null,$body->version??null));
    if($action==='save'){
        if(!is_object($body->pack??null))throw new HistoryAdminError(422,'invalid_pack_or_immutable_ids');
        $saved=history_admin_draft($cfg,static function(object $draft,string $file)use($cfg,$body){
            history_admin_match_version($draft,$body->version??null);
            $pack=history_admin_validate($cfg,history_admin_encode($body->pack),history_admin_encode($draft->pack));
            $data=['version'=>bin2hex(random_bytes(16)),'pack'=>$pack];
            history_admin_write($file,history_admin_encode($data));
            return ['version'=>$data['version']];
        });
        history_admin_json($saved);
    }
    if(!in_array($action,['baseline','review','approve','publish','rollback'],true))
        throw new HistoryAdminError(404,'not_found');
    $pub=history_admin_publication($cfg);$owner=$cfg['publication']['owner_id'];
    if($action==='review'){
        $release=history_admin_release_name($body->release??null);
        $result=history_admin_draft($cfg,static function(object $draft)use($pub,$owner,$release,$body){
            history_admin_match_version($draft,$body->version??null);
            if($release!=='baseline')$pub->begin($release,(array)$draft->pack,$owner);
            return $pub->preview($release,$owner);
        });
    }else{
        if(($body->confirm??null)!==true)throw new HistoryAdminError(422,'confirmation_required');
        $result=$action==='baseline'?$pub->baseline($owner):
            $pub->{$action}(history_admin_release_name($body->release??null),history_admin_release_digest($body->digest??null),$owner);
    }
    history_admin_json(history_admin_release_result($result));
}catch(HistoryAdminError $e){
    if($wantsJson)history_admin_json(['error'=>$e->getMessage()],$e->status);
    http_response_code($e->status);
    if(in_array($e->getMessage(),['login_failed','login_throttled','csrf'],true)&&!history_admin_authenticated())
        history_admin_shell(false,$e->status===429?'Слишком много попыток. Попробуйте через 15 минут.':'Не удалось войти. Проверьте пароль и повторите.',$telegram!==null);
    if(str_starts_with($e->getMessage(),'telegram_')&&!history_admin_authenticated()){
        $tip=match($e->getMessage()){
            'telegram_expired'=>'Запрос истёк. Начните вход заново.',
            'telegram_throttled'=>'Слишком много запросов. Подождите пять минут или войдите с паролем.',
            'telegram_unissued'=>'Сначала запросите код в редакционном боте.',
            'telegram_unavailable'=>'Вход через Telegram временно недоступен. Войдите с паролем.',
            default=>'Код не подошёл. Проверьте его и повторите.',
        };
        history_admin_shell(false,$tip,$telegram!==null);
    }
    exit;
}catch(Throwable){
    // No configuration, absolute paths, tokens or exception details go to the client.
    error_log('HIStory admin: request rejected');
    if($wantsJson)history_admin_json(['error'=>'operation_failed'],503);
    http_response_code(503);exit;
}

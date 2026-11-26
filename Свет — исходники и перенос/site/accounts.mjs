const ownerMail="eeepomogite@gmail.com";
const senderMail="hohlovurij117@gmail.com";
const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,"0")).join("");
const digest=async s=>hex(await crypto.subtle.digest("SHA-256",utf.encode(s)));
async function passwordHash(password,salt){
  const key=await crypto.subtle.importKey("raw",utf.encode(password),"PBKDF2",false,["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({name:"PBKDF2",salt:utf.encode(salt),iterations:100000,hash:"SHA-256"},key,256));
}
async function accountSchema(db){
  const sql=[
    "CREATE TABLE IF NOT EXISTS members(email TEXT PRIMARY KEY,salt TEXT NOT NULL,hash TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS challenges(id TEXT PRIMARY KEY,email TEXT,salt TEXT,hash TEXT,proof TEXT,expires INTEGER,tries INTEGER DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,email TEXT,expires INTEGER)",
    "CREATE TABLE IF NOT EXISTS quota(key TEXT PRIMARY KEY,count INTEGER,expires INTEGER)",
    "CREATE TABLE IF NOT EXISTS mail_config(id INTEGER PRIMARY KEY,url TEXT)"
  ];
  await db.batch(sql.map(s=>db.prepare(s)));
}
async function session(req,env){
  const token=(req.headers.get("cookie")||"").match(/(?:^|;\s*)sv_session=([\da-f-]{72})(?:;|$)/)?.[1];
  if(!token)return null;
  return env.DB.prepare("SELECT email FROM sessions WHERE token=? AND expires>?").bind(await digest(token),Date.now()).first();
}
async function signedIn(email,env){
  const token=crypto.randomUUID()+crypto.randomUUID();
  await env.DB.prepare("INSERT INTO sessions VALUES(?,?,?)").bind(await digest(token),email,Date.now()+86400000).run();
  return Response.json({email,admin:email===ownerMail},{headers:{"Cache-Control":"no-store","Set-Cookie":"sv_session="+token+"; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400"}});
}
async function allowed(db,k,max,ttl){
  const now=Date.now();
  const row=await db.prepare("INSERT INTO quota VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires<=? THEN 1 ELSE count+1 END,expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING count").bind(k,now+ttl,now,now).first();
  return row.count<=max;
}
function letter(code,adminLogin){
  const title=adminLogin?"Вход в панель студии":"Подтвердите вашу почту";
  return '<div style="background:#f5f0ea;padding:32px;color:#302c28;font:16px Arial,sans-serif"><div style="max-width:500px;margin:auto;background:white;padding:32px;border-top:5px solid #af9274"><p style="letter-spacing:3px">СВЕТ / ФОТОСТУДИЯ</p><h1 style="font:32px Georgia,serif">'+title+'</h1><p>Введите этот код на сайте студии. Он действует 10 минут.</p><p style="background:#eee2d5;padding:20px;text-align:center;font:bold 34px monospace;letter-spacing:6px">'+code+'</p><p>Если вы не запрашивали код, просто пропустите письмо.</p></div></div>';
}
async function sendCode(env,email,code){
  const cfg=await env.DB.prepare("SELECT url FROM mail_config WHERE id=1").first();
  if(!cfg)return false;
  const payload=JSON.stringify({time:Date.now(),nonce:crypto.randomUUID(),to:email,html:letter(code,email===ownerMail),subject:"Свет · Код подтверждения",text:"Ваш код: "+code+". Действует 10 минут."});
  const response=await fetch(cfg.url,{method:"POST",body:JSON.stringify({payload,signature:hex(await hmac(utf.encode(env.MAIL_BRIDGE_KEY),payload))}),redirect:"follow"});
  try{return response.ok && (await response.json()).sent===true;}catch{return false;}
}
async function accounts(path,req,env){
  const db=env.DB;
  if(path==="/auth/connect"){
    if(!env.MAIL_BRIDGE_KEY || req.headers.get("Authorization")!=="Bearer "+env.MAIL_BRIDGE_KEY)return err("Доступ закрыт",403);
    const {url,email}=await req.json();
    if(email!==senderMail || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url))return err("Проверьте адрес отправителя и публикацию.",400);
    await accountSchema(db);
    await db.prepare("INSERT OR REPLACE INTO mail_config VALUES(1,?)").bind(url).run();
    return reply({ok:true});
  }
  if(req.headers.get("origin") && req.headers.get("origin")!==new URL(req.url).origin)return err("Доступ закрыт",403);
  const current=await session(req,env);
  if(path==="/auth/me")return reply({email:current?.email||"",admin:current?.email===ownerMail});
  if(path==="/auth/admin"){
    if(current?.email!==ownerMail)return err("Требуется вход администратора.",403);
    const rows=await db.prepare("SELECT id,room,day,start,hours,client,guests,backdrop,props FROM bookings WHERE day>=? ORDER BY day,start,room").bind(days()[0]).all();
    return reply({rows:rows.results});
  }
  if(path==="/auth/logout"){
    const token=(req.headers.get("cookie")||"").match(/(?:^|;\s*)sv_session=([\da-f-]{72})/)?.[1];
    if(token)await db.prepare("DELETE FROM sessions WHERE token=?").bind(await digest(token)).run();
    return Response.json({ok:true},{headers:{"Set-Cookie":"sv_session=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"}});
  }
  if(!["/auth/register","/auth/login","/auth/verify"].includes(path))return err("Страница не найдена",404);
  const dbReady=await db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='mail_config'").first();
  if(!dbReady)return err("Подключаем отправку писем. Пока можно записаться через Telegram.",503);
  const data=await req.json();
  const ip=await digest(req.headers.get("CF-Connecting-IP")||"local");
  if(!await allowed(db,"requests:"+ip,60,600000))return err("Попробуйте через 10 минут.",429);
  if(path==="/auth/verify"){
    const {id,code}=data;
    if(typeof id!=="string"||!/^\d{6}$/.test(code))return err("Введите шесть цифр из письма.",400);
    const row=await db.prepare("UPDATE challenges SET tries=tries+1 WHERE id=? AND expires>? AND tries<5 RETURNING *").bind(id,Date.now()).first();
    if(!row || row.proof!==hex(await hmac(utf.encode(env.MAIL_BRIDGE_KEY),id+":"+code)))return err("Код неверный или устарел.",400);
    const used=await db.prepare("DELETE FROM challenges WHERE id=? RETURNING id").bind(id).first();
    if(!used)return err("Код уже использован.",400);
    if(row.email!==ownerMail){
      const result=await db.prepare("INSERT OR IGNORE INTO members VALUES(?,?,?)").bind(row.email,row.salt,row.hash).run();
      if(!result.meta.changes)return err("Аккаунт уже создан. Войдите с паролем.",409);
    }
    return signedIn(row.email,env);
  }
  const email=String(data.email||"").trim().toLowerCase(), password=data.password;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||typeof password!=="string"||!password.length||password.length>200)return err("Проверьте почту и пароль.",400);
  let salt=crypto.randomUUID(),hash="";
  if(path==="/auth/login"){
    if(!await allowed(db,"login:"+email+":"+ip,10,600000))return err("Попробуйте через 10 минут.",429);
    const member=email===ownerMail?{salt:env.ADMIN_SALT,hash:env.ADMIN_HASH}:await db.prepare("SELECT salt,hash FROM members WHERE email=?").bind(email).first();
    if(!member || await passwordHash(password,member.salt)!==member.hash)return err("Неверная почта или пароль.",401);
    if(email!==ownerMail)return signedIn(email,env);
  }else{
    if(email===ownerMail)return err("Для этого адреса используйте вход.",400);
    if(password.length<8)return err("Пароль должен содержать минимум 8 символов.",400);
    if(await db.prepare("SELECT 1 FROM members WHERE email=?").bind(email).first())return err("Для этого адреса используйте вход.",409);
    hash=await passwordHash(password,salt);
  }
  if(!await allowed(db,"mail:"+email,1,60000)||!await allowed(db,"send:"+ip,8,3600000))return err("Лимит писем. Попробуйте позже.",429);
  const id=crypto.randomUUID(),code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,"0");
  const proof=hex(await hmac(utf.encode(env.MAIL_BRIDGE_KEY),id+":"+code));
  await db.batch([db.prepare("DELETE FROM challenges WHERE expires<?").bind(Date.now()),db.prepare("DELETE FROM sessions WHERE expires<?").bind(Date.now()),db.prepare("DELETE FROM quota WHERE expires<?").bind(Date.now()),db.prepare("INSERT INTO challenges(id,email,salt,hash,proof,expires) VALUES(?,?,?,?,?,?)").bind(id,email,salt,hash,proof,Date.now()+600000)]);
  if(!await sendCode(env,email,code))return err("Не удалось отправить письмо. Попробуйте позже или откройте Telegram.",503);
  return reply({id});
}

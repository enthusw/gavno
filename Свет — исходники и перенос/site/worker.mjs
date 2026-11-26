const admin = 5137891652;
const rooms = {"Циклорама":2200,"Интерьерный":1800};
const reply = (data,status=200) => Response.json(data,{status,headers:{"cache-control":"no-store"}});
const err = (message,status) => reply({error:message},status);
const clock = () => new Date(Date.now()+3*3600000).toISOString();
const days = () => Array.from({length:30},(_,i)=>new Date(Date.now()+3*3600000+i*86400000).toISOString().slice(0,10));
const utf = new TextEncoder();
async function hmac(key,value){
  const k=await crypto.subtle.importKey("raw",key,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC",k,utf.encode(value)));
}
async function identity(req,env){
  const p=new URLSearchParams(req.headers.get("X-Telegram-Data")||"");
  const sig=p.get("hash");
  if(!sig || !/^[0-9a-f]{64}$/.test(sig))return null;
  p.delete("hash");p.sort();
  const age=Date.now()/1000-Number(p.get("auth_date"));
  if(!(age>=-30 && age<=3600))return null;
  const key=await hmac(utf.encode("WebAppData"),env.BOT_TOKEN);
  const data=Array.from(p,([k,v])=>k+"="+v).join("\n");
  const verificationKey=await crypto.subtle.importKey("raw",key,{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  const valid=await crypto.subtle.verify("HMAC",verificationKey,Uint8Array.from(sig.match(/../g),x=>parseInt(x,16)),utf.encode(data));
  if(!valid)return null;
  const user=JSON.parse(p.get("user")||"null");
  return user && Number.isSafeInteger(user.id) && user.id>0 ? user:null;
}
async function tg(env,method,body){
  const r=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  const v=await r.json();if(!v.ok)throw new Error("Telegram "+r.status);return v.result;
}
async function setup(db){
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY,room TEXT,day TEXT,start INTEGER,hours INTEGER,client TEXT,guests TEXT,backdrop TEXT,props TEXT,notice INTEGER DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS occupied(room TEXT,day TEXT,hour INTEGER,booking TEXT,PRIMARY KEY(room,day,hour))")
  ]);
}
async function save(db,b){
  const insert=db.prepare("INSERT INTO bookings(id,room,day,start,hours,client,guests,backdrop,props,notice) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(b.id,b.room,b.day,b.start,b.hours,b.client,b.guests,b.backdrop,b.props,b.notice||0);
  await db.batch([insert,...Array.from({length:b.hours},(_,i)=>db.prepare("INSERT INTO occupied VALUES(?,?,?,?)").bind(b.room,b.day,b.start+i,b.id))]);
}
async function notify(env){
  const db=env.DB;
  const pending=await db.prepare("SELECT * FROM bookings WHERE notice >= 0 AND notice < ? ORDER BY day,start LIMIT 12").bind(Date.now()).all();
  for(const b of pending.results.filter(b=>b.notice!==-1)){
    const lease=Date.now()+60000;
    const lock=await db.prepare("UPDATE bookings SET notice=? WHERE id=? AND notice=?").bind(lease,b.id,b.notice).run();
    if(!lock.meta.changes)continue;
    try{
      await tg(env,"sendMessage",{chat_id:admin,text:`Новая тестовая бронь №${b.id}\n${b.client}\n${b.room} · ${b.day.split("-").reverse().join(".")}\n${b.start}:00–${b.start+b.hours}:00 МСК · ${rooms[b.room]*b.hours} ₽\nУчастники: ${b.guests||"не указано"}\nФон: ${b.backdrop||"по умолчанию"}\nРеквизит: ${b.props||"не указан"}`});
      await db.prepare("UPDATE bookings SET notice=-1 WHERE id=? AND notice=?").bind(b.id,lease).run();
    }catch{ /* Lease expiry makes an undelivered notification eligible for retry. */ }
  }
}
async function handle(req,env,ctx){
  const url=new URL(req.url),path=url.pathname;
  if(req.method==="GET" && Object.hasOwn(assets,path)){
    const [type,s]=assets[path];
    return new Response(type==="image/jpeg"?Uint8Array.from(atob(s),c=>c.charCodeAt(0)):s,{headers:{"content-type":type}});
  }
  if(req.method!=="POST")return err("Страница не найдена",404);
  if(path.startsWith("/auth/"))return accounts(path,req,env);
  if(path==="/telegram" || path==="/provision"){
    if(req.headers.get("X-Telegram-Bot-Api-Secret-Token")!==env.HOOK_SECRET)return err("Доступ закрыт",403);
    const data=await req.json();
    if(path==="/provision"){
      await setup(env.DB);
      for(const b of data.bookings||[]){
        if(!await env.DB.prepare("SELECT id FROM bookings WHERE id=?").bind(b.id).first())await save(env.DB,b);
      }
      return reply({ok:true});
    }
    const msg=data.message;
    if(msg?.chat?.type==="private" && /^\/start(?:@\w+)?(?:\s|$)/.test(msg.text||"")){
      await tg(env,"sendMessage",{chat_id:msg.chat.id,text:"Добро пожаловать в фотостудию «Свет». Выберите зал и свободное время для тестовой съёмки.",reply_markup:{inline_keyboard:[[{text:"Выбрать зал и время",web_app:{url:env.APP_URL}}]]}});
      if(msg.chat.id===admin)ctx.waitUntil(notify(env));
    }
    return reply({ok:true});
  }
  if(!["/api/menu","/api/slots","/api/book"].includes(path))return err("Страница не найдена",404);
  const user=await identity(req,env);
  const member=user?null:await session(req,env);
  if(!user && !member && path==="/api/book")return err("Войдите, чтобы записаться.",401);
  if(path==="/api/menu"){ctx.waitUntil(notify(env));return reply({rooms,days:days()});}
  let b;try{b=await req.json();}catch{return err("Проверьте параметры съёмки.",400);}
  if(!b || !Object.hasOwn(rooms,b.room)||!days().includes(b.day)||!Number.isInteger(b.hours)||b.hours<1||b.hours>4)return err("Проверьте зал, дату и длительность.",400);
  const busy=await env.DB.prepare("SELECT hour FROM occupied WHERE room=? AND day=?").bind(b.room,b.day).all();
  const used=new Set(busy.results.map(r=>r.hour));const now=clock();
  const slots=[];
  for(let h=9;h+b.hours<=22;h++){
    if(b.day===now.slice(0,10)&&h<=Number(now.slice(11,13)))continue;
    if(Array.from({length:b.hours},(_,i)=>h+i).every(v=>!used.has(v)))slots.push(h);
  }
  if(path==="/api/slots")return reply({slots});
  if(!slots.includes(b.start))return err("Это время уже занято. Выберите другое окно.",409);
  if(!["","Белый","Серый","Чёрный"].includes(b.backdrop)||typeof b.props!=="string"||b.props.length>250||typeof b.guests!=="string"||!/^$|^(?:[1-9]|[12][0-9]|30)$/.test(b.guests))return err("Проверьте пожелания к съёмке.",400);
  const id=crypto.randomUUID().slice(0,13);
  const client=member?member.email:[user.first_name,user.last_name,user.username?"@"+user.username:"", "(ID "+user.id+")"].filter(Boolean).join(" ");
  try{await save(env.DB,{...b,id,client,notice:0});}catch(e){if(String(e).includes("UNIQUE"))return err("Время уже заняли. Выберите другое окно.",409);throw e;}
  ctx.waitUntil(notify(env));return reply({id},201);
}
export default {async fetch(req,env,ctx){try{return await handle(req,env,ctx);}catch{return err("Сервис временно недоступен. Попробуйте ещё раз.",503);}}};

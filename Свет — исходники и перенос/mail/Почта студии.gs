// Этот файл предназначен только для личного Google Apps Script владельца почты.
const STUDIO_URL = 'https://YOUR-NEW-HOST';
const SENDER = 'hohlovurij117@gmail.com';
const KEY = 'REPLACE_WITH_MAIL_BRIDGE_KEY';

function connectStudio() {
  const email = Session.getEffectiveUser().getEmail().toLowerCase();
  if (email !== SENDER) throw new Error('Откройте проект из аккаунта ' + SENDER);
  const url = ScriptApp.getService().getUrl();
  if (!url || !url.endsWith('/exec')) throw new Error('Сначала создайте развёртывание типа «Веб-приложение».');
  const res = UrlFetchApp.fetch(STUDIO_URL + '/auth/connect', {
    method:'post', contentType:'application/json', headers:{Authorization:'Bearer ' + KEY},
    payload:JSON.stringify({url:url,email:email}), muteHttpExceptions:true
  });
  if (res.getResponseCode() !== 200) throw new Error('Сайт не подключён. Код ' + res.getResponseCode());
  console.log('Почта подключена.');
}

function doPost(e) {
  function answer(sent) {return ContentService.createTextOutput(JSON.stringify({sent:sent})).setMimeType(ContentService.MimeType.JSON);}
  try {
    const data=JSON.parse(e.postData.contents);
    const sign=Utilities.computeHmacSha256Signature(data.payload,KEY,Utilities.Charset.UTF_8)
      .map(n=>(n & 255).toString(16).padStart(2,'0')).join('');
    if(sign!==data.signature)return answer(false);
    const p=JSON.parse(data.payload);
    if(Math.abs(Date.now()-p.time)>120000 || !p.nonce)return answer(false);
    const lock=LockService.getScriptLock();lock.waitLock(5000);
    try {
      const cache=CacheService.getScriptCache();
      if(cache.get(p.nonce))return answer(false);
      cache.put(p.nonce,'1',300);
    } finally { lock.releaseLock(); }
    MailApp.sendEmail({to:p.to,subject:p.subject,body:p.text,htmlBody:p.html,name:'Свет · Фотостудия'});
    return answer(true);
  } catch(err){return answer(false);}
}

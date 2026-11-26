const $=id=>document.getElementById(id);
let member={},mode="login",challenge="",rates={},selected=null,revision=0,booking=false;
async function post(path,body={}){
  const res=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data=await res.json();if(!res.ok)throw Error(data.error||"Не удалось выполнить запрос.");return data;
}
function setMode(next){
  mode=next;const verify=next==="verify",register=next==="register";
  $("heading").textContent=verify?"Проверьте почту":register?"Регистрация":"Вход";
  for(const [id,label] of [["mail","mailLabel"],["pass","passLabel"]]){$(id).disabled=verify;$(label).hidden=verify;}
  $("codeLabel").hidden=!verify;$("code").disabled=!verify;$("code").required=verify;
  $("pass").minLength=register?8:1;$("pass").autocomplete=register?"new-password":"current-password";
  $("submitAuth").textContent=verify?"Подтвердить код":register?"Получить код":"Войти";
  $("switch").textContent=verify?"Начать заново":register?"Уже есть аккаунт":"Создать аккаунт";
  $("authStatus").textContent=verify?"Отправили шестизначный код на "+$("mail").value+". Он действует 10 минут.":"";
  if(verify){$("code").value="";$("code").focus();}
}
function account(){
  $("profile").hidden=!member.email;$("auth").hidden=!!member.email;$("profileMail").textContent=member.email||"";
  if(!$("dialog").open)$("dialog").showModal();
}
async function panel(){
  try{const {rows}=await post("/auth/admin");$("rows").replaceChildren();
  for(const b of rows){const a=document.createElement("article");a.textContent=b.day.split("-").reverse().join(".")+" · "+b.start+":00–"+(b.start+b.hours)+":00 · "+b.room+"\n"+b.client+"\nУчастники: "+(b.guests||"—")+" · Фон: "+(b.backdrop||"—")+"\nРеквизит: "+(b.props||"—");$("rows").append(a);}
  if(!rows.length)$("rows").textContent="Предстоящих записей пока нет.";
  }catch(e){$("rows").textContent=e.message;}
}
function updateMember(data){
  member=data;$("account").textContent=data.email?"Личный кабинет":"Войти";$("admin").hidden=!data.admin;
  if(data.admin)panel();else $("rows").replaceChildren();
}
$("account").onclick=account;$("close").onclick=()=>$("dialog").close();
$("switch").onclick=()=>setMode(mode==="login"?"register":"login");
$("reload").onclick=panel;
$("auth").onsubmit=async e=>{
  e.preventDefault();$("submitAuth").disabled=true;
  try{const result=await post("/auth/"+mode,mode==="verify"?{id:challenge,code:$("code").value}:{email:$("mail").value,password:$("pass").value});
    if(result.id){challenge=result.id;$("pass").value="";setMode("verify");return;}
    updateMember(result);$("dialog").close();$("auth").reset();setMode("login");
    if(result.admin)jumpToSection("admin");else $("bookingStatus").textContent="Вы вошли. Выберите время и подтвердите запись.";
  }catch(err){$("authStatus").textContent=err.message;}finally{$("submitAuth").disabled=false;}
};
$("logout").onclick=async()=>{try{await post("/auth/logout");updateMember({});$("dialog").close();setMode("login");}catch(e){$("profileMail").textContent=e.message;}};
const choice=()=>({room:$("room").value,hours:Number($("hours").value),day:$("day").value});
async function refresh(){
  const local=++revision;selected=null;$("confirm").disabled=true;$("slots").replaceChildren();const b=choice();
  $("price").textContent=rates[b.room]?"Итого · "+(rates[b.room]*b.hours).toLocaleString("ru-RU")+" ₽":"";
  if(!$("day").validity.valid || !b.day)return;
  try{const {slots}=await post("/api/slots",b);if(local!==revision)return;
    if(!slots.length)$("slots").textContent="Свободных окон нет. Попробуйте другую дату.";
    for(const h of slots){const btn=document.createElement("button");btn.type="button";btn.textContent=h+":00";btn.setAttribute("aria-pressed","false");
      btn.onclick=()=>{for(const other of $("slots").children)other.setAttribute("aria-pressed","false");btn.setAttribute("aria-pressed","true");selected=h;$("confirm").disabled=false;};$("slots").append(btn);}
  }catch(err){if(local===revision)$("slots").textContent=err.message;}
}
for(const el of ["room","hours","day"])$(el).onchange=refresh;
for(const btn of document.querySelectorAll("[data-room]"))btn.onclick=()=>{$("room").value=btn.dataset.room;refresh();jumpToSection("booking");};
$("bookingForm").onsubmit=async e=>{
  e.preventDefault();if(!member.email){account();return;}if(booking||selected===null)return;
  booking=true;$("bookingForm").inert=true;
  try{const b={...choice(),start:selected,guests:$("guests").value,backdrop:$("backdrop").value,props:$("props").value};
    const result=await post("/api/book",b);$("bookingStatus").textContent="Бронь №"+result.id+" подтверждена. "+b.room+", "+b.day.split("-").reverse().join(".")+", "+b.start+":00 МСК.";if(member.admin)panel();
  }catch(err){$("bookingStatus").textContent=err.message;}finally{booking=false;$("bookingForm").inert=false;await refresh();}
};
async function init(){
  setMode("login");const menu=await post("/api/menu");rates=menu.rooms;
  $("day").min=menu.days[0];$("day").max=menu.days.at(-1);$("day").value=menu.days[0];await refresh();updateMember(await post("/auth/me"));
}
init().catch(e=>{$("bookingStatus").textContent=e.message;});

// Нижняя часть длинной секции остаётся доступной перед наложением следующей.
const pages=[...document.querySelectorAll("main > section")];
function pinSections(){
  const header=document.querySelector("header").offsetHeight;
  for(const page of pages){
    page.style.setProperty("--pin-top",Math.min(header,window.innerHeight-page.offsetHeight)+"px");
    page.classList.add("stackable");
  }
}
if("ResizeObserver" in window){
  const observer=new ResizeObserver(pinSections);
  for(const page of pages)observer.observe(page);
  window.addEventListener("resize",pinSections);pinSections();
}
const markers=new Map();
for(const page of pages.filter(p=>p.id)){
  const marker=document.createElement("div");
  marker.setAttribute("aria-hidden","true");
  page.before(marker);markers.set(page.id,marker);
}
function jumpToSection(id){
  const marker=markers.get(id);
  if(marker){marker.scrollIntoView({block:"start"});return true;}
  return false;
}
document.addEventListener("click",event=>{
  const link=event.target.closest("a[href^='#']");
  if(!link || event.metaKey || event.ctrlKey)return;
  if(jumpToSection(link.hash.slice(1))){
    event.preventDefault();history.replaceState(null,"",link.hash);
  }
});

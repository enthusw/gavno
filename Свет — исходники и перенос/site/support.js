// Небольшая модель ближайших соседей. Обучающие фразы группируются по намерению.
const topics = [
  ["cost", "сколько стоит час|какая цена аренды|какие тарифы в студии|стоимость фотосъемки|сколько платить за зал|сколько стоит интерьерный зал|дорого ли снять циклораму", "Час в циклораме стоит 2 200 ₽, в интерьерном зале — 1 800 ₽. Выберите длительность в расписании, и сайт покажет итоговую сумму."],
  ["place", "где студия|где вы находитесь|куда приехать на съемку|как добраться|ваш адрес|ближайшая карта и маршрут|как вас найти", "Адрес для тестовой записи — Санкт-Петербург, Школьная улица, 13. В разделе «Как найти» есть Яндекс Карты."],
  ["room", "какой зал выбрать|какие есть залы|хочу семейный портрет в интерьере|чем отличается циклорама|съемка для каталога на однотонном фоне", "Для однотонного фона подойдёт циклорама. Для семейного портрета в обстановке комнаты присмотритесь к интерьерному залу."],
  ["time", "какое время свободно|когда можно записаться|есть ли места завтра|свободные окна в субботу|до скольки работаете|расписание на сегодня|на сколько часов можно снять зал", "В расписании видны свободные интервалы на ближайшие 30 дней по московскому времени. Можно выбрать от 1 до 4 часов подряд."],
  ["book", "как записаться|хочу забронировать съемку|как оформить бронь|как сделать запись|можно ли через телеграм|порядок бронирования", "Выберите зал, дату и свободное время. На сайте для подтверждения нужен аккаунт. Если удобнее записаться в чате, внизу страницы есть кнопка Telegram-бота."],
  ["auth", "не пришел код|нет письма на почте|не могу войти|как зарегистрироваться|проблема с паролем|почта не работает|где код подтверждения", "Проверьте написание адреса и папку «Спам». Код действует 10 минут. Если сайт сообщает, что почта ещё подключается, можно записаться в Telegram."],
  ["prepare", "есть ли реквизит|как выбрать фон|нас будет несколько человек|что подготовить к съемке|можно ли попросить стул|как указать пожелания", "При записи откройте «Пожелания к подготовке зала». Укажите число участников, фон и нужный реквизит. Администратор увидит пожелания в карточке брони."],
  ["human", "как связаться с человеком|нужен администратор|как отменить запись|хочу перенести бронь|контакты поддержки|вернуть деньги|поменять дату|мой номер брони", "По вашей брони поможет администратор @noababby. Нажмите «Связаться с администратором» внизу чата и укажите дату записи."]
];
const stop=new Set("и в на как ли вы у ваш какая есть по с за я мне можно пожалуйста".split(" "));
function features(text){
  const words=text.toLowerCase().replaceAll("ё","е").match(/[а-яa-z0-9]+/g)||[];
  const result=new Set();
  for(const word of words.filter(w=>!stop.has(w))){
    result.add(word);
    const padded="^"+word+"$";
    for(let i=0;i+3<=padded.length;i++)result.add(padded.slice(i,i+3));
  }
  return result;
}
const examples=topics.flatMap(([topic,samples])=>samples.split("|").map(s=>({topic,vector:features(s)})));
const weights=new Map();
for(const {vector} of examples)for(const term of vector)weights.set(term,(weights.get(term)||0)+1);
for(const [term,count] of weights)weights.set(term,(1+Math.log(examples.length/count))**2);
function norm(v){return Math.sqrt([...v].reduce((n,t)=>n+(weights.get(t)||4),0));}
for(const e of examples)e.length=norm(e.vector);
export function answer(text){
  const query=features(text),length=norm(query);let best=null,score=0;
  for(const e of examples){
    let dot=0;for(const t of query)if(e.vector.has(t))dot+=weights.get(t);
    const similarity=dot/(length*e.length);
    if(similarity>score){best=e.topic;score=similarity;}
  }
  return score>=0.29?topics.find(t=>t[0]===best)[2]:"По этому вопросу лучше уточнить у администратора. Я могу подсказать по залам, стоимости, расписанию и регистрации.";
}
if(typeof document!=="undefined"){
  const el=id=>document.getElementById(id), panel=el("support"), toggle=el("chatToggle"), field=el("question");
  function show(open){panel.hidden=!open;toggle.setAttribute("aria-expanded",String(open));(open?field:toggle).focus();}
  toggle.onclick=()=>show(panel.hidden);el("hideChat").onclick=()=>show(false);
  panel.addEventListener("keydown",e=>{if(e.key==="Escape")show(false);});
  function ask(question){
    question=question.trim();if(!question)return;
    const log=el("messages");
    for(const [text,kind] of [[question,"visitor"],[answer(question),"assistant"]]){
      const p=document.createElement("p");p.className=kind;p.textContent=text;log.append(p);
    }
    log.scrollTop=log.scrollHeight;field.value="";field.focus();
  }
  el("chatForm").onsubmit=e=>{e.preventDefault();ask(field.value);};
  for(const btn of panel.querySelectorAll(".suggest button"))btn.onclick=()=>ask(btn.textContent);
}

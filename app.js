import {createStage} from './stage.js';
import {unlockSound, stopSound, playSound, honkSyllable} from './sound.js';

const $ = id => document.getElementById(id);
// Каталог питомцев в порядке слайдов. keys — кадры, на которых срабатывают пульсации действий.
const birdKeys={call:'call',feed:'feed3',play:'play2',sleep:'sleep1'};
const catalog = {
  gosha:{title:'Гусь',choose:'Выбрать гуся',touch:'Коснись гуся',call:'Га-га-га!',sound:'honk-three',play:'Дэб!',feed:'Ок.',sleep:'Тс-с…',
    keys:{call:'hungry',feed:'ok',play:'dab',sleep:'sleep'}},
  duck:{title:'Утка',choose:'Выбрать утку',touch:'Коснись утки',call:'Кря-кря, сука!',sound:'duck-quack-three',play:'Ломтик потоньше.',feed:'Кря. Добавки.',sleep:'Ты тоже не спишь?',keys:birdKeys},
  rooster:{title:'Петух',choose:'Выбрать петуха',touch:'Коснись петуха',call:'Ку-ка-ре-ку!',sound:'rooster-crow',play:'Тук. Клац!',feed:'На лету!',sleep:'Пятки к потолку.',keys:birdKeys},
  dog:{title:'Пёс',choose:'Выбрать пса',touch:'Коснись пса',call:'Гав-гав-гав!',sound:'dog-bark-three',play:'Толкает мяч',feed:'Встаёт во весь рост',sleep:'Тихо сопит',
    keys:{call:'call',feed:'feed',play:'play-bow',sleep:'sleep'}}
};
const catalogIds=Object.keys(catalog), drafts={};
let selected='gosha',slideVersion=0,slideReady=false;
const pickerParams=['pets','birds'];
let browseSaved=pickerParams.some(key=>new URLSearchParams(location.search).has(key));
const names = {food:'Сытость', energy:'Энергия', joy:'Настрой'};
const reasons = {
  stale:'Состояние изменилось. Обнови дом.', full:'Питомец уже сыт.',
  tired:'Сначала нужно поспать.', rested:'Питомец уже выспался.',
  asleep:'Питомец ещё спит.', bad_name:'Введи имя от 1 до 32 символов.',
  bad_species:'Обнови каталог питомцев скриптом backend/gosha.sql.',
  telegram_login:'Telegram не подтвердил вход. Попробуй ещё раз.',
  telegram_login_missing:'Окно входа Telegram не загрузилось. Обнови страницу.'
};
let pet, stage, client, identity, epoch = 0, busy = false;
let mode = 'loading', ambientTimer, wakeTimer;
const config = window.petConfig || {};
const local = !config.url && !config.publishableKey && window.goshaLocalServer === true;
// Внутри Telegram Mini App вход идёт по подписанным данным Telegram, без перехода на страницу входа.
const telegram = window.Telegram?.WebApp;
const telegramUser = telegram?.initData ? telegram.initDataUnsafe?.user : null;
let telegramSigningIn = false;

function screen(id) {
  $('device').dataset.screen = id;
  const atHome=id==='home';
  const inPicker=id==='birds';
  const hasNav=!!pet && (atHome || inPicker);
  $('pet-nav').hidden=!hasNav;
  $('device').classList.toggle('has-pet-nav',hasNav);
  $('browse-birds').hidden=!atHome;
  const quickGoose=atHome && pet?.species!=='gosha' && !!pet?.roster?.gosha;
  $('return-owned').textContent=quickGoose?(pet.roster.gosha==='Гоша'?'К Гоше':'К гусю'):'Вернуться домой';
  $('return-owned').hidden=!quickGoose && !inPicker;
  $('heading').textContent=pet && id==='birds'?'Выбор питомца':'Знакомство';
  $('onboarding').hidden = id !== 'choose';
  $('birds').hidden = id !== 'birds';
  $('back-birds').hidden = id !== 'choose';
  $('stage').tabIndex = id==='birds' ? 0 : -1;
  $('stage').setAttribute('role',id==='birds'?'button':'img');
  if(id==='birds')$('stage').setAttribute('aria-describedby','voice');
  else $('stage').removeAttribute('aria-describedby');
  $('home').hidden = id !== 'home';
  $('gate').hidden = ['home','choose','birds'].includes(id);
  $('heading').hidden = id === 'home';
  $('stats').hidden = id !== 'home';
}
function message(error) {
  $('error').textContent = reasons[error.message] || 'Не удалось получить ответ. Проверь соединение и повтори.';
  $('alert').hidden = false;
}
function clearActivity() {
  stopSound();
  clearTimeout(ambientTimer);
  clearTimeout(wakeTimer);
  stage?.stop();
  $('ending').hidden=true;
}
async function visit(args) {
  if (local) {
    const response = await fetch('./api/visit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(args)});
    const data = await response.json();
    if (!response.ok) throw new Error(data.message);
    return data;
  }
  const {data,error} = await client.rpc('pet_visit',args);
  if (error) throw error;
  return data;
}
for (const [key,label] of Object.entries(names)) {
  const cell = document.createElement('div');
  cell.className='stat';
  cell.append(label);
  const meter = document.createElement('div');
  meter.className='meter'; meter.id='meter-'+key; meter.role='meter';
  meter.setAttribute('aria-label',label);
  meter.setAttribute('aria-valuemin','0'); meter.setAttribute('aria-valuemax','100');
  for (let i=0;i<10;i++) meter.append(document.createElement('i'));
  cell.append(meter); $('stats').append(cell);
}
function controls() {
  const empty=!$('petname').value.trim();
  $('settle').disabled = busy || (selected==='gosha' && empty);
  $('settle').textContent=selected!=='gosha' && empty?'Поселить без имени':'Поселить';
  $('back-birds').disabled=busy;
  $('pick').disabled=busy || !slideReady;
  $('return').disabled = busy;
  $('browse-birds').disabled=busy;
  $('return-owned').disabled=busy;
  const current=pet;
  if (!current) return;
  for (const b of $('actions').children) {
    const a=b.dataset.action;
    b.classList.toggle('selected',mode==='feed' && a==='feed');
    b.disabled=busy || mode==='meet' || !!current.sleep_until ||
      (a==='feed' && current.food===100) || (a==='play' && current.energy<15) || (a==='sleep' && current.energy===100);
  }
}
function layout(next, line) {
  const current=pet;
  mode=next;
  $('device').dataset.state=next;
  screen('home');
  $('name').textContent=current.name;
  $('name').classList.toggle('long-name',current.name.length>14);
  $('line').textContent=line;
  for (const key of Object.keys(names)) {
    const meter=$('meter-'+key);
    meter.setAttribute('aria-valuenow',current[key]);
    Array.from(meter.children).forEach((cell,i)=>cell.classList.toggle('on',i<Math.round(current[key]/10)));
  }
  const single = next==='play' || next==='sleep' || (next==='feed' && current.species!=='gosha');
  $('actions').hidden=single; $('single').hidden=!single;
  $('return').textContent=next==='sleep'?(current.species==='duck'?'Отвести взгляд':'Разбудить'):'Домой';
  controls();
}
function ambientPause(afterReaction) {
  const roll = Math.random();
  if (afterReaction && roll < 0.15) return 350 + Math.random() * 950;
  if (roll < 0.35) return 5000 + Math.random() * 7000;
  return 15000 + Math.random() * 5000;
}

function idle(afterReaction = false) {
  clearActivity();
  const current=pet;
  const lines={duck:['Есть горошек?','Сыта. Кря.'],rooster:['Вижу зерно!','Сыт по гребень!']};
  layout('idle',lines[current.species]?.[current.food>30?1:0] || 'Смотрит на тебя');
  stage.draw('idle');
  if (stage.reduced.matches || document.hidden) return;
  ambientTimer=setTimeout(()=>{
    const goose=current.species==='gosha';
    const honk = !goose || Math.random() < 0.5;
    $('line').textContent = honk ? catalog[current.species].call : 'ОК';
    let syllable = 0;
    stage.run(honk?'honk':'approve',{
      repeat:goose && honk ? 3 : 1,
      onFrame:frame=>{if(frame==='hungry')honkSyllable(syllable++);else if(frame==='call')playSound(catalog[current.species].sound);},
      done:()=>idle(true)
    });
  },ambientPause(afterReaction));
}
function asleep(withEffect) {
  clearActivity();
  const current=pet;
  layout('sleep',catalog[current.species].sleep);
  if (withEffect) playSound(actionClip('sleep'));
  stage.run('sleep',{repeat:Infinity,keyPose:catalog[current.species].keys.sleep,onPose:()=>{if(withEffect)stage.pulse('sleep');}});
  wakeTimer=setTimeout(()=>refresh(),Math.max(100,Date.parse(current.sleep_until)-Date.now()+80));
}
function showSaved() {
  clearActivity();
  if(mode==='choose'){showName();return;}
  if (!pet || browseSaved) {
    showSlide(selected); return;
  }
  if (!catalog[pet.species]) { location.replace('./legacy/index.html'); return; }
  stage.select(pet.species);
  if (pet.sleep_until) asleep(false); else idle();
}
function showAction(action) {
  const current=pet;
  if (!catalog[current.species]) {showSaved();return;}
  stage.select(current.species);
  if (action==='sleep') {asleep(true);return;}
  if (action==='wake') {idle();return;}
  if (action==='adopt') {
    layout('meet','Осматривается…'); stage.run(stage.intro,{done:idle});return;
  }
  const play=action==='play';
  layout(action,catalog[current.species][action]);
  playSound(actionClip(action));
  stage.run(play?'play':'approve',{repeat:play?3:1,keyPose:catalog[current.species].keys[action],
    onPose:()=>stage.pulse(action),
    onFrame:frame=>{$('ending').hidden=frame!=='eaten';},
    done:()=>idle()});
}
function actionClip(action){const {species}=pet;return species==='gosha'?action:species+'-'+action;}
async function request(args,onSuccess) {
  if (busy || !identity) return;
  const mark=epoch;
  busy=true; controls(); $('alert').hidden=true;
  try {
    const data=await visit(args);
    if(mark!==epoch)return;
    if(data && catalog[data.species]) await stage.prepare(data.species);
    if(mark!==epoch)return;
    pet=data; onSuccess();
  } catch(err) {
    if(mark!==epoch)return;
    message(err);
  } finally {
    if(mark===epoch){busy=false;controls();}
  }
}
function refresh(){return request({p_action:'open'},showSaved);}
function act(action) {
  if(busy || !identity || (action==='feed' && mode==='feed'))return;
  const args=action==='adopt'?{p_action:'adopt',p_species:selected,p_name:$('petname').value.trim() || catalog[selected].title}:
    {p_action:action,p_species:pet.species,p_rev:pet.rev,p_request:crypto.randomUUID()};
  return request(args,()=>{clearActivity();if(action==='adopt')leavePicker();showAction(action);});
}
async function showSlide(id) {
  const version=++slideVersion, entry=catalog[id];
  clearActivity();selected=id; mode='birds';slideReady=false;screen('birds');
  $('device').dataset.state='birds';
  $('stage').style.visibility='hidden';
  $('bird-title').textContent=entry.title;
  $('voice').textContent=entry.touch;
  const ownedName=pet?.roster?.[id];
  $('pick').textContent=ownedName?'В дом · '+ownedName:entry.choose;
  $('pick').title=$('pick').textContent;
  $('dots').setAttribute('aria-label',(catalogIds.indexOf(id)+1)+' из '+catalogIds.length);
  $('dots').replaceChildren(...catalogIds.map(key=>{const dot=document.createElement('i');dot.classList.toggle('active',key===id);return dot;}));
  controls();
  try {
    await stage.prepare(id);
    if(mode!=='birds' || version!==slideVersion)return;
    stage.select(id);stage.draw('idle');slideReady=true;
    $('stage').style.visibility='';controls();
  } catch(err){if(version===slideVersion)message(err);}
}
function stepSlide(delta) {
  if(mode!=='birds'||busy)return;
  const index=(catalogIds.indexOf(selected)+delta+catalogIds.length)%catalogIds.length;
  showSlide(catalogIds[index]);
}
function voice() {
  if(mode!=='birds'||!slideReady)return;
  const entry=catalog[selected];
  clearActivity();
  $('voice').textContent=entry.call;
  let syllable=0;
  if(selected!=='gosha')playSound(entry.sound);
  stage.run('honk',{repeat:selected==='gosha'?3:1,keyPose:entry.keys.call,
    onFrame:f=>{if(f==='hungry')honkSyllable(syllable++);},
    done:()=>{stage.draw('idle');$('voice').textContent=entry.touch;}});
}
function showName() {
  clearActivity();mode='choose';screen('choose');$('device').dataset.state='choose';
  stage.draw(selected==='gosha'?stage.beforeSettle:'idle');
  $('name-label').textContent=selected==='duck'?'Как её зовут?':'Как его зовут?';
  $('petname').required=selected==='gosha';
  $('petname').value=drafts[selected]||'';controls();
}
$('previous').onclick=()=>stepSlide(-1);$('next').onclick=()=>stepSlide(1);
$('voice').onclick=voice;
function leavePicker() {
  browseSaved=false;
  const url=new URL(location.href);
  if(pickerParams.some(key=>url.searchParams.has(key))){pickerParams.forEach(key=>url.searchParams.delete(key));history.replaceState(null,'',url);}
}
function openHome(species) {
  return request({p_action:'switch',p_species:species},()=>{
    ++slideVersion;
    selected=species;
    $('stage').style.visibility='';
    leavePicker();showSaved();
  });
}
$('browse-birds').onclick=()=>{
  if(busy)return;
  browseSaved=true;showSlide(pet.species);
};
$('return-owned').onclick=()=>openHome(mode==='birds'?pet.species:'gosha');
$('pick').onclick=()=>{
  if(busy || !slideReady)return;
  if(pet?.roster?.[selected])openHome(selected);
  else showName();
};
$('back-birds').onclick=()=>showSlide(selected);
let touchStart=null,suppressTap=false;
$('stage').onpointerdown=e=>{touchStart=[e.clientX,e.clientY];suppressTap=false;};
$('stage').onpointercancel=()=>{touchStart=null;};
$('stage').onpointerup=e=>{
  if(mode==='birds'&&touchStart){const dx=e.clientX-touchStart[0],dy=e.clientY-touchStart[1];if(Math.abs(dx)>42&&Math.abs(dx)>Math.abs(dy)){suppressTap=true;stepSlide(dx<0?1:-1);}}
  touchStart=null;
};
$('stage').onclick=()=>{if(!suppressTap)voice();suppressTap=false;};
document.addEventListener('keydown',e=>{
  if(mode!=='birds')return;
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();stepSlide(e.key==='ArrowRight'?1:-1);}
  if(e.target===$('stage') && ['Enter',' '].includes(e.key)){e.preventDefault();voice();}
});
$('petname').oninput=()=>{drafts[selected]=$('petname').value;controls();};
document.addEventListener('click',unlockSound,true);
document.addEventListener('keydown',unlockSound,true);
$('adopt').onsubmit=e=>{e.preventDefault();if(!$('settle').disabled)act('adopt');};
$('actions').onclick=e=>{const btn=e.target.closest('button');if(btn&&!btn.disabled)act(btn.dataset.action);};
$('return').onclick=()=>mode==='sleep'?act('wake'):idle();
$('retry').onclick=()=>identity?refresh():location.reload();
// На сайте — всплывающее окно Telegram Login. Оно возвращает id_token с Telegram id,
// поэтому игрок попадает в тот же аккаунт, что и в Mini App.
$('login').onclick=()=>{
  const login=window.Telegram?.Login;
  if(!login||!config.telegramBotId){message(new Error('telegram_login_missing'));return;}
  $('alert').hidden=true;
  login.auth({client_id:config.telegramBotId,lang:'ru'},result=>{
    if(result?.id_token)telegramSignIn({idToken:result.id_token});
    else if(result?.error && result.error!=='popup_closed'){console.error(result.error);message(new Error('telegram_login'));}
  });
};
document.addEventListener('visibilitychange',()=>{
  if(!identity)return;
  if(document.hidden){clearActivity();}
  else if(!busy)refresh();
});
async function telegramSignIn(credentials) {
  telegramSigningIn=true;$('login').hidden=true;$('status').textContent='Входим через Telegram…';
  try {
    const {data,error}=await client.functions.invoke('telegram-auth',{body:credentials});
    if(error)throw error;
    const {error:otpError}=await client.auth.verifyOtp({token_hash:data.token_hash,type:'email'});
    if(otpError)throw otpError;
    telegramSigningIn=false;
  } catch(err) {
    telegramSigningIn=false;
    if(!identity){$('login').hidden=false;$('status').textContent=telegramUser?'Не получилось войти через Telegram. Закрой приложение и открой снова.':'Не получилось войти через Telegram. Попробуй ещё раз.';}
    console.error(err);
  }
}
async function start() {
  stage=await createStage($('stage')); stage.draw(stage.beforeSettle);
  if(local){identity='local';await refresh();return;}
  if(!config.url?.startsWith('https://')||!config.publishableKey){
    $('status').textContent='Для облачного входа укажи настройки Supabase в config.js. Локальный запуск — npm start.';return;
  }
  if(telegramUser){telegram.ready();telegram.expand?.();telegramSigningIn=true;}
  client=window.supabase.createClient(config.url,config.publishableKey,{auth:{flowType:'pkce'}});
  client.auth.onAuthStateChange((ev,session)=>{
    const id=session?.user.id || null;
    if(id===identity && ev!=='INITIAL_SESSION')return;
    epoch++;slideVersion++;identity=id;busy=false;pet=null;clearActivity();
    mode='loading';selected='gosha';stage.select(selected);$('stage').style.visibility='';
    for(const key of Object.keys(drafts))delete drafts[key];
    $('alert').hidden=true;$('petname').value='';
    $('login').hidden=!!id || telegramSigningIn;screen(id?'loading':'login');stage.draw(stage.beforeSettle);
    $('status').textContent=id?'Загружаем питомца…':telegramSigningIn?'Входим через Telegram…':'Войди, чтобы выбрать питомца.';
    if(id)setTimeout(refresh,0);
  });
  if(telegramUser){
    const {data:{session}}=await client.auth.getSession();
    if(String(session?.user?.app_metadata?.telegram_id ?? '')!==String(telegramUser.id))await telegramSignIn({initData:telegram.initData});
    else telegramSigningIn=false;
  }
  // Сессия, созданная прежним входом без Telegram id, больше не используется: просим войти заново.
  if(!telegramUser){
    const {data:{session}}=await client.auth.getSession();
    if(session && !session.user?.app_metadata?.telegram_id)await client.auth.signOut();
  }
}
start().catch(message);

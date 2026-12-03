/* Учебный сетевой адаптер. Не подменяет ответ сервера состоянием из localStorage. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id), say=t=>{$('notice').textContent=t;};
  const sections=['login','choose','home']; const show=id=>sections.forEach(s=>{$(s).hidden=s!==id;});
  const cfg=window.petConfig;
  if (!cfg?.url?.startsWith('https://') || !cfg.publishableKey?.startsWith('sb_publishable_')) {say('владелец приложения: добавь project url и publishable key в config.js. без них база не подключена.');return;}
  const client=window.supabase.createClient(cfg.url,cfg.publishableKey,{auth:{flowType:'pkce'}});
  let identity=null,epoch=0,version=0,pet=null,list=[],busy=false,timer;
  const acts={feed:'покормить',play:'поиграть',sleep:'уложить спать',trick:'показать трюк'};
  const reasons={stale:'питомец уже изменился. нажми «обновить».',full:'уже сыт',tired:'сначала нужен сон',asleep:'питомец спит',locked:'сначала поиграй три раза',rested:'уже выспался',bad_name:'дай питомцу имя от 1 до 32 символов',bad_species:'выбери героя из каталога'};
  function failure(err){say(reasons[err?.message]||'не удалось получить ответ. проверь сеть и настройки проекта, затем нажми «обновить».');}
  function explain(p,hero,type){return ({feed:hero.feed_line,play:'поиграли вместе',wake:'проснулся и набрался сил',trick:hero.trick})[type]||type;}
  function preview(){const hero=list.find(h=>h.id===$('species').value);$('preview').textContent=hero?`${hero.icon}  после трёх игр: ${hero.trick}`:'';}
  function render(){clearTimeout(timer);if(!identity)return; $('refresh').hidden=false;
    if(!pet){show('choose');$('species').replaceChildren(...list.map(h=>new Option(h.label,h.id)));preview();return;}
    const h=list.find(x=>x.id===pet.species);if(!h){say('не найден вид питомца. проверь каталог.');return;}
    show('home');$('name').textContent=pet.name;$('icon').textContent=h.icon;
    const min=Math.min(pet.food,pet.joy,pet.energy);const mood=pet.sleep_until?'спит':min>30?'доволен':min===pet.energy?'устал':min===pet.food?'голоден':'скучает';
    $('mood').textContent=`${h.label} · ${mood}`;$('stats').textContent=`сытость ${pet.food} · настроение ${pet.joy} · энергия ${pet.energy}`;
    $('skill').textContent=`${Math.min(pet.games,3)} / 3 игр · ${h.trick}`;$('journey').textContent=['первый день: покорми питомца','теперь поиграй','теперь уложи и дождись пробуждения','первый день пройден'][pet.journey];
    $('care').replaceChildren(...Object.entries(acts).map(([a,l])=>{const b=document.createElement('button');b.textContent=l;b.disabled=!!pet.sleep_until||(a==='feed'&&pet.food===100)||(a==='play'&&pet.energy<15)||(a==='sleep'&&pet.energy===100)||(a==='trick'&&pet.games<3);b.onclick=()=>move(a);return b;}));
    $('events').replaceChildren(...(pet.events.length?pet.events.map(e=>`${new Date(e.at).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'})} · ${explain(pet,h,e.type)}`):['пока нет записей']).map(t=>{const li=document.createElement('li');li.textContent=t;return li;}));
    if(pet.sleep_until)timer=setTimeout(load,Math.max(350,Math.min(10500,Date.parse(pet.sleep_until)-Date.now()+300)));
  }
  async function load(){if(!identity||busy)return;const mark=epoch,ver=++version;try{
    const [c,r]=await Promise.all([client.from('pet_species').select('id,label,icon,feed_line,trick').order('sort'),client.rpc('pet_visit',{p_action:'open'})]);
    if(mark!==epoch||ver!==version)return;if(c.error||r.error)throw c.error||r.error;list=c.data;pet=r.data;say('');render();
  }catch(e){if(mark===epoch&&ver===version)failure(e);}}
  async function move(a){if(busy||!identity)return;const mark=epoch;version++;busy=true;say('сохраняем…');
    try{const args=a==='adopt'?{p_action:a,p_species:$('species').value,p_name:$('petname').value.trim()}:{p_action:a,p_rev:pet.rev,p_request:crypto.randomUUID()};
      const r=await client.rpc('pet_visit',args);if(mark!==epoch)return;if(r.error)throw r.error;pet=r.data;render();say(a==='feed'||a==='trick'?explain(pet,list.find(x=>x.id===pet.species),a):'сохранено');
    }catch(e){if(mark===epoch)failure(e);}finally{if(mark===epoch)busy=false;}}
  $('species').onchange=preview;$('adoption').onsubmit=ev=>{ev.preventDefault();move('adopt');};$('refresh').onclick=load;
  $('enter').onclick=async()=>{try{const {error}=await client.auth.signInWithOAuth({provider:'custom:telegram',options:{redirectTo:location.origin+location.pathname}});if(error)throw error;}catch(e){say('не удалось начать вход. проверь настройки telegram в supabase.');}};
  $('logout').onclick=async()=>{const {error}=await client.auth.signOut({scope:'local'});if(error)failure(error);};
  client.auth.onAuthStateChange((ev,session)=>{const id=session?.user.id??null;if(ev!=='INITIAL_SESSION'&&id===identity)return;identity=id;epoch++;version++;pet=null;list=[];busy=false;clearTimeout(timer);show(id?null:'login');$('logout').hidden=!id;$('refresh').hidden=!id;say(id?'загружаем питомца…':'');$('petname').value='';if(id)setTimeout(load,0);});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)load();});
})();
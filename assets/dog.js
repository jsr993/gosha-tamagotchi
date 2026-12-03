const device = document.getElementById('device');
const actions = document.getElementById('actions');
const back = document.getElementById('return');
const single = document.getElementById('single');
const ending = document.getElementById('ending');
const line = document.getElementById('line');
const captions = {
  idle: 'Смотрит на тебя',
  play: 'Толкает мяч',
  feed: 'Встаёт во весь рост',
  sleep: 'Тихо сопит'
};
const levels = { food: 30, energy: 60, joy: 70 };
const labels = { food: 'Сытость', energy: 'Энергия', joy: 'Настрой' };
const meters = {};
let timer;
let sleepStarted;
let lastAction;

for (const [key, label] of Object.entries(labels)) {
  const stat = document.createElement('div');
  stat.className = 'stat';
  const meter = document.createElement('div');
  meter.className = 'meter';
  meter.setAttribute('role', 'meter');
  meter.setAttribute('aria-label', label);
  meter.setAttribute('aria-valuemin', '0');
  meter.setAttribute('aria-valuemax', '100');
  for (let i = 0; i < 10; i++) meter.append(document.createElement('i'));
  meters[key] = meter;
  stat.append(label, meter);
  document.getElementById('stats').append(stat);
}

function show(state) {
  clearTimeout(timer);
  device.dataset.state = state;
  for (const pose of document.querySelectorAll('[data-pose]')) {
    pose.hidden = pose.dataset.pose !== state;
  }
  ending.hidden = state !== 'eaten';
  line.textContent = captions[state] || '';
  actions.hidden = state !== 'idle';
  single.hidden = state !== 'play' && state !== 'sleep';
  back.textContent = state === 'sleep' ? 'Разбудить' : 'Домой';
  for (const [key, meter] of Object.entries(meters)) {
    meter.setAttribute('aria-valuenow', levels[key]);
    Array.from(meter.children).forEach((cell, i) => {
      cell.classList.toggle('on', i < Math.round(levels[key] / 10));
    });
  }
}

function finish() {
  if (device.dataset.state === 'sleep') {
    const gain = Math.min(40, Math.floor((Date.now() - sleepStarted) / 250));
    levels.energy = Math.min(100, levels.energy + gain);
  }
  show('idle');
  lastAction?.focus({ preventScroll: true });
}

actions.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button || device.dataset.state !== 'idle') return;
  lastAction = button;
  const action = button.dataset.action;
  if (action === 'feed') {
    show('feed');
    timer = setTimeout(() => {
      levels.food = Math.min(100, levels.food + 30);
      show('eaten');
      timer = setTimeout(finish, 2200);
    }, 3000);
    return;
  }
  if (action === 'play') {
    levels.food = Math.max(0, levels.food - 10);
    levels.energy = Math.max(0, levels.energy - 15);
    levels.joy = Math.min(100, levels.joy + 25);
  } else {
    sleepStarted = Date.now();
  }
  show(action);
  back.focus({ preventScroll: true });
  timer = setTimeout(finish, action === 'sleep' ? 10000 : 4200);
});

back.addEventListener('click', finish);
show('idle');

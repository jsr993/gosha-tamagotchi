const ns = 'http://www.w3.org/2000/svg';

async function fetchAsset(url, asJson = false) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('asset_missing');
  return asJson ? response.json() : response.text();
}

export async function createStage(container) {
  const base = new URL('assets/', import.meta.url);
  const [manifest, birds, dog] = await Promise.all(['gosha-frames.json','bird-frames.json','dog-frames.json'].map(file=>fetchAsset(new URL(file,base),true)));
  const libraries={gosha:manifest,...birds,...dog};
  const collections=new Map(), loading=new Map(), pictures=new Map();
  let species='gosha';
  // Raster poses (the dog) are decoded once, so switching frames never flashes an empty stage.
  function picture(url) {
    if(!pictures.has(url)) {
      const image=new Image(); image.src=url;
      pictures.set(url,image.decode().then(()=>image,()=>{pictures.delete(url);throw new Error('asset_missing');}));
    }
    return pictures.get(url);
  }
  async function loadFrames(id) {
    const frames=new Map();
    await Promise.all(Object.entries(libraries[id].frames).map(async ([name, file]) => {
    const text = await fetchAsset(new URL(file, base));
    const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    if (root.localName !== 'svg' || !root.querySelector(manifest.actionEffects.target)) throw new Error('asset_missing');
    await Promise.all([...root.querySelectorAll('image[href]')].map(image=>{
      const url=new URL(image.getAttribute('href'),new URL(file,base)).href;
      image.setAttribute('href',url);
      return picture(url);
    }));
    frames.set(name, root);
    }));
    collections.set(id,frames);
  }
  function prepare(id) {
    if(!loading.has(id)) loading.set(id,loadFrames(id).catch(error=>{loading.delete(id);throw error;}));
    return loading.get(id);
  }
  await prepare(species);
  let frames=collections.get(species);
  const display = document.importNode(frames.get('idle'), true);
  const effect = display.querySelector(manifest.actionEffects.target);
  const backdrop = document.createElementNS(ns, 'g');
  effect.before(backdrop);
  const body = document.createElementNS(ns, 'g');
  while (effect.nextElementSibling) effect.nextElementSibling.remove();
  effect.after(body);
  container.replaceChildren(display);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let frameTimer, pulseTimer, current;

  function draw(name) {
    if (name === current) return;
    const source = frames.get(name);
    const slot = source.querySelector(manifest.actionEffects.target);
    const parts = [];
    backdrop.replaceChildren();
    for (let node = slot.nextElementSibling; node; node = node.nextElementSibling) {
      const copy=document.importNode(node,true);
      if(node.hasAttribute('data-backdrop')) backdrop.append(copy);
      else parts.push(copy);
    }
    body.replaceChildren(...parts);
    current = name;
    container.dataset.species = species;
    container.dataset.frame = name;
    container.setAttribute('aria-label', source.querySelector('title').textContent);
  }

  function pulse(action) {
    clearTimeout(pulseTimer);
    const paths = manifest.actionEffects.actions[action];
    const phases = [...new Set(manifest.actionEffects.phases)];
    const layers = phases.map(phase => {
      const layer = document.createElementNS(ns, 'image');
      layer.setAttribute('href', new URL(paths[phase], base).href);
      layer.setAttribute('width', manifest.display.width);
      layer.setAttribute('height', manifest.display.height);
      layer.setAttribute('class', 'pulse-' + phase);
      return layer;
    });
    effect.replaceChildren(...layers);
    pulseTimer = setTimeout(() => effect.replaceChildren(), 1150);
  }

  const durations = {
    idle: 300, 'honk-ready': 85, hungry: 245, 'ok-approach': 200, ok: 830,
    'intro-lean': 300, 'intro-center': 300, 'play-ready': 300, dab: 600,
    sleep: 900, 'sleep-breath': 950
  };

  function stop() {
    clearTimeout(frameTimer);
    clearTimeout(pulseTimer);
    effect.replaceChildren();
  }

  function select(id) {
    if(species===id)return;
    stop(); species=id; frames=collections.get(id); current=null;
  }

  function run(name, {repeat = 1, keyPose, onPose, onFrame, done} = {}) {
    clearTimeout(frameTimer);
    const sequence = libraries[species].sequences[name];
    const timing = libraries[species].durations || durations;
    if (reduced.matches) {
      draw(keyPose || sequence.exit[0]);
      onPose?.();
      if (repeat !== Infinity) frameTimer = setTimeout(() => done?.(), 850);
      return;
    }
    let section = 'entry', index = 0, passes = 0, signaled = false;
    function next() {
      while (index >= sequence[section].length) {
        index = 0;
        if (section === 'entry') section = 'loop';
        else if (section === 'loop' && sequence.loop.length && ++passes < repeat) continue;
        else if (section === 'loop') section = 'exit';
        else { done?.(); return; }
      }
      const frame = sequence[section][index++];
      draw(frame);
      onFrame?.(frame);
      if (!signaled && frame === keyPose) { signaled = true; onPose?.(); }
      frameTimer = setTimeout(next, timing[frame] || 300);
    }
    next();
  }

  return {draw, run, pulse, stop, prepare, select, beforeSettle:manifest.onboarding.beforeSettle,
    intro:manifest.onboarding.onSettle, reduced};
}

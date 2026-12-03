const buffers = new Map();
let context, masterGain, source, generation = 0;

export function unlockSound() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  if (!context) {
    context = new Audio({latencyHint:'interactive'});
    masterGain = context.createGain();
    masterGain.gain.value = 0.5;
    masterGain.connect(context.destination);
  }
  if (context.state !== 'running') context.resume().catch(() => {});
}
function bufferFor(name) {
  if (!buffers.has(name)) {
    const url = new URL('./assets/audio/' + name + '.wav', import.meta.url);
    buffers.set(name, fetch(url).then(async response => {
      if (!response.ok) throw new Error('audio_missing');
      return context.decodeAudioData(await response.arrayBuffer());
    }).catch(() => { buffers.delete(name); return null; }));
  }
  return buffers.get(name);
}

export function stopSound() {
  generation++;
  if (source) { source.stop(); source.disconnect(); source = null; }
}

export async function playSound(name, offset = 0, duration) {
  stopSound();
  const mark = generation;
  if (!context) return;
  const buffer = await bufferFor(name);
  if (!buffer || context.state !== 'running' || document.hidden || mark !== generation) return;
  source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(masterGain);
  source.start(0, offset, duration ?? buffer.duration - offset);
}

// Each open-beak frame starts its own syllable from the rendered phrase.
const honkSlices = [[0, 0.13], [0.18, 0.12], [0.38, 0.24]];
export function honkSyllable(index) {
  playSound('honk-three', ...honkSlices[index]);
}

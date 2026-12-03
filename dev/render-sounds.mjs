import { mkdir, writeFile } from 'node:fs/promises';

// Run with node dev/render-sounds.mjs to regenerate the audition and game cues.
const folder = new URL('../assets/audio/', import.meta.url);
const rate = 22050;
const tau = 2 * Math.PI;
const sine = phase => Math.sin(tau * phase);
const triangle = phase => 2 * Math.asin(sine(phase)) / Math.PI;

function clip(duration, sample) {
  return Float64Array.from({ length: Math.round(duration * rate) }, (_, i) => sample(i / rate));
}

function envelope(t, length, attack, release) {
  return Math.min(1, t / attack, (length - t) / release);
}

function mix(events) {
  const offsets = events.map(([time]) => Math.round(time * rate));
  const out = new Float64Array(Math.max(...events.map(([, sound], i) => offsets[i] + sound.length)));
  events.forEach(([, sound], i) => sound.forEach((value, j) => { out[offsets[i] + j] += value; }));
  return out;
}

function lullabyNote(pitch, length) {
  return clip(length, t => {
    const phase = pitch * t;
    return 0.27 * envelope(t, length, 0.035, length * 0.72)
      * (0.78 * triangle(phase) + 0.22 * sine(phase * 2));
  });
}

function hop(start, end, length) {
  return clip(length, t => {
    const phase = start * t + (end - start) * t * t / (2 * length);
    const pulse = (sine(phase) + 0.36 * sine(3 * phase) + 0.18 * sine(5 * phase)) / 1.54;
    return 0.34 * envelope(t, length, 0.007, 0.045) * pulse;
  });
}

function peck(pitch, strength) {
  let seed = Math.floor(pitch);
  let previousNoise = 0;
  return clip(0.095, t => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    const grit = noise - previousNoise;
    previousNoise = noise;
    const tap = triangle(pitch * t + 2.8 * (1 - Math.exp(-t * 55)));
    return strength * Math.min(t / 0.003, 1) * (tap * Math.exp(-t * 58)
      + 0.55 * grit * Math.exp(-t * 95)) * envelope(t, 0.095, 0.002, 0.015);
  });
}

function honk(pitch, length) {
  let phase = 0;
  return clip(length, t => {
    const u = t / length;
    const open = Math.min(1, u / 0.26);
    const frequency = pitch * (0.83 + 0.29 * open - 0.27 * u) * (1 + 0.022 * sine(31 * t));
    phase += frequency / rate;
    // Two moving formants give a pinched onset that opens into an "ah" vowel.
    let reed = 0;
    for (let h = 1; h <= 16; h++) {
      const f = h * frequency;
      const formant = (center, width) => Math.exp(-0.5 * ((f - center) / width) ** 2);
      const weight = 0.52 / h + 0.7 * formant(460 + 340 * open, 160)
        + 0.39 * formant(1720 - 330 * open, 200);
      reed += weight * sine(h * phase);
    }
    return 0.38 * Math.tanh(0.84 * reed) * envelope(t, length, 0.016, length * 0.4);
  });
}

const sounds = {
  sleep: mix([[0, lullabyNote(392, 0.25)], [0.22, lullabyNote(329.63, 0.29)], [0.48, lullabyNote(261.63, 0.50)]]),
  play: mix([[0, hop(330, 550, 0.09)], [0.12, hop(440, 735, 0.11)], [0.27, hop(659, 784, 0.15)]]),
  feed: mix([[0, peck(420, 0.48)], [0.105, peck(350, 0.38)], [0.27, peck(285, 0.5)]]),
  'honk-two': mix([[0, honk(221, 0.14)], [0.205, honk(251, 0.21)]]),
  'honk-three': mix([[0, honk(230, 0.13)], [0.18, honk(261, 0.12)], [0.38, honk(203, 0.24)]]),
};

// A duck's "kwa" sweeps down through two resonances as the bill closes.
function quack(pitch, length) {
  let phase = 0;
  return clip(length, t => {
    const u = t / length;
    const open = Math.sin(Math.PI * u ** 0.57);
    const hz = pitch * (1.22 - 0.53 * u + 0.12 * open + 0.026 * sine(36 * t));
    phase += hz / rate;
    let reed = 0;
    for (let h = 1; h <= 15; h++) {
      const f = h * hz;
      const low = Math.exp(-0.5 * ((f - 580 - 270 * open) / 185) ** 2);
      const high = Math.exp(-0.5 * ((f - 1280 - 740 * open) / 275) ** 2);
      reed += (0.3 / h + 0.65 * low + 0.38 * high) * sine(h * phase);
    }
    return 0.36 * Math.tanh(reed) * envelope(t, length, 0.008, length * 0.48);
  });
}

function droplet(pitch, length, level) {
  return clip(length, t => {
    const phase = pitch * (t + 0.009 * (1 - Math.exp(-t * 75)));
    return level * (sine(phase) + 0.18 * triangle(2 * phase)) *
      Math.exp(-4 * t / length) * envelope(t, length, 0.004, 0.018);
  });
}

const duck = {
  sleep: mix([[0, lullabyNote(440, 0.28)], [0.24, droplet(370, 0.27, 0.22)], [0.48, lullabyNote(330, 0.44)]]),
  play: mix([[0, droplet(465, 0.12, 0.38)], [0.12, droplet(622, 0.13, 0.36)], [0.29, droplet(932, 0.19, 0.34)]]),
  feed: mix([[0, peck(565, 0.32)], [0.075, droplet(590, 0.065, 0.27)], [0.19, peck(450, 0.35)], [0.27, droplet(410, 0.11, 0.26)]]),
  'quack-two': mix([[0, quack(313, 0.14)], [0.19, quack(355, 0.18)]]),
  'quack-three': mix([[0, quack(330, 0.13)], [0.18, quack(354, 0.12)], [0.38, quack(284, 0.21)]]),
};

const goose = {
  sleep: mix([[0, lullabyNote(330, 0.3)], [0.28, lullabyNote(247, 0.35)], [0.60, lullabyNote(196, 0.54)]]),
  play: mix([[0, hop(196, 294, 0.13)], [0.19, hop(247, 392, 0.14)], [0.36, hop(392, 523, 0.2)]]),
  feed: mix([[0, peck(310, 0.50)], [0.16, peck(236, 0.42)], [0.38, peck(280, 0.48)]]),
  'honk-two': mix([[0, honk(179, 0.17)], [0.25, honk(199, 0.22)]]),
  'honk-three': mix([[0, honk(190, 0.15)], [0.22, honk(207, 0.14)], [0.44, honk(167, 0.25)]]),
};

function roosterCall(start, end, length) {
  let phase = 0;
  return clip(length, t => {
    const u = t / length;
    const pitch = start + (end - start) * Math.min(1, u * 2.3);
    phase += pitch * (1 + 0.023 * sine(12 * t) - 0.10 * u ** 4) / rate;
    const rasp = 0.14 * sine(phase / 2) + 0.08 * sine(34 * t);
    const voice = sine(phase) + 0.55 * sine(phase * 2 + rasp)
      + 0.36 * sine(phase * 3) + 0.20 * sine(phase * 5);
    return 0.35 * Math.tanh(voice) * envelope(t, length, 0.012, length * 0.36);
  });
}

function bark(pitch, length) {
  let phase = 0;
  return clip(length, t => {
    const u = t / length;
    const open = Math.sin(Math.PI * u ** 0.50);
    const hz = pitch * (1.26 - 0.56 * u + 0.11 * open + 0.035 * sine(39 * t));
    phase += hz / rate;
    let throat = 0.55 * sine(phase / 2);
    for (let h = 1; h <= 14; h++) {
      const f = h * hz;
      const chest = Math.exp(-0.5 * ((f - 410 - 190 * open) / 145) ** 2);
      const mouth = Math.exp(-0.5 * ((f - 960 - 500 * open) / 220) ** 2);
      throat += (0.48 / h + chest + 0.52 * mouth) * sine(h * phase);
    }
    return 0.41 * Math.tanh(throat) * Math.exp(-1.35 * u)
      * envelope(t, length, 0.007, length * 0.44);
  });
}

function crunch(seed) {
  let grain = 0;
  return clip(0.105, t => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    grain = grain * 0.58 + 0.42 * (seed / 2147483648 - 1);
    const crackle = 0.24 + 0.76 * Math.abs(sine(33 * t));
    return 0.68 * grain * crackle * Math.exp(-20 * t) * envelope(t, 0.105, 0.004, 0.025);
  });
}

const rooster = {
  sleep: mix([[0, lullabyNote(494, 0.23)], [0.20, lullabyNote(392, 0.29)], [0.44, lullabyNote(294, 0.48)]]),
  play: mix([[0, hop(392, 523, 0.08)], [0.10, hop(440, 587, 0.08)], [0.22, hop(523, 784, 0.17)]]),
  feed: mix([[0, peck(595, 0.43)], [0.08, peck(530, 0.38)], [0.17, peck(495, 0.42)], [0.34, peck(415, 0.47)]]),
  'cluck-two': mix([[0, roosterCall(360, 225, 0.10)], [0.16, roosterCall(380, 216, 0.13)]]),
  crow: mix([[0, roosterCall(425, 480, 0.09)], [0.12, roosterCall(450, 546, 0.10)],
    [0.25, roosterCall(559, 668, 0.14)], [0.41, roosterCall(665, 568, 0.49)]]),
};

const dog = {
  sleep: mix([[0, lullabyNote(294, 0.38)], [0.33, lullabyNote(220, 0.35)], [0.61, lullabyNote(175, 0.54)]]),
  play: mix([[0, hop(220, 465, 0.11)], [0.18, hop(330, 660, 0.15)], [0.36, droplet(392, 0.14, 0.30)]]),
  feed: mix([[0, crunch(23)], [0.12, crunch(37)], [0.33, crunch(47)]]),
  'bark-two': mix([[0, bark(204, 0.16)], [0.23, bark(227, 0.20)]]),
  'bark-three': mix([[0, bark(205, 0.15)], [0.20, bark(230, 0.14)], [0.42, bark(178, 0.23)]]),
};

function wav(samples) {
  const data = Buffer.alloc(44 + samples.length + samples.length % 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate, 28);
  data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34);
  data.write('data', 36);
  data.writeUInt32LE(samples.length, 40);
  samples.forEach((v, i) => { data[44 + i] = 128 + Math.round(127 * Math.max(-1, Math.min(1, v))); });
  return data;
}

async function renderSet(prefix, cues) {
  let cursor = 0;
  const audition = Object.values(cues).map(sound => {
    const time = cursor;
    cursor += sound.length / rate + 0.65;
    return [time, sound];
  });
  for (const [name, samples] of Object.entries({ ...cues, audition: mix(audition) })) {
    await writeFile(new URL(prefix + name + '.wav', folder), wav(samples));
  }
}

await mkdir(folder, { recursive: true });
await renderSet('', sounds);
await renderSet('duck-', duck);
await renderSet('goose-', goose);
await renderSet('rooster-', rooster);
await renderSet('dog-', dog);

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAcousticProfile,
  analyzeSpectrumBands,
  computeMatchedEqGains,
  computeRadix2Fft,
  computeWaveformPeaks,
  createDefaultFineTune,
  encodeWavFromChannels,
  formatDuration,
  generateStudioImpulseSamples,
  uint8ArrayToBase64,
} from './dspMath';

function makeSine(freqHz: number, sampleRate: number, durationSec: number, amp = 0.6): Float32Array {
  const len = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amp;
  }
  return out;
}

test('computeRadix2Fft peaks at the exact input sine bin', () => {
  const n = 256;
  const targetBin = 12;
  const real = new Float32Array(n);
  const imag = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    real[i] = Math.cos((2 * Math.PI * targetBin * i) / n);
  }
  computeRadix2Fft(real, imag);

  let maxBin = 0;
  let maxMag = 0;
  for (let b = 0; b < n / 2; b++) {
    const mag = Math.hypot(real[b], imag[b]);
    if (mag > maxMag) {
      maxMag = mag;
      maxBin = b;
    }
  }
  assert.equal(maxBin, targetBin);
  assert.ok(maxMag > 100);
});

test('analyzeSpectrumBands distinguishes bass-heavy vs treble-heavy signals', () => {
  const sr = 44100;
  const bassSignal = makeSine(120, sr, 0.5);
  const trebleSignal = makeSine(4500, sr, 0.5);

  const bassSpec = analyzeSpectrumBands(bassSignal, sr);
  const trebleSpec = analyzeSpectrumBands(trebleSignal, sr);

  assert.ok(bassSpec.bassPct > trebleSpec.bassPct, '120Hz sine should have higher bass percentage');
  assert.ok(trebleSpec.treblePct > bassSpec.treblePct, '4500Hz sine should have higher treble percentage');
  assert.equal(bassSpec.bassPct + bassSpec.midPct + bassSpec.treblePct, 100);
  assert.equal(trebleSpec.bassPct + trebleSpec.midPct + trebleSpec.treblePct, 100);
});

test('analyzeAcousticProfile extracts valid pitch, dynamics, and reverb profile', () => {
  const sr = 44100;
  const signal = makeSine(180, sr, 1.2, 0.5);
  const profile = analyzeAcousticProfile(signal, signal, sr);

  assert.ok(profile.tone.fundamentalHz >= 165 && profile.tone.fundamentalHz <= 195);
  assert.ok(profile.reverbDecaySec >= 0.25 && profile.reverbDecaySec <= 4.5);
  assert.ok(profile.dynamics.presenceScore >= 40 && profile.dynamics.presenceScore <= 100);
  assert.ok(profile.reverbRoomLabel.length > 0);
});

test('computeMatchedEqGains clamps extreme deltas within safe studio headroom', () => {
  const sr = 44100;
  const refProfile = analyzeAcousticProfile(makeSine(120, sr, 0.5), null, sr);
  const tgtProfile = analyzeAcousticProfile(makeSine(5000, sr, 0.5), null, sr);
  const fineTune = {
    ...createDefaultFineTune(refProfile),
    clarityBoost: 6,
    warmthBoost: 6,
    sharpnessBoost: 6,
  };

  const gains = computeMatchedEqGains(refProfile, tgtProfile, fineTune);
  for (const val of Object.values(gains)) {
    assert.ok(Number.isFinite(val));
    assert.ok(val >= -9 && val <= 9, `EQ gain ${val} exceeded safe clamp bounds`);
  }
});

test('generateStudioImpulseSamples produces finite decaying stereo impulse response', () => {
  const [irL, irR] = generateStudioImpulseSamples(44100, 1.8, 5200, 20);
  assert.equal(irL.length, irR.length);
  assert.ok(irL.length > 44100);

  let earlyEnergy = 0;
  let lateEnergy = 0;
  for (let i = 0; i < irL.length; i++) {
    assert.ok(Number.isFinite(irL[i]) && Number.isFinite(irR[i]));
    if (i > 1200 && i < 12000) earlyEnergy += irL[i] * irL[i];
    if (i > irL.length - 12000) lateEnergy += irL[i] * irL[i];
  }
  assert.ok(earlyEnergy > lateEnergy * 10, 'Reverb impulse should decay strongly toward tail');
});

test('encodeWavFromChannels writes valid RIFF/WAVE PCM16 header and Base64 round-trips', () => {
  const sr = 44100;
  const chL = makeSine(440, sr, 0.1, 0.9);
  const chR = makeSine(660, sr, 0.1, 0.9);
  const wav = encodeWavFromChannels([chL, chR], sr);

  const headerText = String.fromCharCode(...wav.slice(0, 4));
  const waveText = String.fromCharCode(...wav.slice(8, 12));
  const view = new DataView(wav.buffer);

  assert.equal(headerText, 'RIFF');
  assert.equal(waveText, 'WAVE');
  assert.equal(view.getUint16(22, true), 2); // stereo
  assert.equal(view.getUint32(24, true), sr);
  assert.equal(view.getUint16(34, true), 16); // 16-bit
  assert.equal(wav.byteLength, 44 + chL.length * 4);

  const b64 = uint8ArrayToBase64(wav);
  const decoded = Buffer.from(b64, 'base64');
  assert.equal(decoded.byteLength, wav.byteLength);
  assert.equal(decoded[0], wav[0]);
  assert.equal(decoded[decoded.length - 1], wav[wav.length - 1]);
});

test('computeWaveformPeaks and formatDuration return clean UI-ready values', () => {
  const peaks = computeWaveformPeaks(makeSine(300, 8000, 0.25), 64);
  assert.equal(peaks.length, 64);
  assert.ok(peaks.every((p) => p >= 0.05 && p <= 1));
  assert.equal(formatDuration(125), '02:05');
  assert.equal(formatDuration(0), '00:00');
});

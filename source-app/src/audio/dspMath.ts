import type {
  AcousticProfile,
  FineTuneSettings,
  FiveBandEq,
  RoomSizeCategory,
  ToneCategory,
} from '../types/audio';

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function linearToDb(linear: number, floorDb = -96): number {
  if (!Number.isFinite(linear) || linear <= 1e-9) return floorDb;
  return Math.max(floorDb, 20 * Math.log10(linear));
}

/**
 * In-place Radix-2 Cooley-Tukey FFT. Length must be a power of 2.
 */
export function computeRadix2Fft(real: Float32Array, imag: Float32Array): void {
  const n = real.length;
  if (n <= 1 || (n & (n - 1)) !== 0) {
    throw new Error('FFT size must be a power of 2 greater than 1.');
  }

  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = real[i];
      const ti = imag[i];
      real[i] = real[j];
      imag[i] = imag[j];
      real[j] = tr;
      imag[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angleStep = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const evenIdx = start + k;
        const oddIdx = evenIdx + half;
        const tr = wr * real[oddIdx] - wi * imag[oddIdx];
        const ti = wr * imag[oddIdx] + wi * real[oddIdx];

        real[oddIdx] = real[evenIdx] - tr;
        imag[oddIdx] = imag[evenIdx] - ti;
        real[evenIdx] += tr;
        imag[evenIdx] += ti;
      }
    }
  }
}

export interface SpectrumAnalysis {
  bassPct: number;
  midPct: number;
  treblePct: number;
  spectralCentroidHz: number;
  bandEnergiesDb: FiveBandEq;
}

/**
 * Computes averaged 5-band spectral energy and Bass/Mid/Treble distribution
 * from sampled Hann-windowed FFT frames.
 */
export function analyzeSpectrumBands(
  mono: Float32Array,
  sampleRate: number
): SpectrumAnalysis {
  const fftSize = 2048;
  if (mono.length < 64 || sampleRate <= 0) {
    return {
      bassPct: 33,
      midPct: 34,
      treblePct: 33,
      spectralCentroidHz: 1400,
      bandEnergiesDb: { subBass: 0, warmth: 0, midBody: 0, presence: 0, air: 0 },
    };
  }

  const maxFrames = 18;
  const usableLen = Math.max(fftSize, mono.length);
  const hop = Math.max(fftSize, Math.floor((usableLen - fftSize) / Math.max(1, maxFrames - 1)));
  const bins = fftSize / 2;
  const avgMag = new Float64Array(bins);
  const real = new Float32Array(fftSize);
  const imag = new Float32Array(fftSize);

  let framesUsed = 0;
  for (let offset = 0; offset + fftSize <= mono.length && framesUsed < maxFrames; offset += hop) {
    let frameEnergy = 0;
    for (let i = 0; i < fftSize; i++) {
      const s = mono[offset + i];
      frameEnergy += s * s;
      // Hann window
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
      real[i] = s * w;
      imag[i] = 0;
    }
    if (frameEnergy < 1e-8 && framesUsed > 0) continue;

    computeRadix2Fft(real, imag);
    for (let b = 1; b < bins; b++) {
      avgMag[b] += Math.hypot(real[b], imag[b]);
    }
    framesUsed++;
  }

  // Fallback for very short buffers (< fftSize)
  if (framesUsed === 0) {
    real.fill(0);
    imag.fill(0);
    const len = Math.min(fftSize, mono.length);
    for (let i = 0; i < len; i++) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / Math.max(1, len - 1)));
      real[i] = mono[i] * w;
    }
    computeRadix2Fft(real, imag);
    for (let b = 1; b < bins; b++) {
      avgMag[b] = Math.hypot(real[b], imag[b]);
    }
    framesUsed = 1;
  }

  const binHz = sampleRate / fftSize;
  let subBass = 0;
  let warmth = 0;
  let midBody = 0;
  let presence = 0;
  let air = 0;
  let totalMag = 0;
  let weightedFreqSum = 0;

  let cSub = 0;
  let cWarm = 0;
  let cMid = 0;
  let cPres = 0;
  let cAir = 0;

  for (let b = 1; b < bins; b++) {
    const freq = b * binHz;
    const mag = avgMag[b] / framesUsed;
    totalMag += mag;
    weightedFreqSum += freq * mag;

    if (freq >= 45 && freq < 220) {
      subBass += mag;
      cSub++;
    } else if (freq >= 220 && freq < 750) {
      warmth += mag;
      cWarm++;
    } else if (freq >= 750 && freq < 2400) {
      midBody += mag;
      cMid++;
    } else if (freq >= 2400 && freq < 6500) {
      presence += mag;
      cPres++;
    } else if (freq >= 6500 && freq <= 16500) {
      air += mag;
      cAir++;
    }
  }

  const avgSub = subBass / Math.max(1, cSub);
  const avgWarm = warmth / Math.max(1, cWarm);
  const avgMid = midBody / Math.max(1, cMid);
  const avgPres = presence / Math.max(1, cPres);
  const avgAir = air / Math.max(1, cAir);

  // Perceptual weights so 3-band percentages reflect human hearing balance
  const bassWeight = avgSub * 1.15 + avgWarm * 0.45;
  const midWeight = avgWarm * 0.55 + avgMid * 1.25;
  const trebleWeight = avgPres * 1.35 + avgAir * 1.1;
  const sum3 = bassWeight + midWeight + trebleWeight + 1e-9;

  const bassPct = Math.round(clamp((bassWeight / sum3) * 100, 8, 82));
  const treblePct = Math.round(clamp((trebleWeight / sum3) * 100, 8, 82));
  const midPct = Math.max(8, 100 - bassPct - treblePct);

  const spectralCentroidHz = Math.round(
    clamp(totalMag > 1e-9 ? weightedFreqSum / totalMag : 1400, 120, 9500)
  );

  // Convert band averages to relative dB offsets around mean band energy
  const rawDb = [
    linearToDb(avgSub, -72),
    linearToDb(avgWarm, -72),
    linearToDb(avgMid, -72),
    linearToDb(avgPres, -72),
    linearToDb(avgAir, -72),
  ];
  const meanDb = rawDb.reduce((acc, v) => acc + v, 0) / rawDb.length;

  return {
    bassPct,
    midPct,
    treblePct,
    spectralCentroidHz,
    bandEnergiesDb: {
      subBass: Number(clamp((rawDb[0] - meanDb) * 0.42, -7.5, 7.5).toFixed(1)),
      warmth: Number(clamp((rawDb[1] - meanDb) * 0.38, -6.5, 6.5).toFixed(1)),
      midBody: Number(clamp((rawDb[2] - meanDb) * 0.32, -6.0, 6.0).toFixed(1)),
      presence: Number(clamp((rawDb[3] - meanDb) * 0.42, -7.0, 7.5).toFixed(1)),
      air: Number(clamp((rawDb[4] - meanDb) * 0.36, -7.0, 7.5).toFixed(1)),
    },
  };
}

/**
 * Estimates reverb decay time (RT60), wet blend, and room classification
 * from RMS envelope decay tails and stereo decorrelation.
 */
export function estimateReverbMetrics(
  left: Float32Array,
  right: Float32Array | null,
  sampleRate: number
): {
  reverbRoomLabel: string;
  reverbCategory: RoomSizeCategory;
  reverbDecaySec: number;
  reverbWetMix: number;
  reverbDampingHz: number;
  preDelayMs: number;
} {
  const frameLen = Math.max(256, Math.floor(sampleRate * 0.04)); // 40ms frames
  const frameCount = Math.floor(left.length / frameLen);
  const env: number[] = [];

  for (let f = 0; f < frameCount; f++) {
    let sum = 0;
    const base = f * frameLen;
    for (let i = 0; i < frameLen; i++) {
      const s = left[base + i];
      sum += s * s;
    }
    env.push(Math.sqrt(sum / frameLen));
  }

  let peakEnv = 1e-6;
  for (let i = 0; i < env.length; i++) {
    if (env[i] > peakEnv) peakEnv = env[i];
  }

  // Measure sustained tail density and decay smoothness after local peaks
  let tailHoldSum = 0;
  let peakEvents = 0;
  for (let i = 2; i < env.length - 6; i++) {
    if (env[i] > peakEnv * 0.35 && env[i] >= env[i - 1] && env[i] >= env[i + 1]) {
      const tailRatio = (env[i + 2] + env[i + 4] + env[i + 6]) / (3 * Math.max(env[i], 1e-6));
      tailHoldSum += clamp(tailRatio, 0, 1);
      peakEvents++;
    }
  }
  const avgTailHold = peakEvents > 0 ? tailHoldSum / peakEvents : 0.32;

  // Measure floor ambience ratio (15th percentile / 85th percentile)
  const sorted = [...env].sort((a, b) => a - b);
  const p15 = sorted[Math.floor(sorted.length * 0.15)] ?? 0;
  const p85 = sorted[Math.floor(sorted.length * 0.85)] ?? 1e-6;
  const ambienceRatio = clamp(p15 / Math.max(p85, 1e-6), 0, 0.9);

  // Stereo width / decorrelation when stereo channels are present
  let stereoWidth = 0.18;
  if (right && right.length === left.length) {
    let midE = 0;
    let sideE = 0;
    const step = Math.max(1, Math.floor(left.length / 24000));
    for (let i = 0; i < left.length; i += step) {
      const m = 0.5 * (left[i] + right[i]);
      const s = 0.5 * (left[i] - right[i]);
      midE += m * m;
      sideE += s * s;
    }
    stereoWidth = clamp(Math.sqrt(sideE / (midE + 1e-9)), 0, 1);
  }

  // Combine indicators into acoustic spaciousness index (0..1)
  const spaceIndex = clamp(avgTailHold * 0.5 + ambienceRatio * 0.3 + stereoWidth * 0.35, 0.08, 0.96);

  let reverbCategory: RoomSizeCategory;
  let reverbRoomLabel: string;
  let reverbDecaySec: number;
  let reverbWetMix: number;
  let reverbDampingHz: number;
  let preDelayMs: number;

  if (spaceIndex < 0.28) {
    reverbCategory = 'dry';
    reverbRoomLabel = 'جاف ونقي (عزل ميكروفون قريب)';
    reverbDecaySec = Number((0.45 + spaceIndex * 0.8).toFixed(2));
    reverbWetMix = Number((0.1 + spaceIndex * 0.2).toFixed(2));
    reverbDampingHz = 7200;
    preDelayMs = 10;
  } else if (spaceIndex < 0.48) {
    reverbCategory = 'studio';
    reverbRoomLabel = 'صدى استوديو ناعم ودافئ';
    reverbDecaySec = Number((0.95 + (spaceIndex - 0.28) * 3.0).toFixed(2));
    reverbWetMix = Number((0.2 + (spaceIndex - 0.28) * 0.5).toFixed(2));
    reverbDampingHz = 6200;
    preDelayMs = 16;
  } else if (spaceIndex < 0.7) {
    reverbCategory = 'hall';
    reverbRoomLabel = 'صدى قاعة رحبة متوازنة';
    reverbDecaySec = Number((1.65 + (spaceIndex - 0.48) * 4.2).toFixed(2));
    reverbWetMix = Number((0.32 + (spaceIndex - 0.48) * 0.65).toFixed(2));
    reverbDampingHz = 5100;
    preDelayMs = 24;
  } else {
    reverbCategory = 'mosque';
    reverbRoomLabel = 'صدى مسجد واسع وعميق';
    reverbDecaySec = Number(clamp(2.65 + (spaceIndex - 0.7) * 5.0, 2.5, 4.1).toFixed(2));
    reverbWetMix = Number(clamp(0.46 + (spaceIndex - 0.7) * 0.75, 0.42, 0.65).toFixed(2));
    reverbDampingHz = 4400;
    preDelayMs = 34;
  }

  return {
    reverbRoomLabel,
    reverbCategory,
    reverbDecaySec,
    reverbWetMix,
    reverbDampingHz,
    preDelayMs,
  };
}

/**
 * Computes RMS, Peak, Crest factor, and matched DynamicsCompressorNode settings.
 */
export function estimateDynamics(mono: Float32Array): AcousticProfile['dynamics'] {
  if (mono.length === 0) {
    return {
      rmsDb: -18,
      peakDb: -3,
      crestFactorDb: 15,
      compressionLabel: 'ضغط متوازن متوسط',
      presenceScore: 72,
      thresholdDb: -18,
      ratio: 3.2,
      attackSec: 0.012,
      releaseSec: 0.16,
    };
  }

  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < mono.length; i++) {
    const abs = Math.abs(mono[i]);
    if (abs > peak) peak = abs;
    sumSq += mono[i] * mono[i];
  }

  const rms = Math.sqrt(sumSq / mono.length);
  const rmsDb = Number(linearToDb(rms, -60).toFixed(1));
  const peakDb = Number(linearToDb(peak, -60).toFixed(1));
  const crestFactorDb = Number(clamp(peakDb - rmsDb, 3, 24).toFixed(1));

  let compressionLabel = 'ضغط متوازن احترافي';
  let thresholdDb = -18;
  let ratio = 3.2;
  let attackSec = 0.012;
  let releaseSec = 0.16;

  if (crestFactorDb <= 9.5) {
    compressionLabel = 'ضغط إذاعي قوي ومتماسك';
    thresholdDb = -24;
    ratio = 5.2;
    attackSec = 0.006;
    releaseSec = 0.12;
  } else if (crestFactorDb <= 14.5) {
    compressionLabel = 'ضغط استوديو ناعم ومتوازن';
    thresholdDb = -19;
    ratio = 3.5;
    attackSec = 0.012;
    releaseSec = 0.16;
  } else {
    compressionLabel = 'ديناميكية طبيعية واسعة';
    thresholdDb = -14;
    ratio = 2.2;
    attackSec = 0.022;
    releaseSec = 0.22;
  }

  const presenceScore = Math.round(clamp(100 - (crestFactorDb - 6) * 3.1, 48, 96));

  return {
    rmsDb,
    peakDb,
    crestFactorDb,
    compressionLabel,
    presenceScore,
    thresholdDb,
    ratio,
    attackSec,
    releaseSec,
  };
}

/**
 * Estimates vocal fundamental frequency via normalized autocorrelation on active frame.
 */
export function estimatePitchAndTone(
  mono: Float32Array,
  sampleRate: number,
  spectralCentroidHz: number
): AcousticProfile['tone'] {
  const windowSize = Math.min(2048, mono.length);
  let bestStart = 0;
  let bestEnergy = 0;
  const stride = Math.max(512, Math.floor(mono.length / 20));

  for (let start = 0; start + windowSize <= mono.length; start += stride) {
    let e = 0;
    for (let i = 0; i < windowSize; i++) {
      const s = mono[start + i];
      e += s * s;
    }
    if (e > bestEnergy) {
      bestEnergy = e;
      bestStart = start;
    }
  }

  const minLag = Math.max(12, Math.floor(sampleRate / 420)); // ~420Hz upper vocal bound
  const maxLag = Math.min(Math.floor(windowSize / 2), Math.floor(sampleRate / 70)); // ~70Hz lower bound

  const corrs = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    let normA = 0;
    let normB = 0;
    const limit = windowSize - lag;
    for (let i = 0; i < limit; i += 2) {
      const a = mono[bestStart + i];
      const b = mono[bestStart + i + lag];
      corr += a * b;
      normA += a * a;
      normB += b * b;
    }
    const denom = Math.sqrt(normA * normB) + 1e-9;
    corrs[lag] = corr / denom;
  }

  // Skip initial downward slope from lag=0 before searching for the true fundamental peak
  let searchStart = minLag;
  while (searchStart < maxLag - 1 && corrs[searchStart + 1] <= corrs[searchStart]) {
    searchStart++;
  }

  let bestLag = Math.floor(sampleRate / 165);
  let bestCorr = -1;
  for (let lag = searchStart; lag <= maxLag; lag++) {
    if (corrs[lag] > bestCorr) {
      bestCorr = corrs[lag];
      bestLag = lag;
    }
  }

  // Fallback if signal was purely decaying without a valley
  if (bestCorr < 0.15) {
    bestCorr = -1;
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (corrs[lag] > bestCorr) {
        bestCorr = corrs[lag];
        bestLag = lag;
      }
    }
  }

  const fundamentalHz = Math.round(clamp(sampleRate / Math.max(1, bestLag), 75, 420));

  let toneCategory: ToneCategory;
  let toneLabel: string;
  if (spectralCentroidHz < 1350 || fundamentalHz < 135) {
    toneCategory = 'warm_deep';
    toneLabel = 'نبرة رخيمة ودافئة العمق';
  } else if (spectralCentroidHz < 2450) {
    toneCategory = 'balanced_smooth';
    toneLabel = 'نبرة متوازنة وناعمة';
  } else {
    toneCategory = 'bright_crisp';
    toneLabel = 'نبرة مشرقة وحادة الوضوح';
  }

  return {
    fundamentalHz,
    spectralCentroidHz,
    toneCategory,
    toneLabel,
  };
}

/**
 * Full pure-DSP Acoustic Profile extractor from raw channel samples.
 */
export function analyzeAcousticProfile(
  left: Float32Array,
  right: Float32Array | null,
  sampleRate: number
): AcousticProfile {
  const mono = new Float32Array(left.length);
  if (right && right.length === left.length) {
    for (let i = 0; i < left.length; i++) {
      mono[i] = 0.5 * (left[i] + right[i]);
    }
  } else {
    mono.set(left);
  }

  const spectrum = analyzeSpectrumBands(mono, sampleRate);
  const reverb = estimateReverbMetrics(left, right, sampleRate);
  const dynamics = estimateDynamics(mono);
  const tone = estimatePitchAndTone(mono, sampleRate, spectrum.spectralCentroidHz);

  return {
    ...reverb,
    eqDistribution: {
      bass: spectrum.bassPct,
      mid: spectrum.midPct,
      treble: spectrum.treblePct,
    },
    targetEqDb: spectrum.bandEnergiesDb,
    dynamics,
    tone,
  };
}

/**
 * Computes the 5-band corrective EQ curve to match target raw audio toward the reference profile,
 * blended with user fine-tuning controls and safely clamped to prevent harsh resonances.
 */
export function computeMatchedEqGains(
  reference: AcousticProfile,
  target: AcousticProfile | null,
  fineTune: FineTuneSettings
): FiveBandEq {
  const refEq = reference.targetEqDb;
  const tgtEq = target?.targetEqDb ?? {
    subBass: 0,
    warmth: 0,
    midBody: 0,
    presence: 0,
    air: 0,
  };

  // Weighted delta transfer (0.75) prevents over-exaggerated EQ peaks
  const deltaSub = (refEq.subBass - tgtEq.subBass) * 0.75 + fineTune.warmthBoost * 0.75;
  const deltaWarmth = (refEq.warmth - tgtEq.warmth) * 0.72 + fineTune.warmthBoost * 0.5;
  const deltaMid = (refEq.midBody - tgtEq.midBody) * 0.65;
  const deltaPresence =
    (refEq.presence - tgtEq.presence) * 0.75 +
    fineTune.sharpnessBoost * 0.7 +
    fineTune.clarityBoost * 0.35;
  const deltaAir =
    (refEq.air - tgtEq.air) * 0.75 +
    fineTune.clarityBoost * 0.8 +
    fineTune.sharpnessBoost * 0.3;

  return {
    subBass: Number(clamp(deltaSub, -9, 9).toFixed(2)),
    warmth: Number(clamp(deltaWarmth, -8, 8).toFixed(2)),
    midBody: Number(clamp(deltaMid, -7, 7).toFixed(2)),
    presence: Number(clamp(deltaPresence, -9, 9).toFixed(2)),
    air: Number(clamp(deltaAir, -9, 9).toFixed(2)),
  };
}

/**
 * Generates a clean, smooth, non-muddy stereo studio impulse response using
 * deterministic PRNG + one-pole low-pass damping + pre-delay + smooth onset envelope.
 */
export function generateStudioImpulseSamples(
  sampleRate: number,
  decaySec: number,
  dampingHz: number,
  preDelayMs: number
): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const safeDecay = clamp(decaySec, 0.2, 5.0);
  const length = Math.max(Math.floor(sampleRate * 0.25), Math.floor(sampleRate * safeDecay));
  const preDelaySamples = Math.min(
    Math.floor(length * 0.2),
    Math.floor((clamp(preDelayMs, 0, 80) / 1000) * sampleRate)
  );
  const attackSamples = Math.max(16, Math.floor(sampleRate * 0.015));

  const left = new Float32Array(new ArrayBuffer(length * 4));
  const right = new Float32Array(new ArrayBuffer(length * 4));

  // Deterministic Xorshift32 PRNG for reproducible clean studio diffusion
  let seedL = 2463534242;
  let seedR = 1357924681;
  const nextRandL = () => {
    seedL ^= seedL << 13;
    seedL ^= seedL >>> 17;
    seedL ^= seedL << 5;
    return ((seedL >>> 0) / 0xffffffff) * 2 - 1;
  };
  const nextRandR = () => {
    seedR ^= seedR << 13;
    seedR ^= seedR >>> 17;
    seedR ^= seedR << 5;
    return ((seedR >>> 0) / 0xffffffff) * 2 - 1;
  };

  // One-pole low-pass coefficient for silky high-frequency damping
  const rc = 1 / (2 * Math.PI * clamp(dampingHz, 1800, 12000));
  const dt = 1 / sampleRate;
  const alpha = clamp(dt / (rc + dt), 0.05, 0.92);

  // High-pass DC & sub-mud blocker (~140Hz) so reverb stays transparent and never boomy
  const hpRc = 1 / (2 * Math.PI * 140);
  const hpAlpha = hpRc / (hpRc + dt);

  let lpL = 0;
  let lpR = 0;
  let hpL = 0;
  let hpR = 0;
  let prevLpL = 0;
  let prevLpR = 0;

  const decayRate = 6.9 / Math.max(1, length - preDelaySamples); // -60 dB at tail end

  for (let i = preDelaySamples; i < length; i++) {
    const t = i - preDelaySamples;
    const attack = t < attackSamples ? t / attackSamples : 1;
    const env = attack * Math.exp(-decayRate * t);

    // Subtle early reflections boost in first 60ms
    const earlyBoost = t < sampleRate * 0.06 && t % 211 === 0 ? 1.8 : 1.0;

    const rawL = nextRandL() * env * earlyBoost;
    const rawR = nextRandR() * env * earlyBoost;

    lpL = lpL + alpha * (rawL - lpL);
    lpR = lpR + alpha * (rawR - lpR);

    hpL = hpAlpha * (hpL + lpL - prevLpL);
    hpR = hpAlpha * (hpR + lpR - prevLpR);
    prevLpL = lpL;
    prevLpR = lpR;

    left[i] = hpL;
    right[i] = hpR;
  }

  // Normalize IR energy so ConvolverNode output loudness stays predictable across decay lengths
  let energy = 0;
  for (let i = 0; i < length; i++) {
    energy += left[i] * left[i] + right[i] * right[i];
  }
  const rmsScale = 0.24 / Math.max(Math.sqrt(energy / (2 * sampleRate)), 1e-4);
  for (let i = 0; i < length; i++) {
    left[i] = clamp(left[i] * rmsScale, -1, 1);
    right[i] = clamp(right[i] * rmsScale, -1, 1);
  }

  return [left, right];
}

/**
 * Extracts normalized waveform bar heights (0.04..1.0) for canvas visualization.
 */
export function computeWaveformPeaks(mono: Float32Array, barCount = 96): number[] {
  if (mono.length === 0 || barCount <= 0) {
    return Array.from({ length: Math.max(1, barCount) }, () => 0.08);
  }

  const blockSize = Math.max(1, Math.floor(mono.length / barCount));
  const raw: number[] = [];
  let maxPeak = 1e-6;

  for (let b = 0; b < barCount; b++) {
    const start = b * blockSize;
    const end = Math.min(mono.length, start + blockSize);
    let peak = 0;
    for (let i = start; i < end; i++) {
      const v = Math.abs(mono[i]);
      if (v > peak) peak = v;
    }
    raw.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  return raw.map((v) => Number(clamp(v / maxPeak, 0.05, 1.0).toFixed(3)));
}

/**
 * Encodes Float32Array audio channels to standard 16-bit PCM WAV bytes,
 * with automatic peak ceiling normalization (-0.5 dBFS) to prevent digital clipping.
 */
export function encodeWavFromChannels(
  channels: Float32Array[],
  sampleRate: number,
  normalizeCeilingDb = -0.5
): Uint8Array {
  if (channels.length === 0) {
    throw new Error('At least one audio channel is required to encode WAV.');
  }

  const numChannels = Math.min(2, channels.length);
  const numFrames = channels[0].length;

  let maxAbs = 0;
  for (let c = 0; c < numChannels; c++) {
    const ch = channels[c];
    for (let i = 0; i < numFrames; i++) {
      const a = Math.abs(ch[i]);
      if (a > maxAbs) maxAbs = a;
    }
  }

  const ceiling = dbToLinear(normalizeCeilingDb);
  const gain = maxAbs > 1e-6 ? Math.min(ceiling / maxAbs, 4.0) : 1.0;

  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, Math.round(sampleRate), true);
  view.setUint32(28, Math.round(sampleRate) * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = clamp(channels[c][i] * gain, -1, 1);
      const int16 = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

/**
 * Chunked Uint8Array to Base64 conversion that never overflows call stack
 * on multi-megabyte audio files in Android WebView / Capacitor.
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000; // 32KB chunks
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let binary = '';
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
    parts.push(binary);
  }
  const fullBinary = parts.join('');
  if (typeof btoa === 'function') {
    return btoa(fullBinary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function createDefaultFineTune(profile?: AcousticProfile): FineTuneSettings {
  return {
    reverbAmount: profile ? Math.round(clamp(profile.reverbWetMix * 100, 5, 78)) : 32,
    reverbDecayScale: 100,
    clarityBoost: 0,
    warmthBoost: 0,
    sharpnessBoost: 0,
    compressionIntensity: profile
      ? Math.round(clamp((profile.dynamics.ratio - 1.2) * 16, 20, 88))
      : 50,
    outputMakeupDb: 0.5,
  };
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

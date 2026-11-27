import type {
  AcousticProfile,
  ExportQuality,
  FineTuneSettings,
  LoadedAudioTrack,
} from '../types/audio';
import {
  analyzeAcousticProfile,
  clamp,
  computeMatchedEqGains,
  computeWaveformPeaks,
  dbToLinear,
  encodeWavFromChannels,
  generateStudioImpulseSamples,
} from './dspMath';
import { requestStudioWakeLock } from '../utils/capacitorBridge';

type AudioContextCtor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextCtor {
  const win = window as Window & { webkitAudioContext?: AudioContextCtor };
  const Ctor = window.AudioContext || win.webkitAudioContext;
  if (!Ctor) {
    throw new Error('المتصفح الحالي لا يدعم محرك Web Audio API.');
  }
  return Ctor;
}

let sharedDecodeCtx: AudioContext | null = null;

export function getSharedAudioContext(): AudioContext {
  if (!sharedDecodeCtx || sharedDecodeCtx.state === 'closed') {
    const Ctor = getAudioContextConstructor();
    sharedDecodeCtx = new Ctor();
  }
  return sharedDecodeCtx;
}

export function extractMonoChannel(buffer: AudioBuffer): Float32Array {
  const len = buffer.length;
  const mono = new Float32Array(len);
  const left = buffer.getChannelData(0);
  if (buffer.numberOfChannels > 1) {
    const right = buffer.getChannelData(1);
    for (let i = 0; i < len; i++) {
      mono[i] = 0.5 * (left[i] + right[i]);
    }
  } else {
    mono.set(left);
  }
  return mono;
}

export function buildLoadedTrackFromBuffer(
  buffer: AudioBuffer,
  name: string,
  sourceType: LoadedAudioTrack['sourceType']
): LoadedAudioTrack {
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const mono = extractMonoChannel(buffer);
  const profile = analyzeAcousticProfile(left, right, buffer.sampleRate);
  const peaks = computeWaveformPeaks(mono, 96);

  return {
    id: `track-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    duration: buffer.duration,
    sampleRate: buffer.sampleRate,
    channels: buffer.numberOfChannels,
    sourceType,
    buffer,
    peaks,
    profile,
  };
}

/**
 * Decodes audio (MP3, WAV, M4A, OGG) or extracts audio from video (MP4, MOV, WebM)
 * natively on-device using Web Audio API decodeAudioData.
 */
export async function decodeMediaFileToTrack(file: File): Promise<LoadedAudioTrack> {
  const isVideo =
    file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name);
  const ctx = getSharedAudioContext();
  const arrayBuffer = await file.arrayBuffer();

  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    return buildLoadedTrackFromBuffer(decoded, file.name, isVideo ? 'video' : 'audio');
  } catch {
    throw new Error(
      isVideo
        ? 'تعذر استخراج مسار الصوت من هذا الفيديو. جرّب صيغة MP4 (AAC) أو ملفاً صوتياً مثل MP3 / WAV.'
        : 'تعذر فك ترميز الملف الصوتي. تأكد أن الملف سليم وبصيغة MP3 أو WAV أو M4A أو OGG.'
    );
  }
}

export async function decodeArrayBufferToTrack(
  arrayBuffer: ArrayBuffer,
  name: string,
  sourceType: LoadedAudioTrack['sourceType'] = 'recording'
): Promise<LoadedAudioTrack> {
  const ctx = getSharedAudioContext();
  const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
  return buildLoadedTrackFromBuffer(decoded, name, sourceType);
}

/**
 * Synthesizes realistic multi-formant vocal-like harmonic demo tracks locally
 * so users can test Reference Analysis, Matching, A/B Preview, and WAV Export immediately.
 */
export function generateStudioSampleTrack(
  kind: 'reference_mosque' | 'reference_podcast' | 'target_raw'
): LoadedAudioTrack {
  const ctx = getSharedAudioContext();
  const sampleRate = 44100;
  const durationSec = 5.2;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const syllables = [
    { start: 0.15, end: 0.85, f0: 146 },
    { start: 1.0, end: 1.85, f0: 164 },
    { start: 2.0, end: 2.75, f0: 155 },
    { start: 2.95, end: 3.7, f0: 138 },
    { start: 3.85, end: 4.55, f0: 146 },
  ];

  let prng = 123456789;
  const nextNoise = () => {
    prng = (1664525 * prng + 1013904223) >>> 0;
    return (prng / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let voice = 0;

    for (const syl of syllables) {
      if (t >= syl.start && t <= syl.end) {
        const localT = t - syl.start;
        const dur = syl.end - syl.start;
        const env =
          Math.min(1, localT / 0.05) *
          Math.min(1, (dur - localT) / 0.09) *
          (0.88 + 0.12 * Math.sin(2 * Math.PI * 5.2 * localT));
        const vibrato = 1 + 0.007 * Math.sin(2 * Math.PI * 5.4 * localT);
        const f0 = syl.f0 * vibrato;

        // Multi-band vocal formants: Bass/Warmth (f0..2*f0), Mid body (6*f0..10*f0), Presence/Air (22*f0..46*f0)
        const lowBody =
          Math.sin(2 * Math.PI * f0 * t) * 0.44 +
          Math.sin(2 * Math.PI * f0 * 2 * t) * 0.3;
        const midFormant =
          Math.sin(2 * Math.PI * f0 * 6 * t) * 0.28 +
          Math.sin(2 * Math.PI * f0 * 9 * t) * 0.22;
        const presenceFormant =
          Math.sin(2 * Math.PI * f0 * 22 * t) * 0.16 +
          Math.sin(2 * Math.PI * f0 * 31 * t) * 0.11;
        const airBreath =
          Math.sin(2 * Math.PI * f0 * 48 * t) * 0.06 +
          nextNoise() * 0.035;

        if (kind === 'reference_mosque') {
          voice +=
            (lowBody * 0.85 + midFormant * 0.95 + presenceFormant * 0.9 + airBreath * 0.75) *
            env *
            0.52;
        } else if (kind === 'reference_podcast') {
          voice +=
            (lowBody * 1.1 + midFormant * 0.85 + presenceFormant * 1.15 + airBreath * 1.0) *
            env *
            0.6;
        } else {
          // Raw dry mobile mic: weaker sub-bass, boxy mid-hump, dull treble
          const micUneven = syl.start > 2.5 ? 0.56 : 0.94;
          voice +=
            (lowBody * 0.35 + midFormant * 1.35 + presenceFormant * 0.35 + airBreath * 0.18) *
            env *
            0.46 *
            micUneven;
        }
      }
    }

    if (kind === 'reference_mosque') {
      // Lush stereo mosque tail with decorrelated early & late reflections
      const d1 = i >= 1764 ? left[i - 1764] * 0.44 : 0;
      const d2 = i >= 3821 ? right[i - 3821] * 0.42 : 0;
      const d3 = i >= 6847 ? left[i - 6847] * 0.34 : 0;
      const d4 = i >= 9973 ? right[i - 9973] * 0.3 : 0;
      left[i] = clamp(voice * 0.82 + d1 + d3 * 0.8 - d2 * 0.25, -0.92, 0.92);
      right[i] = clamp(voice * 0.78 + d2 + d4 * 0.82 + d1 * 0.25, -0.92, 0.92);
    } else if (kind === 'reference_podcast') {
      const softSat = Math.tanh(voice * 1.55) * 0.8;
      left[i] = softSat;
      right[i] = softSat;
    } else {
      left[i] = clamp(voice, -0.9, 0.9);
      right[i] = clamp(voice, -0.9, 0.9);
    }
  }

  const labelMap = {
    reference_mosque: 'عيّنة مرجعية — تلاوة مسجد واسع',
    reference_podcast: 'عيّنة مرجعية — بودكاست استوديو دافئ',
    target_raw: 'عيّنة صوت خام — تسجيل جوال مباشر',
  };

  return buildLoadedTrackFromBuffer(buffer, labelMap[kind], 'sample');
}

function buildConvolverBuffer(
  ctx: BaseAudioContext,
  decaySec: number,
  dampingHz: number,
  preDelayMs: number
): AudioBuffer {
  const [irL, irR] = generateStudioImpulseSamples(
    ctx.sampleRate,
    decaySec,
    dampingHz,
    preDelayMs
  );
  const irBuffer = ctx.createBuffer(2, irL.length, ctx.sampleRate);
  irBuffer.copyToChannel(irL, 0);
  irBuffer.copyToChannel(irR, 1);
  return irBuffer;
}

interface ProcessingNodes {
  input: GainNode;
  dryBypassGain: GainNode;
  wetChainGain: GainNode;
  eqSub: BiquadFilterNode;
  eqWarmth: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqPresence: BiquadFilterNode;
  eqAir: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  reverbDryGain: GainNode;
  reverbWetGain: GainNode;
  convolver: ConvolverNode;
  makeupGain: GainNode;
  output: GainNode;
}

function createStudioProcessingGraph(
  ctx: BaseAudioContext,
  reference: AcousticProfile,
  target: AcousticProfile | null,
  fineTune: FineTuneSettings,
  bypass: boolean
): ProcessingNodes {
  const input = ctx.createGain();
  const dryBypassGain = ctx.createGain();
  const wetChainGain = ctx.createGain();
  const output = ctx.createGain();

  // High-pass sub-rumble filter (75Hz) before EQ to clean mobile mic wind/handling rumble
  const rumbleHp = ctx.createBiquadFilter();
  rumbleHp.type = 'highpass';
  rumbleHp.frequency.value = 75;
  rumbleHp.Q.value = 0.7;

  // 5-band matched EQ
  const eqSub = ctx.createBiquadFilter();
  eqSub.type = 'lowshelf';
  eqSub.frequency.value = 110;

  const eqWarmth = ctx.createBiquadFilter();
  eqWarmth.type = 'peaking';
  eqWarmth.frequency.value = 380;
  eqWarmth.Q.value = 1.1;

  const eqMid = ctx.createBiquadFilter();
  eqMid.type = 'peaking';
  eqMid.frequency.value = 1400;
  eqMid.Q.value = 1.0;

  const eqPresence = ctx.createBiquadFilter();
  eqPresence.type = 'peaking';
  eqPresence.frequency.value = 4200;
  eqPresence.Q.value = 1.2;

  const eqAir = ctx.createBiquadFilter();
  eqAir.type = 'highshelf';
  eqAir.frequency.value = 9500;

  // Dynamics Compressor
  const compressor = ctx.createDynamicsCompressor();
  compressor.knee.value = 14;

  // Studio Reverb Send (Parallel Dry/Wet)
  const convolver = ctx.createConvolver();
  convolver.normalize = true;
  const reverbDryGain = ctx.createGain();
  const reverbWetGain = ctx.createGain();

  // Output Makeup Gain & Limiter
  const makeupGain = ctx.createGain();
  const safetyLimiter = ctx.createDynamicsCompressor();
  safetyLimiter.threshold.value = -1.2;
  safetyLimiter.knee.value = 3;
  safetyLimiter.ratio.value = 16;
  safetyLimiter.attack.value = 0.002;
  safetyLimiter.release.value = 0.08;

  // Bypass path (Original Audio)
  input.connect(dryBypassGain);
  dryBypassGain.connect(output);

  // Processed Studio Path
  input.connect(rumbleHp);
  rumbleHp.connect(eqSub);
  eqSub.connect(eqWarmth);
  eqWarmth.connect(eqMid);
  eqMid.connect(eqPresence);
  eqPresence.connect(eqAir);
  eqAir.connect(compressor);

  compressor.connect(reverbDryGain);
  compressor.connect(convolver);
  convolver.connect(reverbWetGain);

  reverbDryGain.connect(makeupGain);
  reverbWetGain.connect(makeupGain);
  makeupGain.connect(safetyLimiter);
  safetyLimiter.connect(wetChainGain);
  wetChainGain.connect(output);

  const nodes: ProcessingNodes = {
    input,
    dryBypassGain,
    wetChainGain,
    eqSub,
    eqWarmth,
    eqMid,
    eqPresence,
    eqAir,
    compressor,
    reverbDryGain,
    reverbWetGain,
    convolver,
    makeupGain,
    output,
  };

  applyParamsToGraph(ctx, nodes, reference, target, fineTune, bypass, true);
  return nodes;
}

function applyParamsToGraph(
  ctx: BaseAudioContext,
  nodes: ProcessingNodes,
  reference: AcousticProfile,
  target: AcousticProfile | null,
  fineTune: FineTuneSettings,
  bypass: boolean,
  rebuildIr: boolean
): void {
  const now = ctx.currentTime;
  const eq = computeMatchedEqGains(reference, target, fineTune);

  nodes.eqSub.gain.setTargetAtTime(eq.subBass, now, 0.02);
  nodes.eqWarmth.gain.setTargetAtTime(eq.warmth, now, 0.02);
  nodes.eqMid.gain.setTargetAtTime(eq.midBody, now, 0.02);
  nodes.eqPresence.gain.setTargetAtTime(eq.presence, now, 0.02);
  nodes.eqAir.gain.setTargetAtTime(eq.air, now, 0.02);

  // Compression scaled by intensity slider
  const compScale = clamp(fineTune.compressionIntensity / 50, 0.1, 2.0);
  const threshold = clamp(reference.dynamics.thresholdDb - (compScale - 1) * 8, -36, -6);
  const ratio = clamp(1.2 + (reference.dynamics.ratio - 1.2) * compScale, 1.2, 10);
  nodes.compressor.threshold.setTargetAtTime(threshold, now, 0.02);
  nodes.compressor.ratio.setTargetAtTime(ratio, now, 0.02);
  nodes.compressor.attack.setTargetAtTime(reference.dynamics.attackSec, now, 0.02);
  nodes.compressor.release.setTargetAtTime(reference.dynamics.releaseSec, now, 0.02);

  // Reverb dry/wet mix
  const wet = clamp(fineTune.reverbAmount / 100, 0, 0.85);
  const dry = Math.cos(wet * Math.PI * 0.35);
  nodes.reverbDryGain.gain.setTargetAtTime(dry, now, 0.02);
  nodes.reverbWetGain.gain.setTargetAtTime(wet * 0.95, now, 0.02);

  if (rebuildIr) {
    const scaledDecay = clamp(
      reference.reverbDecaySec * (fineTune.reverbDecayScale / 100),
      0.25,
      4.8
    );
    nodes.convolver.buffer = buildConvolverBuffer(
      ctx,
      scaledDecay,
      reference.reverbDampingHz,
      reference.preDelayMs
    );
  }

  // Loudness matching makeup gain
  const targetRms = target?.dynamics.rmsDb ?? -18;
  const autoLevelDiff = clamp((reference.dynamics.rmsDb - targetRms) * 0.35, -3, 4.5);
  const totalMakeupDb = clamp(autoLevelDiff + fineTune.outputMakeupDb, -6, 8);
  nodes.makeupGain.gain.setTargetAtTime(dbToLinear(totalMakeupDb), now, 0.02);

  // Seamless click-free A/B crossfade
  nodes.dryBypassGain.gain.setTargetAtTime(bypass ? 1 : 0, now, 0.015);
  nodes.wetChainGain.gain.setTargetAtTime(bypass ? 0 : 1, now, 0.015);
}

/**
 * Live interactive Web Audio playback controller supporting instant A/B comparison,
 * real-time slider adjustments, and scrubbing without audio glitches.
 */
export class StudioPlaybackEngine {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private nodes: ProcessingNodes | null = null;
  private currentBuffer: AudioBuffer | null = null;
  private startedAtCtxTime = 0;
  private offsetSec = 0;
  private isPlaying = false;
  private lastIrKey = '';
  private rafId: number | null = null;
  private onProgress?: (timeSec: number, playing: boolean) => void;

  public start(params: {
    buffer: AudioBuffer;
    reference: AcousticProfile | null;
    target: AcousticProfile | null;
    fineTune: FineTuneSettings;
    bypass: boolean;
    offsetSec?: number;
    onProgress?: (timeSec: number, playing: boolean) => void;
  }): void {
    this.stop(false);
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    this.ctx = ctx;
    this.currentBuffer = params.buffer;
    this.onProgress = params.onProgress;
    this.offsetSec = clamp(params.offsetSec ?? this.offsetSec, 0, Math.max(0, params.buffer.duration - 0.02));

    const source = ctx.createBufferSource();
    source.buffer = params.buffer;

    if (params.reference) {
      this.nodes = createStudioProcessingGraph(
        ctx,
        params.reference,
        params.target,
        params.fineTune,
        params.bypass
      );
      this.lastIrKey = `${params.reference.reverbDecaySec}-${params.reference.reverbDampingHz}-${params.fineTune.reverbDecayScale}`;
      source.connect(this.nodes.input);
      this.nodes.output.connect(ctx.destination);
    } else {
      this.nodes = null;
      source.connect(ctx.destination);
    }

    source.onended = () => {
      if (this.source === source && this.isPlaying) {
        this.isPlaying = false;
        this.offsetSec = 0;
        this.cancelRaf();
        this.onProgress?.(0, false);
      }
    };

    this.source = source;
    this.startedAtCtxTime = ctx.currentTime;
    this.isPlaying = true;
    source.start(0, this.offsetSec);
    this.tickProgress();
  }

  public updateLiveParams(
    reference: AcousticProfile,
    target: AcousticProfile | null,
    fineTune: FineTuneSettings,
    bypass: boolean
  ): void {
    if (!this.ctx || !this.nodes) return;
    const irKey = `${reference.reverbDecaySec}-${reference.reverbDampingHz}-${fineTune.reverbDecayScale}`;
    const rebuildIr = irKey !== this.lastIrKey;
    if (rebuildIr) this.lastIrKey = irKey;
    applyParamsToGraph(this.ctx, this.nodes, reference, target, fineTune, bypass, rebuildIr);
  }

  public pause(): number {
    const pos = this.getCurrentTime();
    this.stop(false);
    this.offsetSec = pos;
    this.onProgress?.(pos, false);
    return pos;
  }

  public stop(resetOffset = true): void {
    this.cancelRaf();
    if (this.source) {
      this.source.onended = null;
      try {
        this.source.stop();
      } catch {
        // Already stopped
      }
      this.source.disconnect();
      this.source = null;
    }
    if (this.nodes) {
      this.nodes.output.disconnect();
      this.nodes = null;
    }
    this.isPlaying = false;
    if (resetOffset) {
      this.offsetSec = 0;
      this.onProgress?.(0, false);
    }
  }

  public getCurrentTime(): number {
    if (!this.isPlaying || !this.ctx || !this.currentBuffer) {
      return this.offsetSec;
    }
    return clamp(
      this.offsetSec + (this.ctx.currentTime - this.startedAtCtxTime),
      0,
      this.currentBuffer.duration
    );
  }

  public getPlaying(): boolean {
    return this.isPlaying;
  }

  private tickProgress(): void {
    this.cancelRaf();
    const loop = () => {
      if (!this.isPlaying) return;
      this.onProgress?.(this.getCurrentTime(), true);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private cancelRaf(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}

/**
 * Offloads 16-bit PCM WAV encoding to a dedicated Web Worker so UI stays responsive
 * and background tab processing continues cleanly on mobile browsers.
 */
function encodeWavInWorker(
  channels: Float32Array[],
  sampleRate: number
): Promise<Uint8Array> {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined') {
    return Promise.resolve(encodeWavFromChannels(channels, sampleRate));
  }

  return new Promise((resolve) => {
    const workerCode = `
      self.onmessage = function(e) {
        const { channels, sampleRate, ceilingDb } = e.data;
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
        const ceiling = Math.pow(10, ceilingDb / 20);
        const gain = maxAbs > 1e-6 ? Math.min(ceiling / maxAbs, 4.0) : 1.0;
        const blockAlign = numChannels * 2;
        const dataSize = numFrames * blockAlign;
        const buffer = new ArrayBuffer(44 + dataSize);
        const view = new DataView(buffer);
        const writeStr = (off, str) => {
          for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
        };
        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + dataSize, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, numChannels, true);
        view.setUint32(24, Math.round(sampleRate), true);
        view.setUint32(28, Math.round(sampleRate) * blockAlign, true);
        view.setUint16(32, blockAlign, true);
        view.setUint16(34, 16, true);
        writeStr(36, 'data');
        view.setUint32(40, dataSize, true);
        let offset = 44;
        for (let i = 0; i < numFrames; i++) {
          for (let c = 0; c < numChannels; c++) {
            let s = channels[c][i] * gain;
            if (s > 1) s = 1;
            else if (s < -1) s = -1;
            view.setInt16(offset, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
            offset += 2;
          }
        }
        self.postMessage(buffer, [buffer]);
      };
    `;

    try {
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const workerUrl = URL.createObjectURL(blob);
      const worker = new Worker(workerUrl);

      worker.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        URL.revokeObjectURL(workerUrl);
        worker.terminate();
        resolve(new Uint8Array(event.data));
      };

      worker.onerror = () => {
        URL.revokeObjectURL(workerUrl);
        worker.terminate();
        resolve(encodeWavFromChannels(channels, sampleRate));
      };

      const copies = channels.map((ch) => new Float32Array(ch));
      worker.postMessage(
        { channels: copies, sampleRate, ceilingDb: -0.5 },
        copies.map((c) => c.buffer)
      );
    } catch {
      resolve(encodeWavFromChannels(channels, sampleRate));
    }
  });
}

/**
 * Renders the full matched DSP pipeline faster-than-realtime via OfflineAudioContext,
 * keeps Wake Lock active during export, and encodes studio WAV via Web Worker.
 */
export async function renderProcessedAudioOffline(params: {
  targetTrack: LoadedAudioTrack;
  referenceProfile: AcousticProfile;
  fineTune: FineTuneSettings;
  quality: ExportQuality;
  onProgress?: (pct: number, stageLabel: string) => void;
}): Promise<{ wavBytes: Uint8Array; renderedBuffer: AudioBuffer; peaks: number[] }> {
  const wakeLock = await requestStudioWakeLock();
  try {
    params.onProgress?.(12, 'تجهيز سلسلة الفلاتر والصدى...');

    const targetRate =
      params.quality === 'wav_48k'
        ? 48000
        : params.quality === 'wav_compact'
          ? 24000
          : 44100;
    const outChannels = params.quality === 'wav_compact' ? 1 : 2;

    // Add reverb tail padding so trailing reverb never cuts off abruptly
    const tailPadSec = clamp(
      params.referenceProfile.reverbDecaySec * (params.fineTune.reverbDecayScale / 100) * 0.55,
      0.35,
      2.2
    );
    const totalFrames = Math.ceil((params.targetTrack.duration + tailPadSec) * targetRate);

    const offlineCtx = new OfflineAudioContext(outChannels, totalFrames, targetRate);
    const src = offlineCtx.createBufferSource();
    src.buffer = params.targetTrack.buffer;

    const nodes = createStudioProcessingGraph(
      offlineCtx,
      params.referenceProfile,
      params.targetTrack.profile,
      params.fineTune,
      false
    );

    src.connect(nodes.input);
    nodes.output.connect(offlineCtx.destination);
    src.start(0);

    params.onProgress?.(42, 'معالجة الصوت عبر OfflineAudioContext...');
    const renderedBuffer = await offlineCtx.startRendering();

    params.onProgress?.(78, 'ترميز ملف WAV عالي الجودة في الخلفية...');
    const channelArrays: Float32Array[] = [];
    for (let c = 0; c < renderedBuffer.numberOfChannels; c++) {
      channelArrays.push(renderedBuffer.getChannelData(c));
    }

    const wavBytes = await encodeWavInWorker(channelArrays, targetRate);
    const mono = extractMonoChannel(renderedBuffer);
    const peaks = computeWaveformPeaks(mono, 96);

    params.onProgress?.(100, 'اكتمل التصدير بنجاح');
    return { wavBytes, renderedBuffer, peaks };
  } finally {
    await wakeLock.release();
  }
}

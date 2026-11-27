import type { AcousticProfile, AudioPreset, FineTuneSettings } from '../types/audio';
import { createDefaultFineTune } from '../audio/dspMath';

export const PRESETS_STORAGE_KEY = 'audio_clone_studio_presets_v1';
export const THEME_STORAGE_KEY = 'audio_clone_studio_theme_v1';

export const BUILT_IN_PRESETS: AudioPreset[] = [
  {
    id: 'preset-mosque-recitation',
    name: 'هندسة تلاوة مسجد خاشعة',
    description: 'صدى رحب ناعم غير مكتوم مع دفء صوتي عميق وحضور واضح للحروف.',
    sourceName: 'قالب استوديو جاهز',
    createdAt: '2026-01-10T09:00:00.000Z',
    isBuiltIn: true,
    profile: {
      reverbRoomLabel: 'صدى مسجد واسع وعميق',
      reverbCategory: 'mosque',
      reverbDecaySec: 3.1,
      reverbWetMix: 0.48,
      reverbDampingHz: 4600,
      preDelayMs: 32,
      eqDistribution: { bass: 32, mid: 39, treble: 29 },
      targetEqDb: { subBass: 2.2, warmth: 2.8, midBody: 0.8, presence: 2.5, air: 1.9 },
      dynamics: {
        rmsDb: -16.4,
        peakDb: -1.8,
        crestFactorDb: 14.6,
        compressionLabel: 'ضغط استوديو ناعم ومتوازن',
        presenceScore: 84,
        thresholdDb: -19,
        ratio: 3.4,
        attackSec: 0.014,
        releaseSec: 0.18,
      },
      tone: {
        fundamentalHz: 142,
        spectralCentroidHz: 1620,
        toneCategory: 'warm_deep',
        toneLabel: 'نبرة رخيمة ودافئة العمق',
      },
    },
    fineTune: {
      reverbAmount: 48,
      reverbDecayScale: 100,
      clarityBoost: 1.2,
      warmthBoost: 1.0,
      sharpnessBoost: 0.5,
      compressionIntensity: 52,
      outputMakeupDb: 0.8,
    },
  },
  {
    id: 'preset-podcast-warm',
    name: 'بودكاست استوديو دافئ',
    description: 'صوت إذاعي قريب ونقي بصدى غرفة خفيف جداً وضغط متماسك.',
    sourceName: 'قالب استوديو جاهز',
    createdAt: '2026-01-12T10:30:00.000Z',
    isBuiltIn: true,
    profile: {
      reverbRoomLabel: 'جاف ونقي (عزل ميكروفون قريب)',
      reverbCategory: 'dry',
      reverbDecaySec: 0.65,
      reverbWetMix: 0.12,
      reverbDampingHz: 6800,
      preDelayMs: 10,
      eqDistribution: { bass: 38, mid: 36, treble: 26 },
      targetEqDb: { subBass: 3.4, warmth: 2.4, midBody: -0.6, presence: 2.1, air: 1.5 },
      dynamics: {
        rmsDb: -13.2,
        peakDb: -1.2,
        crestFactorDb: 12.0,
        compressionLabel: 'ضغط إذاعي قوي ومتماسك',
        presenceScore: 91,
        thresholdDb: -22,
        ratio: 4.5,
        attackSec: 0.008,
        releaseSec: 0.13,
      },
      tone: {
        fundamentalHz: 124,
        spectralCentroidHz: 1380,
        toneCategory: 'warm_deep',
        toneLabel: 'نبرة رخيمة ودافئة العمق',
      },
    },
    fineTune: {
      reverbAmount: 12,
      reverbDecayScale: 85,
      clarityBoost: 1.0,
      warmthBoost: 1.6,
      sharpnessBoost: 0.4,
      compressionIntensity: 72,
      outputMakeupDb: 1.2,
    },
  },
  {
    id: 'preset-nasheed-hall',
    name: 'إنشاد قاعة صوتية فخمة',
    description: 'توزيع ترددات مشرق وصدى قاعة متوازن يمنح الصوت فخامة وامتداداً.',
    sourceName: 'قالب استوديو جاهز',
    createdAt: '2026-01-15T14:00:00.000Z',
    isBuiltIn: true,
    profile: {
      reverbRoomLabel: 'صدى قاعة رحبة متوازنة',
      reverbCategory: 'hall',
      reverbDecaySec: 2.25,
      reverbWetMix: 0.38,
      reverbDampingHz: 5400,
      preDelayMs: 22,
      eqDistribution: { bass: 27, mid: 39, treble: 34 },
      targetEqDb: { subBass: 1.2, warmth: 1.5, midBody: 1.2, presence: 3.1, air: 2.8 },
      dynamics: {
        rmsDb: -14.8,
        peakDb: -1.1,
        crestFactorDb: 13.7,
        compressionLabel: 'ضغط استوديو ناعم ومتوازن',
        presenceScore: 87,
        thresholdDb: -20,
        ratio: 3.8,
        attackSec: 0.01,
        releaseSec: 0.16,
      },
      tone: {
        fundamentalHz: 186,
        spectralCentroidHz: 2180,
        toneCategory: 'balanced_smooth',
        toneLabel: 'نبرة متوازنة وناعمة',
      },
    },
    fineTune: {
      reverbAmount: 38,
      reverbDecayScale: 100,
      clarityBoost: 1.8,
      warmthBoost: 0.5,
      sharpnessBoost: 1.0,
      compressionIntensity: 58,
      outputMakeupDb: 1.0,
    },
  },
  {
    id: 'preset-voiceover-crisp',
    name: 'تعليق صوتي فائق الوضوح',
    description: 'تركيز على وضوح المخارج والهواء العلوي لتعليق الفيديو والإعلانات.',
    sourceName: 'قالب استوديو جاهز',
    createdAt: '2026-01-18T16:15:00.000Z',
    isBuiltIn: true,
    profile: {
      reverbRoomLabel: 'صدى استوديو ناعم ودافئ',
      reverbCategory: 'studio',
      reverbDecaySec: 1.05,
      reverbWetMix: 0.18,
      reverbDampingHz: 6600,
      preDelayMs: 14,
      eqDistribution: { bass: 24, mid: 38, treble: 38 },
      targetEqDb: { subBass: 0.4, warmth: 0.9, midBody: 1.0, presence: 3.6, air: 3.2 },
      dynamics: {
        rmsDb: -12.6,
        peakDb: -0.9,
        crestFactorDb: 11.7,
        compressionLabel: 'ضغط إذاعي قوي ومتماسك',
        presenceScore: 93,
        thresholdDb: -23,
        ratio: 4.8,
        attackSec: 0.007,
        releaseSec: 0.12,
      },
      tone: {
        fundamentalHz: 172,
        spectralCentroidHz: 2680,
        toneCategory: 'bright_crisp',
        toneLabel: 'نبرة مشرقة وحادة الوضوح',
      },
    },
    fineTune: {
      reverbAmount: 18,
      reverbDecayScale: 90,
      clarityBoost: 2.2,
      warmthBoost: 0.2,
      sharpnessBoost: 1.4,
      compressionIntensity: 74,
      outputMakeupDb: 1.4,
    },
  },
];

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadPresets(storage?: StorageLike | null): AudioPreset[] {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return [...BUILT_IN_PRESETS];
  try {
    const raw = store.getItem(PRESETS_STORAGE_KEY);
    if (!raw) {
      store.setItem(PRESETS_STORAGE_KEY, JSON.stringify(BUILT_IN_PRESETS));
      return [...BUILT_IN_PRESETS];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [...BUILT_IN_PRESETS];
    }
    return parsed as AudioPreset[];
  } catch {
    return [...BUILT_IN_PRESETS];
  }
}

export function savePresets(presets: AudioPreset[], storage?: StorageLike | null): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;
  try {
    store.setItem(PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // Storage quota exceeded — ignore silently without crashing studio
  }
}

export function createCustomPreset(params: {
  name: string;
  description?: string;
  sourceName: string;
  profile: AcousticProfile;
  fineTune?: FineTuneSettings;
}): AudioPreset {
  const trimmedName = params.name.trim();
  if (!trimmedName) {
    throw new Error('يرجى إدخال اسم القالب قبل الحفظ.');
  }
  return {
    id: `preset-custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: trimmedName,
    description:
      params.description?.trim() ||
      `${params.profile.reverbRoomLabel} · ${params.profile.tone.toneLabel}`,
    sourceName: params.sourceName,
    createdAt: new Date().toISOString(),
    isBuiltIn: false,
    profile: structuredClone(params.profile),
    fineTune: params.fineTune
      ? structuredClone(params.fineTune)
      : createDefaultFineTune(params.profile),
  };
}

export function deletePresetById(presets: AudioPreset[], id: string): AudioPreset[] {
  return presets.filter((p) => p.id !== id);
}

export function renamePresetById(
  presets: AudioPreset[],
  id: string,
  newName: string
): AudioPreset[] {
  const clean = newName.trim();
  if (!clean) return presets;
  return presets.map((p) => (p.id === id ? { ...p, name: clean } : p));
}

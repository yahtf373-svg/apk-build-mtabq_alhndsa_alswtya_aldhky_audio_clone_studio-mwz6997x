import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILT_IN_PRESETS,
  createCustomPreset,
  deletePresetById,
  loadPresets,
  renamePresetById,
  savePresets,
} from './presetsStorage';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test('loadPresets seeds built-in Arabic studio presets on first run', () => {
  const store = createMemoryStorage();
  const presets = loadPresets(store);
  assert.equal(presets.length, BUILT_IN_PRESETS.length);
  assert.ok(presets.some((p) => p.name.includes('تلاوة')));
});

test('createCustomPreset validates non-empty name and persists across reload', () => {
  const store = createMemoryStorage();
  const initial = loadPresets(store);

  assert.throws(() =>
    createCustomPreset({
      name: '   ',
      sourceName: 'test.wav',
      profile: BUILT_IN_PRESETS[0].profile,
    })
  );

  const custom = createCustomPreset({
    name: 'هندسة تلاوة الفجر',
    sourceName: 'fajr_ref.mp3',
    profile: BUILT_IN_PRESETS[0].profile,
  });

  const next = [custom, ...initial];
  savePresets(next, store);

  const reloaded = loadPresets(store);
  assert.equal(reloaded.length, initial.length + 1);
  assert.equal(reloaded[0].name, 'هندسة تلاوة الفجر');

  const renamed = renamePresetById(reloaded, custom.id, 'تلاوة مكة المكرمة');
  assert.equal(renamed[0].name, 'تلاوة مكة المكرمة');

  const afterDelete = deletePresetById(renamed, custom.id);
  assert.equal(afterDelete.length, initial.length);
});

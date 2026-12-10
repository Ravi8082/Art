import test from 'node:test';
import assert from 'node:assert/strict';
import { isAndroidExpoGo } from './push-runtime.ts';

test('identifies Android Expo Go where remote push APIs are unavailable', () => {
  assert.equal(isAndroidExpoGo('android', true), true);
});

test('keeps remote push enabled in Android development and standalone builds', () => {
  assert.equal(isAndroidExpoGo('android', false), false);
});

test('does not disable iOS Expo Go notification support', () => {
  assert.equal(isAndroidExpoGo('ios', true), false);
});

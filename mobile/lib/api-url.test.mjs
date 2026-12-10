import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultApiUrlForPlatform } from './api-url.ts';

test('uses the host bridge address on Android emulators', () => {
  assert.equal(defaultApiUrlForPlatform('android'), 'http://10.0.2.2:4000/api');
});

test('uses localhost for iOS simulator and web', () => {
  assert.equal(defaultApiUrlForPlatform('ios'), 'http://localhost:4000/api');
  assert.equal(defaultApiUrlForPlatform('web'), 'http://localhost:4000/api');
});

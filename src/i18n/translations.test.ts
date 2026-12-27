import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBytes, formatUploadDateTime } from './translations';

test('formatBytes formats single-digit scaled units with two decimal places', () => {
  assert.equal(formatBytes(0, 'vi'), '0 B');
  assert.equal(formatBytes(512, 'vi'), '512 B');
  assert.equal(formatBytes(Math.round(2.23 * 1024 * 1024), 'vi'), '2.23 MiB');
  assert.equal(formatBytes(Math.round(3.11 * 1024 * 1024), 'vi'), '3.11 MiB');
  assert.equal(formatBytes(Math.round(14.5 * 1024 * 1024), 'vi'), '14.5 MiB');
  assert.equal(formatBytes(256 * 1024 * 1024, 'vi'), '256 MiB');
});

test('formatUploadDateTime formats valid timestamps as DD/MM/YYYY HH:mm', () => {
  const sample = new Date(2026, 11, 20, 9, 5, 0);
  assert.equal(formatUploadDateTime(sample.toISOString()), '20/12/2026 09:05');

  const afternoon = new Date(2026, 0, 4, 18, 42, 0);
  assert.equal(formatUploadDateTime(afternoon.toISOString()), '04/01/2026 18:42');
});

test('formatUploadDateTime handles empty and invalid inputs gracefully', () => {
  assert.equal(formatUploadDateTime(null), '—');
  assert.equal(formatUploadDateTime(undefined), '—');
  assert.equal(formatUploadDateTime(''), '—');
  assert.equal(formatUploadDateTime('invalid-date'), 'invalid-date');
});

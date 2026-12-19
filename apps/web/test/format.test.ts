import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtCooldown, toBleep } from '../lib/api';

test('formats microBLEEP exactly, including values beyond safe integer range', () => {
  const decimal = new Intl.NumberFormat().formatToParts(1.1).find((p) => p.type === 'decimal')?.value ?? '.';
  const whole = 9007199254740993n.toLocaleString();
  assert.equal(toBleep('900719925474099300000001'), `${whole}${decimal}00000001`);
  assert.equal(toBleep('1'), `0${decimal}00000001`);
  assert.equal(toBleep('-100000001'), `-1${decimal}00000001`);
  assert.equal(toBleep('100000000'), '1');
  assert.equal(toBleep('0'), '0');
  assert.equal(toBleep(null), '—');
  assert.equal(toBleep(undefined), '—');
  assert.equal(toBleep(''), '—');
});

test('formats a full day cooldown with the correct unit', () => {
  assert.equal(fmtCooldown(86400), '1 d');
  assert.equal(fmtCooldown(172800), '2 d');
  assert.equal(fmtCooldown(3600), '1 h');
  assert.equal(fmtCooldown(0), 'none');
});

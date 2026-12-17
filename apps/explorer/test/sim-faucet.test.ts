/**
 * Faucet parity with crates/bleep-rpc `faucet_drip` / `faucet_status`:
 * 10 BLEEP drip, per-address + per-IP cooldowns, node response shapes
 * (FaucetDripResp / FaucetStatusResp / ErrResp) and status codes.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.LOG_LEVEL = 'error';
const { SimChain } = await import('../src/sim/chain.js');

const ADDR = 'BLEEP1' + 'aa'.repeat(20);
const ADDR2 = 'BLEEP1' + 'bb'.repeat(20);

after(() => {
  delete process.env.FAUCET_COOLDOWN_SECS;
});

test('drip returns the node FaucetDripResp shape and debits the treasury', () => {
  const chain = new SimChain();
  const before = chain.faucetStatus();
  const res = chain.dripFaucet(ADDR, '198.51.100.7');
  assert.equal(res.http, 200);
  assert.equal(res.body.address, ADDR);
  assert.equal(res.body.amount_bleep, 10);
  assert.equal(res.body.amount_micro, 1_000_000_000);
  assert.equal(res.body.cooldown_secs, 86_400);
  assert.match(String(res.body.message), /10 test BLEEP sent to/);
  const afterDrip = chain.faucetStatus();
  assert.equal(before.balance_micro - afterDrip.balance_micro, 1_000_000_000);
  assert.equal(afterDrip.balance_bleep, before.balance_bleep - 10);
  assert.equal(afterDrip.total_drips, 1);
});

test('same address within cooldown → 429 with wait time', () => {
  const chain = new SimChain();
  chain.dripFaucet(ADDR, 'ip-1');
  // Different IP so the address rule is what fires.
  const res = chain.dripFaucet(ADDR, 'ip-2');
  assert.equal(res.http, 429);
  assert.match(String(res.body.error), /already dripped/);
  assert.match(String(res.body.error), /Wait \d+ s \(\d+ h \d+ m\)/);
});

test('same IP within cooldown → 429 (IP rule, node parity)', () => {
  const chain = new SimChain();
  chain.dripFaucet(ADDR, 'ip-x');
  const res = chain.dripFaucet(ADDR2, 'ip-x');
  assert.equal(res.http, 429);
  assert.match(String(res.body.error), /IP ip-x already dripped/);
});

test('cooldown 0 disables both rules (FAUCET_COOLDOWN_SECS=0)', () => {
  process.env.FAUCET_COOLDOWN_SECS = '0';
  try {
    const chain = new SimChain();
    assert.equal(chain.dripFaucet(ADDR, 'ip-y').http, 200);
    assert.equal(chain.dripFaucet(ADDR, 'ip-y').http, 200, 'address rule off');
    assert.equal(chain.dripFaucet(ADDR2, 'ip-y').http, 200, 'IP rule off');
  } finally {
    delete process.env.FAUCET_COOLDOWN_SECS;
  }
});

test('malformed address → 400 before any state change', () => {
  const chain = new SimChain();
  const res = chain.dripFaucet('0xdeadbeef', 'ip');
  assert.equal(res.http, 400);
  assert.match(String(res.body.error), /Invalid BLEEP address/);
  assert.equal(chain.faucetStatus().total_drips, 0);
});

test('faucetStatus mirrors FaucetStatusResp', () => {
  const chain = new SimChain();
  const s = chain.faucetStatus();
  assert.deepEqual(
    Object.keys(s).sort(),
    ['balance_bleep', 'balance_micro', 'cooldown_secs', 'drip_amount_bleep', 'total_drips'].sort(),
  );
  assert.equal(s.drip_amount_bleep, 10);
  assert.equal(s.balance_bleep, 100_000); // node initial treasury
  assert.equal(s.cooldown_secs, 86_400);
  assert.equal(s.total_drips, 0);
});

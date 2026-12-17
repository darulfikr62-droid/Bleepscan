/**
 * PRD §7.3 — interchain status resolution rules.
 * The destination must NEVER be reported completed from source success alone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveInterchainStatus, sourceStageOf, type DestEvidence, type SourceStage } from '../src/indexer/correlator.js';

const noDest: DestEvidence = { observed: false, receipt: 'none' };
const observedPending: DestEvidence = { observed: true, receipt: 'pending' };
const observedSuccess: DestEvidence = { observed: true, receipt: 'success' };
const observedFailed: DestEvidence = { observed: true, receipt: 'failed' };

test('sourceStageOf maps raw BLEEP Connect lifecycle states', () => {
  assert.equal(sourceStageOf('Created'), 'created');
  assert.equal(sourceStageOf('EscrowLocked'), 'pending');
  assert.equal(sourceStageOf('AuctionOpen'), 'pending');
  assert.equal(sourceStageOf('BidAccepted'), 'pending');
  assert.equal(sourceStageOf('ExecutionStarted'), 'pending');
  assert.equal(sourceStageOf('ExecutionCompleted'), 'confirmed');
  assert.equal(sourceStageOf('ZKProofPending'), 'verified');
  assert.equal(sourceStageOf('ZKProofVerified'), 'verified');
  assert.equal(sourceStageOf('Settled'), 'settled');
  assert.equal(sourceStageOf('Failed'), 'failed');
  assert.equal(sourceStageOf('Expired'), 'expired');
  assert.equal(sourceStageOf('Refunded'), 'failed');
  assert.equal(sourceStageOf(null), 'none');
  assert.equal(sourceStageOf(undefined), 'none');
});

test('source progress alone never yields completed (PRD §7.3)', () => {
  for (const stage of ['created', 'pending', 'confirmed', 'verified', 'settled'] as SourceStage[]) {
    const status = resolveInterchainStatus(stage, noDest);
    assert.notEqual(status, 'completed', `stage=${stage} must not be completed without destination evidence`);
  }
  // Even full source settlement without destination evidence tops out at verified.
  assert.equal(resolveInterchainStatus('settled', noDest), 'verified');
  assert.equal(resolveInterchainStatus('confirmed', noDest), 'confirmed');
});

test('completed requires destination receipt success AND source confirmation', () => {
  assert.equal(resolveInterchainStatus('confirmed', observedSuccess), 'completed');
  assert.equal(resolveInterchainStatus('verified', observedSuccess), 'completed');
  assert.equal(resolveInterchainStatus('settled', observedSuccess), 'completed');
  // Destination delivered but source never confirmed → not completed yet.
  assert.equal(resolveInterchainStatus('created', observedSuccess), 'relayed');
  assert.equal(resolveInterchainStatus('pending', observedSuccess), 'relayed');
  assert.equal(resolveInterchainStatus('none', observedSuccess), 'relayed');
});

test('destination evidence without receipt success is relayed, not completed', () => {
  assert.equal(resolveInterchainStatus('confirmed', observedPending), 'relayed');
  assert.equal(resolveInterchainStatus('settled', observedPending), 'relayed');
});

test('failed wins on either side (source failure is never hidden)', () => {
  assert.equal(resolveInterchainStatus('failed', noDest), 'failed');
  assert.equal(resolveInterchainStatus('confirmed', observedFailed), 'failed');
  assert.equal(resolveInterchainStatus('pending', observedFailed), 'failed');
  // Source failed but destination receipt shows success → overall failed
  // (raw columns preserve both facts; status must not hide the failure).
  assert.equal(resolveInterchainStatus('failed', observedSuccess), 'failed');
});

test('expired only when destination did not deliver', () => {
  assert.equal(resolveInterchainStatus('expired', noDest), 'expired');
  assert.equal(resolveInterchainStatus('expired', observedSuccess), 'completed');
  assert.equal(resolveInterchainStatus('expired', observedPending), 'relayed');
});

test('submitted/pending ladder from source-only progress', () => {
  assert.equal(resolveInterchainStatus('none', noDest), 'submitted');
  assert.equal(resolveInterchainStatus('created', noDest), 'submitted');
  assert.equal(resolveInterchainStatus('pending', noDest), 'pending');
});

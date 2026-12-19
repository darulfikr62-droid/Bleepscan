# BLEEP Wallet — Product Requirements Document

**Status:** Proposed  
**Version:** 1.0  
**Date:** 19 December 2026  
**Product:** BLEEP Wallet  
**Intended repository:** Separate BLEEP Wallet repository  
**Related products:** BLEEP-v1, BLEEPScan, BLEEP Connect

---

## 1. Executive summary

BLEEP Wallet is a proposed self-custody interface for the BLEEP ecosystem. It should help users create or restore an account, receive and send BLEEP, follow activity, and eventually use supported assets and cross-chain services.

Its distinguishing feature is the **Transaction Passport**: an evidence-linked account of what happened to a transaction, what remains unknown, and which system reported each fact. The wallet must never present an unobserved event as completed or a node's assertion as independent verification.

The product will be developed separately from BLEEPScan. BLEEPScan remains an explorer and read-only data source; wallet secrets and transaction signing remain on the user's device. This document is a product specification, not a claim that the existing BLEEP-v1 code or a live network already supports every feature below.

### Product promise

> **Your assets. Your decisions. A clear view of every step.**

### Release posture

Start with a watch-only prototype, move to a closed testnet self-custody release, and only consider a production release after real-network integration, independent security review, recovery testing, and explicit go/no-go approval. PAT, staking, governance, and cross-chain actions depend on validated live-network capabilities.

---

## 2. Problem and opportunity

BLEEP-v1 provides the underlying blockchain and wallet-related functionality. BLEEPScan provides network observability. Users still need a dedicated, understandable interface to control their own accounts and participate in the ecosystem.

Existing wallet experiences often hide transaction stages behind a single status, especially when a transaction crosses networks. Users may struggle to distinguish a transaction accepted by a node from one included in a block, or a bridge's reported status from destination-chain evidence.

BLEEP Wallet should make those distinctions accessible without overwhelming users or requiring them to trust an AI-generated explanation.

### Goals

1. Provide a clear path to self-custody, with understandable backup and recovery.
2. Make receiving and sending BLEEP safe and comprehensible.
3. Give every supported transaction an evidence-based passport.
4. Integrate with BLEEPScan without sending secrets to the explorer.
5. Explain uncertainty, unavailable data, stale data, and failures honestly.
6. Establish a foundation for PATs and cross-chain actions when upstream interfaces are ready.

### Non-goals for the initial release

- Custodial accounts or server-side storage of recovery phrases and private keys.
- A claim of guaranteed security, guaranteed finality, or independent verification without the necessary evidence and actual verification.
- Swaps, fiat on/off ramps, lending, a dApp marketplace, or investment recommendations.
- Automatic AI approval, signing, or transaction execution.
- PAT transfer history, VM proofs, AI attestations, or holder counts unless reliable upstream data is available and validated.
- Production support for unsupported chains or unverified bridge deployments.

---

## 3. Users and primary jobs

| Persona | Need | Primary job |
|---|---|---|
| New BLEEP user | A simple, safe start | Create a wallet, back it up, receive test BLEEP, and understand the balance. |
| Active account holder | Reliable control | Send BLEEP, inspect fees and recipient details, and follow a transaction. |
| Cross-chain participant | Confidence through visibility | Understand the source and destination state of a supported interchain operation. |
| Observer or developer | No-key monitoring | Watch a public address and inspect transactions and node data. |
| Ecosystem operator | Supportable integrations | Identify versions, network identity, data freshness, errors, and upstream dependencies. |

### Design principles

- **Evidence over assertions:** label the source and observation time of meaningful facts.
- **User control:** the user reviews and explicitly approves each signature.
- **Local custody:** private material never goes to BLEEPScan, a wallet backend, analytics, or support.
- **Honest uncertainty:** unavailable, pending, stale, failed, and verified are distinct states.
- **Progressive disclosure:** show the essentials first and technical detail on demand.
- **Network identity matters:** clearly distinguish simulator, testnet, and live network.
- **Accessible by default:** design for mobile, keyboard, screen readers, and low-bandwidth conditions.

---

## 4. Product scope and releases

| Phase | Scope | Release gate |
|---|---|---|
| **0 — Discovery & design** | Confirm protocol interfaces, supported platform, recovery interoperability, threat model, design prototype, and test plans. | Signed-off API and security design; owners assigned. |
| **1 — Watch-only** | Add/remove public addresses, view balances and activity, inspect transaction passports and data provenance. No keys or signing. | Correct data labels, privacy review, reliable empty/error states, accessibility baseline. |
| **2 — Closed testnet wallet** | Create/restore wallet, encrypted local storage, receive, send, local signing, explicit network selection, backup and recovery. | End-to-end tests against a real testnet; independent security review appropriate to test scope; prominent testnet labeling. |
| **3 — Production candidate** | Hardened native-asset wallet and monitoring, support processes, release controls, interoperability, external audits and remediation. | All production gates in §17 approved; no unresolved critical or high-risk findings accepted without documented decision. |
| **4 — Ecosystem expansion** | PAT assets, cross-chain actions, staking/governance, and proof or VM information, individually gated. | Live interfaces, authoritative data sources, security review, and product-specific acceptance tests. |

**Platform decision:** Evaluate a browser extension versus a native desktop/mobile application in Phase 0. A separate repository or extension is not itself a security guarantee. Define the signing boundary and threat model before committing to a platform. A web-based watch-only experience may be used independently of the signing client.

---

## 5. Experience and information architecture

### Primary navigation

- **Home:** network identity, selected account, balance, health/freshness, recent activity.
- **Assets:** native BLEEP initially; additional assets only when supported.
- **Activity:** transactions with meaningful source-backed status and filters.
- **Passport:** transaction-specific evidence and links.
- **Receive:** account address and QR code.
- **Send:** recipient, amount, fee, review, signing, submission, and outcome.
- **Settings:** accounts, network, security, backup status, privacy, support, and app version.

For watch-only accounts, show an unmistakable **Watch only** label. Hide or disable signing actions with an explanation; do not imply the user controls an address merely because it was added to the wallet.

### Visual direction

A quiet, professional, accessible interface using the supplied BLEEP identity. Prefer legible typography, restrained color, clear spacing, and informative states over decorative effects. Do not rely on color alone to communicate status. Provide a consistent layout for mobile and desktop.

---

## 6. Functional requirements

### 6.1 Account creation and recovery — Phase 2

**FR-ACC-01** The wallet shall allow a user to create an account on a supported, explicitly identified network using a reviewed BLEEP-compatible key lifecycle.

**FR-ACC-02** Recovery material shall be generated and handled on the user's device. The wallet must never ask users to upload or send it to BLEEPScan, a support agent, an analytics service, or an application server.

**FR-ACC-03** Explain that recovery material grants control and that loss of it may make funds unrecoverable. Provide a deliberate backup flow and a user-confirmed backup check without retaining the answers outside the local secure context.

**FR-ACC-04** Support restoring a compatible wallet from recovery material. Exact phrase format, derivation, address generation, optional passphrase support, and version compatibility must be specified and validated against the actual BLEEP-v1 implementation; do not assume different wallet formats are interchangeable.

**FR-ACC-05** Encrypted local key storage, unlocking, automatic locking, and deletion shall follow the approved threat model. Reuse established and reviewed components where feasible; do not invent cryptographic primitives.

**FR-ACC-06** Clearly distinguish removing a wallet from a device from deleting an on-chain account. Warn users before local removal and require confirmation.

**FR-ACC-07** Do not enable a production release until restore-from-backup has been independently tested across supported versions and devices, including a real sign-and-verify interoperability test.

### 6.2 Watch-only accounts — Phase 1

**FR-WATCH-01** Add a valid public BLEEP address without requiring a key or recovery phrase.

**FR-WATCH-02** Display the account's available balance, recent activity, and links to BLEEPScan. Identify source, network, and freshness where the upstream response supports them.

**FR-WATCH-03** Support removing a watched address. If addresses are persisted locally, disclose that local storage is not secret and explain how to clear it.

**FR-WATCH-04** A watched address shall never be described as owned, connected for signing, or capable of authorizing transactions.

**FR-WATCH-05** If the account or balance is unknown, display “unavailable,” not zero.

### 6.3 Receive — Phase 2; public-address viewing in Phase 1

**FR-RCV-01** Show the full account address, network identity, copy control, and an accessible QR representation.

**FR-RCV-02** Confirm copy success or provide an actionable fallback if clipboard access fails.

**FR-RCV-03** Warn that assets sent over unsupported networks or to incompatible addresses may not be recoverable; avoid claiming universal cross-chain compatibility.

**FR-RCV-04** Treat payment requests as optional Phase 2+ functionality. If supported, define a versioned URI format, display requested amount and network, and make amount requests clearly distinguishable from confirmed payments.

### 6.4 Send BLEEP — Phase 2

**FR-SEND-01** Validate recipient format and selected network before review. Accept only supported address formats and explain errors.

**FR-SEND-02** Parse and format amounts using exact integer base units. Do not use floating-point arithmetic for value or fee calculations.

**FR-SEND-03** Display balance, amount, fee, total debit, recipient, network, and any known expiry or nonce implications before the user approves.

**FR-SEND-04** Obtain nonce and network data using documented APIs. Handle stale values, concurrent submissions, fee changes, and network errors without silently altering a signed transaction.

**FR-SEND-05** Sign locally only after an explicit approval. Send only the signed transaction and required authentication data to the approved node endpoint. Define node authentication, TLS, and session handling based on the actual live RPC contract.

**FR-SEND-06** Treat node admission as admission—not finality. Show rejection or uncertainty honestly. If a submission times out, allow status checks before a retry so users understand that the original may still have been accepted.

**FR-SEND-07** Never silently retry with a new transaction, nonce, recipient, or amount. Provide an explicit recovery path for ambiguous outcomes.

### 6.5 Transaction Passport — Phases 1–4

**FR-PASS-01** Provide a chronological, evidence-linked transaction view. Each displayed fact must identify its source and observed time when available.

**FR-PASS-02** For native BLEEP transfers, support the following distinct stages **only when evidence exists**:

| Stage | Required basis | Example label |
|---|---|---|
| Locally signed | Local wallet recorded successful signing | Signed on this device |
| Submitted | Wallet attempted a submission | Submitted to node |
| Accepted | Node returned an acceptance response | Accepted by node; not yet final |
| Included | Indexed block or node response identifies inclusion | Included in block #… |
| Receipt available | Node/explorer supplies a receipt | Receipt reports … |
| Unavailable or uncertain | No reliable evidence or a request failed | Not yet observed / status unavailable |

A watch-only account cannot infer local signing or submission and must not display those stages as completed.

**FR-PASS-03** Show receipt status, execution status, block, and confirmations only when supplied by the data source. A missing receipt must not be called success or failure.

**FR-PASS-04** Provide links to relevant BLEEPScan transaction and block pages. Links must not send secrets.

**FR-PASS-05** Present failed, rejected, expired, and ambiguous outcomes as distinct states where supported. Explain what evidence is missing and what the user can safely do next.

**FR-PASS-06** Cross-chain passports must distinguish source status, bridge-reported status, destination observation, and destination receipt. Do not call an operation complete based solely on a source-chain status. Pending proof must not be labeled verified. Show raw source and destination states and provenance where available.

**FR-PASS-07** State clearly whether a fact is reported by a node, indexed by BLEEPScan, independently checked by the wallet, or unavailable. “Independently verified” is permitted only when the specific verification was actually performed against an appropriately trusted reference.

**FR-PASS-08** Distinguish a state Merkle inclusion/exclusion proof from a zero-knowledge proof. Do not present a proof-related lifecycle label as proof validity or execution verification.

### 6.6 Interchain — Phase 4, conditional

**FR-IC-01** Enable cross-chain actions only for verified deployments, supported networks, and explicitly configured endpoints.

**FR-IC-02** Before approval, show source network, destination network, recipient, asset, amount, minimum destination amount when applicable, known fees, timing/expiry conditions, and bridge risks. If a required value is unknown, say so.

**FR-IC-03** Show the user the exact action requiring approval. BLEEPScan may supply observational data but shall not receive private keys or act as a transaction signer.

**FR-IC-04** Follow the source and destination independently where available; link to the correct network's transaction and show unavailable evidence without inventing stages.

**FR-IC-05** Define chain-specific address validation, retry/refund behavior, safe error recovery, finality assumptions, and incident response before enabling any bridge route. No refund or arrival guarantee may be displayed without protocol support.

**Dependency:** Resolve BLEEPScan's mapping of `ZKProofPending` to a verified stage before using that derived status in wallet passports.

### 6.7 PAT and other ecosystem features — Phase 4, conditional

- Read PAT list, token details, and account balances only when the live node exposes and reliably maintains them.
- Label current node state as a snapshot unless canonicality and historical behavior are established.
- Token metadata, issuer identity, holder counts, price, market capitalization, and transfer history must not be invented or inferred from insufficient data.
- PAT sending, approvals, freezing, staking, and governance require separate action-specific UX, authorization, testing, and security review.
- VM and AI pages must wait for persisted, supported public records and a documented meaning for each field.

### 6.8 Network health and data freshness

**FR-HEALTH-01** Show configured network and chain identifier, data source, last successful refresh, and whether the application is using a simulator, testnet, or live node when known.

**FR-HEALTH-02** Identify node unreachable, explorer unreachable, stale indexer, and unknown freshness separately where the underlying data supports the distinction.

**FR-HEALTH-03** Never infer that a node is unavailable solely because an account response came from cache. Preserve and display known provenance and timestamps rather than overstating certainty.

**FR-HEALTH-04** If sources disagree, show the disagreement and avoid selecting the more favorable value without a documented rule.

### 6.9 AI assistance — optional, later phase

- AI may explain documentation or a structured transaction summary, with a warning that it can be wrong.
- It must not have access to recovery phrases or private keys, silently change transaction parameters, sign, submit, or override a user's approval.
- A deterministic transaction review must remain available even if AI is disabled.
- Any external AI provider requires an explicit privacy review, opt-in, disclosure of sent data, and retention policy.

---

## 7. Key journeys and acceptance criteria

### Journey A: Watch a public address

1. User selects **Watch an address** and enters a public BLEEP address.
2. Wallet validates the format and clearly labels the account watch-only.
3. Wallet fetches account and indexed activity from configured sources.
4. User selects a transaction and sees available evidence and explorer links.
5. User removes the watched address without affecting the blockchain.

**Acceptance:** An invalid address produces an actionable error; no keys are requested; unavailable balance is not displayed as zero; missing receipt is not called successful.

### Journey B: Create and back up a wallet

1. User chooses the supported test network and creates a wallet locally.
2. App explains and presents recovery material in the approved secure flow.
3. User completes the backup check and protects local access.
4. Wallet shows the new public address and backup state.
5. User restores on a clean supported installation and confirms the same address.

**Acceptance:** Recovery material never leaves the local signing boundary; restore yields the expected address and can sign a test transaction accepted by the compatible node; failure paths are documented and tested.

### Journey C: Receive

1. User selects an account and verifies the network label.
2. User copies or shares its public address or QR code.
3. Wallet refreshes the account and shows a transaction only when observed.

**Acceptance:** QR and copied text match the displayed address; no payment is shown as received before relevant evidence is available.

### Journey D: Send

1. User enters recipient and amount.
2. Wallet validates network, balance, exact units, and applicable fee data.
3. User reviews a clear summary and explicitly approves.
4. Wallet signs locally and submits to the node.
5. Passport distinguishes submission, admission, inclusion, and receipt.

**Acceptance:** Review details match the signed payload; node rejection is visible; an ambiguous timeout does not become a false failure or success; no duplicate transaction is created without user action.

### Journey E: Cross-chain transaction — later phase

1. User selects an explicitly supported route.
2. Wallet displays source/destination details, risks, and minimum destination amount where applicable.
3. User explicitly approves the action.
4. Passport shows source evidence, bridge-reported status, and destination evidence as separate items.

**Acceptance:** Pending proof is not shown as verified; completion is not claimed from source progress alone; destination transaction links point to the correct network; missing evidence remains unknown.

---

## 8. Architecture and trust boundaries

### Proposed components

1. **Wallet client / presentation:** UI, account selection, settings, local history, and source-aware passport.
2. **Local signing boundary:** reviewed BLEEP-compatible key management and signing components. Platform and isolation approach to be decided.
3. **BLEEP node adapter:** network identity, nonce, account data, transaction admission, and supported read APIs.
4. **BLEEPScan adapter:** indexed activity, transaction details, receipts, interchain correlation, and explorer links.
5. **Optional destination-chain adapters:** cross-chain observation only for supported networks and deployments.

```
 User
   │
   ▼
 Wallet client ──────► local signing boundary
   │                     │
   │                     └── recovery material and keys remain local
   ├──── read / signed submission ───► configured BLEEP node
   ├──── read-only data ─────────────► BLEEPScan API
   └──── read-only evidence ─────────► supported destination source
```

### Boundaries

- Never transmit private keys, recovery phrases, unlocked key material, or passwords to BLEEPScan or a wallet service.
- Do not use BLEEPScan as the signer. Browser-facing requests must use appropriately configured HTTPS endpoints or a narrowly scoped proxy; avoid embedding localhost assumptions in a deployed client.
- Clearly distinguish the node's reported facts from BLEEPScan's indexed facts and any independent wallet checks.
- A companion backend, if introduced, must not become a hidden custody or signing service.
- Document version compatibility, rate limits, timeouts, authentication, pagination, failure envelopes, and data retention for each integration.

---

## 9. Existing code and integration assessment

The following observations were made from the repositories during discovery; they must be rechecked against the exact deployed commits and live-node configuration.

### BLEEP-v1

- `bleep-wallet-core` contains wallet-related code, mnemonic/key handling, signing, and encrypted wallet storage. Its documentation and implementation include differing descriptions, and some integrations in `wallet_core.rs` are placeholders. Audit and test the actual supported path before reuse.
- Transaction submission and nonce/account interfaces exist in the RPC/CLI. The exact authorization flow, accepted payloads, network configuration, and available error responses must be confirmed on the target deployment.
- PAT list, info, and balance endpoints exist in code; persistence, canonicality, synchronization, and deployment availability must be confirmed before productizing them.
- The explorer transaction response does not currently expose a full signature record or a VM execution proof. An internal structure is not sufficient evidence that data is publicly queryable or persisted.
- Account state proofs and zero-knowledge execution proofs are distinct. Their presence or verification must not be assumed from a transaction label.

### BLEEPScan

- Account, transaction, block, receipt, interchain, and network APIs provide a starting point for a watch-only client.
- BLEEPScan distinguishes live and simulated upstream modes; deployments must be configured and labeled correctly.
- A balance response can be cached or indexed, so the wallet must not equate a non-live refresh with an offline node.
- The correlator currently maps `ZKProofPending` and `ZKProofVerified` to the same coarse verified stage. Correct and test this before exposing the derived status as wallet proof evidence.
- The current tokens API is limited to native BLEEP; PAT data requires a separate integration.

---

## 10. Data model and evidence contract

The following are conceptual types, not a commitment to a specific implementation.

### Account

- `account_id`: local identifier.
- `address`: public BLEEP address.
- `account_type`: `self_custody` or `watch_only`.
- `network_id` and `chain_id`.
- `backup_state`: local user-confirmed state, where applicable; not proof that a backup is recoverable.
- `balance_base_units`: exact integer string or null.
- `balance_source`, `observed_at`, and `freshness`: when available.

### Transaction

- Transaction identifier and network.
- Sender, recipient, asset identifier, amount, fee, and nonce where available.
- Locally recorded signing/submission events, only for actions made by this wallet.
- Source and destination identifiers for supported interchain actions.
- Indexing, receipt, or failure information with explicit source.

### Evidence item

- `kind`: e.g., local-signature-event, node-acceptance, indexed-inclusion, node-receipt, bridge-status, destination-receipt.
- `status`: observed, not-observed, unavailable, or failed, with a defined meaning for each kind.
- `source`: local wallet, named node, BLEEPScan, or destination source.
- `observed_at`: timestamp if known.
- `reference`: block/transaction URL or identifier, where safe.
- `verification`: reported / independently checked / not checked, with scope.

Do not persist private keys, recovery phrases, passwords, or sensitive unencrypted signing material in activity records, logs, analytics, crash reports, or support tickets.

---

## 11. Security, privacy, and safety requirements

### Security baseline

- Conduct a wallet-specific threat model covering device compromise, malicious sites or extensions, supply-chain threats, phishing, clipboard replacement, malicious RPC responses, replay and network confusion, recovery errors, and release compromise.
- Use existing, reviewed BLEEP-compatible signing and key-management implementations. Establish exact version and compatibility tests before shipping.
- Isolate signing as appropriate to the chosen platform. Do not assume browser storage or a separate repository provides a secure boundary by itself.
- Require explicit transaction approval; display complete and consistent signing details.
- Encrypt private material at rest using reviewed platform and library facilities; define password, unlock, auto-lock, backup, and recovery behavior.
- Restrict dependencies and permissions; use reproducible or verifiable builds where practical; sign releases; monitor dependencies and define vulnerability response.
- Obtain independent review and remediate findings before production. Define a disclosure process and incident response plan.
- Avoid making broad claims that the entire wallet or every proof is “quantum secure.” Describe specific algorithms and verification scope only after the deployed implementation is validated.

### Privacy baseline

- No mandatory account registration for self-custody or watch-only use unless required by a specifically disclosed optional service.
- Default analytics off or limited to privacy-reviewed, non-sensitive operational metrics; obtain consent where required.
- Clearly disclose that querying a remote node or explorer can reveal addresses and IP metadata to that provider.
- Never collect recovery phrases, private keys, passwords, signed payloads beyond what a user intentionally submits, or wallet balances in analytics.
- Provide a local-data deletion control and document what external service logs may remain outside the wallet's control.

---

## 12. Non-functional requirements

| Area | Requirement |
|---|---|
| Accessibility | Target WCAG 2.2 AA; keyboard operation, screen-reader labels, sufficient contrast, clear focus, and non-color-only statuses. Validate through automated and manual testing. |
| Responsiveness | Support common mobile and desktop viewports, including long addresses and large balances without clipped or misleading values. |
| Precision | Store and calculate asset values in exact base units; define formatting per asset decimals. |
| Performance | Set measurable targets after target devices and live RPC are selected. Show loading and stale states rather than blocking indefinitely. |
| Resilience | Use bounded timeouts, clear retry controls, and honest offline/unknown states. Do not silently resubmit transactions. |
| Observability | Record privacy-preserving operational errors and source health; no secrets or recovery material in telemetry. |
| Compatibility | Maintain a tested matrix of wallet, BLEEP-v1 protocol, BLEEPScan API, network, and supported platform versions. |
| Internationalization | Use locale-aware presentation without changing exact transaction values; plan for translations and right-to-left layout. |
| Availability | No production SLA is assumed until hosting, node topology, and support ownership are established. |

---

## 13. Measurement

Metrics must be opt-in or otherwise privacy-reviewed and must never reveal sensitive recovery or signing information.

| Outcome | Candidate measure |
|---|---|
| Successful onboarding | Percentage of opted-in test participants who complete wallet creation and independently restore in a controlled test. |
| Comprehension | Usability-test percentage who correctly distinguish node acceptance from inclusion and destination completion. |
| Send reliability | Testnet send attempts reaching a known outcome, separated from ambiguous outcomes and upstream failures. |
| Recovery reliability | Restore interoperability success across supported versions and devices. |
| Passport usefulness | Percentage of observed transactions with at least one source-linked evidence item, and user comprehension of missing evidence. |
| Accessibility | Audit findings closed and completion rate for representative keyboard and screen-reader journeys. |

Set numeric targets only after baseline testing and agreement with the product and security owners. Never optimize a metric by treating an unknown status as success.

---

## 14. Testing and acceptance plan

### Functional and interoperability

- Unit tests for validation, exact amount parsing/formatting, status transitions, timestamps, and network selection.
- Contract tests against versioned BLEEP node and BLEEPScan fixtures, including error and pagination cases.
- End-to-end testnet tests for create → back up → restore → receive → sign → submit → inspect receipt.
- Cross-version recovery and signing interoperability with the BLEEP-v1 implementation on each supported platform.
- Test duplicate submissions, nonce races, malformed responses, node rejections, stale indexes, network timeouts, and chain mismatches.
- For cross-chain support, simulate source-only progress, pending proof, destination failure, delayed evidence, expiration, and conflicting sources.

### Security and privacy

- Threat-model review; independent assessment of the signing boundary, key lifecycle, recovery, dependency chain, and release process.
- Verify logs, errors, analytics, and crash reports do not contain secrets.
- Validate phishing-resistant transaction review, unexpected endpoint changes, clipboard handling, and malicious or unavailable upstream data.
- Perform independent accessibility, usability, and privacy testing before production.

### Explicit passport test cases

- `ZKProofPending` never displays as proof verified.
- A node admission response never displays as final inclusion.
- Missing receipt never displays as execution success.
- Destination completion requires the documented destination evidence, not source status alone.
- Reported proof status and independent verification are never conflated.
- Simulator or fixture data is never labeled live.

---

## 15. Dependencies and open questions

1. **Network launch:** What are the live and testnet chain IDs, RPC URLs, TLS requirements, availability expectations, and deployed versions?
2. **Signing platform:** Extension, native app, mobile app, or staged combination? What isolation and update mechanisms are available?
3. **Wallet compatibility:** Which BLEEP-v1 key derivation, recovery phrase format, transaction version, signing implementation, and storage format are canonical? Which are legacy or experimental?
4. **Authentication:** How does a user-facing wallet securely obtain and manage the node session required for submission? Are rate limits and CORS compatible with the selected client?
5. **Fee and nonce:** Which endpoints provide authoritative values and what happens under concurrency or stale data?
6. **Finality:** What are the protocol's actual inclusion and finality semantics, and which API fields demonstrate them?
7. **BLEEPScan:** Which data-source timestamps, cache state, indexer lag, and API guarantees are available? Who operates it and what are its retention rules?
8. **Interchain:** Which routes and deployments will be production-supported? What are destination evidence, timeout, recovery, and refund semantics?
9. **PAT:** Is registry state persisted and synchronized in the target deployment? Are canonical event history and holder data available?
10. **Proofs:** Which proof records are persisted and public? What does each proof actually establish, and what trusted reference is required to validate it?
11. **Compliance and support:** Which jurisdictions, service disclosures, support channels, and accessibility commitments apply?
12. **Security ownership:** Who owns independent audits, release signing, incident response, and emergency communications?

---

## 16. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Key loss, theft, or unrecoverable backup | Permanent loss of control | Local custody, tested recovery, user education, threat model, independent review, no custody claims. |
| Incorrect transaction or network | Irrecoverable transfer or user confusion | Explicit network labeling, exact review, format checks, signed-payload consistency tests. |
| Unavailable or stale sources | Misleading balances or status | Source/freshness labels, graceful unknown states, no fabricated data. |
| Incorrect proof or bridge status | False sense of completion | Distinct source/destination evidence, pending-versus-verified tests, fix correlator mapping. |
| BLEEP-v1 interfaces change before launch | Broken functionality | Versioned adapters, contract tests, compatibility matrix, feature flags. |
| Supply-chain or application compromise | Key exposure or fraudulent transactions | Reviewed dependencies, restricted permissions, signed releases, audits, incident plan. |
| User mistakes watch-only for ownership | User cannot access funds | Persistent watch-only label and disabled signing actions. |
| Simulator mistaken for live network | False expectations | Clear network and upstream indicators, separate configuration, no silent switching. |
| Unsupported bridge or token | Loss, deception, or misleading display | Explicit support lists, unverified labels, risk disclosure, individual release gates. |

---

## 17. Production go/no-go checklist

Production launch requires documented owner approval for all of the following:

- [ ] A live BLEEP network and supported node/API versions are identified and tested.
- [ ] Recovery and signing match the canonical BLEEP implementation across all supported platforms and versions.
- [ ] Key management, transaction review, authentication, local storage, and release pipeline have been independently reviewed; findings are resolved or explicitly accepted by the appropriate owners.
- [ ] End-to-end native-asset transfers and ambiguous network failure cases pass on the target network.
- [ ] Backup, restore, lock, deletion, and account migration have been tested with real user flows.
- [ ] Evidence labels, source timestamps, and pending/verified semantics have passed product and technical review.
- [ ] BLEEPScan's pending-proof status mapping is fixed before its derived interchain status is used in a wallet passport.
- [ ] Accessibility, privacy, dependency, and release controls meet agreed standards.
- [ ] Incident response, vulnerability disclosure, support ownership, and user-facing risk disclosures are published.
- [ ] Each PAT, cross-chain, staking, or governance feature is separately approved and gated; unsupported actions stay disabled.

---

## 18. Proposed next steps

1. Create the separate wallet repository and copy this PRD into it.
2. Assign product, BLEEP protocol, wallet security, design, and operations owners.
3. Decide the initial signing platform and document its trust boundary.
4. Produce clickable watch-only designs and test the Transaction Passport with users.
5. Confirm the deployed BLEEP-v1 and BLEEPScan contracts, including node authentication and recovery interoperability.
6. Fix and test the BLEEPScan pending-proof status issue.
7. Implement Phase 1 with source-backed data and no signing; plan Phase 2 only after the technical and security design is approved.

---

## Appendix: Repository references reviewed

- [BLEEP-v1 repository](https://github.com/darulfikr62-droid/BLEEP-v1), source reviewed at commit `429ebd483ce796d2033f1c8a19ca214df4b38b3a`.
- [BLEEP wallet core](https://github.com/darulfikr62-droid/BLEEP-v1/tree/429ebd483ce796d2033f1c8a19ca214df4b38b3a/crates/bleep-wallet-core).
- [BLEEP RPC implementation](https://github.com/darulfikr62-droid/BLEEP-v1/blob/429ebd483ce796d2033f1c8a19ca214df4b38b3a/crates/bleep-rpc/src/lib.rs).
- [BLEEPScan repository](https://github.com/darulfikr62-droid/Bleepscan).
- [BLEEPScan interchain correlator](https://github.com/darulfikr62-droid/Bleepscan/blob/main/apps/explorer/src/indexer/correlator.ts).

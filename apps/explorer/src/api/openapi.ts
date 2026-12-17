/** OpenAPI 3.1 description of the Explorer API (PRD §8.2 API documentation). */

export const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'BLEEPScan Explorer API',
    version: '1.0.0',
    description:
      'Structured read-only API over indexed BLEEP + Ethereum Sepolia data. ' +
      'All responses are JSON. Errors use { error: { code, message } }. ' +
      'Pagination uses keyset cursors (next_cursor). Rate limited per client IP.',
    license: { name: 'MIT' },
  },
  servers: [{ url: '/api', description: 'This deployment' }],
  paths: {
    '/network': {
      get: {
        summary: 'Network information',
        responses: { '200': { description: 'Network identity, upstream modes, indexer states' } },
      },
    },
    '/stats': {
      get: { summary: 'Network statistics', responses: { '200': { description: 'Aggregated stats + latest snapshot' } } },
    },
    '/faucet/status': {
      get: {
        summary: 'Faucet treasury status (pass-through from the BLEEP node)',
        responses: {
          '200': { description: '{ balance_bleep, balance_micro, drip_amount_bleep, cooldown_secs, total_drips }' },
        },
      },
    },
    '/faucet/{address}': {
      post: {
        summary: 'Request 10 test BLEEP (pass-through to the node faucet)',
        parameters: [{ name: 'address', in: 'path', required: true, schema: { type: 'string', pattern: '^BLEEP1[0-9a-fA-F]{40}$' } }],
        responses: {
          '200': { description: '{ address, amount_bleep, amount_micro, cooldown_secs, message }' },
          '400': { description: 'Malformed address' },
          '429': { description: 'Per-address or per-IP cooldown active (message includes wait time)' },
          '503': { description: 'Faucet balance depleted or upstream unreachable' },
        },
      },
    },
    '/blocks': {
      get: {
        summary: 'Latest blocks',
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100, default: 25 } },
          { name: 'cursor', in: 'query', description: 'Keyset cursor (height)', schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ blocks, latest_height, next_cursor }' } },
      },
    },
    '/blocks/{height}': {
      get: {
        summary: 'Block details + transactions + receipts',
        parameters: [{ name: 'height', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: '{ block, transactions, receipts }' }, '404': { description: 'Not indexed' } },
      },
    },
    '/transactions': {
      get: {
        summary: 'Transaction listing (optional address filter)',
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } },
          { name: 'address', in: 'query', schema: { type: 'string' } },
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ transactions, next_cursor }' } },
      },
    },
    '/transactions/{hash}': {
      get: {
        summary: 'Transaction details with receipt and block',
        parameters: [{ name: 'hash', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ transaction, receipt, block }' }, '404': { description: 'Not indexed' } },
      },
    },
    '/accounts/{address}': {
      get: {
        summary: 'Account information (live balance refresh)',
        parameters: [{ name: 'address', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ account, live_balance, upstream }' } },
      },
    },
    '/accounts/{address}/transactions': {
      get: {
        summary: 'Account history (incoming + outgoing)',
        parameters: [
          { name: 'address', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer' } },
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ transactions, next_cursor }' } },
      },
    },
    '/validators': {
      get: { summary: 'Validator set', responses: { '200': { description: '{ validators, count, total_stake }' } } },
    },
    '/tokens': {
      get: { summary: 'Genesis token information', responses: { '200': { description: '{ tokens }' } } },
    },
    '/interchain': {
      get: {
        summary: 'Interchain message listing',
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['submitted', 'pending', 'confirmed', 'verified', 'relayed', 'completed', 'failed', 'expired'] } },
          { name: 'limit', in: 'query', schema: { type: 'integer' } },
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ messages, next_cursor }' } },
      },
    },
    '/interchain/{id}': {
      get: {
        summary: 'Interchain message lifecycle detail',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ message, events }' }, '404': { description: 'Unknown id' } },
      },
    },
    '/contracts': {
      get: { summary: 'Supported contract information', responses: { '200': { description: '{ contracts, observed }' } } },
    },
    '/search': {
      get: {
        summary: 'Global search (hashes, heights, addresses, intent ids)',
        parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ type, found, target }' } },
      },
    },
    '/health': {
      get: { summary: 'Indexer + storage health', responses: { '200': { description: 'Operational status' } } },
    },
    '/stream': {
      get: {
        summary: 'Server-Sent Events live update feed',
        responses: { '200': { description: 'text/event-stream; events: hello, update' } },
      },
    },
  },
} as const;

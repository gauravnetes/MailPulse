import { redis } from '../lib/redis';
import { env } from '../config/env';
import { createLogger } from '../lib/logger';

const logger = createLogger('rate-limiter');

/**
 * Atomic Redis Lua gate — checks all three conditions in a single atomic operation:
 *  1. Sender hourly limit
 *  2. Campaign hourly limit
 *  3. Minimum delay between sends (per sender)
 *
 * Returns:
 *  { code: 0, retryAtMs: 0 }   — allowed; both counters incremented, last-send timestamp set
 *  { code: 1, retryAtMs: T }   — sender limit hit; retry at next window start
 *  { code: 2, retryAtMs: T }   — campaign limit hit; retry at next window start
 *  { code: 3, retryAtMs: T }   — min-delay not elapsed; retry at last+minDelay
 */
const LUA_GATE = `
local senderKey    = KEYS[1]
local campaignKey  = KEYS[2]
local lastKey      = KEYS[3]

local senderLimit  = tonumber(ARGV[1])
local campaignLimit = tonumber(ARGV[2])
local minDelayMs   = tonumber(ARGV[3])
local windowMs     = tonumber(ARGV[4])
local ttlMs        = tonumber(ARGV[5])  -- 2 * windowMs

-- Use Redis time for clock-skew safety
local t = redis.call('TIME')
local nowMs = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local window = math.floor(nowMs / windowMs)
local windowStart = window * windowMs
local nextWindow  = windowStart + windowMs

-- Check min delay
local last = redis.call('GET', lastKey)
if last then
  local lastMs = tonumber(last)
  if nowMs - lastMs < minDelayMs then
    return { 3, lastMs + minDelayMs }
  end
end

-- Check sender limit
local senderCount = tonumber(redis.call('GET', senderKey) or '0')
if senderCount >= senderLimit then
  return { 1, nextWindow }
end

-- Check campaign limit
local campaignCount = tonumber(redis.call('GET', campaignKey) or '0')
if campaignCount >= campaignLimit then
  return { 2, nextWindow }
end

-- All conditions pass — increment both counters and set last-send timestamp
redis.call('INCR', senderKey)
redis.call('PEXPIRE', senderKey, ttlMs)
redis.call('INCR', campaignKey)
redis.call('PEXPIRE', campaignKey, ttlMs)
redis.call('SET', lastKey, nowMs, 'PX', ttlMs)

return { 0, 0 }
`;

export interface GateResult {
  code: 0 | 1 | 2 | 3;
  retryAtMs: number;
}

export async function checkRateGate(params: {
  senderId: string;
  campaignId: string;
  senderLimit: number;
  campaignLimit: number;
}): Promise<GateResult> {
  const { senderId, campaignId, senderLimit, campaignLimit } = params;
  const windowMs = env.RATE_LIMIT_WINDOW_MS;
  const minDelayMs = env.MIN_DELAY_BETWEEN_EMAILS_MS;
  const ttlMs = windowMs * 2;

  // Compute window bucket from server time (will be overridden by Lua's Redis TIME)
  const now = Date.now();
  const window = Math.floor(now / windowMs);

  const senderKey = `rl:sender:${senderId}:${window}`;
  const campaignKey = `rl:campaign:${campaignId}:${window}`;
  const lastKey = `rl:last:${senderId}`;

  const result = (await redis.eval(
    LUA_GATE,
    3,
    senderKey,
    campaignKey,
    lastKey,
    String(senderLimit),
    String(campaignLimit),
    String(minDelayMs),
    String(windowMs),
    String(ttlMs),
  )) as [number, number];

  return { code: result[0] as GateResult['code'], retryAtMs: result[1] };
}

// Seeds deterministic historical trade data for the demo markets when the
// database has no market history yet. The kline endpoints, tickers, sparklines
// and charts are all derived from the `trades` table, so a fresh Render
// Postgres starts completely blank until users trade. This script gives every
// market a year of price history so charts render immediately.
//
// Safe to run on every container start: each market is skipped once its
// `seed-*` rows exist, and real user trades continue appending to the table.
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const MARKETS = [
  {
    market: "RIL_INR",
    startPrice: 1185.4,
    endPrice: 1428.65,
    sigma: 0.0014,
    minQty: 1,
    maxQty: 35,
    qtyDecimals: 0,
    seed: 0x51f15e,
  },
  {
    market: "TATA_INR",
    startPrice: 842.2,
    endPrice: 986.3,
    sigma: 0.0017,
    minQty: 1,
    maxQty: 60,
    qtyDecimals: 0,
    seed: 0x7a7a01,
  },
  {
    market: "SOL_INR",
    startPrice: 14250,
    endPrice: 17380,
    sigma: 0.0022,
    minQty: 0.15,
    maxQty: 3.5,
    qtyDecimals: 2,
    seed: 0x501a01,
  },
];

// Deterministic PRNG so redeploys/fresh environments get the same demo history.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

// Denser data in recent windows so every chart timeframe (1m, 1h, 1d, 1w)
// has enough candles to draw while keeping the row count modest (~11k/market).
function buildTimestamps(now) {
  const timestamps = [];

  const addRange = (from, to, step) => {
    let t = Math.ceil(from / step) * step;
    for (; t < to; t += step) timestamps.push(t);
  };

  addRange(now - 365 * DAY, now - 90 * DAY, 6 * HOUR); // 1w candles
  addRange(now - 90 * DAY, now - 21 * DAY, 30 * MINUTE); // 1d candles
  addRange(now - 21 * DAY, now - 3 * DAY, 10 * MINUTE); // 1h candles
  addRange(now - 3 * DAY, now - MINUTE, MINUTE); // 1m candles

  // Make sure the current minute/day has a print so tickers are populated.
  const latest = Math.floor((now - 10_000) / MINUTE) * MINUTE + 1000;
  if (latest < now && timestamps[timestamps.length - 1] !== latest) {
    timestamps.push(latest);
  }

  return timestamps;
}

function generateTrades(config, now) {
  const timestamps = buildTimestamps(now);
  if (timestamps.length === 0) return [];

  const rng = mulberry32(config.seed);
  const firstTs = timestamps[0];
  const lastTs = timestamps[timestamps.length - 1];
  const span = Math.max(1, lastTs - firstTs);
  const logRatio = Math.log(config.endPrice / config.startPrice);

  let noise = 0;
  const trades = [];

  for (let i = 0; i < timestamps.length; i++) {
    const timestamp = timestamps[i];
    const progress = Math.max(0, Math.min(1, (timestamp - firstTs) / span));
    const trend = config.startPrice * Math.exp(logRatio * progress);

    // Mean-reverting noise around the trend gives realistic intraday wiggles
    // while still ending near the target price.
    const shock = (rng() + rng() + rng() - 1.5) * 1.2;
    noise = noise * 0.996 + shock * config.sigma;
    const price = round(trend * Math.exp(noise), 2);

    const rawQty =
      config.minQty + rng() * (config.maxQty - config.minQty);
    const quantity = Math.max(
      round(rawQty, config.qtyDecimals),
      10 ** -config.qtyDecimals,
    );
    const quoteQuantity = round(price * quantity, 2);

    trades.push({
      id: `seed-${config.market}-${String(i).padStart(6, "0")}`,
      market: config.market,
      price,
      quantity,
      quoteQuantity,
      isBuyerMaker: rng() < 0.5,
      timestamp: new Date(timestamp),
    });
  }

  return trades;
}

async function insertTrades(client, trades) {
  const batchSize = 500;
  for (let offset = 0; offset < trades.length; offset += batchSize) {
    const batch = trades.slice(offset, offset + batchSize);
    const params = [];
    const values = batch
      .map((trade, index) => {
        const base = index * 7;
        params.push(
          trade.id,
          trade.market,
          trade.price,
          trade.quantity,
          trade.quoteQuantity,
          trade.isBuyerMaker,
          trade.timestamp,
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`;
      })
      .join(", ");

    await client.query(
      `INSERT INTO trades (id, market, price, quantity, "quoteQuantity", "isBuyerMaker", timestamp)
       VALUES ${values}
       ON CONFLICT (id, timestamp) DO NOTHING`,
      params,
    );
  }
}

const client = new pg.Client({ connectionString });
await client.connect();

try {
  const now = Date.now();

  for (const config of MARKETS) {
    const existing = await client.query(
      "SELECT 1 FROM trades WHERE market = $1 AND id LIKE 'seed-%' LIMIT 1",
      [config.market],
    );

    if (existing.rowCount > 0) {
      console.log(`[seed] ${config.market} already has market history; skipping`);
      continue;
    }

    const trades = generateTrades(config, now);
    await client.query("BEGIN");
    try {
      await insertTrades(client, trades);
      await client.query("COMMIT");
      console.log(
        `[seed] inserted ${trades.length} historical trades for ${config.market}`,
      );
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await client.end();
}

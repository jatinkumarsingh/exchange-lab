// Creates plain PostgreSQL views that stand in for the TimescaleDB continuous
// aggregates used by the self-hosted (TimescaleDB) deployment. Render's managed
// Postgres does not ship the TimescaleDB extension, but the API only needs the
// klines_{1m,1h,1d,1w} relations with the same columns.
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}

const client = new pg.Client({ connectionString });
await client.connect();

try {
  const intervals = {
    "1m": "minute",
    "1h": "hour",
    "1d": "day",
    "1w": "week",
  };

  for (const [suffix, unit] of Object.entries(intervals)) {
    await client.query(`
      CREATE OR REPLACE VIEW klines_${suffix} AS
      SELECT
        market,
        date_trunc('${unit}', timestamp) AS bucket,
        (array_agg(price ORDER BY timestamp ASC, id ASC))[1] AS open,
        max(price) AS high,
        min(price) AS low,
        (array_agg(price ORDER BY timestamp DESC, id DESC))[1] AS close,
        sum(quantity) AS volume
      FROM trades
      GROUP BY market, date_trunc('${unit}', timestamp)
    `);
  }

  console.log("[db] kline views ready");
} finally {
  await client.end();
}

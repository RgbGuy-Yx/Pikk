const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { loadEnv } = require('./services/env');
const { buildPgConfig } = require('./services/db');

loadEnv();

// Use direct/unpooled connection for schema migrations per Neon best practices
const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

if (!connectionString) {
  console.error('\n❌ ERROR: DATABASE_URL_UNPOOLED / DATABASE_URL is not set!');
  console.log('Run `neon deploy` in the project root to pull your Neon connection strings.\n');
  process.exit(1);
}

async function run() {
  const sqlPath = path.join(__dirname, 'schema.sql');
  if (!fs.existsSync(sqlPath)) {
    console.error(`❌ Error: schema.sql not found at ${sqlPath}`);
    process.exit(1);
  }

  const client = new Client(
    buildPgConfig(connectionString, {
      connectionTimeoutMillis: 15000,
    })
  );

  try {
    console.log('Connecting to Neon Postgres (direct connection)...');
    await client.connect();
    console.log('Executing schema.sql...');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    await client.query(sql);
    console.log('✅ Neon database schema applied successfully!');
    await client.end();
    process.exit(0);
  } catch (error) {
    console.error('❌ Database setup failed:', error.message);
    try {
      await client.end();
    } catch {
      // Ignore close errors
    }
    process.exit(1);
  }
}

run();

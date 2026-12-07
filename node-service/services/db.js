const dns = require('dns');
const net = require('net');
const { Pool, types } = require('pg');
const { loadEnv } = require('./env');

loadEnv();

// Parse PostgreSQL INT8 (20) and NUMERIC (1700) as JS numbers for JSON parity
types.setTypeParser(20, (val) => parseInt(val, 10));
types.setTypeParser(1700, (val) => parseFloat(val));

const fallbackResolver = new dns.Resolver();
fallbackResolver.setServers(['8.8.8.8', '1.1.1.1']);

function lookupWithFallback(hostname, options, callback) {
  let opts = options;
  let cb = callback;
  if (typeof opts === 'function') {
    cb = opts;
    opts = {};
  }

  dns.lookup(hostname, opts, (err, address, family) => {
    if (!err) return cb(null, address, family);

    // Fallback for local ISP/router DNS resolvers that refuse *.aws.neon.tech CNAME queries
    fallbackResolver.resolve4(hostname, (err4, addresses4) => {
      if (!err4 && addresses4 && addresses4.length > 0) {
        if (opts && opts.all) {
          return cb(null, addresses4.map((a) => ({ address: a, family: 4 })));
        }
        return cb(null, addresses4[0], 4);
      }

      fallbackResolver.resolve6(hostname, (err6, addresses6) => {
        if (!err6 && addresses6 && addresses6.length > 0) {
          if (opts && opts.all) {
            return cb(null, addresses6.map((a) => ({ address: a, family: 6 })));
          }
          return cb(null, addresses6[0], 6);
        }
        return cb(err);
      });
    });
  });
}

function createPgStream() {
  const socket = new net.Socket();
  const origConnect = socket.connect.bind(socket);
  socket.connect = (portOrOpts, host, cb) => {
    if (typeof portOrOpts === 'number' && typeof host === 'string') {
      return origConnect({ port: portOrOpts, host, lookup: lookupWithFallback }, cb);
    }
    return origConnect(portOrOpts, host, cb);
  };
  return socket;
}

function normalizeConnectionString(rawUrl) {
  if (!rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    const sslmode = parsed.searchParams.get('sslmode');
    if (sslmode === 'require' || sslmode === 'prefer' || sslmode === 'verify-ca') {
      parsed.searchParams.set('sslmode', 'verify-full');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function buildPgConfig(rawUrl, extra = {}) {
  const connectionString = normalizeConnectionString(rawUrl);
  const isLocal =
    connectionString.includes('localhost') || connectionString.includes('127.0.0.1');

  return {
    connectionString,
    ...(isLocal ? { ssl: false } : {}),
    stream: createPgStream,
    ...extra,
  };
}

let sharedPool = null;
let initialized = false;

function getPool() {
  if (initialized) {
    return sharedPool;
  }
  initialized = true;

  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl) {
    console.warn('[Neon DB] DATABASE_URL is not set. Running in offline mode.');
    sharedPool = null;
    return null;
  }

  sharedPool = new Pool(
    buildPgConfig(rawUrl, {
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
    })
  );

  sharedPool.on('error', (err) => {
    console.error('[Neon DB] Unexpected idle client error:', err.message);
  });

  return sharedPool;
}

async function query(text, params = []) {
  const pool = getPool();
  if (!pool) {
    throw new Error('Database unavailable');
  }
  return pool.query(text, params);
}

module.exports = {
  buildPgConfig,
  getPool,
  query,
};

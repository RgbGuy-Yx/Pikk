const path = require('path');
const dotenv = require('dotenv');

let loaded = false;

function loadEnv() {
  if (loaded) return;
  loaded = true;

  // Load service-local .env first, then repo-root .env.local / .env pulled by `neon deploy`
  dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
  dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env.local') });
  dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });
}

module.exports = {
  loadEnv,
};

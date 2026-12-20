import { env } from './config/env.js';
import { pool } from './config/db.js';
import { terminateOcrWorker } from './lib/aadhaarGate.js';
import { createApp } from './app.js';

const app = createApp();

const server = app.listen(env.port, () => {
  console.log(`[crewpay-api] Listening on http://localhost:${env.port} (env=${env.nodeEnv}, otp=${env.otpProvider})`);
});

function shutdown(signal) {
  console.log(`[crewpay-api] Received ${signal}, shutting down...`);
  server.close(async () => {
    await terminateOcrWorker();
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

const path = require('path');
const { createRequestHandler } = require('../src/app');

const rootDir = path.resolve(__dirname, '..');
const dbPath = process.env.DB_PATH || '/tmp/signflow.db';
const publicDir = path.join(rootDir, 'public');

let requestHandler;

module.exports = async function handler(req, res) {
  if (!requestHandler) {
    requestHandler = createRequestHandler({ dbPath, publicDir });
  }
  return requestHandler(req, res);
};

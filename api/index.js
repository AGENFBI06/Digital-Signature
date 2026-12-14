const path = require('path');
const { createAppServer } = require('../server');

const rootDir = path.resolve(__dirname, '..');
const dbPath = process.env.DB_PATH || '/tmp/signflow.db';
const publicDir = path.join(rootDir, 'public');

let appServer;

module.exports = function handler(req, res) {
  if (!appServer) {
    appServer = createAppServer({ dbPath, publicDir });
  }

  appServer.emit('request', req, res);
};

const { DB_PATH, PORT, HOST, PUBLIC_BASE_URL, getLanIpv4Address } = require('./src/config');
const { createAppServer, createRequestHandler } = require('./src/app');

let defaultHandler;

/**
 * Default export is a valid (req, res) handler function so Vercel Zero-Config
 * or any serverless adapter can invoke server.js directly without errors.
 */
function vercelCompatibleHandler(req, res) {
  if (!defaultHandler) {
    defaultHandler = createRequestHandler();
  }
  return defaultHandler(req, res);
}

vercelCompatibleHandler.createAppServer = createAppServer;
vercelCompatibleHandler.createRequestHandler = createRequestHandler;

if (require.main === module) {
  const server = createAppServer();
  server.listen(PORT, HOST, () => {
    const lanIp = getLanIpv4Address();
    console.log('=====================================================');
    console.log(' SignFlow — Digital Signature Server Running');
    console.log('=====================================================');
    console.log(` Local URL   : http://localhost:${PORT}`);
    console.log(` LAN/Wi-Fi   : http://${lanIp}:${PORT} (scan QR di Wi-Fi sama)`);
    console.log(` DB Mode     : ${server._db.mode} (${DB_PATH})`);
    if (PUBLIC_BASE_URL) {
      console.log(` Public URL  : ${PUBLIC_BASE_URL}`);
    }
    console.log('=====================================================');
  });
}

module.exports = vercelCompatibleHandler;

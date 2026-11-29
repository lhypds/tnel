// PM2 configuration, used by ./start.sh:
//
//     pm2 start ecosystem.config.cjs --only tnel          the server
//     pm2 start ecosystem.config.cjs --only tnel-agent    the agent
//
// A machine runs one or the other: the server where the public can reach it,
// the agent next to the web servers being published. PM2_NAME and PORT come
// from .env; everything else — the token, what to publish — each one reads
// from config.json at startup, which keeps the token out of the PM2 process
// list.
const config = require('./utils/config.js');

const PM2_NAME = config.get('pm2_name', 'tnel');
const PORT = String(config.get('port', '4100'));

module.exports = {
  apps: [
    {
      name: PM2_NAME,
      script: 'serve.js',
      cwd: __dirname,
      time: true,
      env: { PORT: PORT, NODE_ENV: 'production' },
    },
    {
      name: `${PM2_NAME}-agent`,
      script: 'agent.js',
      cwd: __dirname,
      time: true,
      // A refused token exits 1; restarting straight away would only hammer
      // the server with the same wrong token.
      restart_delay: 5000,
      env: { NODE_ENV: 'production' },
    },
  ],
};

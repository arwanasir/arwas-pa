// pm2 process file. Start with:  npx pm2 start deploy/ecosystem.config.cjs
// Run it from the project folder (the one that contains package.json and .env).
module.exports = {
  apps: [
    {
      name: "arwas-pa",
      script: "dist/index.js",
      cwd: __dirname + "/..",
      // Only ONE copy may ever run per bot token (Telegram refuses two pollers).
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      restart_delay: 5000,
      max_restarts: 50,
      min_uptime: "20s",
      time: true, // timestamps in pm2 logs
      max_memory_restart: "400M",
    },
  ],
};

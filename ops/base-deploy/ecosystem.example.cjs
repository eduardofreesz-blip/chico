module.exports = {
  apps: [
    {
      name: 'base-app',
      script: './dist/server.js',
      cwd: '/var/www/base-app',
      instances: 1,
      autorestart: true,
      watch: false,
      env: {
        NODE_ENV: 'production',
        PORT: 3101,
      },
    },
  ],
};


const path = require('path');
const { randomBytes } = require('node:crypto');
const { GenericContainer, Network, Wait } = require('testcontainers');
const { startPostgres } = require('./postgres');

async function startApp({ replicas = 1, sharedRateLimit = false } = {}) {
  const image = process.env.INTEGRATION_APP_IMAGE ?? `localhost/timesheet-integration:${randomBytes(8).toString('hex')}`;
  if (!process.env.INTEGRATION_APP_IMAGE) await GenericContainer
      .fromDockerfile(path.resolve(__dirname, '../../..'), 'docker/Dockerfile')
      .build(image);

  const network = await new Network().start();
  const containers = [];
  let postgres, redis;
  async function stopPostgres() {
    if (!postgres) return;
    await postgres.container.stop();
    postgres = undefined;
  }
  async function stop() {
    try {
      await Promise.all(containers.map((container) => container.stop()));
    } finally {
      try {
        await Promise.all([stopPostgres(), redis?.stop()]);
      } finally {
        await network.stop();
      }
    }
  }
  try {
    postgres = await startPostgres(network);
    if (sharedRateLimit) {
      redis = await new GenericContainer('redis:7-alpine')
        .withNetwork(network)
        .withNetworkAliases('redis')
        .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
        .start();
    }
    const jwtSecret = randomBytes(32).toString('hex');
    for (let i = 0; i < replicas; i++) {
      const app = new GenericContainer(image);
      const container = await app.withNetwork(network)
        .withEnvironment({
          NODE_ENV: 'test',
          AUTH_MODE: 'dev',
          SERVE_STATIC: 'true',
          DATABASE_URL: postgres.internalUrl,
          JWT_SECRET: jwtSecret,
          ...(redis && { REDIS_URL: 'redis://redis:6379' })
        })
        .withExposedPorts(3001)
        .withWaitStrategy(Wait.forHttp('/readyz', 3001))
        .start();
      containers.push(container);
    }
    const urls = containers.map((container) => `http://${container.getHost()}:${container.getMappedPort(3001)}`);
    return { url: urls[0], urls, stop, stopPostgres };
  } catch (error) {
    await stop();
    throw error;
  }
}

module.exports = { startApp };

const path = require('path');
const { randomBytes } = require('node:crypto');
const { GenericContainer, Network, Wait } = require('testcontainers');
const { startPostgres } = require('./postgres');

async function startApp() {
  const app = process.env.INTEGRATION_APP_IMAGE
    ? new GenericContainer(process.env.INTEGRATION_APP_IMAGE)
    : await GenericContainer
      .fromDockerfile(path.resolve(__dirname, '../../..'), 'docker/Dockerfile')
      .build();

  const network = await new Network().start();
  let postgres, container;
  async function stopPostgres() {
    if (!postgres) return;
    await postgres.container.stop();
    postgres = undefined;
  }
  async function stop() {
    try {
      await container?.stop();
    } finally {
      try {
        await stopPostgres();
      } finally {
        await network.stop();
      }
    }
  }
  try {
    postgres = await startPostgres(network);
    container = await app
      .withNetwork(network)
      .withEnvironment({
        DATABASE_URL: postgres.internalUrl,
        JWT_SECRET: randomBytes(32).toString('hex')
      })
      .withExposedPorts(3001)
      .withWaitStrategy(Wait.forHttp('/readyz', 3001))
      .start();
    return { url: `http://${container.getHost()}:${container.getMappedPort(3001)}`, stop, stopPostgres };
  } catch (error) {
    await stop();
    throw error;
  }
}

module.exports = { startApp };

const path = require('path');
const { randomBytes } = require('node:crypto');
const { GenericContainer, Wait } = require('testcontainers');

async function startApp() {
  const databasePath = '/app/data/integration/timesheet.db';
  const app = process.env.INTEGRATION_APP_IMAGE
    ? new GenericContainer(process.env.INTEGRATION_APP_IMAGE)
    : await GenericContainer
      .fromDockerfile(path.resolve(__dirname, '../../..'), 'docker/Dockerfile')
      .build();

  // SQLite is embedded in the application container. PostgreSQL can be provisioned
  // here as a second container without changing the HTTP route tests.
  const container = await app
    .withEnvironment({
      DATABASE_PATH: databasePath,
      JWT_SECRET: randomBytes(32).toString('hex')
    })
    .withExposedPorts(3001)
    .withWaitStrategy(Wait.forHttp('/health', 3001))
    .start();

  const database = await container.exec(['test', '-s', databasePath]);
  if (database.exitCode !== 0) {
    await container.stop();
    throw new Error('The app did not initialize the configured SQLite file');
  }

  return {
    url: `http://${container.getHost()}:${container.getMappedPort(3001)}`,
    stop: () => container.stop()
  };
}

module.exports = { startApp };

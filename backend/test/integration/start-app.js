const path = require('path');
const { GenericContainer, Wait } = require('testcontainers');

async function startApp() {
  const app = process.env.INTEGRATION_APP_IMAGE
    ? new GenericContainer(process.env.INTEGRATION_APP_IMAGE)
    : await GenericContainer
      .fromDockerfile(path.resolve(__dirname, '../../..'), 'docker/Dockerfile')
      .build();

  // SQLite is embedded in the application container. PostgreSQL can be provisioned
  // here as a second container without changing the HTTP route tests.
  const container = await app
    .withEnvironment({ DATABASE_PATH: '/app/data/timesheet.db' })
    .withExposedPorts(3001)
    .withWaitStrategy(Wait.forHttp('/health', 3001))
    .start();

  return {
    url: `http://${container.getHost()}:${container.getMappedPort(3001)}`,
    stop: () => container.stop()
  };
}

module.exports = { startApp };

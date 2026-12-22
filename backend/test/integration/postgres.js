const { randomBytes } = require('node:crypto');
const { GenericContainer, Wait } = require('testcontainers');

async function startPostgres(network) {
  const password = randomBytes(24).toString('hex');
  const db = new GenericContainer('postgres:17')
    .withEnvironment({
      POSTGRES_USER: 'timesheet',
      POSTGRES_PASSWORD: password,
      POSTGRES_DB: 'timesheet'
    })
    .withHealthCheck({
      test: ['CMD', 'pg_isready', '-h', '127.0.0.1', '-U', 'timesheet', '-d', 'timesheet'],
      interval: 1000,
      timeout: 2000,
      retries: 20
    })
    .withWaitStrategy(Wait.forHealthCheck())
    .withExposedPorts(5432);
  if (network) db.withNetwork(network).withNetworkAliases('postgres');
  const container = await db.start();
  return {
    container,
    internalUrl: `postgres://timesheet:${password}@postgres:5432/timesheet`,
    url: `postgres://timesheet:${password}@${container.getHost()}:${container.getMappedPort(5432)}/timesheet`
  };
}

module.exports = { startPostgres };

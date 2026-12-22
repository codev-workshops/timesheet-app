const { app, startServer } = require('../server');
const { initializeDatabase, closeDatabase } = require('../database/init');

jest.mock('../database/init');

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test.each(['SIGTERM', 'SIGINT'])('%s drains the HTTP server before closing the database', async (signal) => {
  const server = { close: jest.fn() };
  const listen = jest.spyOn(app, 'listen').mockReturnValue(server);
  const signals = new Map();
  jest.spyOn(process, 'on').mockImplementation((name, callback) => {
    signals.set(name, callback);
    return process;
  });

  let finishInitialization;
  initializeDatabase.mockImplementationOnce(() => new Promise((resolve) => {
    finishInitialization = resolve;
  }));
  const starting = startServer();
  expect(listen).not.toHaveBeenCalled();
  finishInitialization();
  expect(await starting).toBe(server);

  signals.get(signal)();
  expect(server.close).toHaveBeenCalledTimes(1);
  expect(closeDatabase).not.toHaveBeenCalled();
  signals.get(signal === 'SIGTERM' ? 'SIGINT' : 'SIGTERM')();
  expect(server.close).toHaveBeenCalledTimes(1);

  await server.close.mock.calls[0][0]();
  expect(closeDatabase).toHaveBeenCalledTimes(1);
});

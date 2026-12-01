const { join } = require('node:path');

async function main() {
  const root = join(__dirname, '../frontend');
  const { createServer } = await import('../frontend/node_modules/vite/dist/node/index.js');
  const server = await createServer({
    root,
    server: {
      host: 'localhost',
      port: Number(process.argv[2]),
      strictPort: true,
      proxy: { '/api': { target: process.argv[3], changeOrigin: true } },
    },
  });
  await server.listen();
}

main().catch(() => {
  console.error('Could not start the synthetic QE frontend');
  process.exitCode = 1;
});

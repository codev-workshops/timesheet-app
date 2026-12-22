const { OAuth2Server, Events } = require('oauth2-mock-server');

async function main() {
  const server = new OAuth2Server();
  await server.issuer.keys.generate('RS256');
  server.service.on(Events.BeforeTokenSigning, (token) => {
    token.payload.email = 'oidc-workshop@example.com';
    token.payload.email_verified = true;
  });
  await server.start(3010, 'localhost');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

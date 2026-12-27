import { readConfig } from './config';
import { openDatabase } from './database';
import { startServer } from './start';

async function main(): Promise<void> {
  const config = readConfig(process.env);
  const database = await openDatabase(config.DATABASE_URL, config.MIGRATIONS_DIR);
  const server = await startServer({ database, config });
  console.log(`TripLedger server on http://localhost:${server.port}${server.servesWebApp ? '' : ' (API only)'}`);

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(1), 10_000); // a stuck connection must not block a deploy
    server.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

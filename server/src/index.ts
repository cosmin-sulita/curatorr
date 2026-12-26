import { buildApp } from './app.ts';
import { config } from './config.ts';

const { app } = await buildApp({ schedule: true });

await app.listen({ port: config.port, host: config.host });
app.log.info(
  `Curatorr ${config.version} listening on http://${config.host}:${config.port}` +
    `${config.demo ? ' (demo mode)' : ''}, config in ${config.configDir}`,
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info(`${signal} received, shutting down`);
    app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}

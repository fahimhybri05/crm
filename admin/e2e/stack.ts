import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** A LAN address here tests plain HTTP, where browsers switch some features off. */
export const HOST = process.env.E2E_HOST ?? '127.0.0.1';
export const OWNER = { email: 'owner@example.com', name: 'Olive Owner' };

const root = fileURLToPath(new URL('../../', import.meta.url));

async function waitFor(url: string): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const isUp = await fetch(url).then(
      (response) => response.ok,
      () => false,
    );
    if (isUp) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${url} did not start`);
}

/** Runs the built API, worker and admin against a temporary database, as in production. */
export default async function startStack(): Promise<() => Promise<void>> {
  // Loaded here because this package starts databases and is not part of the admin's own code.
  const { startServer } = (await import(`${root}packages/db/test/servers.ts`)) as {
    startServer: (provider: string) => Promise<{ url: string; stop: () => Promise<void> }>;
  };
  const server = await startServer(process.env.E2E_DATABASE ?? 'postgresql');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    LOG_LEVEL: 'warn',
    DATABASE_URL: server.url,
    PORT: '4100',
    API_URL: 'http://127.0.0.1:4100',
    ADMIN_ORIGIN: `http://${HOST}:3100`,
    TRUST_PROXY: 'true',
    APP_SECRET: 'e2e-secret-e2e-secret-e2e-secret-e2e',
    SECURE_COOKIES: 'false',
  };
  const run = (folder: string, ...command: string[]) =>
    execFileSync('pnpm', ['exec', ...command], { cwd: root + folder, env, encoding: 'utf8' });
  run('packages/db', 'prisma', 'migrate', 'deploy');
  run('packages/db', 'node', 'dist/seed-cli.js');
  const output = run('api', 'node', 'dist/create-admin.js', OWNER.email, OWNER.name);
  process.env.E2E_TEMPORARY_PASSWORD = /password: (\S+)/.exec(output)?.[1] ?? '';

  const start = (folder: string, ...args: string[]): ChildProcess =>
    spawn(process.execPath, args, { cwd: root + folder, env, stdio: 'inherit' });
  const processes = [
    start('api', 'dist/main.js'),
    start('api', 'dist/worker.js'),
    start('admin', 'node_modules/next/dist/bin/next', 'start', '-H', HOST, '-p', '3100'),
  ];
  const stop = async () => {
    await Promise.all(
      processes.map((child) => {
        if (child.exitCode !== null) return undefined;
        const stopped = new Promise((resolve) => child.once('exit', resolve));
        child.kill('SIGTERM');
        return stopped;
      }),
    );
    await server.stop();
  };
  try {
    await waitFor('http://127.0.0.1:4100/api/v1/health/ready');
    await waitFor(`http://${HOST}:3100/sign-in`);
  } catch (error) {
    await stop();
    throw error;
  }
  return stop;
}

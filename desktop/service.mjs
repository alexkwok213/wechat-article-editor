import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir, opendir, realpath } from 'node:fs/promises';
import { createServer } from '../server.mjs';
import { defaultRoot } from '../lib/runtime.mjs';

const token = randomBytes(32).toString('hex');
const app = createServer(undefined, async () => { throw Error('请使用应用的「公众号」菜单绑定账号。'); });
const server = http.createServer((req, res) => {
  const authorized = (req.headers.cookie || '').split(';').some(value => value.trim() === 'wxdesktop=' + token);
  if (!authorized) {
    res.writeHead(403, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  app.emit('request', req, res);
});

const stop = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
};
process.stdin.once('end', stop).once('error', stop).resume();
process.once('SIGTERM', stop);

// This channel is an inherited anonymous pipe, not an application log.
try {
  const root = process.env.WECHAT_EDITOR_ROOT || defaultRoot;
  await mkdir(root, { recursive: true, mode: 0o700 });
  await (await opendir(root)).close();
  const workspaceRoot = await realpath(root);
  server.listen(0, '127.0.0.1', () => {
    process.stdout.write(JSON.stringify({ port: server.address().port, token, workspaceRoot }) + '\n');
  });
} catch {
  process.stdout.write(JSON.stringify({ error: 'workspace' }) + '\n');
}

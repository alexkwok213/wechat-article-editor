import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {Duplex} from 'node:stream';
import {connect} from 'node:tls';
import {isIPv4} from 'node:net';
import {Agent} from 'undici';

const api = 'api.weixin.qq.com';
const failure = () => Object.assign(Error('无法通过固定出口连接微信。请检查服务器 SSH 连接和本机密钥。'), {code:'WX_EGRESS'});

// SSH transports ciphertext only. TLS verification and API credentials stay on the Mac.
export function wechatDispatcher(target) {
  const match = /^([a-z_][a-z0-9_-]{0,31})@([0-9.]+)$/.exec(target);
  if (!match || !isIPv4(match[2])) throw failure();
  return new Agent({
    connections: 1, keepAliveTimeout: 1500, keepAliveMaxTimeout: 3000,
    connect(options, done) {
      if (options.hostname !== api || options.protocol !== 'https:' || Number(options.port || 443) !== 443)
        return done(failure());
      const ssh = spawn('/usr/bin/ssh', [
        '-F', '/dev/null', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
        '-o', 'ForwardAgent=no', '-o', 'ConnectTimeout=7', '-o', 'ExitOnForwardFailure=yes',
        '-W', api + ':443', target
      ], {stdio:['pipe','pipe','ignore']});
      const stream = Duplex.from({readable:ssh.stdout,writable:ssh.stdin});
      const socket = connect({socket:stream,servername:api,rejectUnauthorized:true,ALPNProtocols:['http/1.1']});
      const timer = setTimeout(() => socket.destroy(failure()), 11000);
      let pending = true;
      const finish = err => {
        if (!pending) return;
        pending = false;
        clearTimeout(timer);
        done(err, err ? null : socket);
      };
      ssh.once('error', () => socket.destroy(failure()));
      ssh.once('exit', () => { if (pending) socket.destroy(failure()); });
      socket.once('error', () => finish(failure()));
      socket.once('secureConnect', () => finish(null));
      socket.once('close', () => {
        finish(failure());
        stream.destroy();
        if (ssh.exitCode === null) ssh.kill();
      });
    }
  });
}

export function routedFetch(file, send = fetch) {
  let dispatcher, current;
  return async (input, init) => {
    if (new URL(input).origin !== 'https://' + api) return send(input, init);
    let config;
    try { config = JSON.parse(await readFile(file, 'utf8')); }
    catch (err) {
      if (err.code === 'ENOENT' && !current) return send(input, init);
      throw failure();
    }
    if (config?.mode === 'direct' && !config.ssh) {
      dispatcher?.close().catch(() => {});
      dispatcher = undefined;
      current = 'direct';
      return send(input, init);
    }
    if (!config?.ssh || (config.mode && config.mode !== 'ssh')) throw failure();
    if (current !== config.ssh) {
      const next = wechatDispatcher(config.ssh);
      dispatcher?.close().catch(() => {});
      dispatcher = next;
      current = config.ssh;
    }
    try { return await send(input, {...init, dispatcher}); }
    catch { throw failure(); }
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {routedFetch, wechatDispatcher} from '../lib/wechat-egress.mjs';

test('fixed exit routes only WeChat API calls and fails closed on errors', async t => {
  const dir = await mkdtemp(join(tmpdir(),'wx-exit-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const file = join(dir,'wechat-egress.json');
  const calls = [];
  const send = routedFetch(file, async (url, init) => {
    calls.push(init);
    if (init?.dispatcher) throw Error('disconnected');
  });
  const api = 'https://api.weixin.qq.com/cgi-bin/stable_token';
  await send(api, {});
  assert.equal(calls[0].dispatcher,undefined);
  await writeFile(file,JSON.stringify({ssh:'user@192.0.2.1'}));
  await send('https://mmbiz.qpic.cn/avatar', {});
  assert.equal(calls[1].dispatcher,undefined);
  await assert.rejects(send(api, {}), {code:'WX_EGRESS'});
  assert.ok(calls[2].dispatcher);
  await writeFile(file,'{');
  await assert.rejects(send(api, {}), {code:'WX_EGRESS'});
  await rm(file);
  await assert.rejects(send(api, {}), {code:'WX_EGRESS'});
  assert.equal(calls.length,3);
  await calls[2].dispatcher.destroy();
});

test('SSH destination must be an account and IPv4 address, never command options', () => {
  for (const target of ['-p 80','user@foo','root@192.0.2.1 -L','user@256.0.0.1'])
    assert.throws(() => wechatDispatcher(target), {code:'WX_EGRESS'});
});

test('connection mode changes take effect without restarting the service', async t => {
  const dir = await mkdtemp(join(tmpdir(),'wx-switch-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const file = join(dir,'wechat-egress.json');
  const target = 'user@192.0.2.5';
  const send = routedFetch(file, async (_,init) => Boolean(init.dispatcher));
  const url = 'https://api.weixin.qq.com/cgi-bin/stable_token';
  for (const config of [{ssh:target},{mode:'direct',savedSSH:target},{mode:'ssh',ssh:target},{mode:'direct'}]) {
    await writeFile(file,JSON.stringify(config));
    assert.equal(await send(url,{}),Boolean(config.ssh));
  }
  await writeFile(file,JSON.stringify({mode:'direct',ssh:target}));
  await assert.rejects(send(url,{}), {code:'WX_EGRESS'});
});

import {checkConnection} from '../lib/connection-check.mjs';
test('IP lookup is separate from credentials and validation never returns tokens', async () => {
  const id = 'fake', secret = 'fake-secret';
  assert.deepEqual(await checkConnection({lookup:true,id,secret}, async (url,opts) => {
    assert.equal(url,'https://api64.ipify.org');
    assert.equal(opts.body,undefined);
    return new Response('192.0.2.10');
  }),{ip:'192.0.2.10'});
  for (const ssh of [undefined,'user@192.0.2.5']) {
    const probe = data => checkConnection({ssh,id,secret}, async (url,opts) => {
      assert.equal(url,'https://api.weixin.qq.com/cgi-bin/stable_token');
      assert.equal(Boolean(opts.dispatcher),Boolean(ssh));
      assert.equal(JSON.parse(opts.body).secret,secret);
      return Response.json(data);
    });
    assert.deepEqual(await probe({access_token:'never-show'}), {ok:true});
    assert.deepEqual(await probe({errcode:40164,errmsg:'invalid ip 203.0.113.14, rid: 42'}),{code:40164,ip:'203.0.113.14'});
    assert.equal((await probe({errcode:40164,errmsg:'invalid ip 999.0.0.1'})).ip,undefined);
  }
});

test('public IP lookup retries IPv4 and never accepts markup as an address', async () => {
  const seen = [];
  const result = await checkConnection({lookup:true}, async (url,options) => {
    seen.push(url);
    assert.equal(options.body,undefined);
    return new Response(seen.length === 1 ? '<html>not an IP</html>' : '192.0.2.14');
  });
  assert.deepEqual(seen,['https://api64.ipify.org','https://api.ipify.org']);
  assert.equal(result.ip,'192.0.2.14');
});

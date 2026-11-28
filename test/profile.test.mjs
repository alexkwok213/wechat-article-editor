import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {createRuntime} from '../lib/runtime.mjs';

test('loads the bound Weixin identity, scopes cache by AppID and keeps account state usable offline', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wx-identity-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const env = {WECHAT_APP_ID:'wx0000000000000001', WECHAT_APP_SECRET:'fixture'};
  const configFile = join(dir,'account.json'), requests=[];
  const image = await sharp({create:{width:24,height:24,channels:3,background:'green'}}).png().toBuffer();
  let reachable = true, responseId = env.WECHAT_APP_ID, cdn = 'http://mmbiz.qpic.cn/example';
  const runtime = createRuntime({root:dir,env,configFile,fetchImpl:async (url, init) => {
    requests.push(url.pathname);
    if (!reachable) throw Error('offline');
    if (url.pathname.endsWith('/stable_token')) return Response.json({access_token:'mock-token',expires_in:7200});
    if (url.pathname.endsWith('/getaccountbasicinfo')) {
      assert.equal(init.method,'GET');
      assert.equal(url.searchParams.get('access_token'),'mock-token');
      return Response.json({errcode:0,appid:responseId,nickname:'测试公众号',principal_name:'private-field',head_image_info:{head_image_url:cdn}});
    }
    assert.equal(String(url),'https://mmbiz.qpic.cn/example');
    assert.equal(init.credentials,'omit');
    return new Response(image);
  }});
  const [one,two]=await Promise.all([runtime.account({avatar:true}),runtime.account()]);
  assert.equal(requests.length,3);
  assert.equal(one.profile.name,'测试公众号');
  assert.match(one.profile.avatarDataUrl,/^data:image\/png;base64,/);
  assert.equal(two.profile.hasAvatar,true);
  assert.equal(two.profile.avatarDataUrl,undefined);
  const cache=await readFile(join(dir,'profiles',env.WECHAT_APP_ID+'.json'),'utf8');
  assert.doesNotMatch(cache,/private-field|mock-token|fixture/);
  reachable=false;
  assert.equal((await runtime.account()).profile.name,'测试公众号');
  assert.equal(requests.length,3);
  await assert.rejects(runtime.account({refresh:true}));
  assert.equal((await runtime.account()).profile.hasAvatar,true);
  env.WECHAT_APP_ID='wx0000000000000002';
  reachable=true;
  await assert.rejects(runtime.account({refresh:true}),/当前公众号/);
  assert.equal((await runtime.account()).profile,null);
  responseId=env.WECHAT_APP_ID;
  cdn='https://example.invalid/ignored';
  await assert.rejects(runtime.account({refresh:true}),/头像暂未刷新/);
  assert.deepEqual([(await runtime.account()).profile.name,(await runtime.account()).profile.hasAvatar],['测试公众号',false]);
  assert.ok(!requests.includes('/ignored'));
});

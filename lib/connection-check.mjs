// Private helper for the desktop settings sheet. The AppSecret only travels over
// stdin and TLS. Never return a token, request body or raw network error.
import {isIP} from 'node:net';
import {wechatDispatcher} from './wechat-egress.mjs';
import {pathToFileURL} from 'node:url';

export async function checkConnection(input, send = fetch) {
  const signal = AbortSignal.timeout(18000);
  const options = {signal, redirect:'error', credentials:'omit'};
  if (input.lookup) {
    for (const url of ['https://api64.ipify.org', 'https://api.ipify.org']) {
      try {
        const result = await send(url, {...options, signal:AbortSignal.timeout(6500)});
        const ip = (await result.text()).trim();
        if (result.ok && isIP(ip)) return {ip};
      } catch { /* Retry the IPv4 endpoint if the dual-stack endpoint is unavailable. */ }
    }
    throw Error('lookup');
  }
  const dispatcher = input.ssh ? wechatDispatcher(input.ssh) : undefined;
  try {
    const response = await send('https://api.weixin.qq.com/cgi-bin/stable_token', {
      ...options, dispatcher, method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({grant_type:'client_credential', appid:input.id, secret:input.secret, force_refresh:false})
    });
    if (!response.ok) throw Error('response');
    const data = await response.json();
    if (data.errcode && Number.isInteger(data.errcode)) {
      const ip = /\binvalid ip\s+([a-f\d.:]+)/i.exec(data.errmsg || '')?.[1];
      return {code:data.errcode, ip:data.errcode === 40164 && isIP(ip || '') ? ip : undefined};
    }
    if (!data.access_token || typeof data.access_token !== 'string') throw Error('credentials');
    return {ok:true};
  } finally { await dispatcher?.destroy(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let body = '';
    for await (const chunk of process.stdin) body += chunk;
    console.log(JSON.stringify(await checkConnection(JSON.parse(body))));
  } catch { console.log('{"failed":true}'); }
}

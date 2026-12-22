import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRuntime, catalog} from './lib/runtime.mjs';
import {renderWechatArticle} from './lib/article.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const resources = new Map([
  ['/', ['web/index.html', 'text/html; charset=utf-8']],
  ['/canvas.html', ['web/canvas.html', 'text/html; charset=utf-8']],
  ['/canvas.css', ['web/canvas.css', 'text/css; charset=utf-8']],
  ['/canvas.js', ['web/canvas.js', 'text/javascript; charset=utf-8']],
  ['/template-photo.svg', ['web/template-photo.svg', 'image/svg+xml']],
  ['/guide.css', ['desktop/guide.css', 'text/css; charset=utf-8']],
  ['/editor.css', ['web/editor.css', 'text/css; charset=utf-8']],
  ['/effects.mjs', ['lib/effects.mjs', 'text/javascript; charset=utf-8']],
  ['/lib/effects.mjs', ['lib/effects.mjs', 'text/javascript; charset=utf-8']],
  ['/paragraph-styles.mjs', ['lib/paragraph-styles.mjs', 'text/javascript; charset=utf-8']],
  ['/html-style.mjs', ['lib/html-style.mjs', 'text/javascript; charset=utf-8']],
  ['/article.mjs', ['lib/article.mjs', 'text/javascript; charset=utf-8']],
  ['/article-templates.mjs', ['lib/article-templates.mjs', 'text/javascript; charset=utf-8']],
  ['/doc-model.js', ['web/doc-model.js', 'text/javascript; charset=utf-8']],
  ['/doc-view.js', ['web/doc-view.js', 'text/javascript; charset=utf-8']],
  ['/dist/writer.js', ['web/dist/writer.js', 'text/javascript; charset=utf-8']],
  ['/editor.js', ['web/editor.js', 'text/javascript; charset=utf-8']],
  ['/ai-guide', ['AI调用.md','text/plain; charset=utf-8']],
  ['/desktop-guide', ['desktop/使用指南.md','text/plain; charset=utf-8']]
]);
const failure = (status, message) => Object.assign(Error(message), {status});
function json(res, code, obj) {
  res.writeHead(code, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(obj));
}
async function readBody(req, limit) {
  const parts = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw failure(413,'文件或正文过大');
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}
async function readObject(req) {
  const body = await readBody(req, 2 * 1024 * 1024);
  if (!body.length) return {};
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error();
    return parsed;
  } catch { throw failure(400,'请求需要有效的 JSON 对象'); }
}
const execute = promisify(execFile);
async function openAccountSetup() {
  if (process.platform !== 'darwin') throw failure(400,'请通过环境变量设置公众号凭据');
  await execute('/usr/bin/open',['-a','Terminal',path.join(here,'配置公众号.command')]);
}
export function createServer(runtime = createRuntime(), openSetup = openAccountSetup) {
  const csrf = randomBytes(32).toString('hex');
  const cookie = 'wxeditor_session=' + randomBytes(32).toString('hex');
  const {studio} = runtime;
  return http.createServer(async (req,res) => {
    try {
      const host=req.headers.host, port=req.socket.localPort;
      if (![ '127.0.0.1:'+port, 'localhost:'+port ].includes(host)) throw failure(403,'仅接受本机请求');
      if ((req.headers.origin && req.headers.origin !== 'http://'+host) || req.headers['sec-fetch-site']==='cross-site' && req.method !== 'GET') throw failure(403,'仅接受本机同源请求');
      const url = new URL(req.url,'http://'+host);
      res.setHeader('Cache-Control','no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('X-Frame-Options','SAMEORIGIN');
      if (req.method==='GET' && resources.has(url.pathname)) {
        const [file,mime]=resources.get(url.pathname);
        const data=await readFile(path.join(here,file));
        if (url.pathname==='/desktop-guide' || url.pathname==='/ai-guide' && url.searchParams.get('view')==='reader') {
          const heading=url.pathname==='/desktop-guide'?'Mac 使用指南':'AI 调用指南';
          const {html}=renderWechatArticle(data.toString('utf8'));
          res.setHeader('Content-Type','text/html; charset=utf-8');
          const scheme = ['light','dark'].includes(url.searchParams.get('appearance')) ? url.searchParams.get('appearance') : 'system';
          res.end(`<!doctype html><html lang="zh-CN" data-appearance="${scheme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading}</title><link rel="stylesheet" href="/guide.css"></head><body><main><h1>${heading}</h1>${html}</main></body></html>`);
          return;
        }
        res.setHeader('Content-Type',mime); res.end(data); return;
      }
      if (req.method==='GET' && url.pathname==='/favicon.ico') {res.writeHead(204);res.end();return;}
      if (url.pathname==='/api/session' && req.method==='GET') {
        res.setHeader('Set-Cookie',cookie+'; HttpOnly; SameSite=Strict; Path=/');
        return json(res,200,{csrf});
      }
      if (!url.pathname.startsWith('/api/')) throw failure(404,'页面不存在');
      if (!(req.headers.cookie || '').split(';').some(part=>part.trim()===cookie)) throw failure(401,'请刷新编辑器后重试');
      if (req.method!=='GET' && req.headers['x-csrf-token']!==csrf) throw failure(403,'编辑器连接校验失败，请刷新后重试');
      if (url.pathname==='/api/catalog' && req.method==='GET') {
        if (!url.searchParams.has('samples')) return json(res,200,catalog);
        const sample = '## 从一个好问题开始\n\n写下你最想了解的一件事，让每一段都向答案靠近。\n\n> 让想法落到纸上。';
        const templates = catalog.templates.map(theme => ({...theme, sample: renderWechatArticle(sample, undefined, {template: theme.id}).html}));
        const effects = catalog.effects.map(effect => ({...effect, sample: (effect.form || effect.id) === 'gallery' ? null : renderWechatArticle(effect.example, undefined, {linkAnswers:false}).html}));
        return json(res,200,{...catalog, templates, effects});
      }
      if (url.pathname==='/api/wechat-drafts' && req.method==='GET') return json(res,200,await runtime.listDrafts(Number(url.searchParams.get('offset') || 0)));
      if (url.pathname==='/api/wechat-drafts/delete' && req.method==='POST') { const body=await readObject(req); return json(res,200,await runtime.deleteDraft(body.mediaId)); }
      if (url.pathname==='/api/wechat-published' && req.method==='GET') return json(res,200,await runtime.listPublished(Number(url.searchParams.get('offset') || 0)));
      if (url.pathname==='/api/wechat-materials' && req.method==='GET') return json(res,200,await runtime.listMaterials(Number(url.searchParams.get('offset') || 0), url.searchParams.get('type') || 'image'));
      if (url.pathname==='/api/wechat-materials/video' && req.method==='GET') return json(res,200,await runtime.getVideoMaterial(url.searchParams.get('mediaId') || ''));
      if (url.pathname==='/api/account' && req.method==='GET') return json(res,200,await runtime.account({avatar:true}));
      if (url.pathname==='/api/account/profile' && req.method==='POST') return json(res,200,await runtime.account({refresh:true, avatar:true}));
      if (url.pathname==='/api/account/setup' && req.method==='POST') {
        await openSetup();
        return json(res,200,{message:'已打开本机配置窗口。完成后重新打开发表窗口。'});
      }
      if (url.pathname==='/api/prefs') {
        if (req.method==='GET') return json(res,200,await studio.getPrefs());
        if (req.method==='PUT') return json(res,200,await studio.setPrefs(await readObject(req)));
      }
      if (url.pathname==='/api/preview' && req.method==='POST') return json(res,200,await studio.previewChanges(await readObject(req)));
      if (url.pathname==='/api/articles') {
        if (req.method==='GET') return json(res,200,await studio.list({summariesOnly:url.searchParams.get('view')==='summary'}));
        if (req.method==='POST') {
          const doc=await readObject(req);
          if (doc.id || doc.revision) throw failure(400,'新建文章无需填写 id 或 revision');
          return json(res,201,await studio.save(doc));
        }
      }
      if (url.pathname==='/api/articles/import' && req.method==='POST') {
        return json(res,201,await studio.importMarkdown(await readObject(req)));
      }
      const [,idEncoded,action,nameEncoded,subAction] = url.pathname.match(/^\/api\/articles\/([^/]+)(?:\/(assets|duplicate|preview|draft|publish|status|mobile-preview)(?:\/([^/]+)(?:\/(frame))?)?)?$/) || [];
      if (!idEncoded || (nameEncoded && action!=='assets') || (subAction && action!=='assets')) throw failure(404,'接口不存在');
      const id=decodeURIComponent(idEncoded);
      if (!action && req.method==='GET') return json(res,200,await studio.get(id));
      if (!action && req.method==='DELETE') return json(res,200,await studio.remove(id));
      if (action==='duplicate' && req.method==='POST') return json(res,201,await studio.duplicate(id,await readObject(req)));
      if (!action && req.method==='PUT') {
        const doc=await readObject(req);
        if (doc.id && doc.id!==id) throw failure(400,'文稿 id 不一致');
        return json(res,200,await studio.save({...doc,id}));
      }
      if (action==='assets') {
        if (req.method==='POST' && !nameEncoded) return json(res,201,await studio.addAsset(id,url.searchParams.get('name'),await readBody(req,20*1024*1024)));
        if (req.method==='POST' && nameEncoded && subAction==='frame') {
          const body = await readObject(req);
          return json(res,201,await studio.frameAsset(id, decodeURIComponent(nameEncoded), body.style || 'editorial'));
        }
        if (req.method==='DELETE' && nameEncoded && !subAction) {
          return json(res,200,await studio.deleteAsset(id, decodeURIComponent(nameEncoded)));
        }
        if (req.method==='PATCH' && nameEncoded && !subAction) {
          const body = await readObject(req);
          return json(res,200,await studio.renameAsset(id, decodeURIComponent(nameEncoded), body.newName));
        }
        if (req.method==='GET' && nameEncoded && !subAction) {
          const asset=await studio.asset(id,decodeURIComponent(nameEncoded));
          res.setHeader('Content-Type',asset.mime); res.end(asset.buffer); return;
        }
      }
      if (action==='preview' && req.method==='GET') return json(res,200,await studio.render(id));
      if (['draft','publish','status','mobile-preview'].includes(action) && req.method==='POST') {
        const body=await readObject(req);
        if (action==='publish' && (body.confirm!==true || typeof body.revision!=='string' || !body.revision)) throw failure(400,'发表需要确认具体文章版本');
        if (body.revision && (await studio.get(id)).revision!==body.revision) throw failure(409,'文章已更新，请重新预览并确认当前版本');
        if (action==='mobile-preview') {
          return json(res,200,await runtime.wechat('mobilePreview',id,body.revision,{towxname:body.towxname}));
        }
        if (action==='draft' && body.retryNonPublic===true) {
          if (typeof body.revision!=='string' || !body.revision) throw failure(400,'核对后重试需指定文稿版本');
          return json(res,200,await runtime.wechat(action,id,body.revision,{retryNonPublic:true}));
        }
        return json(res,200,await runtime.wechat(action,id,body.revision));
      }
      throw failure(404,'接口不存在');
    } catch (error) {
      const code=error.statusCode || error.status || (error.code==='ENOENT'?404:400);
      json(res,Number.isInteger(code)&&code>=400&&code<=599?code:400,{error:error.message||'请求失败'});
    }
  });
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const port=Number(process.env.WECHAT_EDITOR_PORT || 4317);
  const server=createServer();
  server.on('error', error=>{console.error(error.code==='EADDRINUSE'?'该端口已被占用。':error.message);process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>console.log('公众号编辑器 http://127.0.0.1:'+port+'/'));
}

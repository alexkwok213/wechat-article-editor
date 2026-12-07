#!/usr/bin/env node
import path from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {createRuntime,catalog} from './lib/runtime.mjs';

const help = `公众号编辑器 AI 命令
  wechat-article catalog                       查询模板、字体、排版和特效示例
  wechat-article list | account [--refresh]
  wechat-article drafts [--offset <起点>]        查看微信草稿箱
  wechat-article get <id>
  wechat-article save [--file <JSON文件>] [--open]       读取文件或 stdin 的 JSON；新建可传 articleTemplateId
  wechat-article asset <id> <图片路径> [--name <素材名>]
  wechat-article render <id> [--out <HTML文件>]
  wechat-article draft <id> [--revision <版本>] [--retry-nonpublic]
  wechat-article publish <id> --revision <版本> --confirm
  wechat-article status <id>
  wechat-article mcp                           启动 MCP 标准输入输出服务
`;

function parse(args) {
  const [cmd,...tail]=args;
  const positional=[], flags={};
  const options={drafts:['offset'],account:['refresh'],save:['file','open'],asset:['name'],render:['out'],draft:['revision','retry-nonpublic'],publish:['revision','confirm']};
  for (let i=0;i<tail.length;i++) {
    const arg=tail[i];
    if (arg==='--') {positional.push(...tail.slice(i+1));break;}
    if (!arg.startsWith('--')) {positional.push(arg);continue;}
    const opt=arg.slice(2);
    if (!(options[cmd] || []).includes(opt) || Object.hasOwn(flags,opt)) throw Error('未知或重复的参数 '+arg);
    if (['confirm','retry-nonpublic','refresh','open'].includes(opt)) flags[opt]=true;
    else {
      const value=tail[++i];
      if (!value || value.startsWith('--')) throw Error(arg+' 缺少参数值');
      flags[opt]=value;
    }
  }
  const counts={drafts:0,catalog:0,list:0,account:0,get:1,save:0,asset:2,render:1,draft:1,publish:1,status:1,mcp:0};
  if (!Object.hasOwn(counts,cmd) || positional.length!==counts[cmd]) throw Error('命令或参数数目不正确，请运行 wechat-article --help');
  return {cmd,positional,flags};
}
async function main(args) {
  if (!args.length || ['--help','-h','help'].includes(args[0])) {process.stdout.write(help);return;}
  const {cmd,positional:[id,file],flags}=parse(args);
  if (cmd==='mcp') {const {startMcp}=await import('./mcp.mjs');return startMcp();}
  const {studio,saveForAssistant,account,wechat,listDrafts}=createRuntime();
  switch(cmd) {
    case 'drafts':return listDrafts(Number(flags.offset || 0));
    case 'catalog':return catalog;
    case 'list':return studio.list();
    case 'get':return studio.get(id);
    case 'account':return account({refresh: flags.refresh});
    case 'save':{
      const chunks=[];
      if (!flags.file && process.stdin.isTTY) throw Error('请通过 stdin 或 --file 指定文稿 JSON');
      if (!flags.file) for await (const chunk of process.stdin) chunks.push(chunk);
      const input=JSON.parse(flags.file ? await readFile(flags.file,'utf8') : Buffer.concat(chunks).toString('utf8'));
      return saveForAssistant(input,flags.open);
    }
    case 'asset':return studio.addAsset(id,flags.name || path.basename(file),await readFile(file));
    case 'render':{
      const result=await studio.render(id);
      if (!flags.out) return result;
      await writeFile(flags.out,result.page);
      return {id,title:result.title,file:path.resolve(flags.out)};
    }
    case 'publish':
      if (!flags.confirm || !flags.revision) throw Error('发表需要 --revision 和 --confirm');
      // Fall through to the same verified-version path as draft sync.
    case 'draft':
    case 'status':
      if (flags.revision && (await studio.get(id)).revision!==flags.revision) throw Error('文章已更新，请重新检查并确认当前版本');
      if (flags['retry-nonpublic'] && !flags.revision) throw Error('核对后重试需指定 --revision');
      return wechat(cmd,id,flags.revision,flags['retry-nonpublic'] ? {retryNonPublic:true} : undefined);
  }
}
try {
  const result=await main(process.argv.slice(2));
  if (result!==undefined) process.stdout.write(JSON.stringify(result,null,2)+'\n');
} catch (error) {
  process.stderr.write(JSON.stringify({error:error.message || '命令失败'})+'\n');process.exitCode=1;
}

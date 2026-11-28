import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

test('an MCP client can discover tools, write a doc and retrieve its preview',async t=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'wx-editor-mcp-'));
 const client=new Client({name:'editor-test',version:'1'});
 const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../cli.mjs',import.meta.url)),'mcp'],env:{WECHAT_EDITOR_ROOT:root},stderr:'pipe'});
 t.after(async()=>{await client.close();await rm(root,{recursive:true,force:true});});
 await client.connect(transport);
 const list=await client.listTools();assert.ok(list.tools.some(tool=>tool.name==="wechat_drafts"));assert.equal(list.tools.length,11);
 const invoke=async(name,args)=>{const ret=await client.callTool({name,arguments:args});assert.ok(!ret.isError,ret.content[0].text);return JSON.parse(ret.content[0].text);};
 const catalog=await invoke('article_catalog',{});
 const doc=await invoke('article_save',{title:'MCP 临时样稿',markdown:catalog.effects.find(e=>e.id==='steps').example,font:catalog.fonts[0].id});
 assert.equal((await invoke('article_get',{id:doc.id})).revision,doc.revision);
 assert.match((await invoke('article_render',{id:doc.id})).html,/data-component="steps"/);
});

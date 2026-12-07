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
 const list=await client.listTools();
 for (const expected of ['wechat_drafts','wechat_delete_draft','wechat_published','wechat_materials','wechat_mobile_preview']) assert.ok(list.tools.some(tool=>tool.name===expected));
 assert.equal(list.tools.length,15);
 const invoke=async(name,args)=>{const ret=await client.callTool({name,arguments:args});assert.ok(!ret.isError,ret.content[0].text);return JSON.parse(ret.content[0].text);};
 const catalog=await invoke('article_catalog',{});
 const starter=catalog.articleTemplates.find(item=>item.id==='studio-letter');
 const themed=await invoke('article_save',{articleTemplateId:starter.id,title:'自定义标题',openInEditor:true});
 assert.equal(themed.editorOpen,'unavailable'); // Tests use the headless source checkout.
 assert.ok(!Object.hasOwn(await invoke('article_get',{id:themed.id}),'editorOpen'));
 assert.equal(themed.title,'自定义标题');
 assert.equal(themed.markdown,starter.markdown);
 assert.equal(themed.template,starter.theme);
 assert.equal(themed.font,starter.font);
 assert.equal(themed.layout,starter.layout);
 const styledStarter=await invoke('article_save',{articleTemplateId:starter.id,markdown:'新的正文',template:'tech',layout:'compact',font:'mono'});
 assert.equal(styledStarter.title,starter.name);
 assert.equal(styledStarter.markdown,'新的正文');
 assert.equal(styledStarter.template,'tech');
 assert.equal(styledStarter.font,'mono');
 assert.equal(styledStarter.layout,'compact');
 for (const args of [{articleTemplateId:'missing'}, {id:themed.id,revision:themed.revision,articleTemplateId:starter.id}]) {
   const rejected=await client.callTool({name:'article_save',arguments:args});
   assert.ok(rejected.isError);
 }
 assert.equal((await invoke('article_get',{id:themed.id})).revision,themed.revision);
 const doc=await invoke('article_save',{title:'MCP 临时样稿',markdown:catalog.effects.find(e=>e.id==='steps').example,font:catalog.fonts[0].id});
 assert.equal((await invoke('article_get',{id:doc.id})).revision,doc.revision);
 assert.match((await invoke('article_render',{id:doc.id})).html,/data-component="steps"/);
 const styled=await invoke('article_save',{id:doc.id,revision:doc.revision,markdown:'正文\n\n**重点**',
   accentColor:'#334455',letterSpacing:'0.1em',firstIndent:'2em',sidePadding:'16'});
 const {html}=await invoke('article_render',{id:doc.id});
 for (const css of ['#334455','letter-spacing:0.1em','text-indent:2em','padding-left:16px']) assert.ok(html.includes(css),css);
 const cleared=await invoke('article_save',{id:doc.id,revision:styled.revision,accentColor:'',letterSpacing:'',firstIndent:'',sidePadding:''});
 for (const field of ['accentColor','letterSpacing','firstIndent','sidePadding']) assert.ok(!(field in cleared));
});

import path from 'node:path';
import {realpath,readFile} from 'node:fs/promises';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {createRuntime,catalog,defaultRoot} from './lib/runtime.mjs';

export async function startMcp() {
  const root=path.resolve(process.env.WECHAT_EDITOR_ROOT || defaultRoot);
  const {studio,saveForAssistant,wechat,account,listDrafts,deleteDraft,listPublished,listMaterials}=createRuntime({root});
  const server=new McpServer({name:'wechat-article-editor',version:'1.0.0'});
  const id=z.string().min(1).describe('文章 id，由 list 或 save 返回');
  const revision=z.string().min(1).describe('get 返回的当前版本');
  function tool(name,description,inputSchema,action,readOnly=false) {
    server.registerTool(name,{description,inputSchema,annotations:{readOnlyHint:readOnly}},async(args)=>{
      try {return {content:[{type:'text',text:JSON.stringify(await action(args))}]};}
      catch(error){return {isError:true,content:[{type:'text',text:error.message || '操作失败'}]};}
    });
  }
  tool('article_catalog','查询可用模板、字体、版式与可插入的效果示例',{},()=>catalog,true);
  tool('article_list','列出本机编辑器的文章',{},()=>studio.list(),true);
  tool('article_get','读取文稿、素材名及当前版本',{id},args=>studio.get(args.id),true);
  tool('article_save','新建文章，或使用 id 和 revision 更新文章。markdown 可使用 catalog 中的组件示例。',{
    openInEditor:z.boolean().optional().describe('用户需要在 Mac 继续编辑时设为 true，保存后请求在该应用中打开本机文稿'),
    articleTemplateId:z.string().describe('仅新建时使用。取自 article_catalog 的 articleTemplates，可同时覆盖正文、标题、主题、字体与版式').optional(),
    id:id.optional(),revision:revision.optional(),topic:z.string().optional(),title:z.string().optional(),author:z.string().optional(),
    digest:z.string().optional(),markdown:z.string().optional(),template:z.string().optional(),font:z.string().optional(),
    outputMode:z.enum(['interactive','static']).optional().describe('组件输出；static 展开互动内容，interactive 恢复原版'),
    accentColor:z.union([z.literal(''),z.string().regex(/^#[a-f\d]{6}$/i)]).optional(),
    letterSpacing:z.enum(['','0','0.05em','0.1em','0.15em','0.2em']).optional(),
    firstIndent:z.enum(['','2em']).optional(),sidePadding:z.enum(['','8','16','24','32']).optional(),
    layout:z.string().optional(),paragraphGap:z.enum(["","0","4","8","12","16","24","32"]).optional(),lineHeight:z.enum(["","1.25","1.5","1.75","2","2.5"]).optional(),cover:z.string().optional(),coverCrop:z.object({wide:z.number().min(0).max(100),square:z.number().min(0).max(100)}).nullable().optional(),sourceUrl:z.string().optional(),comments:z.enum(["", "all", "fans"]).optional()
  },({openInEditor,...args})=>saveForAssistant(args,openInEditor));
  tool('article_add_image','从本机内容项目目录导入指定的 JPG/PNG，返回更新后的文章。',{
    id,file:z.string().describe('内容项目目录内的绝对路径'),name:z.string().optional()
  }, async({id,file,name})=>{
    const source=await realpath(file), base=await realpath(root), relative=path.relative(base,source);
    if (!relative || relative==='..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative)) throw Error('请选择内容项目目录内的图片');
    return studio.addAsset(id,name || path.basename(source),await readFile(source));
  });
  tool('article_render','生成排版后的微信正文 HTML（可能含内嵌图片），供检查和复制。',{id},async({id})=>{
    const {title,html}=await studio.render(id);return {title,html};
  },true);
  tool('wechat_drafts','分页读取绑定公众号草稿箱的标题、作者与摘要',{offset:z.number().int().nonnegative().optional()},({offset})=>listDrafts(offset),true);
  tool('wechat_delete_draft','删除微信草稿箱中指定的草稿（mediaId 来自 wechat_drafts）',{mediaId:z.string().min(1)},({mediaId})=>deleteDraft(mediaId));
  tool('wechat_published','分页读取公众号已发表文章列表及正式链接，便于在推文中引用往期文章',{offset:z.number().int().nonnegative().optional()},({offset})=>listPublished(offset),true);
  tool('wechat_materials','分页读取公众号永久图片素材库',{offset:z.number().int().nonnegative().optional()},({offset})=>listMaterials(offset),true);
  tool('wechat_account','查看本机是否设置公众号连接',{},()=>account(),true);
  tool('wechat_draft','将当前确认版本同步到账号草稿箱。仅当用户在微信后台核对上传或建稿回执后，可显式重试非公开操作。',{id,revision,retryNonPublic:z.boolean().optional()},({id,revision,retryNonPublic})=>wechat('draft',id,revision,{retryNonPublic}));
  tool('wechat_mobile_preview','将当前版本同步到草稿箱并发送手机微信预览给指定微信号（towxname）',{id,revision,towxname:z.string().min(1)},({id,revision,towxname})=>wechat('mobilePreview',id,revision,{towxname}));
  tool('wechat_publish','真实对外发表指定版本。仅当用户明确要求发表这篇文章时传 confirm=true。',{id,revision,confirm:z.literal(true)},({id,revision})=>wechat('publish',id,revision));
  tool('wechat_status','查询这篇文章的发表结果',{id},({id})=>wechat('status',id));
  await server.connect(new StdioServerTransport());
}

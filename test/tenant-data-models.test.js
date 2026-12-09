const test=require('node:test');
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {getClanId,tenantFilter,tenantPlugin,runWithClanContext}=require('../utils/tenant-scope');

test('tenant plugin installs query, write, aggregate and bulk-write guards',()=>{
 const schema=new mongoose.Schema({clanId:mongoose.Schema.Types.ObjectId});
 schema.plugin(tenantPlugin);
 for(const hook of ['find','findOne','updateOne','deleteMany','aggregate','save','insertMany','bulkWrite'])
  assert.equal(schema.s.hooks.hasHooks(hook),true,hook);
});

test('tenant query hook adds the active clan to reads and writes',()=>{
 const schema=new mongoose.Schema({clanId:mongoose.Schema.Types.ObjectId});
 schema.plugin(tenantPlugin);
 const Model=mongoose.model('TenantScopeHookTest',schema);
 const findHook=schema.s.hooks._pres.get('find').find(h=>h.fn.name==='tenantQueryScope').fn;
 const updateHook=schema.s.hooks._pres.get('updateOne').find(h=>h.fn.name==='tenantQueryScope').fn;
 const id=new mongoose.Types.ObjectId();
 const read=Model.find({status:'open'});
 runWithClanContext(id,()=>findHook.call(read));
 assert.equal(String(read.getFilter().clanId),String(id));
 const write=Model.updateOne({code:'A'},{$set:{value:1}});
 runWithClanContext(id,()=>updateHook.call(write));
 assert.equal(String(write.getFilter().clanId),String(id));
 assert.throws(()=>findHook.call(Model.find({})),error=>error.code==='TENANT_CONTEXT_REQUIRED');
});
test('tenant bulk writes cannot cross clan boundaries',async()=>{
 const schema=new mongoose.Schema({clanId:mongoose.Schema.Types.ObjectId});
 schema.plugin(tenantPlugin);
 const hook=schema.s.hooks._pres.get('bulkWrite').find(h=>h.fn.name==='tenantBulkWriteScope').fn;
 const id=new mongoose.Types.ObjectId();
 const operations=[{updateOne:{filter:{id:'7'},update:{$set:{value:2}}}}];
 await new Promise((resolve,reject)=>runWithClanContext(id,()=>hook.call({},error=>error?reject(error):resolve(),operations)));
 assert.equal(String(operations[0].updateOne.filter.clanId),String(id));
 assert.throws(()=>tenantFilter(id,{clanId:new mongoose.Types.ObjectId()}),error=>error.code==='CROSS_CLAN_QUERY_BLOCKED');
});

test('tenantFilter pins every query to the active clan',()=>{
 const id=new mongoose.Types.ObjectId();
 assert.deepEqual(tenantFilter(id,{status:'pending'}),{status:'pending',clanId:id});
});
test('tenantFilter rejects a conflicting clan selector',()=>{
 assert.throws(()=>tenantFilter(new mongoose.Types.ObjectId(),{clanId:new mongoose.Types.ObjectId()}),
  error=>error.code==='CROSS_CLAN_QUERY_BLOCKED');
});
test('getClanId accepts clan docs and ObjectIds but rejects missing context',()=>{
 const id=new mongoose.Types.ObjectId();
 assert.equal(String(getClanId({_id:id})),String(id));
 assert.equal(String(getClanId(id)),String(id));
 assert.throws(()=>getClanId(null),error=>error.code==='INVALID_CLAN_CONTEXT');
});
test('all tenant models define clanId and compound unique identity indexes',()=>{
 const Member=require('../models/Member'),Archive=require('../models/ArchiveItem');
 const models=[Member,Archive,require('../models/ClanBookContent'),require('../models/ContributionRequest'),
  require('../models/MapFeature'),require('../models/MemberSequence'),require('../models/MemberTimeline'),
  require('../models/Post'),require('../models/MemberAudit'),require('../models/Activity')];
 for(const model of models)assert.ok(model.schema.path('clanId'),model.modelName);
 assert.ok(Member.schema.indexes().some(([keys,opts])=>keys.clanId===1&&keys.id===1&&opts.unique));
 assert.ok(Archive.schema.indexes().some(([keys,opts])=>keys.clanId===1&&keys.short_id===1&&opts.unique));
});


test('tenant workspace browser scripts parse cleanly',()=>{
 const main=fs.readFileSync(path.join(__dirname,'../public/js/main.js'),'utf8');
 assert.doesNotThrow(()=>new vm.Script(main,{filename:'public/js/main.js'}));
 for(const file of ['../public/platform.html','../public/workspaces.html','../public/login.html','../public/auth/callback.html','../public/pending-access.html','../public/legacy-access.html','../public/link-google-account.html']){
  const html=fs.readFileSync(path.join(__dirname,file),'utf8');
  const inlineScripts=[...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(match=>match[1]).filter(value=>value.trim());
  const externalScripts=[...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)].map(match=>match[1]);
  const scripts=[...inlineScripts];
  for(const src of externalScripts){
   const cleanSrc=src.split(/[?#]/,1)[0];
   const scriptPath=cleanSrc.startsWith('/')?path.join(__dirname,'..','public',cleanSrc.slice(1)):path.resolve(path.dirname(path.join(__dirname,file)),cleanSrc);
   scripts.push(fs.readFileSync(scriptPath,'utf8'));
  }
  const script=scripts.join('\n');
  assert.ok(script,file+' browser script missing');
  assert.doesNotThrow(()=>new vm.Script(script,{filename:file}));
 }
});


test('tenant migration covers every scoped collection and required compound indexes',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../scripts/migrate-tenant-data.js'),'utf8');
 for(const collection of ['activities','members','archive_items','clan_book_contents','contributionrequests','mapfeatures','member_sequences','member_timeline_milestones','posts','member_audits'])
  assert.ok(source.includes("'" + collection + "'"),'missing migration collection '+collection);
 const compact=source.replace(/\s+/g,'');
 for(const index of ["{clanId:1,id:1}","{clanId:1,short_id:1}","{clanId:1,key:1}","{clanId:1,member_id:1,year:1,sort_order:1}"])
  assert.ok(compact.includes(index),'missing tenant index '+index);
});

test('tenant ownership migration script parses without running against a database',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../scripts/migrate-tenant-data.js'),'utf8');
 assert.doesNotThrow(()=>new vm.Script(source,{filename:'migrate-tenant-data.js'}));
});

test('empty tenant database verification mode is explicit and refuses populated collections',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../scripts/migrate-tenant-data.js'),'utf8');
 assert.match(source,/--verify-empty/);
 assert.match(source,/countDocuments\(\{\}\)/);
 assert.match(source,/if \(populated\.length\)/);
 assert.match(source,/await createTenantIndexes\(db\)/);
});


test('tenant bulk writes reject update pipelines that could rewrite tenant ownership',async()=>{
 const schema=new mongoose.Schema({clanId:mongoose.Schema.Types.ObjectId});
 schema.plugin(tenantPlugin);
 const hook=schema.s.hooks._pres.get('bulkWrite').find(h=>h.fn.name==='tenantBulkWriteScope').fn;
 const id=new mongoose.Types.ObjectId();
 const operations=[{updateOne:{filter:{id:'7'},update:[{$set:{clanId:'another-clan'}}]}}];
 await assert.rejects(
  new Promise((resolve,reject)=>runWithClanContext(id,()=>hook.call({},error=>error?reject(error):resolve(),operations))),
  error=>error.code==='TENANT_UPDATE_PIPELINE_BLOCKED'
 );
});

test('tenant query and bulk-write hooks fail closed when clan context is missing',async()=>{
 const schema=new mongoose.Schema({clanId:mongoose.Schema.Types.ObjectId});
 schema.plugin(tenantPlugin);
 const bulkHook=schema.s.hooks._pres.get('bulkWrite').find(h=>h.fn.name==='tenantBulkWriteScope').fn;
 const operations=[{deleteOne:{filter:{id:'7'}}}];
 await assert.rejects(
  new Promise((resolve,reject)=>bulkHook.call({},error=>error?reject(error):resolve(),operations)),
  error=>error.code==='TENANT_CONTEXT_REQUIRED'
 );
});

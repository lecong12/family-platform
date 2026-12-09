const test=require('node:test');
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {getClanId,tenantFilter,tenantPlugin}=require('../utils/tenant-scope');

test('tenant plugin installs query, write, aggregate and bulk-write guards',()=>{
 const schema=new mongoose.Schema({clanId:mongoose.Schema.Types.ObjectId});
 schema.plugin(tenantPlugin);
 for(const hook of ['find','findOne','updateOne','deleteMany','aggregate','save','insertMany','bulkWrite'])
  assert.equal(schema.s.hooks.hasHooks(hook),true,hook);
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
\ntest('tenant ownership migration script parses without running against a database',()=>{\n const source=fs.readFileSync(path.join(__dirname,'../scripts/migrate-tenant-data.js'),'utf8');\n assert.doesNotThrow(()=>new vm.Script(source,{filename:'migrate-tenant-data.js'}));\n});\n
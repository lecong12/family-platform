#!/usr/bin/env node
'use strict';
// Explicit ownership only. Never infer a legacy record's clan.
// Mapping JSON: { "<collection>": { "<document _id>": "<Clan ObjectId>" } }
const fs=require('node:fs');const path=require('node:path');const mongoose=require('mongoose');
const collections=['activities','members','archive_items','clan_book_contents','contributionrequests','mapfeatures','member_sequences','member_timeline_milestones','posts','member_audits'];
function parse(argv){const o={apply:false,mapping:'',assignAllTo:''};for(let i=0;i<argv.length;i++){if(argv[i]==='--apply')o.apply=true;else if(argv[i]==='--mapping')o.mapping=argv[++i]||'';else if(argv[i]==='--assign-all-to')o.assignAllTo=argv[++i]||'';}return o;}
async function main(){
 const opt=parse(process.argv.slice(2));if(!opt.mapping&&!opt.assignAllTo)throw Error('Cần --mapping <file.json> hoặc --assign-all-to <Clan ObjectId>. Mặc định chỉ kiểm tra; thêm --apply để ghi dữ liệu.');
 if(opt.assignAllTo&&!mongoose.isValidObjectId(opt.assignAllTo))throw Error('--assign-all-to phải là Clan ObjectId hợp lệ.');
 if(!process.env.MONGO_URI)throw Error('Thiếu MONGO_URI.');
 const map=opt.mapping?JSON.parse(fs.readFileSync(path.resolve(opt.mapping),'utf8')):{};await mongoose.connect(process.env.MONGO_URI);const db=mongoose.connection.db;const plans=[];let failed=false;
 if(opt.assignAllTo&&!await db.collection('clans').findOne({_id:new mongoose.Types.ObjectId(opt.assignAllTo)}))throw Error('Không tìm thấy dòng họ được chỉ định trong --assign-all-to.');
 for(const name of collections){
  const docs=await db.collection(name).find({}, {projection:{_id:1,clanId:1,id:1,short_id:1}}).toArray();const assigned=[],missing=[],invalid=[];
  for(const doc of docs){if(doc.clanId && doc.clanId._bsontype === 'ObjectId'){assigned.push({id:doc._id,clanId:String(doc.clanId),existing:true});continue;}
   if(doc.clanId!=null){invalid.push(String(doc._id));continue;}const target=map[name]?.[String(doc._id)] || opt.assignAllTo;
   if(!target){missing.push(String(doc._id));continue;}if(!mongoose.isValidObjectId(target)){invalid.push(String(doc._id));continue;}
   assigned.push({id:doc._id,clanId:String(target),existing:false});}
  const ids=[...new Set(assigned.map(x=>x.clanId))].map(x=>new mongoose.Types.ObjectId(x));
  const knownRows=await db.collection('clans').find({_id:{$in:ids}},{projection:{_id:1}}).toArray();const known=new Set(knownRows.map(x=>String(x._id)));
  const unknown=[...new Set(assigned.map(x=>x.clanId).filter(x=>!known.has(x)))];const field=name==='members'?'id':name==='archive_items'?'short_id':null;const seen=new Set(),collisions=[];
  if(field)for(const row of assigned){const doc=docs.find(x=>String(x._id)===String(row.id));const key=row.clanId+':'+String(doc?.[field]??'');if(seen.has(key))collisions.push(key);else seen.add(key);}
  if(missing.length||invalid.length||unknown.length||collisions.length)failed=true;
  plans.push({name,assigned});console.log(JSON.stringify({collection:name,total:docs.length,assigned:assigned.length,missing,invalid,unknownClans:unknown,collisions}));
 }
 if(failed)throw Error('Có bản ghi chưa rõ chủ sở hữu hoặc xung đột mã. Không thay đổi dữ liệu.');
 if(!opt.apply){console.log('DRY RUN: dữ liệu chưa thay đổi. Muốn thực hiện, kiểm tra báo cáo rồi chạy lại với --apply.');return;}
 const session=await mongoose.startSession();try{await session.withTransaction(async()=>{for(const p of plans)for(const row of p.assigned) {
  if(p.name==='member_sequences' && typeof row.id==='string') {
   const legacy=await db.collection(p.name).findOne({_id:row.id},{session});
   if(legacy){await db.collection(p.name).deleteOne({_id:row.id},{session});delete legacy._id;legacy.key=row.id;legacy._id=new mongoose.Types.ObjectId();legacy.clanId=new mongoose.Types.ObjectId(row.clanId);await db.collection(p.name).insertOne(legacy,{session});}
  } else if(p.name==='clan_book_contents' && row.id==='main') {
   const legacy=await db.collection(p.name).findOne({_id:'main'},{session});
   if(legacy){await db.collection(p.name).deleteOne({_id:'main'},{session});delete legacy._id;legacy._id=new mongoose.Types.ObjectId();legacy.clanId=new mongoose.Types.ObjectId(row.clanId);await db.collection(p.name).insertOne(legacy,{session});}
  } else if(!row.existing) {
   await db.collection(p.name).updateOne({_id:row.id,$or:[{clanId:{$exists:false}},{clanId:null}]},{$set:{clanId:new mongoose.Types.ObjectId(row.clanId)}},{session});
  }
 }});}finally{await session.endSession();}
 const members=db.collection('members');await members.createIndex({clanId:1,id:1},{unique:true,partialFilterExpression:{clanId:{$type:'objectId'}},name:'clanId_1_id_1'});if((await members.indexes()).some(x=>x.name==='id_1'))await members.dropIndex('id_1');
 const archives=db.collection('archive_items');await archives.createIndex({clanId:1,short_id:1},{unique:true,partialFilterExpression:{clanId:{$type:'objectId'}},name:'clanId_1_short_id_1'});if((await archives.indexes()).some(x=>x.name==='short_id_1'))await archives.dropIndex('short_id_1');
 await db.collection('clan_book_contents').createIndex({clanId:1},{unique:true,partialFilterExpression:{clanId:{$type:'objectId'}},name:'clanId_1'});
 await db.collection('member_sequences').createIndex({clanId:1,key:1},{unique:true,partialFilterExpression:{clanId:{$type:'objectId'}},name:'clanId_1_key_1'});\n const oldSequenceIndexes=await db.collection('member_sequences').indexes();if(oldSequenceIndexes.some(x=>x.name==='clanId_1__id_1'))await db.collection('member_sequences').dropIndex('clanId_1__id_1');
 await db.collection('activities').createIndex({clanId:1,created_at:-1},{name:'clanId_1_created_at_-1'});
 await db.collection('contributionrequests').createIndex({clanId:1,status:1,created_at:-1},{name:'clanId_1_status_1_created_at_-1'});
 await db.collection('mapfeatures').createIndex({clanId:1,layer:1,province:1},{name:'clanId_1_layer_1_province_1'});
 await db.collection('member_timeline_milestones').createIndex({clanId:1,member_id:1,year:1,sort_order:1},{name:'clanId_1_member_id_1_year_1_sort_order_1'});
 await db.collection('posts').createIndex({clanId:1,is_pinned:-1,created_at:-1},{name:'clanId_1_is_pinned_-1_created_at_-1'});
 await db.collection('member_audits').createIndex({clanId:1,created_at:-1,_id:-1},{name:'clanId_1_created_at_-1__id_-1'});
 console.log('Đã gắn clanId theo manifest và tạo chỉ mục phân vùng cho các collection nghiệp vụ.');
}
main().catch(e=>{console.error('Tenant migration failed:',e.message);process.exitCode=1;}).finally(async()=>{if(mongoose.connection.readyState)await mongoose.disconnect();});

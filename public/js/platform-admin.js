const token=localStorage.getItem('token');
const message=document.getElementById('message');
const number=value=>new Intl.NumberFormat('vi-VN').format(Number(value)||0);
document.getElementById('who').textContent=(localStorage.getItem('userName')||'')+(localStorage.getItem('userEmail')?' · '+localStorage.getItem('userEmail'):'');
if(!token){location.href='/login.html'}
async function api(path,options={}){const response=await fetch('/api/platform'+path,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...(options.headers||{})}});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Yêu cầu không thành công');return data}
function escapeHtml(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function setMessage(text,error=false){message.textContent=text||'';message.classList.toggle('error',error)}

async function downloadClanBackup(clanId){
 const response=await fetch('/api/platform/clans/'+encodeURIComponent(clanId)+'/data-backup',{method:'POST',headers:{Authorization:'Bearer '+token}});
 if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.message||'Không thể tạo bản sao lưu.')}
 const backupId=response.headers.get('X-Backup-Id');if(!backupId)throw new Error('Máy chủ không trả mã bản sao lưu; đã dừng thao tác xóa.');
 const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download='family-platform-clan-backup-'+clanId+'-'+new Date().toISOString().slice(0,10)+'.json';
 document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);return backupId;
}
async function runClanDeletion(button){
 const card=button.closest('.clan-card'),clanName=card?.querySelector('h3')?.textContent||'';
 const clanId=button.dataset.manageClan,mode=button.dataset.manageMode;
 const actionLabel=mode==='members'?'xóa dữ liệu thành viên':mode==='all'?'xóa toàn bộ dữ liệu':'xóa dòng họ';
 if(!clanId||!clanName)return;
 if(!window.confirm('Bạn chuẩn bị '+actionLabel+' của '+clanName+'. Hệ thống sẽ tạo và tải bản sao lưu trước. Tiếp tục?'))return;
 button.disabled=true;setMessage('Đang tạo bản sao lưu đầy đủ cho '+clanName+'…');
 try{
  const backupId=await downloadClanBackup(clanId);
  const typedName=window.prompt('Nhập chính xác tên dòng họ để xác nhận:', '');
  if(typedName===null)return;
  const phrase=mode==='clan'?'XOA DONG HO':'XOA DU LIEU';
  const typedPhrase=window.prompt('Nhập chính xác cụm từ '+phrase+' để tiếp tục:', '');
  if(typedPhrase===null)return;
  const endpoint=mode==='clan'?'/delete-clan':'/delete-data';
  const payload={backupId,confirmName:typedName,confirmation:typedPhrase,...(mode==='clan'?{}:{mode})};
  const result=await api('/clans/'+encodeURIComponent(clanId)+endpoint,{method:'POST',body:JSON.stringify(payload)});
  setMessage(result.message||'Đã hoàn tất thao tác.');
  await load();
 }catch(error){setMessage(error.message,true)}
 finally{button.disabled=false}
}

function renderOverview(data){
 const m=data.metrics||{},counts=data.statusCounts||{};
 document.getElementById('kpi-clans').textContent=number(m.totalClans);
 document.getElementById('kpi-clans-note').textContent=number(counts.active||0)+' đang hoạt động · '+number(counts.suspended||0)+' tạm khóa';
 document.getElementById('kpi-members').textContent=number(m.totalMembers);
 document.getElementById('kpi-users').textContent=number(m.activeAccounts);
 document.getElementById('kpi-users-note').textContent=number(m.activeMemberships)+' lượt cấp quyền trong các dòng họ';
 document.getElementById('kpi-content').textContent=number((m.totalArchives||0)+(m.totalPosts||0));
 document.getElementById('kpi-content-note').textContent=number(m.totalArchives)+' tư liệu · '+number(m.totalPosts)+' bài viết';
 const statuses=[['Đang hoạt động','active'],['Chờ kích hoạt','pending'],['Tạm khóa','suspended'],['Đã lưu trữ','archived']];
 const total=Math.max(1,Number(m.totalClans)||0);
 document.getElementById('status-chart').innerHTML=statuses.map(([label,key])=>'<div class="status-row"><span>'+label+'</span><div class="track"><div class="fill '+key+'" style="width:'+Math.min(100,(Number(counts[key])||0)/total*100)+'%"></div></div><strong class="status-count">'+number(counts[key])+'</strong></div>').join('');
 const health=[
  ['Không gian có dữ liệu thành viên',number(m.clansWithMembers)+' / '+number(m.totalClans)],
  ['Thành viên có tọa độ bản đồ',number(m.membersWithLocation)],
  ['Điểm mộ phần & di sản',number(m.mapFeatures)],
  ['Google Sheets đã cấu hình',number(m.sheetsConfigured)]
 ];
 document.getElementById('health-list').innerHTML=health.map(([label,value])=>'<div class="health-item"><span>'+label+'</span><strong>'+value+'</strong></div>').join('');
}
function renderClans(clans){
 const root=document.getElementById('clans');
 document.getElementById('clan-count').textContent=number(clans.length)+' không gian';
 if(!clans.length){root.innerHTML='<div class="empty">Chưa có dòng họ nào. Hãy tạo không gian đầu tiên.</div>';return}
 root.innerHTML=clans.map(c=>{
  const id=escapeHtml(c._id),status=escapeHtml(c.status||'pending'),stats=c.stats||{};
  const statusLabel={active:'Đang hoạt động',pending:'Chờ kích hoạt',suspended:'Tạm khóa',archived:'Đã lưu trữ'}[status]||status;
  return '<article class="clan-card"><div class="clan-head"><div><h3>'+escapeHtml(c.name)+'</h3><div class="slug">'+escapeHtml(c.slug)+'</div></div><span class="pill '+status+'">'+statusLabel+'</span></div>'+
   '<p class="clan-description">'+escapeHtml(c.description||'Chưa có mô tả')+'</p>'+
   '<div class="clan-metrics"><div class="clan-metric"><strong>'+number(stats.members)+'</strong><small>Thành viên</small></div><div class="clan-metric"><strong>'+number(stats.memberships)+'</strong><small>Tài khoản</small></div><div class="clan-metric"><strong>'+number(stats.archives)+'</strong><small>Tư liệu</small></div></div>'+
   '<div class="clan-config"><label for="sheet-'+id+'">GOOGLE SHEETS RIÊNG</label><p class="sheet-help">Dán ID bảng tính. Hệ thống sẽ kiểm tra quyền truy cập và xác nhận có đủ hai sheet Data, dData trước khi lưu. Tài khoản dịch vụ cần được chia sẻ quyền Người chỉnh sửa.</p><input id="sheet-'+id+'" value="'+escapeHtml(c.googleSheets?.spreadsheetId||'')+'" placeholder="Dán Spreadsheet ID" autocomplete="off"><div class="actions"><button class="secondary" data-sheet-save="'+id+'">Lưu và kiểm tra kết nối</button></div><p class="sheet-status" id="sheet-status-'+id+'">'+(c.googleSheets?.enabled?'Đã lưu ID cấu hình. Hãy kiểm tra kết nối lại nếu vừa thay đổi quyền chia sẻ.':'Chưa kết nối')+'</p></div>'+
   '<div class="actions"><button class="secondary" data-members="'+id+'">Tài khoản & phân quyền</button><button class="secondary" data-workspace="'+id+'">Mở không gian</button><button class="'+(status==='active'?'danger':'secondary')+'" data-status="'+id+'" data-next="'+(status==='active'?'suspended':'active')+'">'+(status==='active'?'Tạm khóa':'Kích hoạt')+'</button></div><div class="data-management"><div class="data-management-title">QUẢN LÝ DỮ LIỆU · CHỈ SUPER ADMIN</div><div class="actions"><button class="secondary" data-manage-clan="'+id+'" data-manage-mode="members">Xóa dữ liệu thành viên</button><button class="danger" data-manage-clan="'+id+'" data-manage-mode="all">Xóa toàn bộ dữ liệu</button><button class="danger" data-manage-clan="'+id+'" data-manage-mode="clan">Xóa dòng họ</button></div><p class="sheet-help">Mỗi thao tác đều tải bản sao lưu JSON trước khi yêu cầu xác nhận. Tài khoản người dùng không bị xóa; tệp ngoài như ảnh Cloudinary không nằm trong bản sao lưu này.</p></div><div id="members-'+id+'" class="members-box" hidden></div></article>';
 }).join('');
}
async function load(){
 const reload=document.getElementById('reload');reload.disabled=true;setMessage('Đang cập nhật dữ liệu nền tảng…');
 try{
  const [overview,clanData]=await Promise.all([api('/overview'),api('/clans')]);
  renderOverview(overview);renderClans(clanData.clans||[]);setMessage('Dữ liệu vừa được cập nhật.');
 }catch(e){setMessage(e.message,true)}
 finally{reload.disabled=false}
}
document.getElementById('create-form').addEventListener('submit',async e=>{
 e.preventDefault();const button=e.submitter;button.disabled=true;
 try{const data=await api('/clans',{method:'POST',body:JSON.stringify({name:document.getElementById('clan-name').value,slug:document.getElementById('clan-slug').value,description:document.getElementById('clan-description').value})});setMessage('Đã tạo dòng họ '+data.clan.name);e.target.reset();document.getElementById('create-card').classList.remove('open');await load()}
 catch(err){setMessage(err.message,true)}finally{button.disabled=false}
});
document.getElementById('clans').addEventListener('click',async e=>{
 const sheet=e.target.closest('[data-sheet-save]'),status=e.target.closest('[data-status]'),member=e.target.closest('[data-members]');
 try{
  if(sheet){const id=sheet.dataset.sheetSave;sheet.disabled=true;const status=document.getElementById('sheet-status-'+id);if(status)status.textContent='Đang kiểm tra quyền truy cập và cấu trúc Data/dData…';try{const result=await api('/clans/'+id+'/google-sheets',{method:'PATCH',body:JSON.stringify({spreadsheetId:document.getElementById('sheet-'+id).value.trim()})});const detail=(result.verification?.sheets||[]).map(item=>item.name+': '+item.columns+' cột').join(' · ');if(status)status.textContent='Đã kết nối: '+(result.verification?.title||'Google Sheets')+' · '+detail;setMessage(result.message||'Đã kiểm tra và lưu cấu hình.')}catch(error){if(status)status.textContent='Chưa lưu: '+error.message;throw error}finally{sheet.disabled=false}}
  if(status){await api('/clans/'+status.dataset.status+'/status',{method:'PATCH',body:JSON.stringify({status:status.dataset.next})});setMessage('Đã cập nhật trạng thái dòng họ.');await load()}
  if(member){const id=member.dataset.members,box=document.getElementById('members-'+id);box.hidden=false;box.innerHTML='<p class="meta">Đang tải danh sách…</p>';const data=await api('/clans/'+id+'/memberships');const rows=(data.memberships||[]).map(m=>'<div class="member-row">'+escapeHtml(m.userId?.email||'Chưa liên kết email')+' — '+escapeHtml(m.userId?.displayName||m.userId?.username||'Tài khoản')+' · '+escapeHtml(m.role)+(m.inputBranch?' · Chi '+escapeHtml(m.inputBranch):'')+' · '+escapeHtml(m.status)+'</div>').join('');box.innerHTML=rows+'<p class="meta">Người dùng phải đăng nhập Google ít nhất một lần trước khi được cấp quyền.</p><form data-add="'+id+'"><input type="email" name="email" required placeholder="Google email đã xác minh"><select name="role"><option value="viewer">Người xem</option><option value="editor">Biên tập viên</option><option value="clan_owner">Chủ dòng họ</option></select><select name="inputBranch"><option value="">Toàn dòng họ</option><option value="1">Chi 1</option><option value="2">Chi 2</option><option value="3">Chi 3</option><option value="4">Chi 4</option></select><button type="submit">Cấp quyền</button></form>'}
 }catch(err){setMessage(err.message,true)}
});
document.getElementById('clans').addEventListener('submit',async e=>{
 const form=e.target.closest('[data-add]');if(!form)return;e.preventDefault();
 try{await api('/clans/'+form.dataset.add+'/memberships',{method:'POST',body:JSON.stringify({email:form.email.value,role:form.role.value,inputBranch:form.inputBranch.value})});setMessage('Đã cấp quyền thành công.');form.reset();document.querySelector('[data-members="'+form.dataset.add+'"]').click()}catch(err){setMessage(err.message,true)}
});
document.getElementById('clans').addEventListener('click',e=>{
 const open=e.target.closest('[data-workspace]');if(!open)return;const clanId=open.dataset.workspace;
 api('/me/select-clan',{method:'POST',body:JSON.stringify({clanId})}).then(session=>{if(!session.success||!session.token)throw new Error(session.message||'Không thể mở không gian.');localStorage.setItem('token',session.token);localStorage.setItem('activeClanId',clanId);localStorage.setItem('activeClanName',open.closest('.clan-card')?.querySelector('h3')?.textContent||'');localStorage.setItem('userRole',session.role||'owner');localStorage.setItem('inputBranch',session.inputBranch||'');location.href='/'}).catch(err=>setMessage(err.message,true));
});
document.getElementById('show-create').onclick=()=>{document.getElementById('create-card').classList.toggle('open');document.getElementById('clan-name').focus()};
document.getElementById('cancel-create').onclick=()=>document.getElementById('create-card').classList.remove('open');
document.getElementById('reload').onclick=load;
document.getElementById('logout').onclick=()=>{['token','userRole','userName','inputBranch'].forEach(k=>localStorage.removeItem(k));location.href='/login.html'};
load();
document.getElementById('clans').addEventListener('click',e=>{
 const button=e.target.closest('[data-manage-clan]');if(!button)return;
 runClanDeletion(button);
});

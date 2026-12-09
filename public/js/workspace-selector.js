(async function(){
 const token=localStorage.getItem('token');
 if(!token){location.replace('/login.html');return;}
 const list=document.getElementById('list');
 const heading=document.getElementById('heading');
 const intro=document.getElementById('intro');
 const error=document.getElementById('error');
 const createCard=document.getElementById('create-card');
 const createForm=document.getElementById('create-form');
 const createButton=document.getElementById('create-button');
 const roles={clan_owner:'Chủ dòng họ',editor:'Biên tập viên',viewer:'Người xem'};

 function saveSession(session,clan){
  localStorage.setItem('token',session.token);
  localStorage.setItem('activeClanId',String(clan._id));
  localStorage.setItem('activeClanName',clan.name||'');
  localStorage.setItem('userRole',session.role||'viewer');
  localStorage.setItem('inputBranch',session.inputBranch||'');
  location.replace('/');
 }

 async function enterClan(clan,button){
  if(button){button.disabled=true;button.textContent='Đang truy cập…';}
  error.textContent='';
  try{
   const selected=await fetch('/api/platform/me/select-clan',{
    method:'POST',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify({clanId:String(clan._id)})
   });
   const session=await selected.json().catch(()=>({}));
   if(!selected.ok||!session.success||!session.token)throw Error(session.message||'Không thể mở không gian dòng họ.');
   saveSession(session,clan);
  }catch(e){
   error.textContent=e.message||'Không thể mở không gian dòng họ.';
   if(button){button.disabled=false;button.textContent='Truy cập';}
  }
 }

 createForm.addEventListener('submit',async event=>{
  event.preventDefault();
  const name=document.getElementById('clan-name').value.trim();
  const description=document.getElementById('clan-description').value.trim();
  if(!name){error.textContent='Vui lòng nhập tên dòng họ.';return;}
  createButton.disabled=true;
  createButton.textContent='Đang tạo dòng họ…';
  error.textContent='';
  try{
   const response=await fetch('/api/platform/me/clans',{
    method:'POST',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify({name,description})
   });
   const result=await response.json().catch(()=>({}));
   if(!response.ok||!result.success||!result.token||!result.clan){
    throw Error(result.message||'Không thể tạo dòng họ.');
   }
   saveSession({token:result.token,role:result.role||'owner',inputBranch:result.inputBranch||''},result.clan);
  }catch(e){
   error.textContent=e.message||'Không thể tạo dòng họ.';
   createButton.disabled=false;
   createButton.textContent='Tạo dòng họ và truy cập';
  }
 });

 try{
  const response=await fetch('/api/platform/me/clans',{headers:{Authorization:'Bearer '+token}});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.success)throw Error(data.message||'Không thể tải danh sách dòng họ.');
  if(data.isSuperAdmin){location.replace('/platform.html');return;}
  const clans=Array.isArray(data.clans)?data.clans:[];
  if(!clans.length){
   heading.textContent='Bạn chưa tham gia dòng họ nào';
   intro.textContent='Tài khoản đã được xác thực. Bạn có thể tạo một không gian gia phả mới và trở thành Chủ dòng họ.';
   createCard.hidden=false;
   error.textContent='';
   return;
  }
  // A single membership needs no workspace-selection screen: establish the
  // clan-scoped session on the server, then go straight to the application.
  if(clans.length===1){
   heading.textContent='Đang mở không gian gia phả…';
   intro.textContent='Bạn chỉ có một không gian được cấp quyền. Hệ thống sẽ tự động truy cập.';
   await enterClan(clans[0],null);
   return;
  }

  // Multiple memberships require an explicit choice. Put the last-used space
  // first and mark it, but never silently enter one when several are available.
  const lastClanId=localStorage.getItem('activeClanId')||'';
  clans.sort((a,b)=>Number(String(b._id)===lastClanId)-Number(String(a._id)===lastClanId));
  heading.textContent='Chọn không gian dòng họ';
  intro.textContent='Tài khoản của bạn có quyền truy cập nhiều dòng họ. Hãy chọn không gian muốn mở.';
  list.replaceChildren();
  clans.forEach(clan=>{
   const card=document.createElement('section');card.className='clan';
   const info=document.createElement('div');
   const title=document.createElement('h2');
   const meta=document.createElement('small');
   const button=document.createElement('button');
   title.textContent=clan.name||'Dòng họ';
   if(String(clan._id)===lastClanId){
    const recent=document.createElement('span');recent.className='recent';recent.textContent='Truy cập gần đây';title.append(recent);
   }
   meta.textContent=(clan.slug||'')+' · '+(roles[clan.membershipRole]||'Thành viên')+(clan.inputBranch?' · Chi '+clan.inputBranch:'');
   info.append(title,meta);
   button.type='button';button.textContent='Truy cập';
   button.addEventListener('click',()=>enterClan(clan,button));
   card.append(info,button);list.append(card);
  });
 }catch(e){
  if(!list.children.length)list.textContent='';
  error.textContent=e.message||'Đã xảy ra lỗi khi xác định không gian.';
 }


})();

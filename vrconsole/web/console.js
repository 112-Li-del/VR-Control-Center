'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={
 key:'M14 7a4 4 0 1 0 4 4 4 4 0 0 0-4-4z M11 14l-7 7H2v-3l7-7',eye:'M2 12q10-14 20 0-10 14-20 0z M12 9a3 3 0 1 0 .1 0z',
 tunnel:'M2 20v-5a10 10 0 0 1 20 0v5 M6 20v-5a6 6 0 0 1 12 0v5 M9 20l2-5m4 5-2-5',
 video:'M3 5h18v13H3z M9 21h6 M10 9l5 3-5 3z',join:'M4 7h7v8H4z M8 15v3h10v-4m-4-6h7m-3.5-3.5v7',
 car:'M3 15l2-7h13l3 7v4h-2m-14 0H3v-4h18 M7 19h10 M6 16h2m8 0h2',
 panel:'M3 4h18v16H3z M9 4v16', play:'M7 4l13 8-13 8z',pause:'M7 5v14m9-14v14',stop:'M5 5h14v14H5z',
 headset:'M3 8q0-2 3-2h12q3 0 3 2l1 8q0 2-3 2h-3l-3-3h-2l-3 3H5q-3 0-3-2z M6 10h3m6 0h3',
 users:'M4 21v-2a6 6 0 0 1 12 0v2 M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 6q5 1 2 6m0 3q3 2 3 5',
 logs:'M5 3h14v18H5z M8 8h8m-8 4h8m-8 4h5',settings:'M3 7h6m4 0h8M3 17h11m4 0h3 M9 4v6h4V4z M14 14v6h4v-6z',
 back:'M20 12H4m6-6-6 6 6 6',logout:'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
 copy:'M8 8h12v13H8z M16 5V3H3v13h2',plus:'M12 4v16M4 12h16',forward:'M12 20V4m-7 7 7-7 7 7',
 down:'M12 4v16m-7-7 7 7 7-7',left:'M20 12H4m7-7-7 7 7 7',right:'M4 12h16m-7-7 7 7-7 7',
 theme:'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18z M12 3v18',info:'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18z M12 11v6m0-10v1'
};
paths.battery='M3 7h16v10H3z M22 10v4m-16-4v4m4-4v4m4-4v4';
paths.more='M5 12h1m6 0h1m6 0h1';
paths.check='M5 12l4 4L19 6';
paths.volumeLow='M4 9h4l5-4v14l-5-4H4z M17 10q2 2 0 4';
paths.volumeHigh='M3 9h4l5-4v14l-5-4H3z M16 9q3 3 0 6m3-9q6 6 0 12';
const icon=k=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg>`;
document.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon));
const names={video:'视频播放',join:'接入新设备',car:'小车控制',profile:'个人信息',users:'账号管理',logs:'操作日志',theme:'外观',about:'关于'};
const actions={play:'播放',pause:'暂停',stop:'停止'};
const states={idle:'待机',playing:'播放中',paused:'已暂停',waiting:'等待上报'};
const directions={forward:'前进',back:'后退',left:'向左',right:'向右',stop:'停止'};
let session=null,setup=false,page='video',lastModule='video',filter='all',selected='',snapshot=null,signature='',polling=false,revision=0;
let users=[],logs=[],query={},editing=null,speed=35,held=null,seq=0,connected=true;
const roleNames={admin:'管理员',guest:'访客'};
const roleHelp={admin:'全部功能：播放、小车模拟控制、设备接入、片库管理、主题管理、账号管理、日志导出及系统外观。',guest:'仅允许播放：主题选片、本机预览及头显播放 / 暂停 / 停止；视频、主题、账户、配置和小车控制仅限管理员。'};
const admin=()=>session?.role==='admin', control=()=>['admin','guest'].includes(session?.role);
const pageAllowed=p=>Boolean(session)&&Object.hasOwn(names,p)&&(p==='video'||admin());
const pageName=p=>names[p];
const adminActions=new Set(['users','logs','create','edit','delete','unlock','export','videoAdd','videoEdit','videoDelete','uploadVideo','setTheme','setMotionPreference','themeCreate','themeDelete','cart','addHeadset','pairHeadset','removeHeadset','transferFilm']);
const controlActions=new Set(['videos','command','previewVideo','syncPlay']);
let authMode='login',loginLockedUntil=0,loginLockTimer=0,loginBusy=false,loginReady=false,loginAccountVersion=0;
const accountLocks=new Map();
// Match SQLite NOCASE for ASCII account names without changing non-ASCII names.
const lockKey=name=>String(name).trim().replace(/[A-Z]/g,c=>c.toLowerCase());
function updateLoginButton(){$('enter').disabled=!loginReady||loginBusy||(authMode==='login'&&loginLockedUntil>Date.now()/1000)}
function clearLoginLock(){clearInterval(loginLockTimer);loginLockTimer=0;loginLockedUntil=0;$('lockCountdown').textContent='';$('lockCountdown').hidden=true;updateLoginButton()}
function showLoginLock(until){
 clearLoginLock();loginLockedUntil=Number(until)||0;
 const tick=()=>{
  const remaining=Math.max(0,Math.ceil(loginLockedUntil-Date.now()/1000));
  if(!remaining){clearLoginLock();$('notice').textContent='锁定时间已结束，请重新登录。';return}
  $('lockCountdown').hidden=false;$('lockCountdown').textContent=`账号已锁定，剩余 ${String(Math.floor(remaining/60)).padStart(2,'0')}:${String(remaining%60).padStart(2,'0')} 后可重试。`;updateLoginButton();
 };
 loginLockTimer=setInterval(tick,1000);tick();
}
function resetPasswords(){
 $('password').value=$('repeat').value='';$('caps').hidden=true;
 document.querySelectorAll('[data-password]').forEach(b=>{$(b.dataset.password).type='password';b.setAttribute('aria-pressed','false');b.setAttribute('aria-label','显示密码')});
}
function loginAccountChanged(){
 loginAccountVersion++;clearLoginLock();$('notice').textContent='';$('notice').classList.remove('success');
 const until=accountLocks.get(lockKey($('name').value));if(authMode==='login'&&until>Date.now()/1000)showLoginLock(until);
}
function renderAuth(){
 const creating=setup||authMode==='register';
 $('authModes').hidden=setup;$('repeatBox').hidden=!creating;$('repeat').required=creating;$('repeat').disabled=!creating;
 $('password').minLength=creating?6:1;$('password').autocomplete=creating?'new-password':'current-password';
 $('enter').textContent=setup?'创建并登录':creating?'注册访客账号':'登录';
 $('loginTitle').textContent=setup?'初始化管理员':creating?'注册账号':'账号登录';
 $('loginMode').setAttribute('aria-pressed',String(authMode==='login'));$('registerMode').setAttribute('aria-pressed',String(authMode==='register'));
 $('loginRole').disabled=creating;if(creating)$('loginRole').value=setup?'admin':'guest';
 $('roleHelp').textContent=(setup?'空账号库仅可创建首位管理员。':creating?'注册仅创建访客，不会自动登录；其他角色由管理员分配。':'身份须与账号角色一致。')+' '+roleHelp[$('loginRole').value];
 updateLoginButton();
}
function changeAuth(mode){if(setup||mode===authMode)return;authMode=mode;resetPasswords();loginAccountChanged();renderAuth()}
$('loginMode').onclick=()=>changeAuth('login');$('registerMode').onclick=()=>changeAuth('register');
$('loginRole').onchange=()=>{resetPasswords();loginAccountChanged();renderAuth()};
$('name').addEventListener('input',loginAccountChanged);$('name').addEventListener('change',loginAccountChanged);
for(const id of ['password','repeat'])$(id).addEventListener('input',loginAccountChanged);
const settings=()=>!['video','join','car'].includes(page);
const button=(text,act,attrs='',cls='')=>`<button class="${cls}" data-act="${act}" ${attrs}>${text}</button>`;
const nav=(p,k,label)=>button(icon(k)+esc(label),'nav',`data-page="${p}"`,'navrow '+(page===p?'active':''));
function showError(message){
 const field=$('library').open?'filmError':$('modal').open?'formError':session?'foot':'notice';
 if(field==='foot'&&$(field).textContent!==message)showToast(message,'error');
 $(field).textContent=message;
}
async function api(action,data={}){
 if(adminActions.has(action)&&!admin())throw Error('仅管理员可执行此操作');
 if(controlActions.has(action)&&!control())throw Error('请以管理员或访客身份登录');
 if(action==='command'&&!Object.hasOwn(actions,data.action)&&!['volume','seek'].includes(data.action))throw Error('未知的头显操作');
 const token=session?.token||'',r=await pywebview.api.request(action,data,token);
 if(token && token!==session?.token)throw Error('会话已切换');
 if(r.error){if(r.login)leave();const error=Error(r.error);error.locked_until=r.locked_until;throw error}return r.value;
}
function closeMenu(){$('menu').hidden=true;$('avatar').setAttribute('aria-expanded','false')}
function leave(){resetLibrary();resetThemeDialog();cartHistory.length=0;lastCartEntry='';covers.clear();revealKey=false;joinStep=0;enrollId='';enrollAddress='';filmChoices.clear();globalFilm='';held=null;session=null;snapshot=null;users=[];logs=[];query={};selected='';filter='all';signature='';revision++;closeMenu();$('modal').close();$('modalForm').reset();$('fields').replaceChildren();$('desk').hidden=true;$('gate').hidden=false;
 $('removeHeadsetDialog').close();$('dispatchDialog').close();$('transferDialog').close();uncheckedDevices.clear();
 recentHeadsets.clear();copiedAddresses.clear();$('toast').replaceChildren();emergencyLatched=false;
 seekPointer=null;
 delete $('counts').dataset.counts;
 for(const context of volumeContexts.values())clearTimeout(context.timer);volumeContexts.clear();syncFilm='';syncError='';appliedSyncJob='';
 for(const id of ['menu','content','sideBody','actions'])$(id).replaceChildren();
 loginAccountVersion++;clearLoginLock();resetPasswords();authMode='login';renderAuth();$('notice').textContent='';$('notice').classList.remove('success');$('content').classList.remove('moving');$('name').focus()}
async function init(){loginReady=false;updateLoginButton();setup=await api('setupNeeded');authMode=setup?'setup':'login';loginAccountChanged();renderAuth();loginReady=true;updateLoginButton()}
$('loginForm').onsubmit=async e=>{
 e.preventDefault();if(!loginReady||loginBusy||(authMode==='login'&&loginLockedUntil>Date.now()/1000))return;
 const accountVersion=loginAccountVersion,name=$('name').value.trim(),mode=authMode,role=setup?'admin':$('loginRole').value;
 const current=()=>accountVersion===loginAccountVersion&&mode===authMode&&name===$('name').value.trim();
 loginBusy=true;updateLoginButton();$('loginForm').setAttribute('aria-busy','true');$('notice').textContent='';$('notice').classList.remove('success');
 try{
  if(!name)throw Error('请输入账号');
  if(mode!=='login'&&$('repeat').value!==$('password').value)throw Error('两次密码不一致');
  if(!Object.hasOwn(roleNames,role))throw Error('请选择登录身份');
  const data={name,password:$('password').value};if(mode!=='register')data.role=role;
  const result=await api(mode==='setup'?'setup':mode==='register'?'register':'login',data);
  if(mode==='setup'){setup=false;if(!current()){authMode='login';loginAccountChanged();renderAuth()}}
  if(!current()){
   // A role/account/mode switch invalidates this result; never adopt its session.
   if(mode!=='register'&&result?.token)await pywebview.api.request('logout',{},result.token);
   return;
  }
  clearLoginLock();resetPasswords();
  if(mode==='register'){
   authMode='login';$('name').value=result.name;$('loginRole').value='guest';loginAccountChanged();renderAuth();
   $('notice').classList.add('success');$('notice').textContent='注册成功。请使用新账号，以访客身份登录。';$('password').focus();return;
  }
  if(!result?.token||result.role!==role){if(result?.token)await pywebview.api.request('logout',{},result.token);throw Error('登录角色验证失败，请重新登录。')}
  accountLocks.delete(lockKey(name));resetLibrary();resetThemeDialog();session=result;setup=false;authMode='login';$('notice').textContent='';
  $('gate').hidden=true;$('desk').hidden=false;$('avatar').innerHTML=`<span class="avatarMark">${esc(session.name.slice(0,2).toUpperCase())}</span><span class="avatarName">${esc(session.name)}</span><small>${esc(roleNames[session.role])}</small>`;
  $('avatar').title=session.name+' · '+roleNames[session.role];seq=0;page=lastModule='video';await navigate('video');
 }catch(e){
  if(Number(e.locked_until)>Date.now()/1000)accountLocks.set(lockKey(name),Number(e.locked_until));
  if(current()){
   $('notice').textContent=e.message;if(mode==='login'&&Number(e.locked_until)>Date.now()/1000)showLoginLock(e.locked_until);
   if(session)showError(e.message);
   if(document.documentElement.dataset.motion==='full')$('loginForm').animate([{transform:'translateX(-4px)'},{transform:'translateX(4px)'},{transform:'none'}],180);
  }else if(authMode==='login'&&name===$('name').value.trim()&&accountLocks.get(lockKey(name))>Date.now()/1000)showLoginLock(accountLocks.get(lockKey(name)));
 }finally{loginBusy=false;updateLoginButton();$('loginForm').removeAttribute('aria-busy')}
};
function showMenu(){
 stopMotion();if(!$('menu').hidden){closeMenu();return}
 $('menu').innerHTML=`<strong>${esc(session.name)} <small>${roleNames[session.role]||'未知角色'}</small></strong>`+
 (admin()?nav('users','users','账号管理')+nav('logs','logs','操作日志')+nav('profile','settings','设置'):'')+button(icon('logout')+'退出登录','logout');
 $('menu').hidden=false;$('avatar').setAttribute('aria-expanded','true');
}
function shell(){
 const modules=['video',...(admin()?['join','car']:[])];
 $('tools').innerHTML=modules.map(p=>button(icon(p),'nav',`data-page="${p}" title="${pageName(p)}" aria-label="${pageName(p)}" ${page===p?'aria-current="page"':''}`,page===p?'active':'')).join('');
 $('tools').style.setProperty('--tool',Math.max(0,modules.indexOf(page)));$('tools').style.setProperty('--visible',modules.includes(page)?1:0);
 $('counts').hidden=page!=='video';$('title').textContent=pageName(page);$('actions').innerHTML='';$('foot').textContent=settings()?'长江隧道智慧展厅 VR 综合控制系统':page==='car'?'模拟模式 · 未接入实体车辆':'WebSocket · 设备状态由客户端上报';
 const saved=readPreference(`sidebar.${page}`);
 setFolded(saved===null?page==='video':saved==='true');
 $('desk').dataset.page=page;
 if(settings()){
  $('sideBody').innerHTML=button(icon('back')+'返回应用','nav',`data-page="${lastModule}"`,'navrow')+'<p class="sectionName">设置</p>'+
    [['profile','users'],...(admin()?[['users','users'],['logs','logs'],['theme','theme']]:[]),['about','info']].map(([p,k])=>nav(p,k,names[p])).join('');
 }
}
async function navigate(to){
 if(!pageAllowed(to)||uploadInProgress)return;resetLibrary();resetThemeDialog();
 stopMotion();closeMenu();revision++;const version=revision;
 if(page==='join'&&to!=='join')revealKey=false;page=to;if(!settings())lastModule=to;
 signature='';$('content').scrollTop=0;shell();$('content').innerHTML='<div class="skeleton" aria-label="正在加载"></div>';
 if(!settings()){
  const hasStatus=Boolean(snapshot);
  if(hasStatus){draw();animateRoute(version)}
  await readStatus();if(!hasStatus)animateRoute(version);return
 }
 if(page==='users'){const rows=await api('users');if(version!==revision)return;users=rows}
 if(page==='logs'){const rows=await api('logs',query);if(version!==revision)return;logs=rows}
 if(version===revision){drawSettings();animateRoute(version)}
}
function matches(d){return filter==='all'||(filter==='online'?responsiveDevice(d):!responsiveDevice(d))}
const filmThemes=['隧道展示','桥梁展示'];
let globalFilm='',filmChoices=new Map(),libraryFilter=null,libraryLegacy=false,libraryView='list';
const uncheckedDevices=new Set();
const lastObservedReport=new Map(),reportClock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
let dispatchAction=null,syncFilm='',syncError='',startingSync=false,appliedSyncJob='';
const neo3VolumeSteps=15,volumeContexts=new Map();
const responsiveDevice=d=>d.online&&!d.stale;
const checkedDevices=()=>snapshot.devices.filter(d=>responsiveDevice(d)&&!uncheckedDevices.has(d.id));
let previewActive=false,libraryGeneration=0,mediaTicketQueue=Promise.resolve(),cancelCover=null,releaseProbe=null;
const availableThemes=()=>Array.isArray(snapshot?.themes)?snapshot.themes:filmThemes;
const filmCategory=v=>String(v.category??'');
function filmCategories(){return [...new Set([...availableThemes(),...(snapshot?.videos||[]).map(filmCategory)])]}
function filteredFilms(category){return (snapshot?.videos||[]).filter(v=>filmCategory(v)===category)}
function legacyFilms(){return (snapshot?.videos||[]).filter(v=>!availableThemes().includes(filmCategory(v)))}
const categoryLabel=category=>category||'未分类';
const libraryName=()=>libraryLegacy?'未归档影片':libraryFilter;
const filmDuration=v=>Number.isFinite(Number(v.duration))&&Number(v.duration)>0?filmTime(Number(v.duration)):'--:--';
function filmEmpty(category){return `<div class="emptyCover" role="status">${archArt}<div><b>「${esc(category)}」暂无影片</b><small>${admin()&&!libraryLegacy?'点击上方“上传视频”，影片将自动归入本主题。':admin()?'未归档影片已全部归档，可返回主题查看。':'请联系管理员上传影片。'}</small></div></div>`}
function filmCover(v){return `<span class="cover" data-cover="${esc(v.id)}">${archArt}<small class="coverFallback">${v.media_file?'暂无缩略图':'无本机片源'}</small></span>`}
function topicArt(index){
 const art=[
  '<path d="M36 112V77a84 58 0 0 1 168 0v35M57 112V77a63 42 0 0 1 126 0v35M79 112V77a41 27 0 0 1 82 0v35"/><path d="m96 114 17-38m31 38-17-38M20 119h200"/>',
  '<path d="M120 18 173 37v35c0 29-31 47-53 54-22-7-53-25-53-54V37z"/><path d="m94 69 18 18 36-39M35 104h22m126 0h22M40 89h12m136 0h12"/>',
  '<rect x="36" y="25" width="168" height="80" rx="9"/><path d="M94 123h52m-26-18v18M53 83l25-22 25 12 28-30 23 17 28-19"/><path d="M52 94h136"/><circle cx="78" cy="61" r="4"/><circle cx="131" cy="43" r="4"/>'
 ];
 return `<svg class="topicArt" viewBox="0 0 240 144" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${art[index]}</g></svg>`;
}
function refreshGlobalFilms(){const section=document.querySelector('.filmSection');if(section&&control())section.outerHTML=filmStrip()}
function stopPreview(){
 libraryGeneration++;previewActive=false;previewGeneration++;if(cancelCover)cancelCover();if(releaseProbe)releaseProbe();
 const player=$('filmPreview');if(player){player.onerror=player.onloadedmetadata=null;player.pause();player.removeAttribute('src');player.load()}
}
function resetLibrary(){
 stopPreview();libraryFilter=null;libraryLegacy=false;libraryView='list';
 $('library').close();$('filmPanel').replaceChildren();$('filmError').textContent='';
 $('library').removeAttribute('data-category');$('library').removeAttribute('data-view');
}
function queuePreview(id,current){
 const pending=mediaTicketQueue.catch(()=>{}).then(()=>current()?api('previewVideo',{id}):null);
 mediaTicketQueue=pending.catch(()=>{});return pending;
}
function openTheme(category,legacy=false){
 if(!control()||page!=='video'||(!legacy&&!availableThemes().includes(category)))return;
 libraryFilter=legacy?null:category;libraryLegacy=legacy;showLibrary();
}
const filmTime=s=>[Math.floor(s/60),s%60].map(n=>String(n).padStart(2,'0')).join(':');
const findFilm=id=>snapshot?.videos.find(v=>v.id===id);
function chosenFilm(d){
 const id=filmChoices.get(d.id);
 return findFilm(id)?id:'';
}
function selectGlobal(id){
 const film=findFilm(id),devices=checkedDevices();
 if(!film||!control())return;
 if(!devices.length){showToast('请先勾选在线设备');return}
 confirmDispatch('下发影片',`将《${film.title}》下发到已选 ${devices.length} 台设备`,'确认下发',()=>{
  for(const d of devices)if(snapshot.devices.some(current=>current.id===d.id&&responsiveDevice(current)))filmChoices.set(d.id,id);
  globalFilm=id;signature='';draw();if($('library').open)showLibrary();
 });
}
function themeCard(category,index){
 const photo=category==='隧道展示'?'topicPhotoTunnel':category==='桥梁展示'?'topicPhotoBridge':'';
 const custom=readPreference('themeCover.'+category);
 const image=custom&&/^data:image\/webp;base64,[a-z0-9+/=]+$/i.test(custom)?`<img alt="" src="${custom}">`:'';
 const menu=admin()?`<details class="topicMenu"><summary aria-label="${esc(category)}主题选项">···</summary><div class="inlineMenu">${['renameTheme','themeCover','deleteTheme'].map((act,i)=>button(['重命名','更换封面','删除'][i],act,`data-category="${esc(category)}"`)).join('')}</div></details>`:'';
 const cover=image||(photo?'':topicArt(index%3));
 return `<article class="topicEntry">${button(`<span class="topicCover topicCover${index%3} ${photo}">${cover}</span><span class="topicInfo"><b>${esc(category)}</b><small>${filteredFilms(category).length} 部影片</small></span>`,'openTheme',`data-category="${esc(category)}" aria-haspopup="dialog"`,'topicCard')}${menu}</article>`;
}
function filmStrip(){
 const themes=availableThemes();
 const unfiled=legacyFilms();
 return `<section class="filmSection selectionPanel" aria-labelledby="themeSectionTitle">
 <div class="themeToolbar"><h2 id="themeSectionTitle">主题片库</h2><div class="actions">${unfiled.length?button('整理未归档影片','legacyLibrary','','legacyLibrary'):''}${admin()?button(icon('plus')+'新建主题','createTheme'):''}</div></div>
 ${themes.length?`<div class="topicScroller" id="globalFilmCards">${themes.map(themeCard).join('')}</div>`:'<p class="muted">暂无主题</p>'}</section>`;
}
function deviceFilm(d){
 const actual=findFilm(d.content_id),choice=chosenFilm(d);
 const progress=responsiveDevice(d)&&Number.isInteger(d.seconds)&&d.duration>0;
 const title=d.content_id?(actual?.title||d.content_id):'未上报';
 const draggable=control()&&d.can_seek&&d.content_id&&d.duration>1;
 const current=Math.min(d.seconds,d.duration);
 const bar=draggable?`<div class="reportedProgress seekTrack" style="--played:${current/d.duration}"><span aria-hidden="true"></span><input type="range" min="0" max="${d.duration-1}" step="1" value="${Math.min(current,d.duration-1)}" data-seek-device="${esc(d.id)}" data-content-id="${esc(d.content_id)}" aria-label="${esc(d.id)} 跳转播放进度" aria-valuetext="${filmTime(current)}" title="拖动后松开，跳到指定时间"></div>`
  :`<div class="reportedProgress" role="progressbar" aria-label="播放进度" aria-valuemin="0" aria-valuemax="${d.duration}" aria-valuenow="${current}" style="--played:${current/d.duration}"><span></span></div>`;
 return `<label class="localFilm">影片<select data-film-device="${esc(d.id)}" aria-label="${esc(d.id)} 选择影片" ${responsiveDevice(d)?'':'disabled'}><option value="">请选择</option>${snapshot.videos.map(v=>`<option value="${esc(v.id)}" ${v.id===choice?'selected':''}>${esc(v.title)}</option>`).join('')}</select></label>
 <div class="filmStatus ${progress?'withProgress':''}">${progress?`${bar}<time><span data-time="${esc(d.id)}">${filmTime(d.seconds)}</span> / ${filmTime(d.duration)}</time>`:`<small>${esc(title)}</small>`}</div>`;
}
let seekPointer=null;
document.addEventListener('pointerdown',e=>{
 if(e.target.matches('[data-seek-device]')&&e.isPrimary&&e.button===0)seekPointer={slider:e.target,id:e.pointerId};
});
for(const event of ['pointerup','pointercancel'])window.addEventListener(event,e=>{
 if(e.pointerId===seekPointer?.id)seekPointer=null;
});
function paintProgress(bar,clock,seconds,duration){
 const slider=bar.querySelector('input');
 const position=Math.min(seconds,duration);
 bar.style.setProperty('--played',position/duration);
 clock.textContent=filmTime(position);
 if(slider){
  slider.value=Math.min(position,Number(slider.max));
  slider.setAttribute('aria-valuetext',filmTime(position));
 }else bar.setAttribute('aria-valuenow',position);
}
document.addEventListener('input',e=>{
 const slider=e.target;
 if(!slider.matches('[data-seek-device]'))return;
 const status=slider.closest('.filmStatus');
 paintProgress(slider.parentElement,status.querySelector('[data-time]'),slider.valueAsNumber,Number(slider.max)+1);
});
document.addEventListener('change',async e=>{
 const slider=e.target;
 if(!slider.matches('[data-seek-device]')||!control())return;
 try{
  await api('command',{action:'seek',target:slider.dataset.seekDevice,content_id:slider.dataset.contentId,seconds:slider.valueAsNumber});
  await readStatus();
 }catch(error){showError(error.message);draw()}
});
function showLibrary(){
 if(!control()||page!=='video'||(!libraryLegacy&&!availableThemes().includes(libraryFilter)))return;
 stopPreview();libraryView='list';$('library').dataset.view='list';$('library').dataset.category=libraryLegacy?'':libraryFilter;
 const shown=libraryLegacy?legacyFilms():filteredFilms(libraryFilter);
 $('libraryTitle').textContent=libraryName()+' · 片库';
 $('filmPanel').innerHTML=`<div class="sectionHead libraryToolbar">${button(icon('back')+'返回主题','closeLibrary','type="button"')}${admin()&&!libraryLegacy?button(icon('plus')+'上传视频','uploadFilm','type="button"','primary'):''}</div><p class="libraryHint">${libraryLegacy?'原类别影片保留；管理员可通过“编辑”修改主题归档。':'点击封面或标题在本程序预览；“选为播放影片”仅设置选择，不会启动头显。'}</p><div class="libraryGrid" id="libraryFilmCards">${shown.map(v=>{const attrs=`type="button" data-id="${esc(v.id)}" ${v.media_file?'':'disabled title="未上传本机视频，无法预览"'}`;return `<article class="libraryFilmCard${v.id===globalFilm?' picked':''}" data-library-film="${esc(v.id)}">${button(filmCover(v),'previewFilm',attrs+` aria-label="预览${esc(v.title)}"`,'filmPreviewCover')}<h3>${button(esc(v.title),'previewFilm',attrs,'filmPreviewTitle')}</h3><div class="spaced"><small>${esc(categoryLabel(filmCategory(v)))}</small><time>${filmDuration(v)}</time></div>${v.media_file?'':'<small>无本机片源 · 无法程序内预览</small>'}<p class="filmId">指令 ID：<code>${esc(v.id)}</code></p><div class="actions">${button(v.id===globalFilm?'已选为播放影片':'选为播放影片','pickFilm',`type="button" data-id="${esc(v.id)}" aria-pressed="${v.id===globalFilm}"`,'primary')}</div>${admin()?`<div class="actions filmMaintenance">${button('编辑','filmEdit',`type="button" data-id="${esc(v.id)}"`)}${button('删除','filmDelete',`type="button" data-id="${esc(v.id)}"`)}</div>`:''}</article>`}).join('')||filmEmpty(libraryName())}</div>`;
 $('filmError').textContent='';
 if(!$('library').open)$('library').showModal();
 thumbnails();
}
async function previewFilm(id){
 const film=findFilm(id);if(!control()||!film?.media_file||!$('library').open)return;
 if(!(libraryLegacy?legacyFilms():filteredFilms(libraryFilter)).some(v=>v.id===id))return;
 stopPreview();previewActive=true;libraryView='preview';$('library').dataset.view='preview';const version=libraryGeneration;
 const current=()=>previewActive&&version===libraryGeneration&&control()&&page==='video'&&$('library').open;
 $('filmError').textContent='';$('filmPanel').innerHTML=`<div class="sectionHead"><h3>${esc(film.title)}</h3>${button(icon('back')+'返回本主题','library','type="button"')}</div><p class="libraryHint">仅本机预览 · 不向头显下发播放命令</p><video id="filmPreview" controls playsinline preload="metadata" aria-label="${esc(film.title)} 本机预览"></video><p id="previewStatus" role="status">正在加载本机视频…</p>`;
 try{
  const url=await queuePreview(id,current);if(!current()||!url)return;
  const player=$('filmPreview');player.onerror=()=>{if(current()){$('previewStatus').textContent='';$('filmError').textContent='当前系统无法播放该编码，请使用 H.264 MP4 或 WebM。'}};
  player.onloadedmetadata=()=>{if(current())$('previewStatus').textContent='使用播放器播放键开始预览。'};player.src=url;
 }catch(error){if(current()){$('previewStatus').textContent='';$('filmError').textContent=error.message}}
}
function editFilm(mode,id,category=libraryFilter){
 if(!admin()||uploadInProgress||!$('library').open)return;
 const v=findFilm(id),isUpload=mode==='uploadFilm';
 if(isUpload&&(libraryLegacy||!availableThemes().includes(category)))return;
 if(!isUpload&&(!v||!['filmEdit','filmDelete'].includes(mode)))return;
 stopPreview();libraryView='form';$('library').dataset.view='form';
 const defaultCategory=category;
 $('filmError').textContent='';
 $('filmPanel').innerHTML=`<form id="filmForm" class="stack" data-mode="${mode}" data-original="${esc(id)}">`+
 (mode==='filmDelete'?`<p>确认从片库删除《${esc(v.title)}》？</p>`:
 `<label>影片名称<input name="title" required maxlength="120" value="${esc(v?.title)}"></label><label>片源指令 ID<input name="id" required maxlength="80" value="${esc(v?.id)}"></label>
 <label>${isUpload?'所属主题（固定）':'主题 / 原有分类'}<input name="category" ${isUpload?'readonly required':'required list="filmCategoryOptions"'} aria-describedby="filmCategoryHelp" maxlength="60" value="${esc(v?filmCategory(v):defaultCategory)}"></label><datalist id="filmCategoryOptions">${filmCategories().map(category=>`<option value="${esc(category)}"></option>`).join('')}</datalist><small id="filmCategoryHelp">${isUpload?'新上传影片自动归入当前主题，不能在此修改。':'可选择主题归档，也可保留原有分类；分类不能为空。'}</small><label>总时长（秒）<input name="duration" type="number" min="1" max="2147483647" step="1" required value="${esc(v?.duration)}"></label>`)+
 `<div class="actions">${button('取消','library','type="button"')}<button class="${mode==='filmDelete'?'danger':'primary'}">${mode==='filmDelete'?'确认删除':mode==='uploadFilm'?'上传并保存':'保存'}</button></div></form>`;
 if(mode==='uploadFilm'||mode==='filmEdit'){
  const form=$('filmForm');
  form.insertAdjacentHTML('afterbegin',`<label>${v?'替换视频（可选）':'选择视频文件'}<input id="videoFile" type="file" accept=".mp4,.webm" ${v?'':'required'}></label><small>${v?.filename?'当前文件：'+esc(v.filename):'支持 MP4、WebM，文件保存在中控电脑。'}</small><div id="uploadProgress" hidden><progress max="100" value="0"></progress> <span></span></div>`);
  if(!v){form.elements.namedItem('id').value='video_'+Array.from(crypto.getRandomValues(new Uint8Array(8)),n=>n.toString(16).padStart(2,'0')).join('')}
  $('videoFile').onchange=()=>{
   const file=$('videoFile').files[0];if(!file)return;
   if(!v)form.elements.namedItem('title').value=file.name.replace(/\.[^.]+$/,'').slice(0,120);
   if(releaseProbe)releaseProbe();
   const probe=document.createElement('video'),url=URL.createObjectURL(file);let timer;
   const release=()=>{clearTimeout(timer);probe.onloadedmetadata=probe.onerror=null;probe.pause();probe.removeAttribute('src');probe.load();URL.revokeObjectURL(url);if(releaseProbe===release)releaseProbe=null};
   releaseProbe=release;timer=setTimeout(release,5000);
   probe.preload='metadata';probe.onloadedmetadata=()=>{if(form.isConnected&&form.querySelector('input[type=file]').files[0]===file&&Number.isFinite(probe.duration))form.elements.namedItem('duration').value=Math.max(1,Math.ceil(probe.duration));release()};
   probe.onerror=release;probe.src=url;
  };
 }
}
let themeBusy=false,themeGeneration=0,themeDeleteName=null,themeRenameName=null;
function resetThemeDialog(){themeGeneration++;themeBusy=false;themeDeleteName=themeRenameName=null;$('themeDialog').close();$('themeForm').reset();$('themeForm').inert=false;$('saveTheme').disabled=false;$('themeError').textContent='';$('themeName').disabled=false;$('themeNameField').hidden=false;$('themeDeleteNotice').hidden=true;$('themeHelp').hidden=false;$('themeTitle').textContent='新建主题';$('saveTheme').textContent='创建主题';$('saveTheme').className='primary'}
function openThemeDialog(name=null,rename=false){
 if(!admin()||page!=='video'||(name!==null&&!availableThemes().includes(name)))return;
 resetThemeDialog();
 if(rename){themeRenameName=name;$('themeTitle').textContent='重命名主题';$('themeName').value=name;$('saveTheme').textContent='保存名称'}
 else if(name!==null){themeDeleteName=name;$('themeTitle').textContent='删除主题';$('themeName').disabled=true;$('themeNameField').hidden=true;$('themeHelp').hidden=true;$('themeDeleteNotice').hidden=false;$('themeDeleteNotice').textContent=`确认删除主题「${name}」？该主题的影片将保留为“未归档影片”，不会删除影片记录或本机视频文件。`;$('saveTheme').textContent='确认删除主题';$('saveTheme').className='danger'}
 $('themeDialog').showModal();(themeDeleteName===null?$('themeName'):$('themeForm').querySelector('[data-act=cancelTheme]')).focus();
}
async function renameTheme(previous,name){
 if(previous===name)return;
 await api('themeCreate',{name});
 const moved=[];
 try{
  for(const film of filteredFilms(previous)){await api('videoEdit',{...film,original:film.id,category:name});moved.push(film)}
  await api('themeDelete',{name:previous});
 }catch(error){
  const restored=await Promise.allSettled(moved.map(film=>api('videoEdit',{...film,original:film.id})));
  if(restored.some(result=>result.status==='rejected'))throw Error('部分影片未能恢复，请检查这两个主题');
  await api('themeDelete',{name});throw error;
 }
 const cover=readPreference(`themeCover.${previous}`);
 if(cover){try{writePreference(`themeCover.${name}`,cover)}catch{}}
}
$('themeCoverPicker').onchange=async e=>{
 const input=e.target,file=input.files[0],category=input.dataset.category;
 input.value='';if(!file||!admin())return;
 let bitmap;
 try{
  if(file.size>12000000)throw Error('封面文件须小于 12 MB');
  bitmap=await createImageBitmap(file);
  const canvas=document.createElement('canvas');canvas.width=240;canvas.height=135;
  const scale=Math.max(240/bitmap.width,135/bitmap.height),w=bitmap.width*scale,h=bitmap.height*scale;
  canvas.getContext('2d').drawImage(bitmap,(240-w)/2,(135-h)/2,w,h);
  writePreference(`themeCover.${category}`,canvas.toDataURL('image/webp',.8));refreshGlobalFilms();showToast('主题封面已更新');
 }catch(error){showError(error.message)}finally{bitmap?.close()}
};
$('themeDialog').addEventListener('cancel',e=>{if(themeBusy)e.preventDefault();else resetThemeDialog()});
$('themeForm').addEventListener('submit',async e=>{
 e.preventDefault();if(!admin()||themeBusy)return;
 const rename=themeRenameName,deleting=themeDeleteName!==null,name=deleting?themeDeleteName:$('themeName').value.trim(),version=themeGeneration,token=session.token;
 if(!name||Array.from(name).length>30||/[\u0000-\u001f\u007f-\u009f]/.test(name)){$('themeError').textContent='请输入 1–30 字主题名称，不得包含控制字符。';return}
 themeBusy=true;$('themeForm').inert=true;$('saveTheme').disabled=true;$('themeError').textContent='';
 try{
  if(rename)await renameTheme(rename,name);else await api(deleting?'themeDelete':'themeCreate',{name});
  if(version!==themeGeneration||token!==session?.token)return;
  signature='';await readStatus();
  if(version!==themeGeneration||token!==session?.token)return;
  resetThemeDialog();if(deleting)showToast('影片已保留在未归档影片中');else if(rename)showToast('主题已重命名');else openTheme(name);
 }
 catch(error){if(version===themeGeneration&&token===session?.token)$('themeError').textContent=error.message}
 finally{if(version===themeGeneration){themeBusy=false;$('themeForm').inert=false;$('saveTheme').disabled=false}}
});
let uploadInProgress=false;
function transferVideo(url,file){
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();xhr.open('PUT',url);const meter=$('uploadProgress');meter.hidden=false;
  const update=p=>{meter.querySelector('progress').value=p;meter.querySelector('span').textContent=p===100?'正在保存…':'上传 '+p+'%'};
  update(0);xhr.upload.onprogress=e=>update(Math.floor(e.loaded*100/file.size));
  xhr.onload=()=>{if(xhr.status===200)resolve();else{let msg='上传失败';try{msg=JSON.parse(xhr.responseText).error||msg}catch{}reject(Error(msg))}};
  xhr.onerror=()=>reject(Error('本机上传连接中断，请重试'));xhr.send(file);
 });
}
$('library').addEventListener('cancel',e=>{if(uploadInProgress){e.preventDefault();return}if(libraryView!=='list'){e.preventDefault();showLibrary()}else resetLibrary()});
$('library').addEventListener('close',()=>{if(!$('library').open)resetLibrary()});
document.addEventListener('change',e=>{
 const id=e.target.dataset.filmDevice;
 if(id&&control()){filmChoices.set(id,e.target.value);signature='';draw()}
 if(e.target.dataset.checkDevice){const set=e.target.checked?'delete':'add';uncheckedDevices[set](e.target.dataset.checkDevice)}
});
document.addEventListener('submit',async e=>{
 if(e.target.getAttribute('id')!=='filmForm')return;
 e.preventDefault();if(!admin()||uploadInProgress)return;const form=e.target,submit=e.submitter,token=session.token,version=libraryGeneration;submit.disabled=true;
 try{
 const data=Object.fromEntries(new FormData(form));data.original=form.dataset.original;
 if(form.dataset.mode==='uploadFilm'){if(libraryLegacy||!availableThemes().includes(libraryFilter))throw Error('请先进入有效主题');data.category=libraryFilter}
 if(data.duration)data.duration=Number(data.duration);
 const action={filmEdit:'videoEdit',filmDelete:'videoDelete'}[form.dataset.mode];
 const file=form.querySelector('input[type=file]')?.files[0];
 if(form.dataset.mode==='uploadFilm'&&!file)throw Error('请选择视频文件');
 uploadInProgress=true;form.inert=true;$('library').querySelector('[data-act=closeLibrary]').disabled=true;
 if(file){
  const url=await api('uploadVideo',{...data,filename:file.name,size:file.size});await transferVideo(url,file);
 }else{await api(action,data)}
 if(token===session?.token){await readStatus();if(version===libraryGeneration&&$('library').open)showLibrary()}
 }catch(err){if(token===session?.token&&version===libraryGeneration)$('filmError').textContent=err.message}finally{uploadInProgress=false;form.inert=false;submit.disabled=false;$('library').querySelector('[data-act=closeLibrary]').disabled=false}
});
const dot=d=>`<span class="dot ${d.online?(d.stale?'warn':d.state==='paused'?'paused':'on'):''}"></span>`;
const equalizer='<svg class="playingSignal" viewBox="0 0 16 14" aria-hidden="true"><path d="M3 12V3"/><path d="M8 12V3"/><path d="M13 12V3"/></svg>';
function badge(d){
 const status=d.online?(d.stale?'状态超时':d.state==='playing'?'播放中':d.state==='paused'?'已暂停':'在线'):d.pending?'待配对':'离线';
 const style=d.online?(d.stale?'warn':d.state==='paused'?'paused':d.state==='playing'?'good playing':'good'):'';
 return `<span class="badge ${style}">${style==='good playing'?equalizer:dot(d)}${status}</span>`;
}
const deviceName=d=>d.kind==='sim'?'模拟头显':'PICO Neo 3';
const deviceAlias=id=>readPreference('headsetAlias.'+id)||'';
const volumeReady=d=>responsiveDevice(d)&&Number.isInteger(d.volume_percent);
function eligible(d,a,filmId){
 if(!control()||!responsiveDevice(d))return false;
 if(a==='play')return Boolean(filmId)&&(d.state!=='playing'||d.content_id!==filmId);
 return a==='pause'?d.state==='playing':['playing','paused'].includes(d.state);
}
function commands(ds,id){
 return Object.keys(actions).map(action=>{
  const enabled=id?eligible(ds[0],action,chosenFilm(ds[0])):action==='stop'||ds.some(d=>action==='play'?responsiveDevice(d):eligible(d,action));
  return button(icon(action)+(id?'':'全部')+actions[action],'command',
   `data-command="${action}" data-id="${esc(id||'')}" ${enabled?'':'disabled'}`,
   action==='play'?'primary':!id&&action==='stop'?'danger emergencyStop':'');
 }).join('');
}
function deviceCard(d){
 const alias=deviceAlias(d.id),ready=responsiveDevice(d);
 const lastSeen=lastObservedReport.get(d.id);
 const subtitle=(alias?d.id+' · ':'')+deviceName(d)+(!d.online&&lastSeen?' · 最后在线 '+reportClock.format(lastSeen.at):'');
 const battery=ready&&Number.isInteger(d.battery)&&d.battery>=0&&d.battery<=100?`<span class="battery ${d.battery<=20?'paused':''}" aria-label="电量 ${d.battery}%">${icon('battery')}${d.battery}%</span>`:'';
 return `<article data-device="${esc(d.id)}" data-state="${d.stale?'stale':d.state}" class="card device ${d.online?'':'offline'} ${selected===d.id?'located':''}">
 <div class="deviceTop"><input type="checkbox" aria-label="选择 ${esc(d.id)}" data-check-device="${esc(d.id)}" ${ready&&!uncheckedDevices.has(d.id)?'checked':''} ${ready?'':'disabled'}><div class="deviceIdentity"><h3 title="${esc(alias||d.id)}">${esc(alias||d.id)}</h3><small>${esc(subtitle)}</small></div><div class="deviceMeta">${battery}${badge(d)}</div></div>
 ${deviceFilm(d)}
 ${volumeControl(d.id,[d])}
 <div class="actions transport">${commands([d],d.id)}</div></article>`;
}
function video(ds){
 const shown=ds.filter(matches),online=ds.filter(responsiveDevice),playing=online.filter(d=>d.state==='playing').length;
 const scroll=document.querySelector('.deviceViewport')?.scrollTop||0;
 $('actions').innerHTML=commands(ds,null);
 $('sideBody').innerHTML='<p class="sectionName">设备列表</p><div class="seg">'+[['all','全部',ds.length],['online','在线',online.length],['offline','离线',ds.length-online.length]].map(([f,n,c])=>button(n+' '+c,'filter',`data-filter="${f}"`,f===filter?'active':'')).join('')+'</div><p class="sectionName">已登记设备</p>'+
 shown.map(d=>button(esc(d.id)+badge(d),'select',`data-id="${esc(d.id)}"`,'navrow deviceNav '+(selected===d.id?'active':''))).join('');
 $('sideBody').querySelector('.seg').style.setProperty('--pos',['all','online','offline'].indexOf(filter));
 const counts=$('counts'),previous=counts.dataset.counts,next=online.length+':'+playing;
 if(previous!==next){
  const [wasOnline,wasPlaying]=(previous||'').split(':');
  counts.innerHTML=`在线 <b class="${previous&&wasOnline!==String(online.length)?'countChange':''}">${online.length}</b>/6 · 播放中 <b class="${previous&&wasPlaying!==String(playing)?'countChange':''}">${playing}</b>`;
  counts.dataset.counts=next;
 }
 $('content').innerHTML=filmStrip()+`<div class="sectionHead deviceHeading"><h2>设备调度 <small>${shown.length} 台</small></h2>${admin()?`<div class="actions">${button('传输影片','openTransfer')}${volumeControl('',online)}</div>`:''}</div>
 <div class="syncControls"><label>同步切片<select id="syncFilm"><option value="">选择影片</option>${snapshot.videos.map(film=>`<option value="${esc(film.id)}" ${film.id===syncFilm?'selected':''}>${esc(film.title)}</option>`).join('')}</select></label>${button('同步切换并播放','syncPlay','id="syncStart" disabled','primary')}<span id="syncResult" role="status"></span></div>
 <div class="deviceViewport"><div class="grid deviceGrid">${shown.length?shown.map(deviceCard).join(''):`<div class="card empty">${ds.length?'当前筛选下没有设备':'尚未接入头显'}${admin()&&!ds.length?nav('join','join','接入新设备'):''}</div>`}</div></div>`;
 document.querySelector('.deviceViewport').scrollTop=scroll;
 paintSync();
}
function confirmDispatch(title,help,label,action){
 dispatchAction=action;
 $('dispatchTitle').textContent=title;$('dispatchHelp').textContent=help;$('confirmDispatch').textContent=label;
 $('dispatchDialog').showModal();
}
$('cancelDispatch').onclick=()=>$('dispatchDialog').close();
$('dispatchForm').onsubmit=async e=>{
 e.preventDefault();const action=dispatchAction;dispatchAction=null;$('dispatchDialog').close();
 try{if(action)await action()}catch(error){showError(error.message)}
};
function volumeInfo(key,devices){
 const entries=devices.filter(volumeReady),values=new Set(entries.map(d=>d.volume_percent));
 const caption=key?'音量':'统一音量';
 const text=!entries.length?(key?'未上报':'暂无在线头显'):values.size===1?`${entries[0].volume_percent}%`:'各台不同';
 return {entries,caption,text};
}
function volumeControl(key,devices){
 const {entries,caption,text}=volumeInfo(key,devices);
 const context=volumeContexts.get(key);
 const percent=context&&Date.now()<context.holdUntil?context.last:entries[0]?.volume_percent||0;
 const level=Math.round(percent*neo3VolumeSteps/100);
 return `<div class="deviceVolume ${key?'':'groupVolume'}" data-volume-control="${esc(key)}"><small>${caption} <span data-volume-reading>${esc(text)}</span></small>
 ${admin()?`<div class="volumeSlider">${icon('volumeLow')}<div class="volumeRail" style="--volume-fill:${percent}%"><div class="volumeTrack" aria-hidden="true"></div><input type="range" min="0" max="${neo3VolumeSteps}" step="1" value="${level}" data-volume-input="${esc(key)}" aria-label="${key?esc(key)+' 音量':'统一音量'}" aria-valuetext="${percent}%" ${entries.length?'':'disabled'}></div>${icon('volumeHigh')}</div>`:''}</div>`;
}
function paintVolumeTrack(slider){
 const percent=Math.round(100*slider.valueAsNumber/neo3VolumeSteps);
 slider.closest('.volumeRail').style.setProperty('--volume-fill',`${percent}%`);
 slider.setAttribute('aria-valuetext',`${percent}%`);
 return percent;
}
function paintVolumeReadings(){
 for(const control of document.querySelectorAll('[data-volume-control]')){
  const key=control.dataset.volumeControl,context=volumeContexts.get(key);
  const info=volumeInfo(key,key?snapshot.devices.filter(d=>d.id===key):snapshot.devices);
  control.querySelector('[data-volume-reading]').textContent=info.text;
  const slider=control.querySelector('[data-volume-input]');
  if(!slider)continue;
  slider.disabled=!info.entries.length;
  if(slider!==volumePointer?.slider&&(!context||Date.now()>=context.holdUntil)&&info.entries.length){
   slider.value=Math.round(info.entries[0].volume_percent*neo3VolumeSteps/100);
   paintVolumeTrack(slider);
  }
 }
}
async function sendVolume(key,context){
 clearTimeout(context.timer);
 if(volumeContexts.get(key)!==context||context.sending||context.pending===null||context.token!==session?.token)return;
 const value=context.pending;
 context.pending=null;context.sending=true;
 try{
  const count=await api('command',{action:'volume',target:key||null,volume_percent:value});
  if(!count)throw Error('当前没有支持音量控制的在线头显');
  await readStatus();
 }catch(err){if(context.token===session?.token)showError(err.message)}
 finally{
  context.sending=false;
  if(context.pending!==null)void sendVolume(key,context);
 }
}
document.addEventListener('input',e=>{
 const slider=e.target,key=slider.dataset?.volumeInput;
 if(key===undefined||!admin())return;
 let context=volumeContexts.get(key);
 if(!context){context={token:session.token,pending:null,sending:false,timer:0};volumeContexts.set(key,context)}
 context.pending=context.last=paintVolumeTrack(slider);
 context.holdUntil=Date.now()+1600;
 clearTimeout(context.timer);context.timer=setTimeout(()=>sendVolume(key,context),130);
});
document.addEventListener('change',e=>{
 const key=e.target.dataset?.volumeInput,context=volumeContexts.get(key);
 if(context)void sendVolume(key,context);
 if(e.target.id==='syncFilm'){syncFilm=e.target.value;syncError='';paintSync()}
});
let volumePointer=null;
document.addEventListener('pointerdown',e=>{
 if(e.target.dataset?.volumeInput===undefined||e.target.disabled)return;
 const rail=e.target.closest('.volumeRail');
 volumePointer={id:e.pointerId,slider:e.target,rail};rail.classList.add('dragging');
});
window.addEventListener('pointermove',e=>{
 if(e.pointerId!==volumePointer?.id)return;
 const rail=volumePointer.rail,{left,right}=rail.getBoundingClientRect();
 const overshoot=e.clientX<left?e.clientX-left:Math.max(0,e.clientX-right);
 const stretch=Math.min(22,Math.sqrt(Math.abs(overshoot))*2);
 rail.style.setProperty('--volume-elastic',String(1+stretch/Math.max(1,right-left)));
 rail.style.setProperty('--volume-origin',overshoot<0?'right':'left');
});
for(const event of ['pointerup','pointercancel'])window.addEventListener(event,e=>{
 if(e.pointerId!==volumePointer?.id)return;
 volumePointer.rail.classList.remove('dragging');volumePointer.rail.style.removeProperty('--volume-elastic');
 volumePointer=null;
});
function paintSync(){
 const start=$('syncStart'),result=$('syncResult'),select=$('syncFilm');
 if(!start)return;
 const sync=snapshot.sync;
 const text={checking:'正在检查各台头显的片源',preparing:'片源齐全，正在预加载',scheduled:'已准备好，等待同步起播',playing:`${sync?.count||0} 台已开始播放`,failed:sync?.error};
 const label=syncError||(sync?text[sync.phase]:'');
 if(result.textContent!==label)result.textContent=label;
 select.disabled=startingSync||Boolean(sync?.active);
 start.disabled=select.disabled||!select.value||!snapshot.devices.some(d=>d.kind==='headset'&&responsiveDevice(d));
}
async function beginSync(){
 if(startingSync||!syncFilm)return;
 const token=session.token;
 startingSync=true;syncError='';paintSync();
 try{
  const batch=await api('syncPlay',{content_id:syncFilm});
  if(token===session?.token){snapshot.sync=batch;await readStatus()}
 }catch(error){if(token===session?.token)syncError=error.message}
 finally{startingSync=false;if(token===session?.token)paintSync()}
}
let startingTransfer=false,transferRender='';
const transferLabels={preparing:'准备中',sending:'接收中',verifying:'校验中',done:'已保存',failed:'传输失败',offline:'离线 · 已跳过',upgrade:'需升级 · 已跳过'};
function openTransfer(){
 if(!admin())return;
 const select=$('transferFilmId');
 const available=snapshot.videos.filter(film=>film.media_file?.toLowerCase().endsWith('.mp4'));
 select.replaceChildren(new Option('请选择影片',''),...available.map(film=>new Option(film.title,film.id)));
 const preselected=[globalFilm,snapshot.transfer?.content_id,available.length===1?available[0].id:''].find(id=>available.some(film=>film.id===id));
 if(preselected)select.value=preselected;
 $('transferError').hidden=true;$('transferDialog').showModal();paintTransfer();
}
function paintTransfer(){
 if(!$('transferDialog').open||!snapshot)return;
 const online=snapshot.devices.filter(d=>d.kind==='headset'&&responsiveDevice(d));
 const supported=online.filter(d=>d.film_transfer),supportedIds=new Set(supported.map(d=>d.id));
 const batch=snapshot.transfer,select=$('transferFilmId'),status=$('transferBatch'),retry=$('retryTransfer');
 $('transferReady').textContent=select.options.length===1?'片库里还没有可传输的 MP4 文件。':`${supported.length} 台在线头显可接收${online.length>supported.length?`，${online.length-supported.length} 台需升级 APK 1.4`:''}。`;
 $('startTransfer').disabled=startingTransfer||Boolean(batch?.active)||!select.value||!supported.length;
 const unfinished=batch?.devices.filter(d=>d.status!=='done')||[];
 retry.hidden=Boolean(batch?.active)||!unfinished.length;
 retry.disabled=startingTransfer||!unfinished.some(d=>supportedIds.has(d.id));
 status.hidden=!batch;
 const key=JSON.stringify(batch);
 if(key===transferRender)return;
 transferRender=key;
 status.innerHTML=batch?`<h3>${esc(batch.title)}</h3><ul class="transferRows">${batch.devices.map(device=>{
  const percent=Math.floor(100*device.received/batch.size);
  return `<li><strong>${esc(device.id)}</strong><span>${esc(transferLabels[device.status])}${device.error?` · ${esc(device.error)}`:''}</span>${['sending','verifying','done'].includes(device.status)?`<progress aria-label="${esc(device.id)} 接收进度" value="${device.received}" max="${batch.size}"></progress><small>${percent}%</small>`:''}</li>`;
 }).join('')}</ul>`:'';
}
async function startTransfer(retry){
 if(startingTransfer||!admin())return;
 const id=retry?snapshot.transfer?.content_id:$('transferFilmId').value;
 if(!id)return;
 const error=$('transferError');startingTransfer=true;error.hidden=true;paintTransfer();
 try{snapshot.transfer=await api('transferFilm',{content_id:id,retry});await readStatus()}
 catch(err){error.textContent=err.message;error.hidden=false}
 finally{startingTransfer=false;paintTransfer()}
}
$('closeTransfer').onclick=()=>$('transferDialog').close();
$('transferFilmId').onchange=paintTransfer;
$('retryTransfer').onclick=()=>startTransfer(true);
$('transferForm').onsubmit=e=>{e.preventDefault();void startTransfer(false)};
async function playAll(){
 const online=snapshot.devices.filter(responsiveDevice),missing=online.filter(d=>!chosenFilm(d));
 const send=async()=>{
  const devices=snapshot.devices.filter(d=>eligible(d,'play',chosenFilm(d)));
  let signaled=false;
  for(const device of devices){
   const count=await api('command',{action:'play',target:device.id,content_id:chosenFilm(device)});
   if(count&&!signaled&&page==='video'){signaled=true;signalPulse($('actions').querySelector('[data-command=play]'))}
  }
  await readStatus();
 };
 if(missing.length)confirmDispatch('部分设备未选片',`未选片：${missing.map(d=>d.id).join('、')}`,'跳过并播放',send);
 else await send();
}
const archArt=`<svg class="archArt" viewBox="0 0 240 135" aria-hidden="true" preserveAspectRatio="xMidYMid slice"><g fill="none" stroke="currentColor">${[12,19,28,39,53,70,92,120,153].map((r,i)=>`<path opacity="${.18+i*.07}" d="M${150-r} ${70+r*.5}V70a${r} ${r*.66} 0 0 1 ${2*r} 0v${r*.5}z"/>`).join('')}<path opacity=".34" d="M150 70L0 135m150-65 90 65m-90-65-70 65m70-65 24 65"/></g></svg>`;
const covers=new Map();let decoding=false,decodeAgain=false,previewGeneration=0;
function coverKey(v){return `${v.id}/${v.media_file}`}
function showCover(el,url){if(!url)return;const img=new Image();img.alt='';img.src=url;el.replaceChildren(img)}
async function decodeCover(v){
 if(!control()||previewActive)return null;const player=document.createElement('video'),generation=previewGeneration;
 const current=()=>generation===previewGeneration&&!previewActive&&control()&&page==='video'&&$('library').open;
 let abort;
 try{
  player.crossOrigin='anonymous';player.muted=true;player.preload='auto';
  const url=await queuePreview(v.id,current);if(!url||!current())return null;
  await new Promise((resolve,reject)=>{
   const finish=error=>{clearTimeout(timer);if(cancelCover===abort)cancelCover=null;player.onloadeddata=player.onseeked=player.onerror=null;error?reject(error):resolve()};
   abort=()=>finish(Error('thumbnail cancelled'));cancelCover=abort;
   const timer=setTimeout(()=>finish(Error('thumbnail timeout')),3000);
   player.onerror=()=>finish(Error('decode'));player.onseeked=()=>finish();
   player.onloadeddata=()=>{player.onloadeddata=null;const seek=Number.isFinite(player.duration)?Math.min(1,player.duration/4):0;if(seek>0){try{player.currentTime=seek}catch{finish()}}else finish()};player.src=url;
  });
  if(!current()||!player.videoWidth||!player.videoHeight)return null;
  const cv=document.createElement('canvas');cv.width=320;cv.height=180;
  const scale=Math.max(cv.width/player.videoWidth,cv.height/player.videoHeight);
  const w=player.videoWidth*scale,h=player.videoHeight*scale;cv.getContext('2d').drawImage(player,(320-w)/2,(180-h)/2,w,h);return cv.toDataURL('image/jpeg',.75)
 }finally{if(cancelCover===abort)cancelCover=null;player.onloadeddata=player.onseeked=player.onerror=null;player.pause();player.removeAttribute('src');player.load()}
}
async function thumbnails(){
 if(page!=='video'||!control()||!snapshot||previewActive||!$('library').open||libraryView!=='list')return;
 const paint=()=>{for(const v of snapshot.videos){const image=covers.get(coverKey(v));if(image)document.querySelectorAll(`[data-cover="${CSS.escape(v.id)}"]`).forEach(slot=>{if(!slot.firstElementChild?.matches('img'))showCover(slot,image)})}};
 paint();if(decoding){decodeAgain=true;return}
 decoding=true;decodeAgain=false;const generation=previewGeneration;
 try{
  for(const v of snapshot.videos){
   if(generation!==previewGeneration||previewActive||!session||page!=='video'||!control()||!$('library').open||libraryView!=='list')break;
   if(!v.media_file||!document.querySelector(`[data-cover="${CSS.escape(v.id)}"]`))continue;
   const key=coverKey(v);
   if(!covers.has(key)){let image=null;try{image=await decodeCover(v)}catch{}if(generation!==previewGeneration)break;covers.set(key,image)}
   paint();
  }
 }finally{decoding=false;if((decodeAgain||generation!==previewGeneration)&&session)thumbnails()}
}
let joinStep=0,revealKey=false,enrollId='',enrollAddress='',enrollBusy=false,otherAddressesOpen=false,editingAlias='';
function jsonMarkup(obj){return esc(JSON.stringify(obj,null,2)).replace(/(&quot;.*?&quot;)(\s*:)?/g,(all,s,key)=>`<span class="${key?'jsonKey':'jsonString'}">${all}</span>`)}
const recentHeadsets=new Map(),copiedAddresses=new Map();
const copyMarks=()=>`<span class="copyMarks">${icon('copy')}${icon('check')}</span>`;
function paintEnrollmentFeedback(){
 const now=performance.now();
 for(const [id,until] of recentHeadsets)if(until<=now)recentHeadsets.delete(id);
 for(const row of $('content').querySelectorAll('[data-roster-id]')){
  const until=recentHeadsets.get(row.dataset.rosterId);
  if(until&&!row.classList.contains('headsetArrived')){
   row.style.setProperty('--arrival-delay',`${until-now-2000}ms`);
   row.classList.add('headsetArrived');
  }else if(!until)row.classList.remove('headsetArrived');
 }
 $('content').querySelector('.radar')?.classList.toggle('radarArrival',recentHeadsets.size>0);
 for(const [value,until] of copiedAddresses)if(until<=now)copiedAddresses.delete(value);
 for(const button of $('content').querySelectorAll('[data-act=copy]')){
  const copied=copiedAddresses.has(button.dataset.value);
  button.classList.toggle('copied',copied);
  button.title=copied?'已复制':'复制';
  button.setAttribute('aria-label',button.title);
 }
}
function join(ds){
 if(!admin())return;
 const steps=['连接中控','注册头显','确认状态'];
 const metadata=new Map((typeof localInterfaces==='undefined'?[]:localInterfaces).map(item=>[item.url,item]));
 const addresses=snapshot.urls.map(url=>metadata.get(url)||{url,name:'',description:'',recommended:false});
 const preferred=addresses.filter(item=>item.recommended),other=addresses.filter(item=>!item.recommended);
 if(!snapshot.urls.includes(enrollAddress))enrollAddress=preferred[0]?.url||'';
 const device=ds.find(d=>d.id===enrollId);
 $('actions').innerHTML=button(icon('plus')+'添加设备','addHeadset',enrollBusy?'disabled':'','primary');
 $('sideBody').innerHTML='<p class="sectionName">连接方式</p><div class="navrow">'+icon('join')+'WebSocket</div>';
 const copy=v=>button(copyMarks(),'copy',`aria-label="复制" title="复制" data-value="${esc(v)}"`,'copyButton');
 const addressRow=(item)=>`<div class="addressRow"><label title="${esc(item.description)}"><input type="radio" name="consoleAddress" value="${esc(item.url)}" ${item.url===enrollAddress?'checked':''} ${enrollBusy?'disabled':''}><span><code>${esc(item.url)}</code>${item.name?`<small>${esc(item.name)}</small>`:''}</span></label>${item.recommended?'<small class="badge">局域网推荐</small>':''}${copy(item.url)}</div>`;
 const hello={type:'hello',id:enrollId||ds.find(d=>d.kind==='headset')?.id||'VR-01',kind:'headset',key:snapshot.key};
 const technical=`<details class="networkDetails"><summary>手动配对参数</summary><div class="addressRow"><code>${revealKey?esc(snapshot.key):'••••••••'}</code>${button(revealKey?'隐藏':'显示','reveal')}${copy(snapshot.key)}</div><div class="snippet"><pre>${jsonMarkup({...hello,key:revealKey?snapshot.key:'••••••••'})}</pre>${copy(JSON.stringify(hello))}</div></details>`;
 const detail=[
  `<div class="addressList">${preferred.map(addressRow).join('')}</div>${other.length?`<details class="networkDetails" data-other-addresses ${otherAddressesOpen?'open':''}><summary>其他地址 (${other.length})</summary><div class="addressList">${other.map(addressRow).join('')}</div></details>`:''}${addresses.length?'':'<p>未找到局域网 IPv4 地址。</p>'}${device?.pending?button('下一步','joinStep',`data-step="1" ${enrollAddress?'':'disabled'}`,'primary'):''}`,
  `${device?`<h3>${esc(device.id)}</h3>`:''}<p>在新头显安装 Tunnel VR Headset Probe。只用 USB 接上待配对的这一台，唤醒头显并允许 USB 调试。</p>
  ${enrollAddress?`<div class="addressRow"><code>${esc(enrollAddress)}</code>${copy(enrollAddress)}</div>`:''}
  ${device?.pending?button(enrollBusy?'正在配置…':'配对 USB 头显','pairHeadset',`id="pairUsb" ${snapshot.lan&&enrollAddress&&!enrollBusy?'':'disabled'}`,'primary'):'<p>点「添加设备」建立登记，或在右侧继续已有设备的配对。</p>'}${technical}`,
  `${device?`<div class="spaced"><h3>${esc(device.id)}</h3>${badge(device)}</div><p>${responsiveDevice(device)?'这台头显已在线，可以拔掉 USB。':'等待头显通过 Wi-Fi 注册，确认头显应用已打开。'}</p>`:'<p>选择待配对设备后，可在这里确认它是否上线。</p>'}`
 ][joinStep];
 const connected=ds.filter(d=>d.online),online=connected.filter(responsiveDevice).length;
 const rows=ds.map(d=>{
  const id=esc(d.id),alias=deviceAlias(d.id),ip=typeof d.ip==='string'&&d.ip?d.ip:'';
  const signal=d.signal_strength;
  const name=editingAlias===d.id?`<input data-alias-input="${id}" maxlength="32" aria-label="${id} 别名" value="${esc(alias)}" placeholder="输入别名">`:`<b>${esc(alias||d.id)}</b>${alias?`<small>${id}</small>`:''}`;
  return `<div class="radarRow deviceRoster" data-roster-id="${id}"><div class="rosterIdentity">${name}${ip?`<code>${esc(ip)}</code>`:''}${Number.isFinite(signal)?`<small>信号 ${signal} dBm</small>`:''}</div><div class="actions">
  ${badge(d)}${d.pending?button('继续配对','resumeHeadset',`data-id="${id}" ${enrollBusy?'disabled':''}`):''}
  ${d.kind==='headset'?`<details class="deviceMenu"><summary aria-label="${id} 设备选项">···</summary><div class="inlineMenu">${button('编辑别名','editAlias',`data-id="${id}"`)}${button('删除设备','removeHeadset',`data-id="${id}" aria-label="删除 ${id}" ${enrollBusy?'disabled':''}`,'removeHeadsetButton')}</div></details>`:''}</div></div>`;
 }).join('');
 $('content').innerHTML=`${snapshot.lan?'':'<div class="warning">当前仅监听本机。接入真机时请直接启动 VRConsole.exe。</div>'}<div class="joinGrid">
 <section class="card wizard"><div class="stepper">${steps.map((step,i)=>button(`<b>0${i+1}</b>${step}`,'joinStep',`data-step="${i}" aria-current="${i===joinStep?'step':'false'}"`,i===joinStep?'active':'')).join('')}</div><div class="sectionHead"><h2>${steps[joinStep]}</h2>${device?.pending?'<span class="badge">待配对</span>':''}</div><div class="wizardBody">${detail}</div></section>
 <section class="card scan"><div class="spaced"><h2>连接监测</h2><span class="badge ${online?'good':''}">${online} 台在线</span></div><div class="radar"><i></i><b aria-hidden="true"></b>${connected.map((d,i)=>`<span title="${esc(d.id)}" class="${d.stale?'stale':''}" style="left:${50+Math.cos(i*2.4)*28}%;top:${50+Math.sin(i*2.4)*28}%"></span>`).join('')}</div><h3>已登记设备 · ${ds.length}</h3>${rows||'<p class="muted">等待设备接入</p>'}</section></div>`;
 paintEnrollmentFeedback();
}
function openHeadsetRemoval(id){
 const device=snapshot.devices.find(d=>d.id===id&&d.kind==='headset');
 if(!device)return;
 const dialog=$('removeHeadsetDialog');
 dialog.dataset.id=id;
 $('removeHeadsetTitle').textContent=`删除 ${id}？`;
 $('removeHeadsetHelp').textContent=device.pending
  ?'此设备会从中控列表移除。若要接入，请重新添加并配对。'
  :'此设备会从中控列表移除。在线连接会断开，再次接入时需重新添加并配对。';
 $('removeHeadsetError').hidden=true;
 dialog.showModal();
}
$('cancelHeadsetRemoval').onclick=()=>$('removeHeadsetDialog').close();
$('removeHeadsetDialog').addEventListener('cancel',e=>{if($('confirmHeadsetRemoval').disabled)e.preventDefault()});
$('removeHeadsetForm').onsubmit=async e=>{
 e.preventDefault();
 const dialog=$('removeHeadsetDialog'),confirm=$('confirmHeadsetRemoval'),cancel=$('cancelHeadsetRemoval');
 if(!admin()||confirm.disabled||!dialog.open)return;
 const token=session.token,id=dialog.dataset.id,error=$('removeHeadsetError');
 confirm.disabled=cancel.disabled=true;error.hidden=true;
 try{
  await api('removeHeadset',{id});
  if(enrollId===id)enrollId='';
  lastObservedReport.delete(id);
  try{localStorage.removeItem(`vr-console.headsetAlias.${id}`)}catch{}
  dialog.close();
  showToast(`已删除 ${id}`);
  await readStatus();
  if(page==='join')$('actions').querySelector('[data-act=addHeadset]')?.focus();
 }catch(err){
  if(token===session?.token&&dialog.open){error.textContent=err.message;error.hidden=false}
  else if(token===session?.token)showError(err.message);
 }finally{confirm.disabled=cancel.disabled=false}
};
document.addEventListener('change',e=>{
 if(e.target.name==='consoleAddress'){enrollAddress=e.target.value;join(snapshot.devices)}
});
document.addEventListener('toggle',e=>{if(e.target.matches?.('[data-other-addresses]'))otherAddressesOpen=e.target.open},true);
document.addEventListener('focusout',e=>{
 const id=e.target.dataset?.aliasInput;
 if(!id||editingAlias!==id||!admin())return;
 editingAlias='';
 try{writePreference(`headsetAlias.${id}`,e.target.value.trim())}catch(error){showError(error.message)}
 if(page==='join')join(snapshot.devices);
});
document.addEventListener('keydown',e=>{
 if(!e.target.matches('[data-alias-input]'))return;
 if(e.key==='Enter'){e.preventDefault();e.target.blur()}
 if(e.key==='Escape'){editingAlias='';join(snapshot.devices)}
});
document.addEventListener('pointermove',e=>{
 const card=e.target.closest('.device');if(!card||document.documentElement.dataset.motion!=='full')return;
 const r=card.getBoundingClientRect();card.style.setProperty('--x',e.clientX-r.left+'px');card.style.setProperty('--y',e.clientY-r.top+'px');
});
function cartReadOnly(){
 const c=snapshot.cart;
 return `<section class="card cartReadOnly"><div class="sectionHead"><h2>小车状态</h2><span class="badge warn">模拟模式 · 无实体硬件</span></div><div class="driveScene" id="driveScene"><div class="roadGrid"></div><div class="vehicle">${carDrawing}</div></div><div class="spaced"><span>${c.connected?'模拟已连接':'模拟已断开'}</span><b id="motion"></b><span class="badge">只读 · 不可下发指令</span></div></section>`;
}
function car(){
 if(!admin())return;const c=snapshot.cart;connected=c.connected;
 $('sideBody').innerHTML='<p class="sectionName">小车列表 · 1</p><div class="navrow active">'+icon('car')+'模拟小车<small>'+(connected?'模拟已连接':'模拟已断开')+'</small></div>';
 $('actions').innerHTML=control()?button(connected?'断开模拟连接':'连接模拟器','connection'):'';
 if(!control()){$('content').innerHTML=cartReadOnly();paintMotion(c);return}
 $('content').innerHTML=`<div class="sectionHead"><h2>模拟小车</h2><span class="badge warn">模拟模式 · 无实体硬件</span></div>
 <div class="drive"><section class="card"><h3>方向控制</h3><div class="driveScene" id="driveScene"><div class="roadGrid"></div><div class="vehicle">${carDrawing}</div><div class="motionHud"><small>指令方向／速度</small>${motionCompass}</div></div><div class="pad">${Object.entries(directions).filter(([k])=>k!=='stop').map(([k,n])=>`<button data-dir="${k}" aria-label="${n}" title="${n}" ${connected&&control()?'':'disabled'}>${icon(k==='back'?'down':k)}</button>`).join('')}<span>${icon('car')}</span></div>
 <small>按住方向键或 WASD 移动，松开即停。</small></section><section class="card stack speedCard"><div><h3>速度设定</h3><label>模拟速度 ${gauge()}<input aria-label="速度" id="speed" type="range" min="1" max="100" value="${speed}" ${control()&&connected?'':'disabled'}></label></div>
 <div class="instrument"><span>运动状态</span><b id="motion"></b></div>${button(icon('stop')+'急停','emergency',control()?'':'disabled','danger')}</section></div><section class="card history"><div class="sectionHead"><h2>本次会话指令日志</h2><small>最近 60 条</small></div><ol id="cartHistory"></ol></section>`;
 paintHistory();
 paintMotion(c);
}
const motionCompass=`<svg id="motionCompass" viewBox="0 0 100 100" aria-hidden="true">
 <circle cx="50" cy="50" r="43"/><circle cx="50" cy="50" r="23"/><path class="axes" d="M7 50h86M50 7v86"/>
 <path class="sector forward" d="M28 22a36 36 0 0 1 44 0l-10 11a20 20 0 0 0-24 0z"/>
 <path class="sector right" d="M28 22a36 36 0 0 1 44 0l-10 11a20 20 0 0 0-24 0z" transform="rotate(90 50 50)"/>
 <path class="sector back" d="M28 22a36 36 0 0 1 44 0l-10 11a20 20 0 0 0-24 0z" transform="rotate(180 50 50)"/>
 <path class="sector left" d="M28 22a36 36 0 0 1 44 0l-10 11a20 20 0 0 0-24 0z" transform="rotate(270 50 50)"/>
 <g class="motionPoint"><circle cx="50" cy="50" r="4"/><path d="M41 50h4m10 0h4m-9-9v4m0 10v4"/></g>
 </svg>`;
let emergencyLatched=false;
function paintMotion(c){if($('driveScene')){$('driveScene').dataset.dir=c.direction;$('driveScene').classList.toggle('disconnected',!c.connected);$('content').classList.toggle('moving',c.connected&&c.direction!=='stop')}
 const compass=$('motionCompass');
 if(compass){
  const n=c.connected?c.speed*.28:0;
  compass.dataset.direction=c.direction;
  compass.style.setProperty('--vector-x',`${c.direction==='left'?-n:c.direction==='right'?n:0}px`);
  compass.style.setProperty('--vector-y',`${c.direction==='forward'?-n:c.direction==='back'?n:0}px`);
 }
 if($('motion')){
  $('motion').textContent=emergencyLatched?'已执行急停':directions[c.direction]+(c.speed?' · '+c.speed+'%':'');
  $('motion').classList.toggle('emergencyActive',emergencyLatched);
 }
 document.querySelectorAll('[data-dir]').forEach(b=>b.classList.toggle('active',b.dataset.dir===c.direction))}
function draw(){
 if(!snapshot||settings())return;const ds=snapshot.devices;
 if(selected&&!ds.some(d=>d.id===selected&&matches(d)))selected='';
 const sig=page==='car'?JSON.stringify([page,snapshot.cart.connected]):JSON.stringify([page,session.role,filter,selected,snapshot.cart.connected,snapshot.themes,snapshot.videos,ds.map(({seconds,lastReport,volume_percent,...d})=>({...d,hasVolume:Number.isInteger(volume_percent)}))]);
 if(sig!==signature && ['video','join'].includes(page) && (volumePointer||seekPointer||document.querySelector('select:open, .topicMenu[open], .deviceMenu[open], [data-alias-input]:focus')))return;
 if(sig!==signature){signature=sig;if(page==='video'){video(ds);thumbnails()}if(page==='join')join(ds);if(page==='car')car()}
 else if(page==='video'){document.querySelectorAll('[data-time]').forEach(e=>{
  const d=ds.find(d=>d.id===e.dataset.time);
  if(!d||e.dataset.time===seekPointer?.slider.dataset.seekDevice)return;
  const progress=e.closest('.filmStatus').querySelector('.reportedProgress');
  paintProgress(progress,e,d.seconds,d.duration);
 })}
 else if(page==='car')paintMotion(snapshot.cart);
 if(page==='video'&&!control())paintMotion(snapshot.cart);
}
async function readStatus(){
 const s=await api('status');if(held&&!s.cart.connected)stopMotion(true);
 if(snapshot){
  const previous=new Map(snapshot.devices.map(d=>[d.id,d]));
  for(const device of s.devices){
   const old=previous.get(device.id);
   if(device.kind!=='headset')continue;
   if(responsiveDevice(device)&&(!old||!responsiveDevice(old))){
    recentHeadsets.set(device.id,performance.now()+2000);
    showToast(`${device.id} 已上线`,'success',device.id);
   }else if(old&&responsiveDevice(old)&&!responsiveDevice(device)){
    recentHeadsets.delete(device.id);
    showToast(`${device.id} ${device.online?'状态超时':'已离线'}`,'error',device.id);
   }
  }
 }
 for(const device of s.devices)if(responsiveDevice(device)&&device.state!=='waiting'&&Number.isFinite(device.lastReport)&&lastObservedReport.get(device.id)?.report!==device.lastReport)
  lastObservedReport.set(device.id,{report:device.lastReport,at:Date.now()});
 if(s.sync?.phase==='playing'&&s.sync.job!==appliedSyncJob){
  appliedSyncJob=s.sync.job;
  for(const id of s.sync.targets)filmChoices.set(id,s.sync.content_id);
  signature='';
 }
 snapshot=s;draw();paintTransfer();paintVolumeReadings();paintSync();if(page==='join')paintEnrollmentFeedback();
}
async function poll(){if(!session||polling)return;polling=true;try{await readStatus()}catch(e){stopMotion();showError(e.message)}finally{polling=false}}
function table(headers,rows){return '<table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+
 (rows.length?rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join(''):`<tr><td colspan="${headers.length}" class="empty">暂无记录</td></tr>` )+'</tbody></table>'}
function drawSettings(){
 let html='';$('actions').innerHTML='';
 if(page==='profile')html=`<section class="card stack"><h2>${esc(session.name)}</h2><div><span class="badge good">${roleNames[session.role]||'未知角色'}</span> <span class="muted">当前登录账号</span></div><h3>权限说明</h3><p>${esc(roleHelp[session.role]||'无可用权限，请重新登录。')}</p></section>`;
 if(page==='about')html='<section class="card stack"><h2>长江隧道智慧展厅 VR 综合控制系统</h2><p>Windows 桌面控制台</p><p class="muted">头显接口 v1 · WebSocket<br>模拟头显演示播放计时，小车控制使用本机模拟器。</p></section>';
 if(page==='theme')html='<section class="card"><h2>界面主题</h2><p class="sectionName">外观偏好保存在本机。</p><div class="actions">'+['dark','light'].map(t=>button(t==='dark'?'深色':'浅色','setTheme',`data-theme="${t}"`,document.documentElement.dataset.theme===t?'active':'')).join('')+'</div></section>';
 if(page==='users'){
  $('actions').innerHTML=button(icon('plus')+'新增账号','create','','primary');
  html=table(['账号','角色','状态','操作'],users.map(u=>{const locked=u.locked_until>Date.now()/1000;
   const attrs=`data-user="${esc(u.name)}"`;return [esc(u.name),esc(roleNames[u.role]||u.role),locked?'暂时锁定':'正常',button('编辑','edit',attrs)+(locked?button('解锁','unlock',attrs):'')+button('删除','delete',attrs+(u.name===session.name?' disabled':''))]}));
 }
 if(page==='logs'){
  $('actions').innerHTML=button('导出 CSV','export');
  html=`<form id="filters" class="filters"><label>账号<input name="actor" maxlength="40" value="${esc(query.actor)}"></label><label>开始日期<input type="date" name="start" value="${esc(query.start)}"></label><label>结束日期<input type="date" name="end" value="${esc(query.end)}"></label><button class="primary">筛选</button>${button('重置','clear','type="button"')}</form><p class="sectionName">最近匹配记录 · 最多显示 100 条</p>`+
   table(['时间','操作人','动作','对象'],logs.map(r=>[r.stamp,r.actor,r.action,r.target].map(esc)));
 }
 if(page==='theme')html+=motionPanel();
 $('content').innerHTML=html;
}
function accountDialog(action,name=''){
 if(!admin())return;editing={action,name};$('formError').textContent='';$('modalTitle').textContent={create:'新增账号',edit:'编辑账号',delete:'删除账号'}[action];
 const u=users.find(u=>u.name===name);
 $('fields').innerHTML=action==='delete'?`<p>删除账号「${esc(name)}」？按住确认按钮 0.9 秒，或聚焦按钮并长按空格 / Enter。</p>`:
 `<label>账号<input name="name" maxlength="40" value="${esc(name)}" required ${u?'readonly':''}></label>
 <label>${u?'新密码（留空保留原密码）':'密码（6–128 个字符）'}<input name="password" type="password" autocomplete="new-password" minlength="6" maxlength="128" ${u?'':'required'}></label>
 `;
 if(action!=='delete')$('fields').insertAdjacentHTML('beforeend',`<label>角色<select name="role" required ${name===session.name?'disabled':''}>${Object.entries(roleNames).map(([r,n])=>`<option value="${r}" ${r===(u?.role||'guest')?'selected':''}>${n}</option>`).join('')}</select></label>${name===session.name?'<small>不能更改自己的角色。</small>':''}`);
 $('save').textContent=action==='delete'?'按住删除':'保存';$('save').className=action==='delete'?'danger':'primary';$('modal').showModal();
}
$('cancel').onclick=()=>$('modal').close();
$('modalForm').onsubmit=async e=>{e.preventDefault();if(!admin()||!editing)return;if(editing.action==='delete'&&!allowDelete)return;$('save').disabled=true;
 try{const data=Object.fromEntries(new FormData(e.target));if(editing.action==='delete')data.name=editing.name;
  if(editing.action==='edit'&&editing.name===session.name)delete data.role;

 await api(editing.action,data);if(editing.action==='edit'&&data.password)accountLocks.delete(lockKey(editing.name));$('modal').close();await navigate('users');}
 catch(e){$('formError').textContent=e.message}finally{$('save').disabled=false}};
document.addEventListener('submit',async e=>{if(e.target.id!=='filters')return;e.preventDefault();if(!admin())return;const q=Object.fromEntries(new FormData(e.target));try{
 const v=revision,result=await api('logs',q);if(v!==revision)return;query=q;logs=result;drawSettings();
 }catch(e){showError(e.message)}});
async function carCall(action,extra={}){if(!admin())return;const n=++seq;const c=await api('cart',{action,seq:n,...extra});
 if(n===seq&&snapshot){
  if(action==='emergency')emergencyLatched=true;
  else if(['move','connect','disconnect'].includes(action))emergencyLatched=false;
  logCart(action,c);snapshot.cart=c;if(page==='car')draw()
 }return c}
function stopMotion(force=false){if(!held&&!force)return;held=null;if(session&&admin())carCall('stop').catch(e=>showError(e.message))}
function move(dir,source){if(page!=='car'||!connected||!admin()||held||!$('menu').hidden||$('modal').open)return;
 held={dir,source};driveTick()}
async function driveTick(){if(!held)return;const current=held;try{await carCall('move',{direction:current.dir,speed})}catch(e){if(held===current)stopMotion();showError(e.message)}}
const driveKeys={KeyW:'forward',ArrowUp:'forward',KeyS:'back',ArrowDown:'back',KeyA:'left',ArrowLeft:'left',KeyD:'right',ArrowRight:'right'};
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeMenu();stopMotion();return}
 if(page==='car'&&admin()&&driveKeys[e.code]&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.target.matches('input,textarea,select')){
 e.preventDefault();if(!e.repeat)move(driveKeys[e.code],e.code)}});
document.addEventListener('keyup',e=>{if(held?.source===e.code)stopMotion()});
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#menu,#avatar'))closeMenu();const b=e.target.closest('[data-dir]');
 if(b&&!b.disabled&&e.button===0){e.preventDefault();b.setPointerCapture(e.pointerId);move(b.dataset.dir,e.pointerId)}});
for(const evt of ['pointerup','pointercancel','lostpointercapture'])document.addEventListener(evt,e=>{if(held?.source===e.pointerId)stopMotion()});
window.addEventListener('blur',()=>stopMotion());document.addEventListener('visibilitychange',()=>{if(document.hidden)stopMotion()});
window.addEventListener('pagehide',()=>{stopMotion();resetLibrary();resetThemeDialog()});setInterval(driveTick,240);
document.addEventListener('input',e=>{if(e.target.id==='speed'&&admin()){speed=Number(e.target.value);$('speedVal').textContent=speed+'%';$('gaugeFill').setAttribute('stroke-dasharray',speed+' 100')}});
function readPreference(key){try{return localStorage.getItem(`vr-console.${key}`)}catch{return null}}
function writePreference(key,value){localStorage.setItem(`vr-console.${key}`,value)}
function setFolded(folded){$('desk').classList.toggle('folded',folded);$('fold').setAttribute('aria-expanded',String(!folded))}
$('fold').onclick=()=>{const folded=!$('desk').classList.contains('folded');setFolded(folded);try{writePreference(`sidebar.${page}`,folded)}catch{}};$('avatar').onclick=showMenu;
document.addEventListener('click',e=>{
 const summary=e.target.closest('.topicMenu summary,.deviceMenu summary'),menu=summary?.parentElement;
 for(const open of document.querySelectorAll('.topicMenu[open],.deviceMenu[open]'))if(!open.contains(e.target))open.open=false;
 if(menu){const anchor=summary.getBoundingClientRect();menu.style.setProperty('--menu-left',`${Math.max(8,anchor.right-144)}px`);menu.style.setProperty('--menu-top',`${Math.min(anchor.bottom,innerHeight-160)}px`)}
});
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-act]');if(!b||b.disabled)return;const {act,page:p,id,user,command}=b.dataset;
 try{
 if(!session)return;
  if(['uploadFilm','filmEdit','filmDelete','createTheme','deleteTheme','renameTheme','themeCover','editAlias','connection','emergency','joinStep','reveal','copy','addHeadset','pairHeadset','resumeHeadset','removeHeadset','setMotion','setTheme','edit','create','delete','unlock','clear','export'].includes(act)&&!admin())return;
  if(['library','openTheme','legacyLibrary','previewFilm','pickFilm','command','connection','emergency'].includes(act)&&!control())return;
  switch(act){
 case 'pickFilm':selectGlobal(id);break;
 case 'syncPlay':await beginSync();break;
 case 'openTransfer':openTransfer();break;
 case 'openTheme':openTheme(b.dataset.category);break;
 case 'legacyLibrary':openTheme(null,true);break;
 case 'createTheme':openThemeDialog();break;
 case 'deleteTheme':b.closest('details')?.removeAttribute('open');openThemeDialog(b.dataset.category);break;
 case 'renameTheme':b.closest('details')?.removeAttribute('open');openThemeDialog(b.dataset.category,true);break;
 case 'themeCover':b.closest('details')?.removeAttribute('open');$('themeCoverPicker').dataset.category=b.dataset.category;$('themeCoverPicker').click();break;
 case 'cancelTheme':if(!themeBusy)resetThemeDialog();break;
 case 'library':if(!uploadInProgress)showLibrary();break;
 case 'uploadFilm':editFilm('uploadFilm','',libraryFilter);break;
 case 'previewFilm':await previewFilm(id);break;
 case 'closeLibrary':if(!uploadInProgress)resetLibrary();break;
 case 'filmEdit':case 'filmDelete':editFilm(act,id||'');break;
 case 'nav':await navigate(p);break;
 case 'filter':{
  const prior=filter;filter=b.dataset.filter;selected='';draw();
  const segment=document.querySelector('.seg');
  if(segment&&prior!==filter){const position=segment.style.getPropertyValue('--pos');segment.style.setProperty('--pos',['all','online','offline'].indexOf(prior));getComputedStyle(segment,'::before').transform;segment.style.setProperty('--pos',position)}
  break;
 }
 case 'select':selected=id;draw();document.querySelector(`[data-device="${CSS.escape(id)}"]`)?.scrollIntoView({block:'nearest',behavior:document.documentElement.dataset.motion==='full'?'smooth':'instant'});break;
 case 'command':b.disabled=true;try{
  if(!id&&command==='play')await playAll();
  else{const device=snapshot.devices.find(d=>d.id===id);if(!id||device){
   const count=await api('command',{action:command,target:id||null,content_id:device?chosenFilm(device):''});
   if(count&&command==='play'&&page==='video')signalPulse(document.querySelector(`[data-device="${CSS.escape(id)}"] [data-command=play]`));
   await readStatus()
  }}
 }finally{signature='';draw()}break;
 case 'joinStep':joinStep=Number(b.dataset.step);join(snapshot.devices);break;
 case 'resumeHeadset':enrollId=id;joinStep=enrollAddress?1:0;join(snapshot.devices);$('pairUsb')?.focus();break;
 case 'editAlias':editingAlias=id;join(snapshot.devices);document.querySelector('[data-alias-input]')?.focus();break;
 case 'removeHeadset':b.closest('details')?.removeAttribute('open');openHeadsetRemoval(id);break;
 case 'addHeadset':case 'pairHeadset':{
  if(enrollBusy)break;
  const token=session.token;enrollBusy=true;join(snapshot.devices);
  try{
   const registeredId=await api(act,{id:enrollId,address:enrollAddress});
   if(act==='addHeadset'){enrollId=registeredId;joinStep=enrollAddress?1:0;showToast(`已添加 ${registeredId}`)}
   else{joinStep=2;showToast(`已写入 ${registeredId} 的配置，请等待头显上线`)}
   await readStatus();
  }finally{
   enrollBusy=false;
   if(token===session?.token&&page==='join'){
    join(snapshot.devices);
    if(act==='addHeadset')($('pairUsb')||document.querySelector('[name=consoleAddress]'))?.focus();
   }
  }
  break;
 }
 case 'reveal':revealKey=!revealKey;join(snapshot.devices);break;
 case 'copy':{const t=b.dataset.value;try{await navigator.clipboard.writeText(t)}catch{const input=document.createElement('textarea');input.value=t;document.body.append(input);input.select();const ok=document.execCommand('copy');input.remove();if(!ok)throw Error('复制失败，请选中字段复制')}
  copiedAddresses.set(t,performance.now()+1500);paintEnrollmentFeedback();showToast('已复制');
  setTimeout(paintEnrollmentFeedback,1510);break}
 case 'connection':held=null;await carCall(connected?'disconnect':'connect');break;
 case 'emergency':{
  held=null;const stop=carCall('emergency');
  signalPulse(document.querySelector('.drive'),'stop');await stop;break;
 }
 case 'setMotion':await saveMotion(b.dataset.level);drawSettings();break;
 case 'setTheme':await api('setTheme',{theme:b.dataset.theme});document.documentElement.dataset.theme=b.dataset.theme;drawSettings();break;
 case 'edit':case 'create':case 'delete':accountDialog(act,user);break;
 case 'unlock':await api('unlock',{name:user});accountLocks.delete(lockKey(user));await navigate('users');break;
 case 'clear':query={};await navigate('logs');break;
 case 'export':$('foot').textContent='已导出：'+await api('export',query);break;
 case 'logout':stopMotion();await api('logout');leave();await init();break;
 }
 }catch(err){showError(err.message)}
});
window.addEventListener('pywebviewready',async()=>{try{document.documentElement.dataset.theme=await api('theme');await restoreMotion();await init();setInterval(poll,650)}catch(e){$('notice').textContent=e.message}});

const motionLevels={full:'完整',simple:'简洁',off:'关闭'};
let motionPreference='full';
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');
function applyMotion(){
 document.documentElement.dataset.motion=reduceMotion.matches && motionPreference==='full'?'simple':motionPreference;
 document.dispatchEvent(new Event('motionchange'));
}
async function restoreMotion(){
 let saved;try{saved=localStorage.getItem('vr-motion')}catch{}
 motionPreference=saved||await api('motionPreference');applyMotion();
}
async function saveMotion(level){
 if(!admin()||!Object.hasOwn(motionLevels,level))return;
 await api('setMotionPreference',{level});
 try{localStorage.setItem('vr-motion',level)}catch{}
 motionPreference=level;applyMotion();
}
reduceMotion.addEventListener('change',applyMotion);
function motionPanel(){return `<section class="card preference"><h2>动效强度</h2><p class="muted">跟随系统的减少动态效果偏好自动降级。</p><div class="actions">${Object.entries(motionLevels).map(([v,n])=>button(n,'setMotion',`data-level="${v}" aria-pressed="${v===motionPreference}"`,v===motionPreference?'active':'')).join('')}</div></section>`}
function showToast(message,kind='success',deviceId=''){
 const stack=$('toast');
 for(const item of stack.children){
  if(item.textContent===message&&!item.classList.contains('leaving'))return;
  if(deviceId&&item.dataset.deviceId===deviceId){item.remove();break}
 }
 if(stack.childElementCount>=4)stack.firstElementChild.remove();
 const item=document.createElement('div');
 item.className='toastItem';item.dataset.kind=kind;item.dataset.deviceId=deviceId;item.textContent=message;
 function dismiss(){
  if(!item.isConnected||item.classList.contains('leaving'))return;
  if(document.documentElement.dataset.motion==='off'){item.remove();return}
  item.classList.add('leaving');setTimeout(()=>item.remove(),160);
 }
 stack.append(item);setTimeout(dismiss,3000);
}
function signalPulse(target,type='play'){
 if(!target||document.documentElement.dataset.motion==='off')return;
 const {x,y,width,height}=target.getBoundingClientRect();
 if(!width||!height)return;
 const pulse=document.createElement('div');
 pulse.className='commandPulse';pulse.dataset.kind=type;pulse.setAttribute('aria-hidden','true');
 Object.assign(pulse.style,{left:`${x}px`,top:`${y}px`,width:`${width}px`,height:`${height}px`});
 $('desk').append(pulse);setTimeout(()=>pulse.remove(),520);
}
const tunnelCanvas=$('tunnelCanvas'),tunnelCtx=tunnelCanvas.getContext('2d');
let tunnelFrame=0;
function syncTunnel(){
 cancelAnimationFrame(tunnelFrame);tunnelFrame=0;
 if(document.hidden||$('gate').hidden)return;
 const full=document.documentElement.dataset.motion==='full';
 function paint(ts){
 const w=tunnelCanvas.clientWidth,h=tunnelCanvas.clientHeight;if(!w||!h)return;
 if(tunnelCanvas.width!==w||tunnelCanvas.height!==h){tunnelCanvas.width=w;tunnelCanvas.height=h}
 const ctx=tunnelCtx,cx=w*.5,cy=h*.52;
 ctx.clearRect(0,0,w,h);ctx.strokeStyle=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
 const phase=full?(ts/12000)%1:0;
 for(let i=0;i<22;i++){
  const z=Math.pow((i+phase)/19,2.3),radius=z*w*.75,floor=cy+z*h*.53;
  ctx.globalAlpha=Math.min(.47,.055+z*.32);ctx.lineWidth=1+z*1.4;
  ctx.beginPath();ctx.moveTo(cx-radius,floor);ctx.lineTo(cx-radius,cy);
  ctx.ellipse(cx,cy,Math.max(.01,radius),Math.max(.01,radius*.56),0,Math.PI,Math.PI*2);ctx.lineTo(cx+radius,floor);ctx.stroke();
  ctx.globalAlpha*=.48;ctx.beginPath();ctx.moveTo(cx-radius,floor);ctx.lineTo(cx+radius,floor);ctx.stroke();
 }
 ctx.globalAlpha=.23;ctx.lineWidth=1;
 for(let i=-6;i<=6;i++){ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(cx+i*w*.22,h);ctx.stroke()}
 ctx.globalAlpha=1;if(full)tunnelFrame=requestAnimationFrame(paint);
 }
 paint(performance.now());
}
for(const ev of ['visibilitychange','motionchange'])document.addEventListener(ev,syncTunnel);
window.addEventListener('resize',syncTunnel);
new MutationObserver(syncTunnel).observe($('gate'),{attributes:true,attributeFilter:['hidden']});
function passwordToggle(b){
 const input=$(b.dataset.password);const show=input.type==='password';input.type=show?'text':'password';
 b.setAttribute('aria-pressed',String(show));b.setAttribute('aria-label',show?'隐藏密码':'显示密码');input.focus()
}
document.querySelectorAll('[data-password]').forEach(b=>b.onclick=()=>passwordToggle(b));
for(const ev of ['keydown','keyup'])$('loginForm').addEventListener(ev,e=>{$('caps').hidden=!e.getModifierState('CapsLock')});
function animateRoute(version){
 if(version!==revision||document.documentElement.dataset.motion==='off')return;
 const items=$('content').querySelectorAll('.topicCard,.deviceGrid > article,.joinGrid > .card,.drive > .card:not(.speedCard),.history,:scope > .card');
 [...items].slice(0,8).forEach((el,i)=>{
  el.style.setProperty('--entry-delay',`${i*30}ms`);
  el.classList.add('routeEntrance');
 });
}

const cartHistory=[];
let lastCartEntry='';
function logCart(action,c){
 const detail=action==='move'?`${directions[c.direction]} · ${c.speed}%`:({connect:'连接模拟器',disconnect:'断开并停车',emergency:'急停',stop:'停止'})[action];
 if(!detail||action==='move'&&detail===lastCartEntry)return;
 lastCartEntry=detail;cartHistory.unshift({time:new Date().toLocaleTimeString('zh-CN',{hour12:false}),detail});
 if(cartHistory.length>60)cartHistory.pop();paintHistory();
}
function paintHistory(){if($('cartHistory'))$('cartHistory').innerHTML=cartHistory.length?cartHistory.map(entry=>`<li><time>${entry.time}</time> ${entry.detail}</li>`).join(''):'<li class="muted">本次会话暂无指令</li>'}
const carDrawing=`<svg viewBox="0 0 110 170" aria-hidden="true"><g fill="var(--bg)" stroke="var(--muted)" stroke-width="2"><rect x="13" y="40" width="12" height="34" rx="4"/><rect x="85" y="40" width="12" height="34" rx="4"/><rect x="13" y="108" width="12" height="30" rx="4"/><rect x="85" y="108" width="12" height="30" rx="4"/></g><path fill="var(--card)" stroke="currentColor" stroke-width="3" d="M33 14Q55 4 77 14L87 47v86l-9 23H32l-9-23V47z"/><path fill="var(--tint)" stroke="currentColor" d="m33 45 5-17h34l5 17-6 13H39z M34 120h42l-3 18H37z"/><rect x="36" y="64" width="38" height="49" rx="8" fill="var(--raised)" stroke="var(--muted)"/><path d="m47 88 8-8 8 8" fill="none" stroke="currentColor" stroke-width="3"/></svg>`;
function gauge(){return `<div class="gauge"><svg viewBox="0 0 120 66" aria-hidden="true"><path d="M8 58a52 52 0 0 1 104 0" fill="none" stroke="var(--line)" stroke-width="7"/><path id="gaugeFill" d="M8 58a52 52 0 0 1 104 0" pathLength="100" stroke-dasharray="${speed} 100" fill="none" stroke="var(--accent)" stroke-width="7"/></svg><b id="speedVal">${speed}%</b></div>`}
let holdTimer=0,allowDelete=false,holdKey='';
function cancelHold(){clearTimeout(holdTimer);holdTimer=0;holdKey='';$('save').classList.remove('charging')}
function beginHold(event,key){
 if(editing?.action!=='delete'||!$('modal').open||$('save').disabled)return;
 event.preventDefault();if(holdTimer)return;holdKey=key;
 $('save').classList.add('charging');holdTimer=setTimeout(()=>{
  cancelHold();if(!$('modal').open||editing.action!=='delete')return;
  allowDelete=true;$('modalForm').requestSubmit($('save'));allowDelete=false;
 },900)
}
$('save').addEventListener('pointerdown',e=>{if(e.button===0)beginHold(e,'pointer')});
$('save').addEventListener('pointerleave',cancelHold);
$('save').addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key)&&!e.repeat)beginHold(e,e.key)});
document.addEventListener('keyup',e=>{if(e.key===holdKey)cancelHold()});
for(const ev of ['pointerup','pointercancel'])document.addEventListener(ev,cancelHold);
window.addEventListener('blur',cancelHold);$('save').addEventListener('blur',cancelHold);
$('modal').addEventListener('close',cancelHold);document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelHold()});

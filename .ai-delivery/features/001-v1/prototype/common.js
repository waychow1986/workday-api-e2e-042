// 原型共用：写死的示例数据与页面公共部分。数据只存在本浏览器会话里，不连后端。
function R(name, from, to){var a=[];var d=new Date(from+'T00:00:00');var e=new Date((to||from)+'T00:00:00');while(d<=e){a.push({date:fmt(d),type:'rest',name:name});d.setDate(d.getDate()+1);}return a;}
function W(name, date){return [{date:date,type:'work',name:name}];}
function fmt(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
var SEED = {
  '2025': {status:'saved', by:'李敏', at:'2024-11-13 10:22', entries:[].concat(
    R('元旦','2025-01-01'),
    W('春节','2025-01-26'),R('春节','2025-01-28','2025-02-04'),W('春节','2025-02-08'),
    R('清明节','2025-04-04','2025-04-06'),
    W('劳动节','2025-04-27'),R('劳动节','2025-05-01','2025-05-05'),
    R('端午节','2025-05-31','2025-06-02'),
    W('国庆节、中秋节','2025-09-28'),R('国庆节、中秋节','2025-10-01','2025-10-08'),W('国庆节、中秋节','2025-10-11'))},
  '2026': {status:'saved', by:'王磊', at:'2026-06-18 15:40', entries:[].concat(
    R('元旦','2026-01-01','2026-01-03'),W('元旦','2026-01-04'),
    W('春节','2026-02-14'),R('春节','2026-02-15','2026-02-23'),W('春节','2026-02-28'),
    R('清明节','2026-04-04','2026-04-06'),
    R('劳动节','2026-05-01','2026-05-05'),W('劳动节','2026-05-09'),
    R('端午节','2026-06-19','2026-06-21'),
    W('国庆节','2026-09-20'),R('中秋节','2026-09-25','2026-09-27'),
    R('国庆节','2026-10-01','2026-10-07'),W('国庆节','2026-10-10'))}
};
var KEY='wd-proto-years';
function loadYears(){try{var s=sessionStorage.getItem(KEY);if(s)return JSON.parse(s);}catch(e){}return JSON.parse(JSON.stringify(SEED));}
function saveYears(y){sessionStorage.setItem(KEY,JSON.stringify(y));}
function resetData(){sessionStorage.removeItem(KEY);sessionStorage.removeItem(HKEY);location.reload();}
function qs(k){return new URLSearchParams(location.search).get(k);}
var WEEK=['日','一','二','三','四','五','六'];
function weekday(ds){return new Date(ds+'T00:00:00').getDay();}
function isWeekend(ds){var w=weekday(ds);return w===0||w===6;}
var DECIDED={R1:1,R2:1,R3:1,R4:1,R5:1,R6:1,R7:1,R8:1,R9:1,R10:1,R11:1};
function pend(id){if(DECIDED[id])return '';return '<span class="pending" title="原型里出现、意图没有的规则，见 ROUNDS.md 第 3 轮 '+id+'，待产品负责人决定">待定 '+id+'</span>';}
function header(active, loggedIn){
  var nav = '<a href="index.html">原型导航</a>';
  var h = '<div class="proto-bar">原型：数据写死，只在本浏览器里临时保存，不连后端。标有 <span class="pending" style="margin:0">待定</span> 的是意图里没写、等你决定的规则。<a href="#" onclick="resetData();return false">恢复示例数据</a></div>'+
    '<div class="topbar"><span class="logo">📅 工作日查询服务</span><nav>'+
    '<a href="years.html" class="'+(active==='years'?'on':'')+'">节假日安排维护</a>'+
    '<a href="api.html" class="'+(active==='api'?'on':'')+'">查询接口说明</a>'+
    '</nav><span class="user">'+(loggedIn?'维护人：王磊 · <a href="login.html">退出</a>':'<a href="login.html">维护人登录</a>')+'</span></div>';
  document.write(h);
}
function toast(msg){var t=document.getElementById('toast');if(!t){t=document.createElement('div');t.id='toast';t.className='toast';document.body.appendChild(t);}t.innerHTML=msg;t.style.display='block';clearTimeout(t._h);t._h=setTimeout(function(){t.style.display='none';},2600);}

// 修改历史（第 2 轮：产品负责人要求完整记录谁、什么时候、改了哪天、改成什么）
function T(type,name){return {type:type,name:name};}
function firstBatch(at,by,year){return {at:at,by:by,year:year,kind:'首次保存并生效',changes:SEED[year].entries.map(function(e){return {date:e.date,action:'新增',before:null,after:T(e.type,e.name)};})};}
var HSEED=[
 {at:'2026-06-18 15:40',by:'王磊',year:'2026',kind:'修改',changes:[
   {date:'2026-10-08',action:'删除',before:T('rest','国庆节'),after:null},
   {date:'2026-09-20',action:'新增',before:null,after:T('work','国庆节')}]},
 {at:'2026-03-02 14:10',by:'李敏',year:'2026',kind:'修改',changes:[
   {date:'2026-02-28',action:'修改',before:T('work','春节调休'),after:T('work','春节')}]},
 firstBatch('2025-11-06 09:30','王磊','2026'),
 firstBatch('2024-11-13 10:22','李敏','2025')
];
// 首次录入时 2026 年的数据：有 10-08、没有 09-20（之后 06-18 那次修改才改成现在的样子）
HSEED[2].changes=HSEED[2].changes.filter(function(c){return c.date!=='2026-09-20'}).concat([{date:'2026-10-08',action:'新增',before:null,after:T('rest','国庆节')}]).map(function(c){return c.date==='2026-02-28'?{date:c.date,action:'新增',before:null,after:T('work','春节调休')}:c;}).sort(function(a,b){return a.date<b.date?-1:1});
var HKEY='wd-proto-history';
function loadHistory(){try{var s=sessionStorage.getItem(HKEY);if(s)return JSON.parse(s);}catch(e){}return JSON.parse(JSON.stringify(HSEED));}
function saveHistory(h){sessionStorage.setItem(HKEY,JSON.stringify(h));}
function typeText(t){return t?(t.type==='rest'?'<span class="tag off">节假日放假</span>':'<span class="tag work">调休上班</span>')+' '+t.name:'<span class="muted">（无）</span>';}
function summary(entries){var by={},order=[];entries.forEach(function(e){if(!by[e.name]){by[e.name]={rest:0,work:0};order.push(e.name);}by[e.name][e.type]++;});
 return order.map(function(n){return n+' 放 '+by[n].rest+(by[n].work?' · 班 '+by[n].work:'');}).join('　');}

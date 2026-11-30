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
function resetData(){sessionStorage.removeItem(KEY);location.reload();}
function qs(k){return new URLSearchParams(location.search).get(k);}
var WEEK=['日','一','二','三','四','五','六'];
function weekday(ds){return new Date(ds+'T00:00:00').getDay();}
function isWeekend(ds){var w=weekday(ds);return w===0||w===6;}
function pend(id){return '<span class="pending" title="原型里出现、意图没有的规则，见 ROUNDS.md 第 1 轮 '+id+'，待产品负责人决定">待定 '+id+'</span>';}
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

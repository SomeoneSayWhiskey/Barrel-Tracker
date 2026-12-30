(() => {
  const SUPABASE_URL = "https://eaaawoedrgtwplpsqmtr.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_rF0CThSCO--PWJwBVbLjjw_XqjMduVO";
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:"ssw_pwa_admin"}
  });
  const $ = id => document.getElementById(id);
  const state = {profile:null, busy:false, groups:[], distilleries:[], distributors:[], idle:null};
  const defaultSlogans = ["Good Whiskey. Good People.","Good pours. Better company.","A little oak. A lot of character.","Find your next favorite.","Barrel picks and good people.","Here’s to what’s in the glass."];
  const allowedThemes = new Set(["classic","christmas","newyear","valentine","stpatrick","spring","fourth","halloween","thanksgiving"]);
  function normalizeSlogans(list){const clean=Array.isArray(list)?[...new Set(list.map(x=>String(x||"").trim()).filter(x=>x&&x.length<=90))]:[];return clean.length?clean:defaultSlogans}
  function chooseSlogan(list){const options=normalizeSlogans(list);const previous=localStorage.getItem("ssw_pwa_last_slogan");const candidates=options.length>1?options.filter(x=>x!==previous):options;const picked=candidates[Math.floor(Math.random()*candidates.length)]||defaultSlogans[0];localStorage.setItem("ssw_pwa_last_slogan",picked);const line=$("launch-slogan");line.textContent=picked;line.classList.remove("pending")}
  function applyAppearance(theme){const selected=allowedThemes.has(theme)?theme:"classic";document.documentElement.dataset.sswTheme=selected;localStorage.setItem("ssw_pwa_theme",selected)}
  function centralDateParts(date){return Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(date).filter(part=>part.type!=="literal").map(part=>[part.type,Number(part.value)]))}
  function millisecondsUntilCentralMidnight(){const today=centralDateParts(new Date());const tomorrow=new Date(Date.UTC(today.year,today.month-1,today.day+1));const targetWall=Date.UTC(tomorrow.getUTCFullYear(),tomorrow.getUTCMonth(),tomorrow.getUTCDate(),0,0,5);let guess=targetWall;for(let attempt=0;attempt<3;attempt++){const atGuess=centralDateParts(new Date(guess));const representedWall=Date.UTC(atGuess.year,atGuess.month-1,atGuess.day,atGuess.hour,atGuess.minute,atGuess.second);guess+=targetWall-representedWall}return Math.max(1000,guess-Date.now())}
  function scheduleThemeRefresh(){setTimeout(async()=>{try{const {data,error}=await client.rpc("ssw_current_website_theme");if(!error)applyAppearance(data)}finally{scheduleThemeRefresh()}},millisecondsUntilCentralMidnight())}
  async function loadLaunchAppearance(){
    let cachedSlogans=defaultSlogans;
    try{const raw=localStorage.getItem("ssw_pwa_slogans");if(raw)cachedSlogans=normalizeSlogans(JSON.parse(raw))}catch{}
    applyAppearance(localStorage.getItem("ssw_pwa_theme")||"classic");
    let sloganSelected=false;
    const chooseOnce=list=>{if(sloganSelected)return;sloganSelected=true;chooseSlogan(list)};
    const fallbackTimer=setTimeout(()=>chooseOnce(cachedSlogans),650);
    try{
      const [themeResult,slogansResult]=await Promise.all([
        client.rpc("ssw_current_website_theme"),
        client.from("website_appearance").select("splash_slogans").eq("id",1).single()
      ]);
      let theme=themeResult.data;
      if(themeResult.error||!allowedThemes.has(theme)){
        const legacy=await client.from("website_appearance").select("theme").eq("id",1).single();
        if(!legacy.error)theme=legacy.data.theme;
        else console.warn("PWA scheduled theme unavailable",themeResult.error?.message||legacy.error.message);
      }
      applyAppearance(theme);
      if(slogansResult.error){
        console.warn("PWA splash slogans unavailable",slogansResult.error.message);
        clearTimeout(fallbackTimer);chooseOnce(cachedSlogans);return;
      }
      const next=normalizeSlogans(slogansResult.data?.splash_slogans);
      localStorage.setItem("ssw_pwa_slogans",JSON.stringify(next));
      clearTimeout(fallbackTimer);chooseOnce(next);
    }catch(error){
      clearTimeout(fallbackTimer);chooseOnce(cachedSlogans);
      console.warn("PWA appearance settings unavailable",error.message);
    }
  }
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const money = value => new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(Number(value)||0);
  const showStatus = (id,text,kind="") => {const el=$(id);if(el){el.textContent=text;el.className="status"+(kind?" "+kind:"")}};
  function activatePanel(name){document.querySelectorAll(".task-panel").forEach(p=>p.classList.toggle("active",p.id===`panel-${name}`));document.querySelectorAll(".tab[data-panel]").forEach(t=>t.classList.toggle("active",t.dataset.panel===name));}
  function showView(name){document.querySelectorAll(".view").forEach(v=>v.classList.toggle("active",v.id===name));$("tabs").hidden=name!=="tasks";window.scrollTo({top:0,behavior:"smooth"});}
  function resetIdle(){clearTimeout(state.idle);state.idle=setTimeout(async()=>{await signOut();showStatus("auth-status","Signed out after 30 minutes of inactivity.")},30*60*1000)}
  async function activeAdmin(session){
    const {data,error}=await client.from("admin_profiles").select("id,full_name,is_active").eq("auth_user_id",session.user.id).eq("is_active",true).maybeSingle();
    if(error)throw error;if(!data)throw new Error("This account is not an active administrator.");return data;
  }
  async function openAdmin(session){
    try{state.profile=await activeAdmin(session)}catch(error){await client.auth.signOut();state.profile=null;showStatus("auth-status",error.message||"Active administrator check failed.","error");return}
    $("account-label").textContent=state.profile.full_name;
    $("greeting").textContent=`Hello, ${state.profile.full_name.split(" ")[0]}`;
    showView("tasks");activatePanel("paid");resetIdle();await loadPaid();
  }
  async function signOut(){clearTimeout(state.idle);state.profile=null;state.groups=[];await client.auth.signOut();$("password").value="";$("account-label").textContent="Welcome";showView("welcome")}
  async function signIn(){
    if(state.busy)return;const email=$("email").value.trim().toLowerCase(),password=$("password").value;
    if(!email||!password){showStatus("auth-status","Enter your email and password.","error");return}
    state.busy=true;$("sign-in").disabled=true;showStatus("auth-status","Signing in…");
    try{const {data,error}=await client.auth.signInWithPassword({email,password});if(error)throw error;await openAdmin(data.session)}catch(error){showStatus("auth-status",error.message||"Sign-in failed.","error")}
    finally{state.busy=false;$("sign-in").disabled=false}
  }
  async function loadPaid(){
    if(!state.profile)return;showStatus("paid-status","Loading oldest unpaid orders…");$("paid-list").innerHTML="";
    const {data,error}=await client.rpc("pwa_admin_unpaid_orders_v1");
    if(error){showStatus("paid-status",`Could not load orders: ${error.message}`,"error");return}
    const grouped=new Map();
    for(const row of data||[]){const key=row.combined_order_id?`g:${row.combined_order_id}`:`o:${row.order_id}`;if(!grouped.has(key))grouped.set(key,{key,id:row.order_id,ref:row.order_reference,name:row.member_name,amount:0,submitted:row.submitted_at,source:row.referral_source,rows:[]});const g=grouped.get(key);g.amount+=Number(row.amount)||0;g.rows.push(row);if(new Date(row.submitted_at)<new Date(g.submitted))g.submitted=row.submitted_at}
    const rows=[...grouped.values()].sort((a,b)=>new Date(a.submitted)-new Date(b.submitted));
    if(!rows.length){$("paid-list").innerHTML='<article class="card"><div class="feature"><div class="feature-icon">✓</div><div><strong>No unpaid orders</strong><small>Refresh to check for new orders.</small></div></div></article>';showStatus("paid-status","Last refreshed just now.");return}
    $("paid-list").innerHTML=rows.map((g,i)=>`<article class="card"><div class="orderline"><div><strong>${escapeHTML(g.name)}</strong><div class="ref">${escapeHTML(g.ref)}</div></div><strong class="amount">${money(g.amount)}</strong></div><div class="smallmeta">${escapeHTML(new Date(g.submitted).toLocaleString())}${g.source==="BRTC"?" · BRTC":""}</div><button class="button full" data-pay="${i}">Mark as paid</button></article>`).join("");
    state.groups=rows;showStatus("paid-status",`${rows.length} unpaid order${rows.length===1?"":"s"} · oldest first`);
  }
  async function markPaid(index,button){
    const g=state.groups[index];if(!g||state.busy)return;
    const detail=`Member: ${g.name}\nAmount: ${money(g.amount)}\nOrder reference: ${g.ref}${g.rows.length>1?`\nThis covers ${g.rows.length} linked release records.`:""}`;
    if(!window.confirm(`Confirm this payment?\n\n${detail}\n\nMark this order as paid?`))return;
    state.busy=true;button.disabled=true;showStatus("paid-status","Saving payment…");
    try{const {data,error}=await client.rpc("pwa_admin_mark_paid_v1",{p_order_id:g.id,p_expected_reference:g.ref});if(error)throw error;if(!Number.isInteger(Number(data))||Number(data)<1)throw new Error("Payment update was not confirmed. Refresh before retrying.");await loadPaid();showStatus("paid-status",`${g.ref} marked paid.` ,"ok")}
    catch(error){showStatus("paid-status",`Payment was not confirmed: ${error.message}. Refresh before retrying.`,"error");button.disabled=false}
    finally{state.busy=false}
  }
  const pickupKey = g => `${g.retailer_id}|${g.coordinator_id}|${g.referral_source}`;
  async function loadPickups(){
    if(!state.profile)return;showStatus("pickup-status","Loading pickup groups…");$("pickup-list").innerHTML="";$("held-list").innerHTML="";
    const [pickupResult,heldResult]=await Promise.all([client.rpc("pwa_sc_pickup_rows_v1"),client.rpc("pwa_sc_prior_held_v1")]);
    if(pickupResult.error){showStatus("pickup-status",`Could not load pickups: ${pickupResult.error.message}`,"error");return}
    if(heldResult.error){showStatus("pickup-status",`Could not load held reminders: ${heldResult.error.message}`,"error");return}
    const groups=new Map();
    for(const row of pickupResult.data||[]){const key=pickupKey(row);if(!groups.has(key))groups.set(key,{key,retailer_id:row.retailer_id,retailer_name:row.retailer_name,coordinator_id:row.coordinator_id,coordinator_name:row.coordinator_name,referral_source:row.referral_source,rows:[]});groups.get(key).rows.push(row)}
    const list=[...groups.values()].sort((a,b)=>a.retailer_name.localeCompare(b.retailer_name)||a.referral_source.localeCompare(b.referral_source)||a.coordinator_name.localeCompare(b.coordinator_name));state.groups=list;
    if(!list.length){$("pickup-list").innerHTML='<article class="card"><strong>No bottles to collect</strong><div class="smallmeta">Paid pickup groups will appear here.</div></article>'}
    else $("pickup-list").innerHTML=list.map((g,i)=>{const totals=new Map();for(const r of g.rows){const key=`${r.bottle_type}|${r.bottle_id}`;if(!totals.has(key))totals.set(key,{name:r.bottle_name||r.bottle_code,quantity:0});totals.get(key).quantity+=Number(r.quantity_to_collect)||0}const total=[...totals.values()].reduce((n,x)=>n+x.quantity,0);const own=g.coordinator_id===state.profile.id;return `<article class="card"><div class="store-head"><div class="feature-icon">⌖</div><div><strong>${escapeHTML(g.retailer_name)}</strong><small>${escapeHTML(g.referral_source)} · ${escapeHTML(g.coordinator_name||"Unassigned SC")}</small></div></div>${[...totals.values()].map(x=>`<div class="bottleline"><span>${escapeHTML(x.name)}</span><strong>${x.quantity}</strong></div>`).join("")}<button class="button full ${own?"":"quiet"}" data-pickup="${i}" ${own?"":"disabled"}>${own?`Mark all ${total} picked up`:`Assigned to ${escapeHTML(g.coordinator_name||"another coordinator")}`}</button></article>`}).join("");
    const held=(heldResult.data||[]).filter(r=>Number(r.quantity_to_collect)>0);
    $("held-list").innerHTML=held.length?'<div class="kicker held-kicker">Read-only · Held bottles to collect</div>'+held.map(r=>`<article class="card reminder"><div class="smallmeta">${escapeHTML(r.referral_source)} · ${escapeHTML(r.order_reference)}</div><div class="bottleline"><span>${escapeHTML(r.bottle_name||r.bottle_code)}<small>${escapeHTML(r.bottle_code||"")}</small></span><strong>${Number(r.quantity_to_collect)}</strong></div><div class="smallmeta">Reminder only · no pickup action</div></article>`).join(""):'<div class="kicker held-kicker">Read-only · Held bottles to collect</div><article class="card"><div class="smallmeta">No held bottles currently need collection.</div></article>';
    showStatus("pickup-status",`${list.length} store group${list.length===1?"":"s"} · refreshed just now`);
  }
  async function confirmPickup(index,button){
    const g=state.groups[index];if(!g||g.coordinator_id!==state.profile.id||state.busy)return;
    const expected=new Map();for(const r of g.rows){const key=`${r.bottle_type}|${r.bottle_id}`;if(!expected.has(key))expected.set(key,{bottle_type:r.bottle_type,bottle_id:r.bottle_id,quantity:0});expected.get(key).quantity+=Number(r.quantity_to_collect)||0}
    const lines=[...expected.values()].filter(x=>x.quantity>0).sort((a,b)=>a.bottle_type.localeCompare(b.bottle_type)||a.bottle_id.localeCompare(b.bottle_id));const qty=lines.reduce((n,x)=>n+x.quantity,0);if(!qty)return;
    if(!window.confirm(`Confirm that all ${qty} bottles have been collected from ${g.retailer_name}?\n\n${g.referral_source} · ${g.coordinator_name}\nThis marks only this store and referral group as picked up.`))return;
    state.busy=true;button.disabled=true;showStatus("pickup-status","Saving pickup confirmation…");
    try{const {data,error}=await client.rpc("pwa_sc_confirm_pickup_v1",{p_retailer_id:g.retailer_id,p_referral_source:g.referral_source,p_expected_lines:lines});if(error)throw error;const result=Array.isArray(data)?data[0]:data;if(!result||Number(result.bottles_confirmed)!==qty)throw new Error("Pickup count did not match the confirmed group. Refresh and reconcile before retrying.");await loadPickups();showStatus("pickup-status",`${qty} bottles recorded as picked up from ${g.retailer_name}.`,"ok")}
    catch(error){showStatus("pickup-status",`Pickup was not confirmed: ${error.message}. Refresh before retrying.`,"error");button.disabled=false}
    finally{state.busy=false}
  }
  async function loadPickDirectories(){
    showStatus("pick-status","Loading distillery and distributor list…");
    const [dists,distributors]=await Promise.all([client.from("distilleries").select("id,name,abbreviation,distributor_id").order("name"),client.from("distributors").select("id,name,abbreviation,is_active").eq("is_active",true).order("name")]);
    if(dists.error||distributors.error){showStatus("pick-status",`Directory unavailable: ${(dists.error||distributors.error).message}`,"error");return}
    state.distilleries=dists.data||[];state.distributors=distributors.data||[];
    $("pick-distillery").innerHTML='<option value="">Choose distillery</option>'+state.distilleries.map(d=>`<option value="${escapeHTML(d.id)}">${escapeHTML(d.name)}</option>`).join("")+'<option value="__new__">+ Add new distillery</option>';
    $("pick-distributor").innerHTML='<option value="">Choose distributor</option>'+state.distributors.map(d=>`<option value="${escapeHTML(d.id)}">${escapeHTML(d.name)}</option>`).join("")+'<option value="__new__">+ Add new distributor</option>';
    syncPickDirectoryFields();showStatus("pick-status","Directory ready.");
  }
  function syncPickDirectoryFields(){
    const id=$("pick-distillery").value,isNew=id==="__new__",dist=state.distilleries.find(d=>d.id===id);$("new-distillery-fields").hidden=!isNew;$("pick-distillery-name").required=isNew;$("pick-distillery-abbr").required=isNew;
    if(dist?.distributor_id&&state.distributors.some(d=>d.id===dist.distributor_id))$("pick-distributor").value=dist.distributor_id;
    const addNew=$("pick-distributor").value==="__new__";$("pick-distributor").required=isNew||!dist?.distributor_id;$("pick-distributor").disabled=!!(dist?.distributor_id&&state.distributors.some(d=>d.id===dist.distributor_id));$("new-distributor-fields").hidden=!addNew;$("pick-new-distributor-name").required=addNew;$("pick-new-distributor-abbr").required=addNew;
  }
  function syncAgeFields(){const stated=$("pick-age-statement").value==="stated";$("pick-age-fields").hidden=!stated;$("pick-age-years").disabled=!stated;$("pick-age-months").disabled=!stated;if(!stated){$("pick-age-years").value="";$("pick-age-months").value=""}}
  function todayLocal(){const d=new Date();d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,10)}
  async function createPick(event){
    event.preventDefault();if(state.busy||!state.profile)return;const form=event.currentTarget;if(!form.reportValidity())return;
    const dName=$("pick-distillery").value==="__new__"?$("pick-distillery-name").value.trim():state.distilleries.find(d=>d.id===$("pick-distillery").value)?.name||"";
    const abbreviation=$("pick-distillery-abbr").value.trim().toUpperCase();const distilleryId=$("pick-distillery").value==="__new__"?null:$("pick-distillery").value;
    const selectedDist=state.distilleries.find(d=>d.id===distilleryId);let directory={distillery_name:dName,distillery_abbreviation:abbreviation};
    if($("pick-distributor").value==="__new__")directory.new_distributor={name:$("pick-new-distributor-name").value.trim(),abbreviation:$("pick-new-distributor-abbr").value.trim().toUpperCase()};else if($("pick-distributor").value)directory.distributor_id=$("pick-distributor").value;else if(!selectedDist?.distributor_id){showStatus("pick-status","Choose an active distributor.","error");return}
    const val=id=>$(id).value.trim(),num=id=>val(id)===""?null:Number(val(id));const members=val("pick-team").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const p={distillery_id:distilleryId,name:val("pick-name"),product_name:val("pick-product"),pick_date:val("pick-date"),original_barrel_number:val("pick-original-number"),tasting_proof:num("pick-proof"),estimated_bottles:num("pick-estimated"),age_statement:val("pick-age-statement"),age_years:num("pick-age-years"),age_months:num("pick-age-months"),tasting_notes:val("pick-tasting-notes"),other_notes:val("pick-other-notes")};
    state.busy=true;$("create-pick").disabled=true;showStatus("pick-status","Creating PICKED barrel…");
    try{const {data,error}=await client.rpc("create_picked_barrel",{p,directory,members});if(error)throw error;if(!data)throw new Error("Barrel creation was not confirmed.");form.reset();$("pick-date").value=todayLocal();syncPickDirectoryFields();syncAgeFields();showStatus("pick-status","PICKED barrel created. The code and current assignments were set by the existing server function.","ok")}
    catch(error){showStatus("pick-status",`Barrel was not confirmed: ${error.message}`,"error")}
    finally{state.busy=false;$("create-pick").disabled=false}
  }
  document.addEventListener("click",event=>{
    const paid=event.target.closest("[data-pay]");if(paid){markPaid(Number(paid.dataset.pay),paid);return}
    const pickup=event.target.closest("[data-pickup]");if(pickup){confirmPickup(Number(pickup.dataset.pickup),pickup);return}
    const tab=event.target.closest(".tab[data-panel]");if(tab){const panel=tab.dataset.panel;if(panel==="home"){showView("welcome");return}showView("tasks");activatePanel(panel);resetIdle();if(panel==="paid")loadPaid();if(panel==="pickups")loadPickups();if(panel==="newpick")loadPickDirectories()}
  });
  $("sign-in").addEventListener("click",signIn);$("password").addEventListener("keydown",e=>{if(e.key==="Enter")signIn()});$("sign-out").addEventListener("click",signOut);
  $("paid-refresh").addEventListener("click",loadPaid);$("pickup-refresh").addEventListener("click",loadPickups);$("newpick-form").addEventListener("submit",createPick);
  $("pick-distillery").addEventListener("change",syncPickDirectoryFields);$("pick-distributor").addEventListener("change",syncPickDirectoryFields);$("pick-age-statement").addEventListener("change",syncAgeFields);
  document.addEventListener("pointerdown",()=>{if($("tasks").classList.contains("active"))resetIdle()},{passive:true});document.addEventListener("keydown",()=>{if($("tasks").classList.contains("active"))resetIdle()},{passive:true});
  loadLaunchAppearance();scheduleThemeRefresh();
  $("pick-date").value=todayLocal();syncAgeFields();
  client.auth.getSession().then(({data})=>{if(data.session)openAdmin(data.session)});
  if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js",{scope:"/"}).catch(error=>console.warn("PWA worker registration unavailable",error)));
  setTimeout(()=>$("launch").classList.add("hide"),1300);
})();

// FitPulse V1.11 • personal PWA, minimal UI and itemised nutrition • no secrets
const $ = s => document.querySelector(s);
const ico = (name, cls='') => `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
const fix = (v,n=1) => num(v).toLocaleString('en-IN',{maximumFractionDigits:n});
const localDate = (d=new Date()) => { const t=new Date(d.getTime()-d.getTimezoneOffset()*60000); return t.toISOString().slice(0,10); };
const dayTitle = d => { if(!d) return '—'; const x=new Date(`${d}T12:00:00`);return x.toLocaleDateString('en-IN',{day:'numeric',month:'short'}); };
const uuid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const TABLES={weights:'weight_entries',meals:'meal_entries',gym:'gym_entries',yoga:'yoga_entries',mma:'mma_techniques',practices:'mma_practice_entries',recipes:'saved_recipes'};
const DATA_EMPTY=()=>({weights:[],meals:[],gym:[],yoga:[],mma:[],practices:[],recipes:[]});
const SETTINGS_DEFAULT={display_name:'',goal_weight:null,goal_calories:null,goal_protein:null,weekly_gym_goal:4,weekly_yoga_goal:6,weekly_mma_goal:2};
const state={page:'today',modal:null,formKind:null,filter:'all',mmaSearch:'',mmaCategory:'all',data:DATA_EMPTY(),settings:{...SETTINGS_DEFAULT},sb:null,user:null,cloud:false,voiceStatus:'idle',voicePreview:null,voiceMessage:'',speechRecognition:null,voiceInput:'',startedAt:0,cancelVoice:false,voiceFollowup:null,voiceLanguage:'en-IN',voiceStopRequested:false,voiceBase:'',voiceRestartCount:0,voiceCaptureMode:'gemini',mediaRecorder:null,mediaStream:null,recordedChunks:[],mediaStartedAt:0,recordingTimer:null,recordingTimeout:null,pendingAudioBlob:null,pendingAudioUrl:null,recordingFinalized:false,recordingStopRequested:false,recordingFinalizeTimer:null,nutritionReview:null};
const cfg=window.FITPULSE_CONFIG||{};
const hasCloud=Boolean(cfg.supabaseUrl && cfg.supabasePublishableKey);
// Keep every meal's nutrition itemised. Unknown does not mean zero.
const mealNutrition=(meal)=>{
 const items=Array.isArray(meal.items)?meal.items:[];
 const known=items.filter(i=>i.calories!==null&&i.calories!==undefined&&Number.isFinite(Number(i.calories)));
 return {calories:known.reduce((sum,i)=>sum+Number(i.calories),0),protein:items.filter(i=>i.protein!==null&&i.protein!==undefined).reduce((sum,i)=>sum+num(i.protein),0),missing:items.length-known.length,complete:items.length>0&&known.length===items.length};
};
const dailyCals=(date)=>state.data.meals.filter(x=>x.entry_date===date).reduce((s,x)=>s+mealNutrition(x).calories,0);
const dailyProtein=(date)=>state.data.meals.filter(x=>x.entry_date===date).reduce((s,x)=>s+mealNutrition(x).protein,0);
const nutritionMissing=(date)=>state.data.meals.filter(x=>x.entry_date===date).reduce((s,x)=>s+mealNutrition(x).missing,0);
const nutritionNote=(date)=>nutritionMissing(date)?`<div class="tiny nutrition-warning">${nutritionMissing(date)} item${nutritionMissing(date)===1?'':'s'} without kcal · total is partial</div>`:'';
// Conservative per-100g reference data. Only matches EXACT simple food descriptions
// and EXPLICIT gram amounts; it must never override saved recipes or branded labels.
// Sources: USDA FoodData Central (egg white FDC 172183); representative generic food data
// for other simple ingredients. These are estimates, never authoritative brand labels.
const FOOD_REFERENCES=[
 {name:/^(?:egg\s*whites?|egg\s*white\s*only)$/i,k:52,p:10.9,c:.7,f:.2,source:'USDA FDC 172183 · raw egg white'},
 {name:/^(?:whole\s*eggs?|eggs?)$/i,k:143,p:12.6,c:.7,f:9.5,source:'Generic raw whole egg'},
 {name:/^(?:onions?|pyaz)$/i,k:40,p:1.1,c:9.3,f:.1,source:'Generic raw onion'},
 {name:/^(?:tomatoes?|tamatar)$/i,k:18,p:.9,c:3.9,f:.2,source:'Generic raw tomato'},
 {name:/^(?:cooking\s*oil|vegetable\s*oil|sunflower\s*oil|olive\s*oil|oil)$/i,k:884,p:0,c:0,f:100,source:'Generic cooking oil'},
 {name:/^(?:plain\s*boiled\s*rice|cooked\s*white\s*rice)$/i,k:130,p:2.7,c:28.2,f:.3,source:'Generic cooked rice'},
];
const explicitGrams=(item)=>{
 if(Number.isFinite(Number(item.portion_grams))&&Number(item.portion_grams)>0)return Number(item.portion_grams);
 const m=String(item.quantity||'').match(/(?:^|\s)(\d+(?:\.\d+)?)\s*(?:g|grams?)\b/i);
 return m?Number(m[1]):null;
};
const itemNutrition=(item)=>{
 const original={...item}, grams=explicitGrams(original);
 // Do not upgrade a model's unverified assertion into "official" nutrition.
 if(/official\s+label/i.test(String(original.estimate_method||'')) && !original.label_verified){original.estimate_method='Product estimate · label unverified';original.estimate_confidence='low';}
 if(/web-supported estimate/i.test(String(original.estimate_method||'')) && !original.reference_url){original.estimate_method='Recipe estimate · source unverified';original.estimate_confidence='low';}
 const isSpecial=Boolean(original.recipe_ref||original.recipe_id||original.previous_meal_ref||/official\s+label|saved recipe|reused earlier/i.test(String(original.estimate_method||''))||original.source_type==='packaged'||original.source_venue);
 if(!isSpecial&&grams!==null){
  const ref=FOOD_REFERENCES.find(r=>r.name.test(String(original.name||'').trim()));
  if(ref){
   const ratio=grams/100, inferred={calories:Math.round(ref.k*ratio),protein:Math.round(ref.p*ratio*10)/10,carbs:Math.round(ref.c*ratio*10)/10,fat:Math.round(ref.f*ratio*10)/10};
   const discrepancy=original.calories!=null&&Math.abs(Number(original.calories)-inferred.calories)>Math.max(15,inferred.calories*.3);
   return {...original,...inferred,portion_grams:grams,estimate_method:'Reference estimate',estimate_confidence:'medium',nutrition_basis:ref.source,estimate_discrepancy:discrepancy?`Gemini estimate ${Math.round(Number(original.calories))} kcal differed from reference ${inferred.calories} kcal. Reference used.`:null};
  }
 }
 return original;
};
const normaliseMealNutrition=(meal)=>({...meal,items:(meal.items||[]).map(itemNutrition)});
const foodItemDetails=(items)=>`<div class="food-item-breakdown">${(items||[]).map(i=>`<div class="food-item-row"><div><strong>${escapeHtml(i.name)}</strong><span>${escapeHtml(i.quantity|| (i.portion_grams?`${fix(i.portion_grams,0)} g`:'Portion unspecified'))}</span></div><div class="food-item-values"><b>${i.calories==null?'—':fix(i.calories,0)} <small>kcal</small></b><small>${i.protein==null?'—':fix(i.protein)} g protein</small></div></div><div class="food-item-source">${escapeHtml(i.nutrition_basis||i.estimate_method||'Estimate')}${i.estimate_confidence?' · '+escapeHtml(i.estimate_confidence):''}${i.calories_low!=null&&i.calories_high!=null?' · '+fix(i.calories_low,0)+'–'+fix(i.calories_high,0)+' kcal':''}${i.assumptions?' · '+escapeHtml(i.assumptions):''}${i.estimate_discrepancy?' · '+escapeHtml(i.estimate_discrepancy):''}</div>`).join('')}</div>`;
const weekDates=(end=new Date(),length=7)=>Array.from({length},(_,i)=>localDate(new Date(end.getFullYear(),end.getMonth(),end.getDate()-length+1+i)));
const calendarWeekDates=()=>{const d=new Date();const off=(d.getDay()+6)%7;return Array.from({length:7},(_,i)=>localDate(new Date(d.getFullYear(),d.getMonth(),d.getDate()-off+i)));};
const uniqueDates=(arr)=>new Set(arr.map(x=>x.entry_date).filter(Boolean)).size;
const recent=(arr)=>[...arr].sort((a,b)=>String(b.created_at||b.entry_date||'').localeCompare(String(a.created_at||a.entry_date||'')));
const today=()=>localDate();
const currentWeight=()=>[...state.data.weights].sort((a,b)=>b.entry_date.localeCompare(a.entry_date)||String(b.created_at).localeCompare(String(a.created_at)))[0];
const avgWeight=()=>{const a=state.data.weights.filter(x=>weekDates().includes(x.entry_date));return a.length?a.reduce((s,x)=>s+num(x.kg),0)/a.length:null;};
const userName=()=>state.settings.display_name?.trim()||'Me';
const sameName=s=>String(s||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const weekCount=(rows,days=calendarWeekDates())=>uniqueDates(rows.filter(x=>days.includes(x.entry_date)));
const totalOrNull=(items,metric)=>items.length&&items.every(x=>x[metric]!==null&&x[metric]!==undefined&&Number.isFinite(Number(x[metric])))?items.reduce((n,x)=>n+Number(x[metric]),0):null;
const recipeTotals=(recipe)=>{const items=recipe.ingredients||[];return Object.fromEntries(['calories','protein','carbs','fat'].map(metric=>[metric,totalOrNull(items,metric)]));};
function recipeItem(recipe,servingsEaten=1,quantity=''){const div=num(recipe.servings)||1,ratio=servingsEaten/div,totals=recipeTotals(recipe);return {name:recipe.name,quantity:quantity||`${fix(servingsEaten)} serving${servingsEaten===1?'':'s'}`,recipe_id:recipe.id||null,recipe_version:recipe.version||1,servings_eaten:servingsEaten,source:'saved recipe',calories:totals.calories===null?null:Math.round(totals.calories*ratio),protein:totals.protein===null?null:Math.round(totals.protein*ratio*10)/10,carbs:totals.carbs===null?null:Math.round(totals.carbs*ratio*10)/10,fat:totals.fat===null?null:Math.round(totals.fat*ratio*10)/10};}
function findSavedRecipe(name){return state.data.recipes.find(r=>sameName(r.name)===sameName(name));}
function previousMealItem(ref,sourceDate=null,venue=''){
 const name=sameName(ref),place=sameName(venue);
 const ordered=recent(state.data.meals).filter(m=>!sourceDate||m.entry_date===sourceDate);
 const hits=ordered.flatMap(m=>(m.items||[]).filter(i=>sameName(i.name)===name && (!place||sameName(i.source_venue||'')===place)).map(i=>({item:i,entry_date:m.entry_date})));
 return hits[0]||null;
}
function nutritionSanity(actions){
 const issues=[];let needsAttention=false;
 for(const a of actions){if(a.type!=='meal')continue;let mealKnown=0;
  for(const i of (a.items||[])){
   if(i.unresolved){needsAttention=true;continue;}
   if(i.estimate_discrepancy){issues.push(i.estimate_discrepancy);needsAttention=true;}
   const c=i.calories==null?null:Number(i.calories),grams=Number(i.portion_grams)||Number(String(i.quantity||'').match(/(?:^|\s)(\d+(?:\.\d+)?)\s*g(?:rams?)?\b/i)?.[1]||0);
   if(c===null){issues.push(`Calories for ${i.name} are unknown. Tell me the amount or restaurant/brand to estimate.`);needsAttention=true;continue;}
   mealKnown+=c;
   if(c>=1300){issues.push(`${i.name}: ${Math.round(c)} kcal for one item is unusually high; check the portion and preparation.`);needsAttention=true;}
   if(grams>0&&c/grams*100>850){issues.push(`${i.name}: ${Math.round(c/grams*100)} kcal/100 g is implausibly high. Check the estimate.`);needsAttention=true;}
   if(grams>=150&&c/grams*100<12&&!/water|cucumber|lettuce|celery|clear broth/i.test(i.name)){
    issues.push(`${i.name}: ${Math.round(c)} kcal for ${Math.round(grams)} g seems unusually low. Check ingredients or cooking oil.`);needsAttention=true;
   }
   if(i.estimate_confidence==='low'){issues.push(`${i.name}: low-confidence estimate. Verify the portion or preparation.`);}
  }
  if(mealKnown>2000){issues.push(`This meal totals at least ${Math.round(mealKnown)} kcal. Confirm that the amounts are correct.`);needsAttention=true;}
 }
 return {issues:[...new Set(issues)],needsAttention};
}
function resolveRecipeReferences(actions){const warnings=[],pending=actions.filter(a=>a.type==='recipe');let unresolved=false;const output=actions.map(a=>{if(a.type!=='meal')return a;const items=(a.items||[]).flatMap(item=>{if(item.previous_meal_ref){
 const found=previousMealItem(item.previous_meal_ref,item.source_date,item.source_venue||'');
 if(!found){unresolved=true;warnings.push(`I couldn't find the earlier ${item.previous_meal_ref} entry. Please describe that meal or save the recipe.`);return {...item,unresolved:true};}
 const old=found.item,oldGrams=Number(old.portion_grams)||Number(String(old.quantity||'').match(/(?:^|\s)(\d+(?:\.\d+)?)\s*g\b/i)?.[1]||0),newGrams=Number(item.portion_grams)||0;
 if(newGrams>0&&!oldGrams){unresolved=true;warnings.push(`Earlier ${old.name} had no recorded weight. I can't safely scale its calories to ${newGrams} g; tell me the earlier portion.`);return {...item,unresolved:true};}
 const ratio=newGrams>0&&oldGrams>0?newGrams/oldGrams:1;
 if(ratio!==1)warnings.push(`${old.name}: scaled the earlier estimate from ${oldGrams} g to ${newGrams} g.`);
 const scaled={...old,quantity:item.quantity||old.quantity,portion_grams:newGrams||old.portion_grams||null,reused_from:found.entry_date,estimate_method:'reused earlier meal',calories:old.calories==null?null:Math.round(Number(old.calories)*ratio),calories_low:old.calories_low==null?null:Math.round(Number(old.calories_low)*ratio),calories_high:old.calories_high==null?null:Math.round(Number(old.calories_high)*ratio),protein:old.protein==null?null:Math.round(Number(old.protein)*ratio*10)/10,carbs:old.carbs==null?null:Math.round(Number(old.carbs)*ratio*10)/10,fat:old.fat==null?null:Math.round(Number(old.fat)*ratio*10)/10};
 return scaled;
 }if(item.recipe_ref){const recipe=pending.find(r=>sameName(r.name)===sameName(item.recipe_ref))||findSavedRecipe(item.recipe_ref);if(recipe){const previous=state.data.meals.find(m=>m.entry_date===item.source_date && (m.items||[]).some(x=>sameName(x.name)===sameName(recipe.name)));const priorItem=previous?.items?.find(x=>sameName(x.name)===sameName(recipe.name));const eaten=num(item.servings_eaten)>0?num(item.servings_eaten):num(item.portion_grams)>0&&num(recipe.yield_grams)>0?num(item.portion_grams)/num(recipe.yield_grams)*num(recipe.servings):num(priorItem?.servings_eaten)>0?num(priorItem.servings_eaten):num(recipe.servings)===1?1:null;if(eaten===null){unresolved=true;warnings.push(`How much ${recipe.name} did you eat? Say a serving count or weight in grams.`);return {...item,unresolved:true};}const q=num(item.portion_grams)>0?`${fix(num(item.portion_grams),0)} g`:`${fix(eaten)} serving${eaten===1?'':'s'}`;return recipeItem(recipe,eaten,q);}const older=state.data.meals.find(m=>(!item.source_date||m.entry_date===item.source_date)&&(m.items||[]).some(x=>sameName(x.name)===sameName(item.recipe_ref)));if(older){const old=older.items.find(x=>sameName(x.name)===sameName(item.recipe_ref));if(old){warnings.push(`${old.name}: reused the previous meal entry as a snapshot; save a recipe to preserve its ingredients.`);return {...old};}}unresolved=true;warnings.push(`I couldn't find the saved recipe “${item.recipe_ref}”. Please save the recipe first.`);return {...item,unresolved:true};}return item;});return {...a,items};});return {actions:output,warnings,unresolved};}

function toast(s){const holder=$('#toast-area');if(!holder)return;const e=document.createElement('div');e.className='toast';e.textContent=s;holder.append(e);setTimeout(()=>e.remove(),4400);}
function saveDemo(){localStorage.setItem('fitpulse_demo_v1',JSON.stringify({data:state.data,settings:state.settings}));}
function loadDemo(){try{const stored=JSON.parse(localStorage.getItem('fitpulse_demo_v1')||'{}');state.data={...DATA_EMPTY(),...stored.data};state.settings={...SETTINGS_DEFAULT,...stored.settings};if(stored.settings?.weekly_yoga_goal===undefined && state.settings.weekly_gym_goal===3)state.settings.weekly_gym_goal=4;}catch{state.data=DATA_EMPTY();}}
// Startup recovery: network/CDN failures should never leave the user on a permanent splash screen.
function withStartupTimeout(promise, milliseconds, label){
 let timer;
 return Promise.race([Promise.resolve(promise),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`${label} timed out`)),milliseconds);})]).finally(()=>clearTimeout(timer));
}
async function importSupabaseClient(){
 const sources=['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm','https://esm.sh/@supabase/supabase-js@2?bundle'];
 const problems=[];
 for(const url of sources){
  try{const mod=await withStartupTimeout(import(url),10000,'Supabase library download');if(typeof mod.createClient==='function')return mod;problems.push('Invalid module from '+new URL(url).hostname);}
  catch(err){problems.push(`${new URL(url).hostname}: ${err.message}`);}
 }
 throw Error('Unable to load the Supabase library. '+problems.join(' | '));
}
function showStartupProblem(error){
 console.error('FitPulse startup failure',error);
 const root=document.getElementById('app');if(!root)return;
 const msg=String(error?.message||'A startup problem occurred.');
 root.innerHTML=`<main class="loading-page" style="padding:26px;text-align:center;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:16px;min-height:100vh">
  <div style="font-size:30px;font-weight:800">FitPulse</div>
  <h1 style="margin:0;font-size:25px">FitPulse couldn't finish loading</h1>
  <p style="max-width:520px;color:#b9cbe4">Your records remain in Supabase. Please check your internet connection and retry. If this keeps happening, use the error text below to report the problem.</p>
  <button id="fitpulse-start-retry" style="padding:14px 28px;border:0;border-radius:20px;background:#d1f7e7;color:#112943;font-weight:800">Reload FitPulse</button>
  <p style="max-width:650px;overflow-wrap:anywhere;color:#96adca;font-size:12px">${escapeHtml(msg)}</p>
 </main>`;
 document.getElementById('fitpulse-start-retry')?.addEventListener('click',()=>location.reload());
}
async function start(){
 try {
  if(hasCloud){
   const mod=await importSupabaseClient();
   state.sb=mod.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
   const sessionResponse=await withStartupTimeout(state.sb.auth.getSession(),12000,'Authentication check');
   const session=sessionResponse?.data?.session;
   state.user=session?.user||null;
   state.cloud=true;
   state.sb.auth.onAuthStateChange((event,nextSession)=>{
    const id=nextSession?.user?.id||null;
    if(id!==state.user?.id){
     state.user=nextSession?.user||null;
     if(state.user){loadCloud().then(render).catch(showStartupProblem);}
     else{state.data=DATA_EMPTY();state.settings={...SETTINGS_DEFAULT};render();}
    }
   });
   if(state.user)await withStartupTimeout(loadCloud(),22000,'Loading your saved records');
  }else loadDemo();
  render();
  if('serviceWorker' in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(e=>console.warn('PWA offline mode unavailable',e));
 }catch(error){showStartupProblem(error);}
}

async function loadCloud(){if(!state.sb||!state.user)return;const newData=DATA_EMPTY();for(const [key,table] of Object.entries(TABLES)){const {data,error}=await state.sb.from(table).select('*').order('created_at',{ascending:false}).limit(2000);if(error)throw new Error(`Unable to load ${key}: ${error.message}`);newData[key]=data||[];}const {data:s,error:se}=await state.sb.from('user_settings').select('*').eq('user_id',state.user.id).maybeSingle();if(se)throw new Error(`Unable to load settings: ${se.message}`);state.data=newData;state.settings={...SETTINGS_DEFAULT,...s};}
async function saveRecord(kind,values){if(!TABLES[kind])throw Error('Unknown record type');if(kind==='weights'){const existing=state.data.weights.find(x=>x.entry_date===values.entry_date);if(existing){if(state.cloud){const {error}=await state.sb.from('weight_entries').update({kg:values.kg}).eq('id',existing.id);if(error)throw Error(error.message);}existing.kg=values.kg;if(!state.cloud)saveDemo();return existing;}}const r={...values,id:uuid(),created_at:new Date().toISOString()};if(state.cloud){if(!state.user)throw Error('Sign in first.');r.user_id=state.user.id;const {error}=await state.sb.from(TABLES[kind]).insert(r);if(error)throw new Error(error.message);}state.data[kind].unshift(r);if(!state.cloud)saveDemo();return r;}
async function saveRecipe(values){const old=findSavedRecipe(values.name);const record={...values,id:old?.id||uuid(),version:old?(num(old.version)||1)+1:1,created_at:old?.created_at||new Date().toISOString(),updated_at:new Date().toISOString()};if(state.cloud){if(!state.user)throw Error('Sign in first.');record.user_id=state.user.id;const query=old?state.sb.from('saved_recipes').update(record).eq('id',record.id):state.sb.from('saved_recipes').insert(record);const {error}=await query;if(error)throw Error(error.message);}if(old)state.data.recipes=state.data.recipes.filter(r=>r.id!==old.id);state.data.recipes.unshift(record);if(!state.cloud)saveDemo();return record;}
async function removeRecord(kind,id){if(!TABLES[kind])return;if(state.cloud){const {error}=await state.sb.from(TABLES[kind]).delete().eq('id',id);if(error)throw Error(error.message);}state.data[kind]=state.data[kind].filter(x=>x.id!==id);if(kind==='mma')state.data.practices=state.data.practices.filter(x=>x.technique_id!==id);if(!state.cloud)saveDemo();render();toast('Entry deleted.');}
async function saveSettings(obj){state.settings={...state.settings,...obj};if(state.cloud){const {error}=await state.sb.from('user_settings').upsert({...state.settings,user_id:state.user.id,updated_at:new Date().toISOString()},{onConflict:'user_id'});if(error)throw Error(error.message);}else saveDemo();render();toast('Settings saved.');}
function brand(){return `<div class="brand"><span class="brand-symbol">${ico('activity')}</span><span>Fit<span class="brand-pulse">Pulse</span></span></div>`;}
const NAV=[['today','home','Today'],['food','food','Nutrition'],['training','training','Training'],['mma','mma','MMA'],['insights','insights','Insights']];
function sidebar(){return `<aside class="sidebar"><div>${brand()}</div><div class="side-links">${NAV.map(([id,icon,label])=>`<button class="nav-link ${state.page===id?'active':''}" data-page="${id}">${ico(icon)} ${label}</button>`).join('')}<div class="divider"></div><button class="nav-link ${state.page==='settings'?'active':''}" data-page="settings">${ico('settings')} Settings</button></div><div class="side-footer"><div class="side-profile"><div class="avatar">${escapeHtml(userName().slice(0,1).toUpperCase())}</div><div><strong style="font-size:12px">${escapeHtml(userName())}</strong><div class="tiny">${state.cloud?'Synced securely':'Local demo mode'}</div></div></div></div></aside>`;}
function topbar(){return `<div class="topbar"><div class="mobile-brand">${brand()}</div><div class="topbar-title">FitPulse</div><div class="top-actions"><span class="status-pill"><span class="status-dot"></span>${state.cloud?'CLOUD SYNC':'LOCAL DEMO'}</span><button class="round-btn" aria-label="Settings" data-page="settings">${ico('settings')}</button></div></div>`;}
function bottomNav(){return `<nav class="fixed-bottom" aria-label="Mobile navigation">${[['today','home','Today'],['food','food','Food'],['training','training','Training']].map(([id,icon,label])=>`<button class="mobile-nav-btn ${state.page===id?'active':''}" data-page="${id}">${ico(icon)}${label}</button>`).join('')}<span class="mobile-voice-space"></span>${[['mma','mma','MMA'],['insights','insights','Insights']].map(([id,icon,label])=>`<button class="mobile-nav-btn ${state.page===id?'active':''}" data-page="${id}">${ico(icon)}${label}</button>`).join('')}</nav>`;}
function topHeading(title,desc,cta='',kind=''){return `<div class="page-heading"><div><h1>${title}</h1></div>${cta?`<button class="header-action" data-action="add" data-kind="${kind}">${ico('plus','sm')}${cta}</button>`:''}</div>`;}
function banner(){return state.cloud?'':`<div class="banner info">${ico('shield')} <span><strong>Preview mode:</strong> entries save only in this browser. To enable private cloud sync and AI voice logging, configure Supabase following SETUP.md. Clearing this browser's site data can erase demo records.</span></div>`;}
function home(){const t=today(),weight=currentWeight(),kcal=dailyCals(t),protein=dailyProtein(t),wavg=avgWeight(),week=calendarWeekDates();const gyms=weekCount(state.data.gym,week),yogas=weekCount(state.data.yoga,week),mmas=weekCount(state.data.practices,week);const cgoal=num(state.settings.goal_calories),pgoal=num(state.settings.goal_protein);const activity=[...state.data.weights.map(x=>({...x,_kind:'weights'})),...state.data.meals.map(x=>({...x,_kind:'meals'})),...state.data.gym.map(x=>({...x,_kind:'gym'})),...state.data.yoga.map(x=>({...x,_kind:'yoga'})),...state.data.practices.map(x=>({...x,_kind:'practices'})),...state.data.mma.map(x=>({...x,_kind:'mma'}))].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))).slice(0,5);
 const stat=(label,count,target)=>`<div class="stat-card"><span>${label}</span><strong>${count}<small> / ${target}</small></strong><div class="progress-line"><span style="width:${Math.min(100,count/Math.max(1,target)*100)}%"></span></div></div>`;
 return `${banner()}<section class="hero"><div class="hero-content"><div class="kicker">${escapeHtml(new Date().toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short'}))}</div><div><div class="hero-title">Today.</div><div class="hero-bottom"><button class="hero-cta" data-action="voice">${ico('mic','sm')} Speak</button></div></div></div></section>
 <div class="sections-row"><section class="glass pad"><div class="card-title-row"><div><h2>Quick entry</h2></div></div><div class="quick-grid">${[['weight','weight','Weight'],['food','food','Food'],['training','training','Gym'],['yoga','activity','Yoga'],['mma','mma','MMA']].map(([kind,icon,label])=>`<button data-action="add" data-kind="${kind}" class="quick-item">${ico(icon)}<span>${label}</span></button>`).join('')}</div></section>
 <section class="glass pad"><div class="card-title-row"><h2>Overview</h2><span class="pill">${escapeHtml(dayTitle(t))}</span></div><div class="daily-summary"><div class="metric"><strong>${weight?fix(weight.kg):'—'}<span class="unit"> ${weight?'kg':''}</span></strong><small>Weight</small></div><div class="metric"><strong>${fix(kcal,0)}</strong><small>kcal</small></div><div class="metric"><strong>${fix(protein,0)}<span class="unit"> g</span></strong><small>Protein</small></div></div>${nutritionNote(t)}${cgoal?`<div class="progress-line"><span style="width:${Math.min(100,Math.round(kcal/cgoal*100))}%"></span></div><div class="tiny" style="margin-top:7px">${fix(kcal,0)} / ${fix(cgoal,0)} kcal target</div>`:`<div class="tiny" style="margin-top:16px">${pgoal?`Protein target ${fix(pgoal,0)} g · `:''}<button class="link-btn" data-page="settings">Set goals ${ico('arrow','sm')}</button></div>`}</section></div>
 <div class="bottom-row"><section class="glass pad"><div class="card-title-row"><h2>Activity</h2><button class="link-btn" data-page="insights">Insights ${ico('arrow','sm')}</button></div>${activity.length?`<div class="timeline">${activity.map(x=>activityRow(x)).join('')}</div>`:emptyInline('No activity')}</section><section class="glass pad"><div class="card-title-row"><h2>This week</h2></div><div class="stat-row weekly-goals">${stat('Gym days',gyms,num(state.settings.weekly_gym_goal))}${stat('Yoga days',yogas,num(state.settings.weekly_yoga_goal))}${stat('MMA practice',mmas,num(state.settings.weekly_mma_goal))}</div><div class="strip-stats"><span class="pill">${ico('weight','sm')} ${wavg?`${fix(wavg)} kg 7d avg`:'No 7d weight avg'}</span><span class="pill">${ico('food','sm')} ${state.data.recipes.length} recipes</span></div></section></div>`;
}
function emptyInline(text){return `<div class="empty">${escapeHtml(text)}</div>`;}
function activityRow(x){const k=x._kind;const props={weights:['weight','Morning weight',`${fix(x.kg)} kg`],meals:['food',`${x.meal_type||'Meal'} logged`,`${(x.items||[]).length} items`],gym:['training',x.exercise,`${(x.sets||[]).length} sets`],mma:['mma',x.title,`${x.category||'Technique'}`],practices:['activity','MMA practice',`${x.notes||'Session'}`],yoga:['activity','Yoga',`${x.duration_minutes?`${x.duration_minutes} minutes`:'Session logged'}`]};const [icon,title,detail]=props[k]||props.mma;return `<div class="event"><div class="event-icon">${ico(icon)}</div><div class="event-main"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(detail)}</small></div><div class="event-right">${dayTitle(x.entry_date||x.created_at?.slice(0,10))}</div></div>`;}
function recordCard(kind,r){let icon='weight',title='',meta='',right='';if(kind==='weights'){icon='weight';title=`${fix(r.kg)} kg`;meta=`${dayTitle(r.entry_date)} · Morning`;right='';}if(kind==='meals'){icon='food';title=r.meal_type||'Meal';const totals=mealNutrition(r);meta=`${(r.items||[]).length} food${(r.items||[]).length===1?'':'s'} · ${totals.missing?'Partial estimate':'Estimated'}`;right=`${totals.complete||totals.calories>0?fix(totals.calories,0):'—'}<small>${totals.missing?'partial kcal':'kcal est.'}</small>`;}if(kind==='yoga'){icon='activity';title=`Yoga · ${r.style||'Session'}`;meta=r.duration_minutes?`${r.duration_minutes} min · ${r.notes||'Completed'}`:(r.notes||'Completed');right='';}if(kind==='recipes'){icon='food';title=r.name;meta=(r.ingredients||[]).map(i=>`${i.name}${i.grams?` ${fix(i.grams,0)} g`:''}`).join(' · ');right=`<span class="pill">${fix(r.servings)} servings</span>`;}if(kind==='gym'){icon='training';title=r.exercise;meta=(r.sets||[]).map(x=>`${fix(x.weight)}kg × ${fix(x.reps,0)}`).join('  ·  ');right=`${(r.sets||[]).length}<small>sets</small>`;}if(kind==='mma'){icon='mma';title=r.title;meta=r.notes||r.video_url||'Saved technique';right=`<span class="pill ${r.status==='Confident'?'green':'blue'}">${escapeHtml(r.status||'Saved')}</span>`;}if(kind==='practices'){icon='activity';title='Practice: '+(state.data.mma.find(x=>x.id===r.technique_id)?.title||'MMA');meta=r.notes||'Practice logged';right='';}return `<div class="record-card"><div class="record-icon">${ico(icon)}</div><div class="record-body"><div class="mini-label">${dayTitle(r.entry_date||r.created_at?.slice(0,10))}</div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(meta)}</p>${kind==='meals'?`<details class="food-details"><summary>Breakdown</summary>${foodItemDetails(r.items||[])}<button class="mini-nutrition-btn" data-action="reanalyse-meal" data-id="${escapeHtml(r.id)}">Recalculate</button></details>`:''}${kind==='mma'&&r.video_url?`<a class="link-btn" href="${escapeHtml(safeUrl(r.video_url))}" target="_blank" rel="noopener noreferrer">${ico('link','sm')} View source</a>`:''}</div>${right?`<div class="record-side">${right}</div>`:''}${kind==='mma'?`<button class="round-btn" title="Advance learning status" data-action="next-status" data-id="${r.id}" style="width:35px;height:35px">${ico('arrow','sm')}</button><button class="round-btn" title="Log practice" data-action="practice" data-id="${r.id}" style="width:35px;height:35px">${ico('check','sm')}</button>`:''}<button class="delete-mini" aria-label="Delete entry" data-action="delete" data-kind="${kind}" data-id="${r.id}">${ico('trash','sm')}</button></div>`;}
function emptyCards(kind,msg){return `<div class="empty-state">${ico(kind==='weights'?'weight':kind==='meals'?'food':kind==='gym'?'training':'mma')}<strong>No entries</strong><button class="btn" data-action="add" data-kind="${({weights:'weight',meals:'food',gym:'training',yoga:'yoga',mma:'mma',recipes:'recipe'})[kind]||'weight'}">${ico('plus','sm')} Add</button></div>`;}
function safeUrl(x){try{const u=new URL(x);return['http:','https:'].includes(u.protocol)?u.href:'#'}catch{return '#'}}
function weightPage(){const sorted=[...state.data.weights].sort((a,b)=>b.entry_date.localeCompare(a.entry_date));const current=sorted[0],average=avgWeight();return `${topHeading('Weight','Record each morning. Focus on the trend, not one number.','Add weight','weight')}<div class="insights-grid"><div class="insight-block"><div class="mutedline">Latest weight</div><div class="insight-number">${current?fix(current.kg):'—'} <small>kg</small></div><div class="tiny">${current?dayTitle(current.entry_date):'No readings yet'}</div></div><div class="insight-block"><div class="mutedline">7-day average</div><div class="insight-number">${average?fix(average):'—'} <small>kg</small></div></div><div class="insight-block"><div class="mutedline">Goal weight</div><div class="insight-number">${state.settings.goal_weight?fix(state.settings.goal_weight):'—'} <small>kg</small></div><button class="link-btn" data-page="settings">Change target ${ico('arrow','sm')}</button></div></div><div class="chart-panel"><div class="card-title-row"><h2>Weight trend</h2><span class="pill">Last 30 entries</span></div>${weightChart()}</div><div class="section-gap"></div><div class="glass pad"><div class="card-title-row"><h2>Weight history</h2><span class="mutedline">${sorted.length} entries</span></div><div class="list-cards">${sorted.length?sorted.map(r=>recordCard('weights',r)).join(''):emptyCards('weights','')}</div></div>`;}
function weightChart(){const rows=[...state.data.weights].sort((a,b)=>a.entry_date.localeCompare(b.entry_date)).slice(-30);if(rows.length<2)return emptyInline('No trend yet');const vals=rows.map(x=>num(x.kg)),min=Math.floor((Math.min(...vals)-.5)*2)/2,max=Math.ceil((Math.max(...vals)+.5)*2)/2,range=Math.max(1,max-min),W=700,H=220;const pts=rows.map((x,i)=>({x:42+i*(W-64)/Math.max(1,rows.length-1),y:18+(max-num(x.kg))/range*160,v:x.kg}));const path=pts.map((p,i)=>`${i?'L':'M'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');return `<svg viewBox="0 0 700 230" role="img" aria-label="Weight trend for ${rows.length} readings"><defs><linearGradient id="chartG" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#94e6c6" stop-opacity=".3"/><stop offset="1" stop-color="#94e6c6" stop-opacity="0"/></linearGradient></defs>${[0,1,2,3].map(i=>`<line x1="42" x2="680" y1="${18+i*53}" y2="${18+i*53}" stroke="#c3e5ff" stroke-opacity=".11"/><text class="chart-axis" x="3" y="${22+i*53}">${fix(max-i*range/3)}</text>`).join('')}<path d="${path} L ${pts[pts.length-1].x},178 L ${pts[0].x},178Z" fill="url(#chartG)"/><path d="${path}" fill="none" stroke="#9af4ca" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>${pts.map(p=>`<circle cx="${p.x}" cy="${p.y}" r="3" fill="#c7fce8"/>`).join('')}<text class="chart-axis" x="42" y="210">${dayTitle(rows[0].entry_date)}</text><text class="chart-axis" x="638" y="210">${dayTitle(rows[rows.length-1].entry_date)}</text></svg><div class="chart-note">Changes in body weight can reflect water, food intake and other day-to-day variation.</div>`;}
function foodPage(){const rows=recent(state.data.meals),t=today(),cal=dailyCals(t),p=dailyProtein(t);const cgoal=num(state.settings.goal_calories),pgoal=num(state.settings.goal_protein);return `${topHeading('Food','Speak your meal. Review the estimate. Build awareness.','Add meal','food')}<div class="insights-grid"><div class="insight-block"><div class="mutedline">Calories today</div><div class="insight-number">${fix(cal,0)} <small>kcal</small></div>${nutritionNote(t)}${cgoal?`<div class="progress-line"><span style="width:${Math.min(100,cal/cgoal*100)}%"></span></div><div class="tiny">${fix(cgoal,0)} kcal goal</div>`:''}</div><div class="insight-block"><div class="mutedline">Protein today</div><div class="insight-number">${fix(p,0)} <small>g</small></div>${pgoal?`<div class="progress-line"><span style="width:${Math.min(100,p/pgoal*100)}%"></span></div><div class="tiny">${fix(pgoal,0)} g goal</div>`:''}</div><div class="insight-block"><div class="mutedline">Days logged this week</div><div class="insight-number">${uniqueDates(rows.filter(x=>weekDates().includes(x.entry_date)))} <small>/ 7</small></div></div></div><div class="section-gap"></div><div class="glass pad"><div class="card-title-row"><h2>Recipes</h2><button class="header-action" data-action="add" data-kind="recipe">${ico('plus','sm')} Add recipe</button></div><div class="list-cards">${state.data.recipes.length?recent(state.data.recipes).map(r=>`<div class="record-card"><div class="record-icon">${ico('food')}</div><div class="record-body"><strong>${escapeHtml(r.name)}</strong><p>${escapeHtml((r.ingredients||[]).map(i=>`${i.name}${i.grams?` ${fix(i.grams,0)}g`:''}`).join(' · '))}</p><div class="tiny">Full batch: ${fix(r.servings)} serving(s) · v${r.version||1}</div></div><button class="btn" data-action="use-recipe" data-id="${r.id}">Log</button><button class="delete-mini" aria-label="Delete recipe" data-action="delete" data-kind="recipes" data-id="${r.id}">${ico('trash','sm')}</button></div>`).join(''):emptyInline('No recipes')}</div></div><div class="section-gap"></div><div class="glass pad"><div class="card-title-row"><h2>Food log</h2><span class="pill">${rows.length} meal${rows.length===1?'':'s'}</span></div><div class="list-cards">${rows.length?rows.map(r=>recordCard('meals',r)).join(''):emptyCards('meals','Speak something like “Breakfast: three eggs and two slices of toast.”')}</div></div>`;}
function gymPage(){const rows=recent(state.data.gym),week=calendarWeekDates(),thisWeek=rows.filter(x=>week.includes(x.entry_date)),gymDays=uniqueDates(thisWeek),volume=rows.reduce((total,r)=>total+(r.sets||[]).reduce((s,set)=>s+num(set.weight)*num(set.reps),0),0),best=[...rows].sort((a,b)=>Math.max(...(b.sets||[]).map(x=>num(x.weight)),0)-Math.max(...(a.sets||[]).map(x=>num(x.weight)),0))[0];return `${topHeading('Strength training','Every set counts. Keep track of your personal records.','Add gym','training')}<div class="insights-grid"><div class="insight-block"><div class="mutedline">Gym days this week</div><div class="insight-number">${gymDays} <small>/ ${num(state.settings.weekly_gym_goal)}</small></div><div class="progress-line"><span style="width:${Math.min(100,gymDays/Math.max(1,num(state.settings.weekly_gym_goal))*100)}%"></span></div></div><div class="insight-block"><div class="mutedline">Volume</div><div class="insight-number">${fix(volume,0)} <small>kg</small></div></div><div class="insight-block"><div class="mutedline">Top weight</div><div class="insight-number">${best?fix(Math.max(...best.sets.map(x=>num(x.weight)))):'—'} <small>kg</small></div><div class="tiny">${escapeHtml(best?.exercise||'No sets logged')}</div></div></div><div class="section-gap"></div><div class="glass pad"><div class="card-title-row"><h2>Workout history</h2><span class="pill">${rows.length} exercises</span></div><div class="list-cards">${rows.length?rows.map(r=>recordCard('gym',r)).join(''):emptyCards('gym','Say “Bench press: 50 kilos for 10, 55 for 8, 60 for 6.”')}</div></div>${exerciseRecords(rows)}<div class="section-gap"></div><div class="glass pad"><div class="card-title-row"><h2>Yoga · ${weekCount(state.data.yoga)} / ${num(state.settings.weekly_yoga_goal)} this week</h2><button class="header-action" data-action="add" data-kind="yoga">${ico('plus','sm')} Add yoga</button></div><div class="list-cards">${state.data.yoga.length?recent(state.data.yoga).map(r=>recordCard('yoga',r)).join(''):emptyInline('No yoga sessions')}</div></div>`;}
function exerciseRecords(rows){if(!rows.length)return '';const map={};for(const r of rows){const key=(r.exercise||'Exercise').trim();if(!map[key])map[key]=[];map[key].push(...(r.sets||[]));}return `<div class="section-gap"></div><div class="glass pad"><div class="card-title-row"><h2>Exercise personal records</h2><span class="tiny">Best reps at each logged weight</span></div><div class="list-cards">${Object.entries(map).slice(0,20).map(([name,sets])=>{const pr={};sets.forEach(s=>{const k=fix(s.weight);pr[k]=Math.max(pr[k]||0,num(s.reps));});return `<div class="record-card"><div class="record-icon">${ico('training')}</div><div class="record-body"><strong>${escapeHtml(name)}</strong><p>${Object.entries(pr).sort((a,b)=>num(b[0])-num(a[0])).slice(0,5).map(([kg,reps])=>`${kg} kg × ${reps} reps`).join('  ·  ')}</p></div></div>`;}).join('')}</div></div>`;}
function filteredMMA(){return recent(state.data.mma).filter(x=>(state.filter==='all'||(x.status||'Saved').toLowerCase()===state.filter)&&(state.mmaCategory==='all'||(x.category||'Other')===state.mmaCategory)&&(`${x.title} ${x.notes||''} ${x.category||''}`).toLowerCase().includes(state.mmaSearch.toLowerCase().trim()));}
function mmaResults(){const list=filteredMMA();return list.length?list.map(r=>recordCard('mma',r)).join(''):emptyCards('mma',state.filter==='all'?'No matching techniques. Try another search.':'No techniques in this stage.');}
function mmaPage(){const practices=recent(state.data.practices);return `${topHeading('MMA library','Save combinations. Revisit techniques. Train with intention.','Save technique','mma')}<div class="insights-grid"><div class="insight-block"><div class="mutedline">Saved techniques</div><div class="insight-number">${state.data.mma.length}</div><div class="tiny">Your training library</div></div><div class="insight-block"><div class="mutedline">Practice sessions</div><div class="insight-number">${practices.length}</div><div class="tiny">Across all dates</div></div><div class="insight-block"><div class="mutedline">Confident techniques</div><div class="insight-number">${state.data.mma.filter(x=>x.status==='Confident').length}</div><div class="tiny">Self-assessed</div></div></div><div class="section-gap"></div><div class="glass pad"><div class="card-title-row"><h2>Technique notebook</h2><span class="tiny">Save links, not videos</span></div><div class="field-group" style="margin-top:16px"><div class="form-field"><label for="mma-search">Find a technique</label><input class="field" id="mma-search" type="search" placeholder="Search combos, notes…" value="${escapeHtml(state.mmaSearch)}"></div><div class="form-field"><label for="mma-category">Category</label><select class="field" id="mma-category">${['all','Striking','Wrestling','BJJ','Defence','Footwork','Other'].map(x=>`<option value="${x}" ${state.mmaCategory===x?'selected':''}>${x==='all'?'All categories':x}</option>`).join('')}</select></div></div><div class="filter-tabs" style="margin-top:16px">${[['all','All'],['saved','Saved'],['practising','Practising'],['improving','Improving'],['confident','Confident']].map(([id,label])=>`<button class="filter-tab ${state.filter===id?'active':''}" data-action="filter" data-filter="${id}">${label}</button>`).join('')}</div><div class="list-cards" id="mma-results">${mmaResults()}</div></div><div class="section-gap"></div><div class="glass pad"><div class="card-title-row"><h2>Practice timeline</h2><span class="pill">${practices.length} logs</span></div>${practices.length?`<div class="list-cards">${practices.slice(0,20).map(r=>recordCard('practices',r)).join('')}</div>`:emptyInline('Tap the checkmark on a technique to log practice.')}</div>`;}
function insightsPage(){const dates=calendarWeekDates(),gyms=state.data.gym.filter(x=>dates.includes(x.entry_date)),yogas=state.data.yoga.filter(x=>dates.includes(x.entry_date)),practices=state.data.practices.filter(x=>dates.includes(x.entry_date));const gd=uniqueDates(gyms),yd=uniqueDates(yogas),md=uniqueDates(practices),foodDays=weekCount(state.data.meals,dates),weightDays=weekCount(state.data.weights,dates);const gymGoal=Math.max(0,num(state.settings.weekly_gym_goal)),yogaGoal=Math.max(0,num(state.settings.weekly_yoga_goal));const totalGoal=gymGoal+yogaGoal,tracked=Math.min(gd,gymGoal)+Math.min(yd,yogaGoal);const pct=totalGoal?Math.round(tracked/totalGoal*100):0;
 return `${topHeading('My insights','A clear view of the habits I actually recorded.')}<div class="insights-grid"><div class="insight-block"><div class="mutedline">Gym + yoga adherence</div><div class="insight-number">${pct}<small>%</small></div><div class="tiny">${tracked} / ${totalGoal} weekly target sessions</div><div class="progress-line"><span style="width:${pct}%"></span></div></div><div class="insight-block"><div class="mutedline">Food-log coverage</div><div class="insight-number">${foodDays}<small> / 7 days</small></div><div class="tiny">At least one food entry</div></div><div class="insight-block"><div class="mutedline">Weight-check coverage</div><div class="insight-number">${weightDays}<small> / 7 days</small></div><div class="tiny">Morning entries this week</div></div></div><div class="section-gap"></div><div class="bottom-row"><div class="glass pad"><div class="card-title-row"><h2>Training days</h2><span class="pill">Mon – Sun</span></div><div class="mini-bars">${dates.map((day,i)=>{const count=Number(gyms.some(x=>x.entry_date===day))+Number(yogas.some(x=>x.entry_date===day))+Number(practices.some(x=>x.entry_date===day));return `<div class="barcol ${day===today()?'today':''}"><div class="bar" style="height:${Math.max(5,Math.min(100,count*30))}%" title="${count} kinds of training logged"></div><span class="barlabel">${new Date(day+'T12:00:00').toLocaleDateString('en-IN',{weekday:'short'}).slice(0,2)}</span></div>`;}).join('')}</div><div class="footnote">Gym, yoga and MMA may all occur on the same day. Each is counted separately toward its own category.</div></div><div class="glass pad"><div class="card-title-row"><h2>Weekly targets</h2>${ico('activity')}</div><div class="stat-row weekly-goals">${[['Gym',gd,gymGoal],['Yoga',yd,yogaGoal],['MMA',md,num(state.settings.weekly_mma_goal)]].map(([l,c,g])=>`<div class="stat-card"><span>${l}</span><strong>${c}<small> / ${g}</small></strong><div class="progress-line"><span style="width:${g?Math.min(100,c/g*100):0}%"></span></div></div>`).join('')}</div><div class="footnote">MMA is tracked separately from the gym + yoga adherence percentage. A missing log does not prove you skipped training.</div></div></div><div class="section-gap"></div><div class="glass pad"><div class="card-title-row"><h2>Weight trend</h2><button class="link-btn" data-page="weight">Weight history ${ico('arrow','sm')}</button></div>${weightChart()}</div>`;
}
function settingsPage(){return `${topHeading('Settings','')}<div class="settings-grid"><section class="section-card"><h3>Goals</h3><form class="form-stack" id="settings-form"><div class="form-field"><label for="s-name">Your display name</label><input class="field" id="s-name" name="display_name" placeholder="Your name" value="${escapeHtml(state.settings.display_name||'')}"></div><div class="field-group"><div class="form-field"><label for="s-weight">Goal weight (kg)</label><input class="field" id="s-weight" name="goal_weight" type="number" step="0.1" min="1" max="500" placeholder="Optional" value="${state.settings.goal_weight??''}"></div><div class="form-field"><label for="s-cal">Daily calories</label><input class="field" id="s-cal" name="goal_calories" type="number" step="1" min="1" placeholder="Optional" value="${state.settings.goal_calories??''}"></div></div><div class="field-group"><div class="form-field"><label for="s-protein">Protein (g / day)</label><input class="field" id="s-protein" name="goal_protein" type="number" step="1" min="1" placeholder="Optional" value="${state.settings.goal_protein??''}"></div><div class="form-field"><label for="s-gym">Gym sessions / week</label><input class="field" id="s-gym" name="weekly_gym_goal" type="number" step="1" min="0" max="21" value="${state.settings.weekly_gym_goal??4}"></div></div><div class="form-field"><label for="s-yoga">Yoga sessions / week</label><input class="field" id="s-yoga" name="weekly_yoga_goal" type="number" step="1" min="0" max="21" value="${state.settings.weekly_yoga_goal??6}"></div><div class="form-field"><label for="s-mma">MMA sessions / week</label><input class="field" id="s-mma" name="weekly_mma_goal" type="number" step="1" min="0" max="21" value="${state.settings.weekly_mma_goal??2}"></div><button class="btn primary" type="submit">${ico('check','sm')} Save</button></form></section><div class="right-stack"><section class="section-card"><h3>Account</h3><p class="subtext">${state.cloud?`${escapeHtml(state.user?.email||'Signed in')}`:'Local only'}</p><span class="pill ${state.cloud?'green':'yellow'}">${state.cloud?'Cloud connected':'Local demo — not synced'}</span>${state.cloud?`<button class="btn block" data-action="signout" style="margin-top:17px">Sign out</button>`:''}</section><section class="section-card"><h3>Data</h3><button class="btn block" data-action="export">${ico('download','sm')} Export JSON</button></section><section class="section-card"><h3>Voice logging</h3><details class="privacy-details"><summary>Voice privacy</summary><p>Audio is sent to Gemini for transcription. Fitness text and recipe context may be sent for interpretation. FitPulse does not save audio to Supabase. AI nutrition values are estimates.</p></details><button class="btn block" data-action="voice">${ico('mic','sm')} Voice test</button></section></div></div>`;}
function signInPage(){return `<main class="login-shell"><section class="login-art">${brand()}<div><h1>FitPulse.</h1></div></section><section class="login-pane"><div class="login-card"><h1>Sign in</h1>${state.initError?`<div class="banner">${escapeHtml(state.initError)}</div>`:''}<form id="signin-form" class="form-stack"><div class="form-field"><label>Email address</label><input class="field" type="email" name="email" autocomplete="email" required placeholder="you@example.com"></div><button class="btn primary block" type="submit">Email link ${ico('arrow','sm')}</button></form></div></section></main>`;}
function render(){const root=$('#app');if(state.cloud&&!state.user){root.innerHTML=signInPage();return;}const pages={today:home,food:foodPage,training:gymPage,mma:mmaPage,insights:insightsPage,settings:settingsPage,weight:weightPage};root.innerHTML=`<div class="app-shell">${sidebar()}<main class="main">${topbar()}${(pages[state.page]||home)()}</main></div>${bottomNav()}<button class="floating-mic" aria-label="Record voice entry" data-action="voice">${ico('mic')}</button>${state.modal?modalHtml():''}`;}
function modalHtml(){let body='';if(state.modal==='choose'){body=`<div class="modal-head"><div><h2 class="modal-title">New entry</h2></div><button class="round-btn" data-action="close">${ico('x','sm')}</button></div><button class="btn primary block" data-action="voice">${ico('mic')} Speak</button><div class="divider"></div><div class="modal-option-grid">${[['weight','weight','Weight'],['food','food','Food'],['training','training','Gym'],['yoga','activity','Yoga'],['recipe','food','Recipe'],['mma','mma','MMA']].map(([k,i,l])=>`<button class="modal-option" data-action="add" data-kind="${k}">${ico(i)}${l}</button>`).join('')}</div>`;}
if(state.modal==='form'){body=formHtml(state.formKind);}
if(state.modal==='voice'){body=voiceHtml();}
if(state.modal==='nutrition'){body=nutritionReviewHtml();}
return `<div class="modal-shade" id="modal-shade"><div class="modal" role="dialog" aria-modal="true" aria-label="Entry dialog">${body}</div></div>`;}
function formHtml(k){const now=today(),close=`<button class="round-btn" data-action="close" aria-label="Close">${ico('x','sm')}</button>`;const date=`<div class="form-field"><label for="entry-date">Date</label><input class="field" type="date" name="entry_date" id="entry-date" value="${now}" required></div>`;let title='',desc='',inputs='';if(k==='weight'){title='Morning weight';desc='A simple check-in. The trend matters more than one reading.';inputs=`${date}<div class="form-field"><label for="kg">Weight (kg)</label><input class="field" name="kg" id="kg" type="number" step="0.1" min="1" max="500" placeholder="e.g. 78.4" required autofocus></div>`;}
if(k==='food'){title='Tell me what you ate';desc='';inputs=`${date}<div class="form-field"><label>Meal</label><select class="field" name="meal_type"><option>Breakfast</option><option>Lunch</option><option>Dinner</option><option>Snack</option></select></div><div class="form-field"><label>Food or dish</label><input class="field" name="food_name" required placeholder="e.g. crispy chicken / same egg bhurji as Monday"></div><div class="form-field"><label>Amount</label><input class="field" name="quantity" placeholder="e.g. 300 g or 2 pieces"></div><div class="form-field"><label>From where? (optional)</label><input class="field" name="source_venue" placeholder="Restaurant, hotel, shop, brand or homemade"></div><p class="tiny">We'll try a source lookup for named shops/restaurants, otherwise estimate the typical preparation. You'll review the calories before saving.</p>`;}
if(k==='yoga'){title='Log yoga';desc='';inputs=`${date}<div class="form-field"><label>Yoga style</label><input class="field" name="style" placeholder="e.g. Hatha or flow"></div><div class="form-field"><label>Duration (minutes)</label><input class="field" name="duration_minutes" type="number" min="1" max="300" placeholder="Optional"></div><div class="form-field"><label>Notes</label><textarea class="field" name="notes" rows="2"></textarea></div>`;}
 if(k==='recipe'){title='Save my recipe';desc='';inputs=`<div class="form-field"><label>Recipe name</label><input class="field" name="recipe_name" required placeholder="e.g. Egg bhurji"></div><div class="field-group"><div class="form-field"><label>Servings in batch</label><input class="field" name="servings" type="number" min="0.1" step="0.1" value="2" required></div><div class="form-field"><label>Cooked batch yield (g)</label><input class="field" name="yield_grams" type="number" min="1" step="1" placeholder="Optional"></div></div><div class="form-field"><label>Ingredients — one per line: name, grams</label><textarea class="field" name="ingredients" rows="5" required placeholder="Onion, 60\nTomato, 80\nEgg, 100"></textarea></div>`;}
 if(k==='training'){title='Log gym sets';desc='';inputs=`${date}<div class="form-field"><label>Exercise</label><input class="field" name="exercise" required placeholder="e.g. Bench press"></div><div class="form-field"><label>Sets (kg × reps)</label><input class="field" name="sets" required placeholder="e.g. 50x10, 55x8, 60x6"></div><div class="form-field"><label>Notes</label><textarea class="field" name="notes" rows="2" placeholder="Optional"></textarea></div>`;}
if(k==='mma'){title='Save an MMA technique';desc='';inputs=`<div class="form-field"><label>Technique or combination</label><input class="field" name="title" required placeholder="e.g. Jab → Cross → Low kick"></div><div class="field-group"><div class="form-field"><label>Category</label><select class="field" name="category"><option>Striking</option><option>Wrestling</option><option>BJJ</option><option>Defence</option><option>Footwork</option><option>Other</option></select></div><div class="form-field"><label>Status</label><select class="field" name="status"><option>Saved</option><option>Practising</option><option>Improving</option><option>Confident</option></select></div></div><div class="form-field"><label>Video URL (optional)</label><input class="field" type="url" name="video_url" placeholder="https://..."></div><div class="form-field"><label>Notes / coaching cue</label><textarea class="field" name="notes" rows="3" placeholder="e.g. Keep hands up after low kick"></textarea></div>`;}
return `<div class="modal-head"><div><h2 class="modal-title">${title}</h2></div>${close}</div><form id="manual-form" data-kind="${k}" class="form-stack">${inputs}<button class="btn primary block" type="submit">${ico('check','sm')} Save</button><button class="btn block" type="button" data-action="voice">${ico('mic','sm')} Voice</button></form>`;}
function voiceHtml(){const isRec=state.voiceStatus==='recording',isProc=['processing','transcribing','finishing'].includes(state.voiceStatus),hasPreview=state.voiceStatus==='review';const unavailable=!state.cloud;const supported=Boolean(window.SpeechRecognition||window.webkitSpeechRecognition);let body=`<div class="modal-head"><div><h2 class="modal-title">Voice log</h2></div><button class="round-btn" data-action="close">${ico('x','sm')}</button></div>`;
if(unavailable){body+=`<div class="banner">Sign in to your Supabase account to use free Gemini interpretation. Manual entries still work offline.</div><button class="btn block" data-action="close">Back to tracker</button>`;return body;}
if(!hasPreview){
 const audioOK=Boolean(navigator.mediaDevices?.getUserMedia&&(window.AudioContext||window.webkitAudioContext));
 const captionsOK=Boolean(window.SpeechRecognition||window.webkitSpeechRecognition);
 const useAudio=state.voiceCaptureMode==='gemini';
 const supported=useAudio?audioOK:captionsOK;
 const statusText=state.voiceStatus==='finishing'?'Finishing…':state.voiceStatus==='transcribing'?'Transcribing…':isProc?'Analysing…':isRec?(useAudio?'Recording · Tap to stop':'Listening…'):(supported?(useAudio?'Tap to record':'Tap to speak'):'This recording mode is unavailable in your browser');
 body+=`<div class="form-field"><label for="voice-capture-mode">Mode</label><select class="field" id="voice-capture-mode" ${isRec||isProc?'disabled':''}><option value="gemini" ${useAudio?'selected':''}>Voice note</option><option value="browser" ${!useAudio?'selected':''}>Live captions</option></select></div>${!useAudio?`<div class="form-field"><label for="voice-language">Language</label><select class="field" id="voice-language" ${isRec||isProc?'disabled':''}><option value="en-IN" ${state.voiceLanguage==='en-IN'?'selected':''}>English (India) / Hinglish</option><option value="hi-IN" ${state.voiceLanguage==='hi-IN'?'selected':''}>Hindi (India)</option></select></div>`:''}<button class="voice-button ${isRec?'recording':''}" data-action="${isRec?'stop-voice':'start-voice'}" ${isProc||!supported?'disabled':''}>${ico(isRec?'stop':'mic')}</button><div class="voice-time">${escapeHtml(statusText)}${isRec&&useAudio?' <span id="voice-elapsed" aria-live="off">00:00</span> <span id="voice-samples" aria-live="off"> · 0 KB</span>':''}</div><details class="privacy-details voice-privacy"><summary>Privacy</summary><p>${useAudio?'Recording is sent to Gemini after Stop. FitPulse does not store audio in Supabase. Free-tier data-use terms apply.':'Transcript text is sent to Gemini for interpretation.'}</p></details><div class="form-field"><label for="voice-text-input">Transcript</label><textarea id="voice-text-input" class="field" rows="4" placeholder="Transcript or text entry" ${isProc?'readonly':''}>${escapeHtml(state.voiceInput||'')}</textarea></div><button class="btn primary block" data-action="interpret-text" ${isProc||isRec?'disabled':''}>${ico('spark','sm')} Analyse</button>${state.pendingAudioBlob&&!isRec&&!isProc?`<div style="margin-top:14px"><div class="tiny" style="margin-bottom:8px">Recording</div>${state.pendingAudioUrl?`<audio controls preload="metadata" src="${escapeHtml(state.pendingAudioUrl)}" style="width:100%"></audio>`:''}<button class="btn primary block" data-action="retry-transcription" style="margin-top:12px">${ico('spark','sm')} Retry transcription</button></div>`:''}${state.voiceMessage?`<div class="banner" style="margin-top:15px">${escapeHtml(state.voiceMessage)}</div>`:''}`;
}
else{const p=state.voicePreview;body+=`<div class="pill green">${ico('check','sm')} Ready to review</div><p class="modal-sub" style="margin-top:10px"><strong>Understood:</strong> ${escapeHtml(p.transcript)}</p>${p.lookup?.attempted?`<div class="tiny nutrition-source">${p.lookup.web_verified?'Web reference · estimated values':'Recipe estimate · no verified source'}</div>${(p.lookup.sources||[]).slice(0,3).map(u=>`<a class="tiny link-btn" href="${escapeHtml(safeUrl(u))}" target="_blank" rel="noopener noreferrer">Source</a>`).join('')}`:''}${p.warnings?.length?`<div class="banner nutrition-warning">${ico('shield','sm')} ${escapeHtml(p.warnings.join(' · '))}</div>`:''}${p.actions.map(previewAction).join('')}<div class="preview-actions">${p.unresolved?`<button class="btn" data-action="clarify-voice">${ico('mic','sm')} Clarify</button>`:`<button class="btn" data-action="retry-voice">${ico('mic','sm')} Retry</button>`}<button class="btn primary" data-action="save-voice" ${p.unresolved?'disabled title="Clarify the recipe portion and retry"':''}>${ico('check','sm')} ${p.needsAttention?'Confirm & save':'Save'}</button></div>`;}
return body;}
function previewAction(a){const titles={weight:'Weight',meal:'Meal',gym:'Gym',yoga:'Yoga',recipe:'Saved recipe',mma:'MMA technique',mma_practice:'MMA practice'};let detail='';if(a.type==='weight')detail=`${fix(a.kg)} kg · ${dayTitle(a.date||today())}`;if(a.type==='meal'){const t=mealNutrition(a);detail=`<div class="meal-preview-total">${t.missing?'At least ':''}${fix(t.calories,0)} kcal · ${fix(t.protein)} g protein ${t.missing?`· ${t.missing} unknown`:''}</div>${foodItemDetails(a.items||[])}`;}if(a.type==='recipe')detail=`${escapeHtml(a.name)} · ${(a.ingredients||[]).map(i=>`${escapeHtml(i.name)} ${fix(i.grams,0)}g`).join(', ')} · ${fix(a.servings)} servings`;if(a.type==='yoga')detail=`${escapeHtml(a.style||'Yoga')} · ${a.duration_minutes?`${fix(a.duration_minutes,0)} minutes`:'session'}`;if(a.type==='gym')detail=`${escapeHtml(a.exercise)} · ${(a.sets||[]).map(s=>`${fix(s.weight)}kg × ${fix(s.reps,0)}`).join(', ')}`;if(a.type==='mma')detail=`${escapeHtml(a.title)} · ${escapeHtml(a.category||'MMA')}`;if(a.type==='mma_practice')detail=`${escapeHtml(a.title)} · ${escapeHtml(a.notes||'Practised')}`;return `<div class="preview-item"><strong>${escapeHtml(titles[a.type]||'Entry')}</strong><div class="preview-detail">${detail}</div></div>`;}
async function manualSubmit(form){const f=new FormData(form),kind=form.dataset.kind;let payload=null;if(kind==='weight'){payload={entry_date:f.get('entry_date'),kg:num(f.get('kg'))};if(!(payload.kg>0))throw Error('Enter a valid weight.');}
if(kind==='food'){
 const name=String(f.get('food_name')||'').trim(),quantity=String(f.get('quantity')||'').trim(),venue=String(f.get('source_venue')||'').trim();
 if(!name)throw Error('Please enter the dish name.');
 const date=String(f.get('entry_date')||today()),mealType=String(f.get('meal_type')||'Meal');
 state.modal='voice';state.voiceInput=`On ${date}, for ${mealType.toLowerCase()}, I had ${quantity?quantity+' of ':''}${name}${venue?' from '+venue:''}. Estimate the nutrition and flag unusual values before logging.`;
 await processTranscript(state.voiceInput);return;
 }
if(kind==='yoga'){payload={entry_date:f.get('entry_date'),style:String(f.get('style')||'Yoga').trim()||'Yoga',duration_minutes:f.get('duration_minutes')?num(f.get('duration_minutes')):null,notes:String(f.get('notes')||'')};}
 if(kind==='recipe'){
 const ingredients=String(f.get('ingredients')||'').split(/\n+/).map(r=>r.trim()).filter(Boolean),name=String(f.get('recipe_name')||'').trim(),servings=num(f.get('servings'))||1,cookedYield=f.get('yield_grams')?num(f.get('yield_grams')):null;
 if(!name||!ingredients.length||ingredients.some(r=>!/^.+?,\s*\d+(?:\.\d+)?(?:\s*g)?$/i.test(r)))throw Error('Use one ingredient per line, such as Onion, 60 and Egg, 100.');
 state.modal='voice';state.voiceInput=`Save a homemade recipe named ${name}. Entire batch makes ${servings} servings${cookedYield?', cooked yield '+cookedYield+' grams':''}. Ingredient weights in the ENTIRE recipe: ${ingredients.join('; ')}. Estimate all ingredients and show the calories before saving.`;
 await processTranscript(state.voiceInput);return;
 }
 if(kind==='training'){const sets=String(f.get('sets')).split(/[,;]+/).map(x=>x.trim()).filter(Boolean).map(x=>{const m=x.match(/^(\d+(?:\.\d+)?)\s*(?:kg)?\s*(?:x|×|for)\s*(\d+)$/i);return m?{weight:num(m[1]),reps:num(m[2])}:null;});if(!sets.length||sets.some(x=>!x))throw Error('Use sets like 50x10, 55x8, 60x6.');payload={entry_date:f.get('entry_date'),exercise:String(f.get('exercise')).trim(),sets,notes:String(f.get('notes')||'')};}
if(kind==='mma'){const url=String(f.get('video_url')||'').trim();if(url&&safeUrl(url)==='#')throw Error('Please enter a valid video URL.');payload={title:String(f.get('title')).trim(),category:String(f.get('category')),status:String(f.get('status')),video_url:url||null,notes:String(f.get('notes')||'')};}
if(!payload)throw Error('Unknown entry.');await (kind==='recipe'?saveRecipe(payload):saveRecord(({weight:'weights',food:'meals',training:'gym',yoga:'yoga',mma:'mma'})[kind],payload));state.modal=null;render();toast('Entry saved.');}
// Audio URLs exist only inside this open entry screen. They are not uploaded to storage.
function clearPendingAudio(){
 if(state.pendingAudioUrl){try{URL.revokeObjectURL(state.pendingAudioUrl);}catch{}}
 state.pendingAudioUrl=null;state.pendingAudioBlob=null;
}
// V1.8: iOS-compatible direct PCM capture. This path intentionally does not use
// MediaRecorder or browser SpeechRecognition. Pauses are recorded until Stop.
// The microphone samples stay in memory; only an explicitly transcribed WAV is
// sent to the Gemini backend. We use a 16 kHz mono WAV to keep free-tier size small.
function stopPcmTracks(discard=false){
 const c=state.pcmCapture;
 if(!c)return;
 c.active=false;
 try{c.processor.onaudioprocess=null;}catch{}
 try{c.source.disconnect();}catch{}
 try{c.processor.disconnect();}catch{}
 try{c.gain.disconnect();}catch{}
 try{c.stream.getTracks().forEach(t=>t.stop());}catch{}
 try{c.ctx.close().catch(()=>{});}catch{}
 state.pcmCapture=null;
 clearInterval(state.recordingTimer);clearTimeout(state.recordingTimeout);
 state.recordingTimer=null;state.recordingTimeout=null;
 if(discard){c.frames=[];c.samples=0;}
 return c;
}
function discardAudioRecording(){
 stopPcmTracks(true);
 clearPendingAudio();
 state.mediaRecorder=null;state.mediaStream=null;state.recordedChunks=[];
 state.voiceStatus='idle';
}
function audioBlobToBase64(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');reader.onerror=()=>reject(Error('Could not read recorded audio.'));reader.readAsDataURL(blob);});}
function makeWav(frames,total,inputRate){
 const raw=new Float32Array(total);let position=0;
 for(const f of frames){raw.set(f,position);position+=f.length;}
 const sampleRate=16000, count=Math.floor(total*sampleRate/inputRate), buffer=new ArrayBuffer(44+count*2),v=new DataView(buffer);
 const ascii=(o,x)=>{for(let i=0;i<x.length;i++)v.setUint8(o+i,x.charCodeAt(i));};
 ascii(0,'RIFF');v.setUint32(4,36+count*2,true);ascii(8,'WAVE');ascii(12,'fmt ');
 v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
 v.setUint32(24,sampleRate,true);v.setUint32(28,sampleRate*2,true);
 v.setUint16(32,2,true);v.setUint16(34,16,true);ascii(36,'data');v.setUint32(40,count*2,true);
 // Linear resampling is sufficient for spoken voice; never pretend it improves source audio.
 for(let i=0;i<count;i++){
  const place=i*inputRate/sampleRate,lo=Math.min(total-1,Math.floor(place)),hi=Math.min(total-1,lo+1),f=place-lo;
  const sample=Math.max(-1,Math.min(1,raw[lo]*(1-f)+raw[hi]*f));
  v.setInt16(44+i*2,sample<0?Math.round(sample*32768):Math.round(sample*32767),true);
 }
 return new Blob([buffer],{type:'audio/wav'});
}
async function transcribePendingAudio(){
 const blob=state.pendingAudioBlob;
 if(!blob){state.voiceMessage='No recording available to retry. Tap the microphone to record a new note.';render();return;}
 try{
  if(blob.size>6*1024*1024)throw Error('Recording exceeded 6 MB. Please split it into shorter notes.');
  state.voiceStatus='transcribing';state.voiceMessage='Transcribing your complete note. Gemini may retry if temporarily busy…';render();
  const b64=await audioBlobToBase64(blob);
  const {data,error}=await state.sb.functions.invoke('voice-log',{body:{mode:'transcribe',audio_base64:b64,mime_type:'audio/wav'}});
  if(error){let detail=error.message||'Gemini transcription failed';try{if(error.context){const v=await error.context.json();detail=v.error||detail;}}catch{}throw Error(detail);}
  if(data?.error)throw Error(data.error);
  const words=String(data?.transcript||'').trim();
  if(!words)throw Error('No speech was detected. Try recording closer to the microphone.');
  state.voiceInput=[state.voiceInput.trim(),words].filter(Boolean).join(' ').trim();
  state.voiceStatus='idle';
  state.voiceMessage='Full note transcribed. Review quantities, correct anything misheard, then tap Interpret.';
 }catch(err){
  console.error('WAV transcription',err);
  state.voiceStatus='idle';
  state.voiceMessage='Transcription unavailable: '+(err.message||'Unknown error')+'. The WAV remains available here for retry. No entry was saved.';
 }
 render();
}
async function startFullNote(){
 if(!state.sb||!state.user){state.voiceMessage='Sign in to transcribe your voice note.';render();return;}
 const AudioClass=window.AudioContext||window.webkitAudioContext;
 if(!navigator.mediaDevices?.getUserMedia||!AudioClass){state.voiceMessage='This browser cannot record audio here. Open the site directly in Safari, or use the text entry.';render();return;}
 let stream=null,ctx=null;
 try{
  stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
  if(state.modal!=='voice'){stream.getTracks().forEach(t=>t.stop());return;}
  ctx=new AudioClass();
  const source=ctx.createMediaStreamSource(stream);
  const processor=ctx.createScriptProcessor(4096,1,1);
  const gain=ctx.createGain();gain.gain.value=0;
  const capture={ctx,stream,source,processor,gain,frames:[],samples:0,active:true,started:Date.now()};
  state.pcmCapture=capture;
  clearPendingAudio();state.mediaStartedAt=capture.started;state.cancelVoice=false;
  processor.onaudioprocess=e=>{
   if(!capture.active)return;
   const input=e.inputBuffer.getChannelData(0);
   capture.frames.push(new Float32Array(input));capture.samples+=input.length;
  };
  source.connect(processor);processor.connect(gain);gain.connect(ctx.destination);
  await Promise.race([ctx.resume(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Audio engine did not start within 5 seconds')),5000))]);
  if(ctx.state!=='running'){
   stopPcmTracks(true);state.voiceStatus='idle';
   state.voiceMessage='iPhone audio capture could not start (AudioContext suspended). Open FitPulse directly in Safari rather than inside Gmail, and tap Record again.';render();return;
  }
  state.voiceStatus='recording';state.voiceMessage='Recording locally as WAV until you tap Stop. Keep this screen open.';render();
  state.recordingTimer=setInterval(()=>{
   const el=document.getElementById('voice-elapsed'),size=document.getElementById('voice-samples');
   if(el){const secs=Math.floor((Date.now()-capture.started)/1000);el.textContent=`${String(Math.floor(secs/60)).padStart(2,'0')}:${String(secs%60).padStart(2,'0')}`;}
   if(size)size.textContent=` · ${Math.round(capture.samples*2/1024)} KB raw`;
  },400);
  // Limit to two minutes to keep recorded WAV under Gemini's request limit.
  state.recordingTimeout=setTimeout(()=>{if(state.pcmCapture===capture)stopFullNote();},120000);
 }catch(err){
  stopPcmTracks(true);
  try{stream?.getTracks().forEach(t=>t.stop());}catch{}
  try{ctx?.close();}catch{}
  state.voiceStatus='idle';state.voiceMessage='Could not start WAV recording: '+(err.message||'Microphone unavailable')+'. Try opening FitPulse directly in Safari.';render();
 }
}
function stopFullNote(){
 const capture=state.pcmCapture;
 if(!capture){state.voiceStatus='idle';state.voiceMessage='No active audio capture was found. Start a new recording.';render();return;}
 const seconds=Math.max(1,Math.round((Date.now()-capture.started)/1000));
 const complete=stopPcmTracks();
 state.voiceStatus='idle';
 if(!complete||!complete.samples){
  state.voiceMessage='The microphone permission was given, but no audio samples were captured. Try opening the website directly in Safari, not a Gmail in-app browser.';
  render();return;
 }
 try{
  const wav=makeWav(complete.frames,complete.samples,complete.ctx.sampleRate);
  if(wav.size>6*1024*1024)throw Error('This note exceeds 6 MB; keep recordings under two minutes.');
  clearPendingAudio();state.pendingAudioBlob=wav;
  state.pendingAudioUrl=URL.createObjectURL(wav);
  state.voiceMessage=`Voice note captured: ${seconds} sec · ${Math.round(wav.size/1024)} KB. Transcription starts automatically; use Retry if it fails.`;
 }catch(err){
  state.voiceMessage='Audio capture succeeded but WAV conversion failed: '+(err.message||'Unknown error')+'. No entry was saved.';
 }
 render();
 // Recording is already finalized and preserved for retry. Start transcription
 // after the UI finishes its synchronous render, without a second tap.
 if(state.pendingAudioBlob)queueMicrotask(()=>{if(state.modal==='voice'&&state.pendingAudioBlob&&state.voiceStatus==='idle')void transcribePendingAudio();});
}
async function recordStart(resuming=false){
 if(state.voiceCaptureMode==='gemini')return startFullNote();
 if(!state.sb||!state.user){state.voiceMessage='Sign in first to use voice logging.';render();return;}
 const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!Recognition){state.voiceMessage='Speech recognition is unavailable here. Use Chrome or the text box below.';render();return;}
 if(!resuming){
  state.voiceInput=document.getElementById('voice-text-input')?.value||state.voiceInput||'';
  state.voiceBase=state.voiceInput.trim();state.voiceStopRequested=false;
  state.cancelVoice=false;state.voiceRestartCount=0;state.startedAt=Date.now();
 }
 try{
  const recognition=new Recognition();state.speechRecognition=recognition;
  recognition.lang=state.voiceLanguage||'en-IN';recognition.continuous=true;recognition.interimResults=true;recognition.maxAlternatives=1;
  // Chrome supports phrase hints on some versions. Treat them as optional.
  try{if(typeof window.SpeechRecognitionPhrase==='function' && 'phrases' in recognition){
    const hints=['anda bhurji','roti','dal','paneer','sambar','poha','idli','bench press','deadlift',...state.data.recipes.slice(0,12).map(r=>r.name)];
    recognition.phrases=hints.map(v=>new window.SpeechRecognitionPhrase(v,4));
  }}catch{}
  let segmentText='',fatal=false;
  recognition.onresult=e=>{
   const final=[],interim=[];
   for(const r of Array.from(e.results)){
    const part=r[0]?.transcript?.trim();if(!part)continue;
    (r.isFinal?final:interim).push(part);
   }
   segmentText=[...final,...interim].join(' ').trim();
   state.voiceInput=[state.voiceBase,segmentText].filter(Boolean).join(' ').trim();
   const live=document.getElementById('voice-text-input');if(live)live.value=state.voiceInput;
  };
  recognition.onerror=e=>{
   const code=e.error||'unknown';
   if(['not-allowed','service-not-allowed','audio-capture','network','language-not-supported'].includes(code)){
    fatal=true;state.voiceStopRequested=true;state.voiceMessage=`Microphone issue (${code}). You can still correct and submit the text below.`;
   }else if(code!=='no-speech'){
    state.voiceMessage=`Recognition issue: ${code}. You can edit the captured words below.`;
   }
  };
  recognition.onend=()=>{
   if(state.speechRecognition!==recognition)return;
   state.speechRecognition=null;
   if(state.cancelVoice){state.cancelVoice=false;state.voiceStatus='idle';return;}
   state.voiceBase=[state.voiceBase,segmentText].filter(Boolean).join(' ').trim();
   state.voiceInput=state.voiceBase;
   if(state.voiceStopRequested||fatal){
    state.voiceStatus='idle';state.voiceStopRequested=false;
    if(!state.voiceMessage)state.voiceMessage=state.voiceInput?'Recording finished. Check the text, then select Interpret.':'No words captured. Try again.';
    render();return;
   }
   // Speech services often end on a pause even with continuous=true; resume in a new session.
   if(state.voiceRestartCount<40 && Date.now()-state.startedAt<300000){
    state.voiceRestartCount++;
    const live=document.getElementById('voice-text-input');if(live)live.value=state.voiceInput;
    setTimeout(()=>{if(state.modal==='voice'&&state.voiceStatus==='recording'&&!state.voiceStopRequested)recordStart(true);},300);
   }else{
    state.voiceStatus='idle';state.voiceMessage='Chrome ended its browser-caption sessions repeatedly. Choose Full voice note for reliable recording, or review the captured text.';render();
   }
  };
  recognition.start();state.voiceStatus='recording';state.voiceMessage='';
  if(!resuming)render();
 }catch(err){state.speechRecognition=null;state.voiceStatus='idle';state.voiceMessage=err.message||'Could not start microphone. Check permissions.';render();}
}
function recordStop(){if(state.voiceCaptureMode==='gemini')return stopFullNote();const r=state.speechRecognition;state.voiceStopRequested=true;
 if(!r){state.voiceStatus='idle';state.voiceMessage='Recording finished. Review the text, then interpret.';render();return;}
 // Stop ends recording, but NEVER sends a partially-heard transcript to Gemini automatically.
 try{r.stop();}catch{state.voiceStatus='idle';render();}
}
async function processTranscript(typed){
 const transcript=String(typed||'').trim();if(!transcript){state.voiceStatus='idle';state.voiceMessage='Speak or enter something first.';render();return;}
 if(transcript.length>4000){state.voiceStatus='idle';state.voiceMessage='Please use a shorter entry (under 4,000 characters).';render();return;}
 try{
  state.voiceStatus='processing';state.voiceMessage='';render();
  const payload={transcript,today:today(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Kolkata',prior:state.voiceFollowup||null,context:{recipes:state.data.recipes.slice(0,70).map(r=>({id:r.id,name:r.name,ingredients:r.ingredients,servings:r.servings,yield_grams:r.yield_grams,version:r.version})),recent_meals:recent(state.data.meals).slice(0,30).map(m=>({entry_date:m.entry_date,meal_type:m.meal_type,items:m.items}))}};
  const {data,error}=await state.sb.functions.invoke('voice-log',{body:payload});
  if(error){let detail=error.message||'Gemini function failed';try{if(error.context){const v=await error.context.json();detail=v.error||detail;}}catch{}throw new Error(detail);}
  if(data?.error)throw new Error(data.error);
  const raw=normalizeActions(data.actions||[]).map(a=>a.type==='meal'?normaliseMealNutrition(a):a);const resolved=resolveRecipeReferences(raw);
  if(!resolved.actions.length)throw Error('No trackable information found. Try being more specific.');
  const sanity=nutritionSanity(resolved.actions);
   state.voicePreview={transcript:data.transcript||transcript,rawActions:raw,actions:resolved.actions,warnings:[...(Array.isArray(data.warnings)?data.warnings:[]),...resolved.warnings,...sanity.issues],unresolved:resolved.unresolved,needsAttention:sanity.needsAttention,lookup:data.lookup||null};
  state.voiceStatus='review';state.voiceMessage='';state.voiceFollowup=null;
 }catch(err){console.error('Gemini voice error',err);state.voiceMessage=`Could not interpret: ${err.message}. Check the Gemini function and free-tier limits.`;state.voiceStatus='idle';}
 render();
}
function normalizeActions(actions){const allowed=['weight','meal','gym','yoga','recipe','mma','mma_practice'];return actions.filter(a=>a&&allowed.includes(a.type)).map(a=>{a.date=/^\d{4}-\d{2}-\d{2}$/.test(a.date||'')?a.date:today();if(a.type==='weight')a.kg=num(a.kg);if(a.type==='meal'){a.meal_type=a.meal_type||'Meal';a.items=(Array.isArray(a.items)?a.items:[]).filter(x=>x?.name||x?.recipe_ref).map(x=>({...x,name:x.name||x.recipe_ref||x.previous_meal_ref,calories:x.calories==null?null:Math.max(0,num(x.calories)),protein:x.protein==null?null:Math.max(0,num(x.protein))}));}if(a.type==='recipe'){a.name=String(a.name||'').trim();a.ingredients=(Array.isArray(a.ingredients)?a.ingredients:[]).filter(i=>i?.name&&num(i.grams)>0).map(i=>({name:String(i.name),grams:num(i.grams),calories:i.calories??null,protein:i.protein??null,carbs:i.carbs??null,fat:i.fat??null}));a.servings=Math.max(.1,num(a.servings)||1);a.yield_grams=a.yield_grams?num(a.yield_grams):null;}if(a.type==='yoga'){a.style=String(a.style||'Yoga');a.duration_minutes=a.duration_minutes?num(a.duration_minutes):null;}if(a.type==='gym'){a.sets=(Array.isArray(a.sets)?a.sets:[]).filter(x=>num(x.weight)>=0&&num(x.reps)>0).map(x=>({weight:num(x.weight),reps:num(x.reps)}));}return a;}).filter(a=>a.type!=='weight'||a.kg>0).filter(a=>a.type!=='meal'||a.items.length).filter(a=>a.type!=='gym'||(a.exercise&&a.sets.length)).filter(a=>a.type!=='recipe'||(a.name&&a.ingredients.length)).filter(a=>!['mma','mma_practice'].includes(a.type)||a.title);}
async function saveVoice(){if(state.voicePreview?.unresolved)throw Error('One or more recipe references need clarification. Retry with the recipe name and portion.');const actions=state.voicePreview?.actions||[];if(!actions.length)return;const saved=[];try{for(const a of actions.filter(x=>x.type==='recipe')){saved.push(await saveRecipe({name:a.name,ingredients:a.ingredients.map(i=>{const e=itemNutrition({...i,portion_grams:i.grams,source_type:'generic'});return {...i,calories:e.calories,protein:e.protein,carbs:e.carbs,fat:e.fat};}),servings:a.servings,yield_grams:a.yield_grams,notes:a.notes||''}));}for(const a of actions.filter(x=>x.type!=='recipe')){if(a.type==='weight')saved.push(await saveRecord('weights',{entry_date:a.date,kg:a.kg}));if(a.type==='meal'){const refs=resolveRecipeReferences([a]);if(refs.unresolved)throw Error(refs.warnings.join(' '));saved.push(await saveRecord('meals',{entry_date:a.date,meal_type:a.meal_type,items:refs.actions[0].items.map(itemNutrition),notes:a.notes||''}));}if(a.type==='gym')saved.push(await saveRecord('gym',{entry_date:a.date,exercise:a.exercise,sets:a.sets,notes:a.notes||''}));if(a.type==='yoga')saved.push(await saveRecord('yoga',{entry_date:a.date,style:a.style||'Yoga',duration_minutes:a.duration_minutes||null,notes:a.notes||''}));if(a.type==='mma')saved.push(await saveRecord('mma',{title:a.title,category:a.category||'Other',status:'Saved',video_url:safeUrl(a.video_url)==='#'?null:a.video_url,notes:a.notes||''}));if(a.type==='mma_practice'){const match=state.data.mma.find(x=>x.title.toLowerCase()===a.title.toLowerCase());let techniqueId=match?.id;if(!techniqueId){const added=await saveRecord('mma',{title:a.title,category:a.category||'Other',status:'Practising',notes:a.notes||'',video_url:null});techniqueId=added.id;}saved.push(await saveRecord('practices',{entry_date:a.date,technique_id:techniqueId,notes:a.notes||''}));}}state.modal=null;state.voicePreview=null;state.voiceStatus='idle';render();toast(`Saved ${saved.length} ${saved.length===1?'entry':'entries'}.`);}catch(e){state.voiceMessage=`Saved ${saved.length} entries, then encountered: ${e.message}`;toast(state.voiceMessage);state.modal=null;render();}}

function nutritionReviewHtml(){const r=state.nutritionReview||{},items=r.items||[],total=mealNutrition({items});
 return `<div class="modal-head"><h2 class="modal-title">Nutrition review</h2><button class="round-btn" data-action="close">${ico('x','sm')}</button></div>${r.error?`<div class="banner">${escapeHtml(r.error)}</div>`:''}<div class="meal-preview-total">${total.missing?'At least ':''}${fix(total.calories,0)} kcal · ${fix(total.protein)} g protein</div>${foodItemDetails(items)}${r.warnings?.length?`<div class="banner nutrition-warning">${escapeHtml(r.warnings.join(' · '))}</div>`:''}<div class="preview-actions"><button class="btn" data-action="close">Cancel</button><button class="btn primary" data-action="apply-nutrition" ${!r.hasUpdates?'disabled':''}>Update meal</button></div>`;
}
async function reanalyseMeal(id){
 const record=state.data.meals.find(m=>m.id===id);if(!record)throw Error('Meal not found.');
 if(!state.cloud)throw Error('Sign in for AI nutrition analysis.');
 const source=record.items||[];
 const description=source.map(i=>`${i.quantity||''} ${i.name}${i.source_venue?' from '+i.source_venue:''}`.trim()).join('; ');
 state.nutritionReview={id,items:source,hasUpdates:false,error:'Analysing…'};state.modal='nutrition';render();
 try{
  const {data,error}=await state.sb.functions.invoke('voice-log',{body:{mode:'reanalyse_meal',transcript:description,today:record.entry_date||today(),meal_type:record.meal_type||'Meal',source_items:source,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Kolkata',context:{recipes:state.data.recipes.slice(0,70).map(r=>({name:r.name,ingredients:r.ingredients,servings:r.servings,yield_grams:r.yield_grams})),recent_meals:[]}}});
  if(error){let detail=error.message||'Gemini function failed';try{if(error.context){const v=await error.context.json();detail=v.error||detail;}}catch{}throw Error(detail);}
  if(data?.error)throw Error(data.error);
  const meal=normalizeActions(data.actions||[]).find(a=>a.type==='meal');
  if(!meal?.items?.length)throw Error('No nutritional breakdown was returned.');
  const revised=normaliseMealNutrition(meal).items;
  // Avoid destructive replacements with an empty or obviously incomplete result.
  if(revised.length===1&&source.length>1)throw Error('Gemini merged your existing foods; the original meal was left unchanged.');
  const resolved=resolveRecipeReferences([{type:'meal',items:revised}]);if(resolved.unresolved)throw Error(resolved.warnings.join(' '));
  const items=resolved.actions[0].items.map(itemNutrition);
  const sanity=nutritionSanity([{type:'meal',items}]);
  state.nutritionReview={id,items,hasUpdates:JSON.stringify(items)!==JSON.stringify(source),warnings:[...(data.warnings||[]),...sanity.issues],error:''};
 }catch(err){state.nutritionReview={id,items:source,hasUpdates:false,error:err.message||'Nutrition analysis failed.'};}
 render();
}
async function applyNutrition(){const review=state.nutritionReview;if(!review?.hasUpdates)return;
 const original=state.data.meals.find(m=>m.id===review.id);if(!original)throw Error('Original meal missing.');
 if(state.cloud){const {error}=await state.sb.from('meal_entries').update({items:review.items}).eq('id',review.id);if(error)throw Error(error.message);}
 original.items=review.items;if(!state.cloud)saveDemo();state.modal=null;state.nutritionReview=null;render();toast('Meal updated.');
}
function exportData(){const content={exported_at:new Date().toISOString(),app:'FitPulse V1',settings:state.settings,...state.data};const blob=new Blob([JSON.stringify(content,null,2)],{type:'application/json'}),href=URL.createObjectURL(blob),a=document.createElement('a');a.href=href;a.download=`fitpulse-backup-${today()}.json`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),5000);toast('Your JSON backup was downloaded.');}
async function handleAction(b){const action=b.dataset.action;if(action==='reanalyse-meal'||action==='estimate-meal'){await reanalyseMeal(b.dataset.id);return;}if(action==='apply-nutrition'){await applyNutrition();return;}if(action==='close'){clearPendingAudio();if(state.pcmCapture||state.mediaRecorder){state.cancelVoice=true;discardAudioRecording();state.voiceStatus='idle';}if(state.voiceStatus==='recording'){state.voiceStopRequested=true;state.cancelVoice=true;state.speechRecognition?.abort();state.speechRecognition=null;state.voiceStatus='idle';}state.modal=null;state.voicePreview=null;state.voiceFollowup=null;render();return;}if(action==='choose'){state.modal='choose';render();return;}if(action==='add'){state.formKind=b.dataset.kind;state.modal='form';render();return;}if(action==='voice'){state.modal='voice';state.voiceStatus='idle';state.voicePreview=null;state.voiceFollowup=null;state.voiceMessage='';state.voiceInput='';clearPendingAudio();render();return;}if(action==='filter'){state.filter=b.dataset.filter;render();return;}if(action==='retry-transcription'){await transcribePendingAudio();return;}if(action==='start-voice'){await recordStart();return;}if(action==='stop-voice'){recordStop();return;}if(action==='interpret-text'){const content=document.getElementById('voice-text-input')?.value||state.voiceInput;state.voiceInput=content;await processTranscript(content);return;}if(action==='retry-voice'){state.voicePreview=null;state.voiceFollowup=null;state.voiceStatus='idle';state.voiceInput='';render();return;}if(action==='clarify-voice'){const p=state.voicePreview;state.voiceFollowup={transcript:p?.transcript||'',actions:p?.rawActions||p?.actions||[],warnings:p?.warnings||[]};state.voicePreview=null;state.voiceStatus='idle';await recordStart();return;}if(action==='save-voice'){await saveVoice();return;}if(action==='delete'){if(!confirm('Delete this record permanently?'))return;await removeRecord(b.dataset.kind,b.dataset.id);return;}if(action==='next-status'){const technique=state.data.mma.find(x=>x.id===b.dataset.id);if(!technique)return;const stages=['Saved','Practising','Improving','Confident'];const next=stages[(Math.max(0,stages.indexOf(technique.status))+1)%stages.length];if(state.cloud){const {error}=await state.sb.from('mma_techniques').update({status:next}).eq('id',technique.id);if(error)throw Error(error.message);}technique.status=next;if(!state.cloud)saveDemo();render();toast('Technique moved to '+next);return;}if(action==='practice'){const technique=state.data.mma.find(x=>x.id===b.dataset.id);if(!technique)return;await saveRecord('practices',{entry_date:today(),technique_id:technique.id,notes:'Practice session logged'});render();toast(`Practice logged: ${technique.title}`);return;}if(action==='use-recipe'){const recipe=state.data.recipes.find(r=>r.id===b.dataset.id);if(!recipe)throw Error('Recipe not found.');const item=recipeItem(recipe,1);await saveRecord('meals',{entry_date:today(),meal_type:'Meal',items:[item],notes:'Logged from saved recipe'});render();toast(`One serving of ${recipe.name} logged. You can also specify a different portion by voice.`);return;}if(action==='export'){exportData();return;}if(action==='signout'){await state.sb.auth.signOut();toast('Signed out.');return;}}
document.addEventListener('click',async e=>{const nav=e.target.closest('[data-page]');if(nav){state.page=nav.dataset.page;state.modal=null;render();window.scrollTo({top:0,behavior:'smooth'});return;}const action=e.target.closest('[data-action]');if(action){action.disabled=true;try{await handleAction(action);}catch(err){toast(err.message||'Something went wrong.');console.error(err);}finally{if(action.isConnected)action.disabled=false;}return;}if(e.target.id==='modal-shade'){clearPendingAudio();if(state.pcmCapture||state.mediaRecorder){state.cancelVoice=true;discardAudioRecording();state.voiceStatus='idle';}state.modal=null;render();}});
document.addEventListener('submit',async e=>{if(!['manual-form','settings-form','signin-form'].includes(e.target.id))return;e.preventDefault();const form=e.target,button=form.querySelector('button[type="submit"]');button.disabled=true;try{if(form.id==='manual-form')await manualSubmit(form);if(form.id==='settings-form'){const d=Object.fromEntries(new FormData(form));await saveSettings({display_name:String(d.display_name||''),goal_weight:d.goal_weight?num(d.goal_weight):null,goal_calories:d.goal_calories?num(d.goal_calories):null,goal_protein:d.goal_protein?num(d.goal_protein):null,weekly_gym_goal:num(d.weekly_gym_goal),weekly_yoga_goal:num(d.weekly_yoga_goal),weekly_mma_goal:num(d.weekly_mma_goal)});}if(form.id==='signin-form'){const email=String(new FormData(form).get('email')).trim();const {error}=await state.sb.auth.signInWithOtp({email,options:{emailRedirectTo:location.href.split('#')[0].split('?')[0]}});if(error)throw Error(error.message);toast('Check your email for the sign-in link.');}}catch(err){toast(err.message||'Unable to save.');console.error(err);}finally{if(button.isConnected)button.disabled=false;}});
document.addEventListener('input',e=>{if(e.target.id==='voice-text-input')state.voiceInput=e.target.value;if(e.target.id==='voice-language')state.voiceLanguage=e.target.value;if(e.target.id==='voice-capture-mode'){state.voiceCaptureMode=e.target.value;state.voiceMessage='';render();}if(e.target.id==='mma-search'){state.mmaSearch=e.target.value;const holder=$('#mma-results');if(holder)holder.innerHTML=mmaResults();}if(e.target.id==='mma-category'){state.mmaCategory=e.target.value;const holder=$('#mma-results');if(holder)holder.innerHTML=mmaResults();}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&state.modal){clearPendingAudio();if(state.pcmCapture||state.mediaRecorder){state.cancelVoice=true;discardAudioRecording();state.voiceStatus='idle';}state.modal=null;render();}});
start();

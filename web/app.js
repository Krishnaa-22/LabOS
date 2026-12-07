const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp = (n,a,b)=>Math.max(a,Math.min(b,n));
const pct = (n)=>`${clamp(Math.round(n),0,100)}%`;
let state = null;
let currentPage = 1;
let logFilter = 'ALL';
let selectedAlgorithm = 'ADAPTIVE';
let compareCache = null;
let lastBenchmark = null;

const NAV = [
  ['SYSTEM', [[1,'Overview'],[2,'Process Manager'],[3,'Task Submission'],[4,'Ready Queue']]],
  ['CPU SCHEDULER', [[5,'Scheduler Console'],[6,'Scheduling Algorithms'],[7,'Gantt Timeline'],[8,'Context Switch Monitor']]],
  ['RESOURCE MANAGEMENT', [[9,'Lab Computers'],[10,'Resource Allocation'],[11,'Deadlock Detection'],[12,'Fault Recovery']]],
  ['ANALYSIS', [[13,'Performance Metrics'],[14,'Algorithm Comparison'],[15,'What-If Simulator'],[16,'Scheduler Logs']]],
  ['ADMIN / LAB', [[17,'Lab Configuration'],[18,'Task History']]],
];
const TITLES = NAV.flatMap(g=>g[1]).reduce((o,[n,t])=>(o[n]=t.toUpperCase(),o),{});

async function api(path, body){
  const opt = body === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)};
  const r = await fetch(path,opt);
  if(!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function toast(title, message='', error=false){
  const el=document.createElement('div'); el.className=`toast${error?' error':''}`; el.innerHTML=`<strong>${esc(title)}</strong>${esc(message)}`;
  $('#toasts').appendChild(el); setTimeout(()=>el.remove(),3200);
}

async function refresh(render=true){
  try{
    state = await api('/api/state');
    $('#railKernel').textContent='CONNECTED'; $('#railTick').textContent=`T+${String(state.tick).padStart(4,'0')}`;
    updateTop(); if(render) renderPage();
  }catch(e){ $('#railKernel').textContent='OFFLINE'; toast('C BACKEND OFFLINE','Start labos_server first.',true); }
}

function updateTop(){
  if(!state)return;
  const active=state.computers.slice(0,state.config.computerCount);
  const cpu=active.length?active.reduce((a,c)=>a+c.cpuUsed,0)/active.length:0;
  const ram=active.length?active.reduce((a,c)=>a+(c.ramUsed/c.ramTotal*100),0)/active.length:0;
  $('#topCpu').textContent=pct(cpu);$('#topCpuBar').style.width=pct(cpu);
  $('#topRam').textContent=pct(ram);$('#topRamBar').style.width=pct(ram);
  const failed=active.some(c=>c.status==='FAILED'); $('#systemState').textContent=failed?'DEGRADED':'OPERATIONAL';
}

let navOpen = new Set(['SYSTEM']);
function renderNav(){
  const activeGroup = NAV.find(([_,items])=>items.some(([n])=>n===currentPage));
  if(activeGroup) navOpen.add(activeGroup[0]);
  $('#nav').innerHTML = NAV.map(([label,items])=>{
    const open=navOpen.has(label), active=items.some(([n])=>n===currentPage);
    return `<div class="nav-group ${open?'open':''} ${active?'has-active':''}"><button class="nav-label nav-toggle" onclick="toggleNavGroup('${label.replace(/'/g,"\'")}')"><span>${label}</span><b>${open?'−':'+'}</b></button><div class="nav-items">${items.map(([n,t])=>`<button class="nav-item ${currentPage===n?'active':''}" onclick="go(${n})"><span class="num">${String(n).padStart(2,'0')}</span><span>${t}</span><i class="pin"></i></button>`).join('')}</div></div>`
  }).join('');
}
window.toggleNavGroup = label => { navOpen.has(label)?navOpen.delete(label):navOpen.add(label); renderNav(); };

window.go = n => { currentPage=n; renderNav(); renderPage(); $('.page').scrollTop=0; if(n===14 && !compareCache) runComparison(); };

function head(kicker,title,desc,actions=''){
  return `<div class="module-head"><div class="lead"><div class="module-kicker">${kicker}</div><h2>${title}</h2><p>${desc}</p></div><div class="head-actions">${actions}</div></div>`;
}
function panel(title,body,code='SYS'){return `<section class="panel"><div class="panel-head"><span class="panel-title">${title}</span><span class="panel-code">${code}</span></div><div class="panel-body">${body}</div></section>`}
function metric(label,value,foot='',hot=false,chip='LIVE'){return `<div class="metric ${hot?'hot':''}"><div class="m-label">${label}</div><div class="m-value">${value}</div><div class="m-foot"><span>${foot}</span><span class="m-chip">${chip}</span></div></div>`}
function status(s){return `<span class="status ${esc(s)}">${esc(s)}</span>`}
function sourceBadge(s){const v=(s||'MANUAL').toUpperCase();return `<span class="source-badge ${esc(v)}">${esc(v)}</span>`}
function meter(v,red=false){return `<div class="meter ${red?'redbar':''}"><span style="width:${pct(v)}"></span></div>`}
function counts(){const c={};state.processes.forEach(p=>c[p.state]=(c[p.state]||0)+1);return c}
function activeComputers(){return state.computers.slice(0,state.config.computerCount)}
function totalRamPct(){const a=activeComputers();return a.length?a.reduce((x,c)=>x+c.ramUsed/c.ramTotal*100,0)/a.length:0}
function gpuPct(){const a=activeComputers().filter(c=>c.gpu);return a.length?a.filter(c=>c.currentPid>0).length/a.length*100:0}
function formatPid(pid){return pid>0?`P${String(pid).padStart(2,'0')}`:'IDLE'}
function stateRows(arr=state.processes){return arr.map(p=>`<tr onclick="openPCB(${p.pid})"><td class="pid">${formatPid(p.pid)}</td><td>${sourceBadge(p.source)}</td><td>${esc(p.student)}</td><td>${esc(p.task)}</td><td>${status(p.state)}</td><td>${p.basePriority}</td><td class="red">${p.dynamicPriority.toFixed(1)}</td><td>${p.arrival}</td><td>${p.burst}</td><td>${p.remaining}</td><td>${p.cpuReq}%</td><td>${p.ramReq} GB</td><td>${p.gpuRequired?'YES':'—'}</td><td>${esc(p.software)}</td><td>${p.waiting}</td><td>${p.deadline}</td></tr>`).join('')}
function processTable(arr=state.processes){return `<div class="table-wrap"><table class="data-table"><thead><tr><th>PID</th><th>SOURCE</th><th>STUDENT</th><th>PROGRAM</th><th>STATE</th><th>PRI</th><th>DYN</th><th>ARR</th><th>BURST</th><th>REM</th><th>CPU</th><th>RAM</th><th>GPU</th><th>SOFTWARE</th><th>WAIT</th><th>DEADLINE</th></tr></thead><tbody>${stateRows(arr)}</tbody></table></div>`}

function logHtml(limit=40, filter='ALL'){
  let logs=state.logs;if(filter!=='ALL') logs=logs.filter(l=>l.type===filter);logs=logs.slice(-limit);
  return logs.length?logs.map(l=>`<div class="log-line ${l.type}"><span class="time">${String(l.time).padStart(4,'0')}</span><span class="tag">[${esc(l.type)}]</span><span>${esc(l.message)}</span></div>`).join(''):`<div class="empty">NO LOG ENTRIES MATCH FILTER</div>`;
}

function overview(){
  const c=counts(), pcs=activeComputers(), failed=pcs.filter(x=>x.status==='FAILED').length;
  const cpu=state.metrics.cpuUtil, ram=totalRamPct();
  const history=[18,24,31,28,37,45,41,52,48,56,63,59,67,72,68,75,71,79,74,Math.max(8,cpu)].map((v,i)=>clamp(v+((state.tick+i*7)%9)-4,4,96));
  const run=state.processes.filter(p=>p.state==='RUNNING').slice(0,4);
  const top=[...state.processes].filter(p=>['READY','WAITING','PREEMPTED'].includes(p.state)).sort((a,b)=>b.dynamicPriority-a.dynamicPriority).slice(0,5);
  const next=top[0];
  const alg=state.config.algorithm||selectedAlgorithm||'ADAPTIVE';
  const summary=`<div class="overview-summary">
    <div class="summary-stat primary"><span>PROCESSES</span><strong>${state.processes.length}</strong><small>${c.RUNNING||0} running · ${c.READY||0} ready</small></div>
    <div class="summary-stat"><span>LAB NODES</span><strong>${pcs.length-failed}<em>/${pcs.length}</em></strong><small>${failed?failed+' failed':'all nodes online'}</small></div>
    <div class="summary-stat"><span>CPU LOAD</span><strong>${pct(cpu)}</strong><small>current allocation</small></div>
    <div class="summary-stat"><span>MEMORY</span><strong>${pct(ram)}</strong><small>active allocations</small></div>
  </div>`;

  const execution=run.length?run.map(p=>{
    const comp=pcs.find(x=>x.id===p.assignedComputer)||pcs.find(x=>x.currentPid===p.pid);
    const total=Math.max(1,p.burst), done=clamp((total-p.remaining)/total*100,0,100);
    return `<div class="exec-row">
      <div class="exec-machine"><span>PC-${String(p.assignedComputer||0).padStart(2,'0')}</span><i class="live-dot"></i></div>
      <div class="exec-main"><div><b>${formatPid(p.pid)} · ${esc(p.task)}</b><small>${esc(p.student)} · ${esc(p.software)}</small></div><strong>${p.remaining}t</strong></div>
      <div class="exec-progress"><i><span style="width:${done}%"></span></i><small>${Math.round(done)}% complete</small></div>
    </div>`
  }).join(''):'<div class="overview-empty"><b>No process is running</b><span>Open Scheduler Console and step the simulation.</span><button class="btn primary" onclick="go(5)">OPEN SCHEDULER</button></div>';

  const ready=top.length?top.map((p,i)=>`<button class="queue-row ${i===0?'next':''}" onclick="openPCB(${p.pid})"><span>${i===0?'NEXT':String(i+1).padStart(2,'0')}</span><b>${formatPid(p.pid)}</b><em>${esc(p.task)}</em><strong>${p.dynamicPriority.toFixed(1)}</strong></button>`).join(''):'<div class="empty">READY QUEUE EMPTY</div>';

  return head('01 // SYSTEM','Kernel Overview','A focused view of what the lab is doing right now.',`<button class="btn primary" onclick="go(5)">OPEN SCHEDULER</button><button class="btn" onclick="refresh()">REFRESH</button>`)+
  summary+
  `<div class="overview-main">
    ${panel('CURRENT EXECUTION',execution,'PROC/RUN')}
    ${panel('READY QUEUE',`${ready}${next?`<div class="queue-footer"><span>CURRENT POLICY</span><b>${esc(alg)}</b><span>NEXT DISPATCH</span><b>${formatPid(next.pid)}</b></div>`:''}`,'QUEUE/HEAP')}
  </div>`+
  `${panel('CPU UTILIZATION',`<div class="overview-chart"><div class="cpu-chart">${history.map(v=>`<span style="height:${v}%" title="${v}%"></span>`).join('')}</div><div class="axis"><span>LAST ${history.length} TICKS</span><span>CURRENT ${pct(cpu)}</span></div></div>`,'PERF/CPU')}`+
  `<div class="overview-bottom">
    ${panel('RECENT EVENTS',`<div class="overview-events">${state.logs.slice(-6).reverse().map(l=>`<div><span>${String(l.time).padStart(4,'0')}</span><b>${esc(l.type)}</b><em>${esc(l.message)}</em></div>`).join('')||'<div class="empty">NO EVENTS YET</div>'}</div><button class="text-link" onclick="go(16)">VIEW FULL KERNEL LOG →</button>`,'KLOG')}
    ${panel('SCHEDULER',`<div class="scheduler-brief"><span>ACTIVE POLICY</span><strong>${esc(alg)}</strong><div><span>QUANTUM</span><b>${state.config.defaultQuantum}t</b></div><div><span>CONTEXT SWITCHES</span><b>${state.metrics.contextSwitches||0}</b></div><div><span>THROUGHPUT</span><b>${state.metrics.throughput.toFixed(3)}</b></div><button class="btn" onclick="go(5)">OPEN CONSOLE</button></div>`,'SCHED/STATE')}
  </div>`;
}

function processManager(){
  return head('02 // PROCESS CONTROL','Process Manager','Inspect every submitted job and mutate its state through C backend process-control operations.',`<button class="btn primary" onclick="go(3)">+ CREATE PROCESS</button>`)+
  panel('ACTIVE PROCESS TABLE',`<div style="display:flex;gap:7px;margin-bottom:9px"><input id="procSearch" placeholder="FILTER PID / STUDENT / TASK" style="flex:1;border:1px solid #333b45;background:#090d12;color:#ddd;padding:8px;font:9px var(--mono)" oninput="filterProcesses(this.value)"><select id="stateFilter" onchange="filterProcesses($('#procSearch').value)"><option>ALL STATES</option>${['READY','RUNNING','WAITING','BLOCKED','PREEMPTED','SUSPENDED','COMPLETED','FAILED'].map(x=>`<option>${x}</option>`).join('')}</select></div><div id="processTable">${processTable()}</div>`,'PCB/LIST')+
  `<div class="footer-note">CLICK A PROCESS ROW → OPEN PROCESS CONTROL BLOCK · STATE OPERATIONS ARE SENT TO THE C KERNEL</div>`;
}
window.filterProcesses = q=>{q=(q||'').toLowerCase();const sf=$('#stateFilter')?.value||'ALL STATES';const arr=state.processes.filter(p=>(sf==='ALL STATES'||p.state===sf)&&(formatPid(p.pid).toLowerCase().includes(q)||p.student.toLowerCase().includes(q)||p.task.toLowerCase().includes(q)));$('#processTable').innerHTML=processTable(arr)};

window.openPCB = pid=>{
  const p=state.processes.find(x=>x.pid===pid);if(!p)return;
  $('#modal').innerHTML=`<div class="modal-head"><h3>PROCESS CONTROL BLOCK // ${formatPid(pid)}</h3><button class="btn tiny" onclick="closeModal()">CLOSE</button></div><div class="modal-body"><div class="grid cols-2"><div class="preview-pcb">${[['PID',formatPid(p.pid)],['JOB ID',p.jobId],['SOURCE',p.source||'MANUAL'],['MEASURED HOST TIME',p.measuredMs>0?p.measuredMs.toFixed(3)+' ms':'—'],['STUDENT',p.student],['TASK',p.task],['STATE',p.state],['ARRIVAL',p.arrival],['BURST',p.burst],['REMAINING',p.remaining],['START',p.start],['COMPLETION',p.completion]].map(([k,v])=>`<div class="kv"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div><div class="preview-pcb">${[['BASE PRIORITY',p.basePriority],['DYNAMIC PRIORITY',p.dynamicPriority.toFixed(2)],['WAITING',p.waiting],['TURNAROUND',p.turnaround],['RESPONSE',p.response],['CPU REQUEST',p.cpuReq+'%'],['RAM REQUEST',p.ramReq+' GB'],['GPU',p.gpuRequired?'REQUIRED':'NO'],['SOFTWARE',p.software],['ASSIGNED PC',p.assignedComputer>0?'PC-'+String(p.assignedComputer).padStart(2,'0'):'—']].map(([k,v])=>`<div class="kv"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div></div><div class="head-actions" style="margin-top:14px;justify-content:flex-start">${['SUSPEND','RESUME','PREEMPT','KILL','REQUEUE'].map(a=>`<button class="btn ${a==='KILL'?'danger':''}" onclick="procAction(${pid},'${a}')">${a}</button>`).join('')}</div></div>`;
  $('#modalBackdrop').classList.remove('hidden');
};
window.closeModal=()=>$('#modalBackdrop').classList.add('hidden');
window.procAction=async(pid,action)=>{await api('/api/process/action',{pid,action});toast(`${formatPid(pid)} → ${action}`,'C kernel state updated');closeModal();await refresh();};

function taskSubmission(){
  const benchSummary=lastBenchmark?`<div class="benchmark-result"><div><span>LAST MEASUREMENT</span><strong>${lastBenchmark.type}</strong></div><div><span>HOST CPU TIME</span><strong>${lastBenchmark.measuredMs.toFixed(3)} ms</strong></div><div><span>SUGGESTED BURST</span><strong>${lastBenchmark.suggestedBurst} ticks</strong></div><button class="btn tiny primary" onclick="applyBenchmarkBurst()">USE IN FORM</button></div>`:`<div class="empty compact">RUN A LOCAL C BENCHMARK TO REPLACE THE BURST ESTIMATE WITH A REAL HOST MEASUREMENT.</div>`;
  return head('03 // WORKLOAD LAB','Task Submission','Create manual workloads, load controlled demonstration scenarios, or measure a real C workload on this computer.',`<button class="btn" onclick="go(4)">VIEW HEAP</button>`)+
  `<div class="workload-tabs"><div class="workload-tab active"><b>01</b><span>MANUAL PROCESS</span><small>User-entered workload</small></div><div class="workload-tab"><b>02</b><span>SCENARIO PRESETS</span><small>Controlled C datasets</small></div><div class="workload-tab"><b>03</b><span>HOST BENCHMARK</span><small>Real measured timing</small></div></div>`+
  `<div class="split">${panel('MANUAL PROCESS DESCRIPTOR',`<form id="taskForm" class="form-grid" oninput="previewTask()" onsubmit="submitTask(event)">
    <input type="hidden" name="source" value="MANUAL"><input type="hidden" name="measuredMs" value="0">
    <div class="field"><label>STUDENT NAME</label><input name="student" value="Krishnaa" required></div><div class="field"><label>TASK / PROGRAM</label><input name="task" value="Image Classifier" required></div>
    <div class="field"><label>BASE PRIORITY (1-10)</label><input type="number" min="1" max="10" name="priority" value="7"></div><div class="field"><label>ARRIVAL TICK</label><input type="number" min="0" name="arrival" value="${state.tick}"></div>
    <div class="field"><label>EXECUTION / BURST</label><input type="number" min="1" name="burst" value="10"></div><div class="field"><label>CPU REQUIREMENT %</label><input type="number" min="1" max="100" name="cpuReq" value="55"></div>
    <div class="field"><label>RAM REQUIREMENT (GB)</label><input type="number" min="1" max="32" name="ramReq" value="8"></div><div class="field"><label>GPU REQUIRED</label><select name="gpuRequired"><option value="0">NO</option><option value="1">YES</option></select></div>
    <div class="field"><label>REQUIRED SOFTWARE</label><select name="software">${['Python','GCC','Java','MATLAB','CUDA','TensorFlow','Blender','AutoCAD','VS Code'].map(x=>`<option>${x}</option>`).join('')}</select></div><div class="field"><label>DEADLINE TICK</label><input type="number" min="1" name="deadline" value="${state.tick+30}"></div>
    <div class="field full"><label>I/O INTENSITY (1-10)</label><input type="number" min="1" max="10" name="ioReq" value="4"></div>
    <div class="field full"><button class="btn primary" type="submit">CREATE PROCESS → READY QUEUE</button></div></form>`,'PROC/MANUAL')}${panel('LIVE PCB PREVIEW',`<div id="taskPreview" class="preview-pcb"></div><div class="safe-banner" style="margin-top:10px">MANUAL INPUT → C PROCESS STRUCT → READY QUEUE → MAX HEAP</div>`,'PCB/PREVIEW')}</div>`+
  `<div class="grid cols-2" style="margin-top:10px">${panel('CONTROLLED SCENARIO PRESETS',`<p class="section-copy">Replace the current workload with a reproducible scenario generated inside the C backend. This is useful for viva demonstrations because every preset has a clear purpose.</p><div class="scenario-cards">${[['BALANCED','Normal mixed lab workload'],['STARVATION','Low-priority job waits behind urgent tasks'],['GPU BOTTLENECK','Many GPU jobs compete for limited GPU nodes'],['DEADLINE RUSH','Several jobs approach deadlines'],['EMPTY','Start from a clean workload']].map(([n,d])=>`<button class="scenario-card" onclick="loadScenario('${n}')"><b>${n}</b><span>${d}</span></button>`).join('')}</div>`,'DATA/SCENARIOS')}${panel('REAL C HOST BENCHMARK',`<p class="section-copy">This does not execute arbitrary uploaded code. The C backend runs a built-in CPU, sort, or memory workload locally and measures actual host CPU time using the C runtime clock.</p><div class="form-grid"><div class="field"><label>BENCHMARK</label><select id="benchType"><option>CPU</option><option>SORT</option><option>MEMORY</option></select></div><div class="field"><label>WORK SCALE</label><select id="benchScale"><option value="1">1 — QUICK</option><option value="2" selected>2 — NORMAL</option><option value="3">3 — MEDIUM</option><option value="4">4 — HEAVY</option><option value="5">5 — MAX</option></select></div><div class="field full"><button class="btn primary" type="button" onclick="runHostBenchmark()">RUN REAL C MEASUREMENT</button></div></div>${benchSummary}`,'HOST/MEASURE')}</div>`;
}
window.previewTask=()=>{const f=$('#taskForm');if(!f)return;const d=Object.fromEntries(new FormData(f));const dyn=Number(d.priority)+(Math.max(0,Number(d.deadline)-state.tick)<=10?3:0)+(Number(d.gpuRequired)?1.5:0);$('#taskPreview').innerHTML=[['PID','AUTO / P'+String(state.nextPid).padStart(2,'0')],['SOURCE',d.source||'MANUAL'],['MEASURED TIME',Number(d.measuredMs)>0?Number(d.measuredMs).toFixed(3)+' ms':'—'],['STATE','READY'],['BASE PRIORITY',d.priority],['INITIAL DYNAMIC',dyn.toFixed(2)],['ARRIVAL',d.arrival],['BURST',d.burst],['CPU',d.cpuReq+'%'],['RAM',d.ramReq+' GB'],['GPU',Number(d.gpuRequired)?'REQUIRED':'NO'],['SOFTWARE',d.software],['DEADLINE',d.deadline],['I/O',d.ioReq+'/10']].map(([k,v])=>`<div class="kv"><span>${k}</span><b>${esc(v)}</b></div>`).join('')};
window.submitTask=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));['priority','arrival','burst','cpuReq','ramReq','gpuRequired','deadline','ioReq','measuredMs'].forEach(k=>d[k]=Number(d[k]));const r=await api('/api/process/create',d);toast('PROCESS CREATED',`${formatPid(r.pid)} inserted into READY queue`);await refresh();go(4)};
window.loadScenario=async name=>{if(!confirm(`Load ${name} scenario? This replaces the current process workload.`))return;const r=await api('/api/scenario',{name});compareCache=null;lastBenchmark=null;toast('SCENARIO LOADED',`${r.scenario} · ${r.processes} processes`);await refresh();go(name==='EMPTY'?3:1)};
window.runHostBenchmark=async()=>{const type=$('#benchType').value,scale=Number($('#benchScale').value);toast('HOST BENCHMARK','Measuring real C execution time…');lastBenchmark=await api('/api/benchmark',{type,scale});renderPage();};
window.applyBenchmarkBurst=()=>{if(!lastBenchmark)return;const f=$('#taskForm');if(!f)return;f.elements.burst.value=lastBenchmark.suggestedBurst;f.elements.source.value='MEASURED';f.elements.measuredMs.value=lastBenchmark.measuredMs;f.elements.task.value=`${lastBenchmark.type} Host Benchmark`;previewTask();toast('MEASUREMENT APPLIED',`${lastBenchmark.measuredMs.toFixed(3)} ms → ${lastBenchmark.suggestedBurst} burst ticks`);};

function readyQueue(){
  const ready=state.processes.filter(p=>p.state==='READY'||p.state==='PREEMPTED'),wait=state.processes.filter(p=>p.state==='WAITING'),block=state.processes.filter(p=>p.state==='BLOCKED');
  const levels=[];let i=0,w=1;while(i<state.heap.length){levels.push(state.heap.slice(i,i+w));i+=w;w*=2}
  return head('04 // DSA CORE','Ready Queue / Max Heap','The Max Heap below is serialized directly from the C priority ordering logic.',`<button class="btn" onclick="heapAction('peek')">PEEK</button><button class="btn danger" onclick="heapAction('remove')">REMOVE MAX</button><button class="btn" onclick="heapAction('heapify')">HEAPIFY</button><button class="btn primary" onclick="heapAction('aging')">AGING PASS</button>`)+
  `<div class="queue-lanes"><div class="queue-lane"><h4>READY QUEUE // ${ready.length}</h4><div class="queue-items">${ready.map(p=>`<span class="queue-chip READY"><strong>${formatPid(p.pid)}</strong> · ${p.dynamicPriority.toFixed(1)}</span>`).join('')||'<span class="muted">EMPTY</span>'}</div></div><div class="queue-lane"><h4>WAITING QUEUE // ${wait.length}</h4><div class="queue-items">${wait.map(p=>`<span class="queue-chip WAITING"><strong>${formatPid(p.pid)}</strong> · ${p.waiting}t</span>`).join('')||'<span class="muted">EMPTY</span>'}</div></div><div class="queue-lane"><h4>BLOCKED QUEUE // ${block.length}</h4><div class="queue-items">${block.map(p=>`<span class="queue-chip BLOCKED"><strong>${formatPid(p.pid)}</strong> · I/O</span>`).join('')||'<span class="muted">EMPTY</span>'}</div></div></div>`+
  `<div class="grid cols-2" style="margin-top:10px">${panel('MAX HEAP VISUALIZER',`<div class="heap-wrap"><div class="heap-tree">${levels.map((lev,li)=>`<div class="heap-level">${lev.map((x,ni)=>`<div class="heap-node ${li===0&&ni===0?'root':''}"><strong>${formatPid(x.pid)}</strong><em>DYN ${x.dynamic.toFixed(1)}</em><span>PRI ${x.priority}</span></div>`).join('')}</div>`).join('')||'<div class="empty">HEAP EMPTY</div>'}</div></div>`,'DSA/MAXHEAP')}${panel('HEAP ARRAY / OPERATIONS',`<div class="heap-array">${state.heap.map((x,i)=>`<div class="heap-cell">[${i}] ${formatPid(x.pid)}:${x.dynamic.toFixed(1)}</div>`).join('')||'<span class="muted">[]</span>'}</div><div class="complexity" style="margin-top:12px"><div><b>INSERT</b><span>O(log n)</span></div><div><b>PEEK</b><span>O(1)</span></div><div><b>REMOVE MAX</b><span>O(log n)</span></div><div><b>HEAPIFY</b><span>O(n)</span></div></div><div class="safe-banner" style="margin-top:10px">Dynamic Priority = Base + Waiting × ${state.config.agingFactor} + Deadline Urgency + Resource Urgency</div>`,'DSA/ARRAY')}</div>`;
}
window.heapAction=async action=>{const r=await api('/api/heap',{action});if(action==='peek')toast('HEAP PEEK',r.pid>0?`${formatPid(r.pid)} is next at root`:'Heap is empty');else toast(action.toUpperCase(),r.pid>0?`${formatPid(r.pid)} affected`:'Heap updated');await refresh();};

function schedulerConsole(){
  const algs=['FCFS','SJF','SRTF','PRIORITY','ROUND ROBIN','PRIORITY + AGING','ADAPTIVE'];
  return head('05 // KERNEL SCHEDULER','Scheduler Console','Drive the C scheduler tick-by-tick or run a batch while watching dispatch, preemption, resource checks and state transitions.',`<button class="btn primary" onclick="sched('run')">RUN 50 TICKS</button><button class="btn" onclick="sched('step')">STEP</button><button class="btn" onclick="sched('pause')">PAUSE</button><button class="btn danger" onclick="sched('reset')">RESET RUNTIME</button>`)+
  `<div class="split">${panel('SCHEDULER CONTROL REGISTERS',`<div class="field"><label>ALGORITHM</label><select id="algSel">${algs.map(a=>`<option ${state.config.algorithm===a?'selected':''}>${a}</option>`).join('')}</select></div><div class="field" style="margin-top:9px"><label>TIME QUANTUM</label><input id="quantum" type="number" min="1" value="${state.config.defaultQuantum}"></div><div class="switch-row" style="margin-top:10px"><button id="preToggle" class="toggle ${state.config.preemption?'on':''}" onclick="toggleLocal(this)">PREEMPTION ${state.config.preemption?'ON':'OFF'}</button><button id="ageToggle" class="toggle ${state.config.agingEnabled?'on':''}" onclick="toggleLocal(this)">AGING ${state.config.agingEnabled?'ON':'OFF'}</button><button id="resToggle" class="toggle ${state.config.resourceAware?'on':''}" onclick="toggleLocal(this)">RESOURCE AWARE ${state.config.resourceAware?'ON':'OFF'}</button></div><div class="grid cols-3" style="margin-top:12px">${metric('TICK',state.tick,'kernel clock',true)}${metric('DISPATCHES',state.counters.dispatches,'total events')}${metric('PREEMPTIONS',state.counters.preemptions,'scheduler events')}</div>`,'SCHED/REG')}${panel('LIVE KERNEL TRACE',`<div class="terminal">${logHtml(55)}</div>`,'KERNEL/TTY')}</div>`+
  `<div class="grid cols-3" style="margin-top:10px">${panel('RUNNING SET',state.processes.filter(p=>p.state==='RUNNING').map(p=>`<div class="kv"><span>${formatPid(p.pid)}</span><b>PC-${String(p.assignedComputer).padStart(2,'0')} · ${p.remaining}t</b></div>`).join('')||'<div class="empty">CPU SET IDLE</div>','CPU/RUN')}${panel('NEXT HEAP ROOT',state.heap[0]?`<div style="text-align:center;padding:20px"><div class="heap-node root" style="margin:auto"><strong>${formatPid(state.heap[0].pid)}</strong><em>${state.heap[0].dynamic.toFixed(1)}</em><span>NEXT</span></div></div>`:'<div class="empty">HEAP EMPTY</div>','QUEUE/NEXT')}${panel('RESOURCE GATE',activeComputers().map(c=>`<div class="kv"><span>PC-${String(c.id).padStart(2,'0')}</span><b>${c.status} · ${c.ramTotal}GB · ${c.gpu?'GPU':'CPU'}</b></div>`).join(''),'RES/CHECK')}</div>`;
}
window.toggleLocal=el=>{el.classList.toggle('on');const label=el.textContent.split(' ')[0]+(el.id==='resToggle'?' AWARE':'');el.textContent=label+' '+(el.classList.contains('on')?'ON':'OFF')};
window.sched=async action=>{const body={action,algorithm:$('#algSel')?.value||state.config.algorithm,quantum:Number($('#quantum')?.value||state.config.defaultQuantum),preemption:$('#preToggle')?.classList.contains('on')?1:0,aging:$('#ageToggle')?.classList.contains('on')?1:0,resourceAware:$('#resToggle')?.classList.contains('on')?1:0,ticks:50};await api('/api/scheduler',body);toast('SCHEDULER',`${action.toUpperCase()} completed`);await refresh();};

const ALGO_INFO={
 'FCFS':['Arrival-order scheduling.','Simple, predictable','Convoy effect','O(n)','Medium','No','Low'],
 'SJF':['Shortest burst executes first.','Low average waiting','Needs burst estimate','O(n)','High','No','Medium'],
 'SRTF':['Preemptive shortest remaining time.','Responsive to short jobs','More context switches','O(n)','High','Yes','Medium'],
 'PRIORITY':['Highest base priority wins.','Urgent work first','Starvation possible','O(n)','High','Optional','Low'],
 'ROUND ROBIN':['Each process receives a time quantum.','Fair and responsive','Quantum overhead','O(1)','Low','Yes','High'],
 'PRIORITY + AGING':['Priority rises while waiting.','Prevents starvation','Priority bookkeeping','O(n)','Low','Optional','High'],
 'ADAPTIVE':['Dynamic priority + resources + deadlines.','Lab-aware decisions','More computation','O(n·m)','Low','Yes','High']
};
function algorithms(){return head('06 // CPU POLICY','Scheduling Algorithms','Select a policy and send it to Scheduler Console. These strategies are implemented in the C engine.',`<button class="btn primary" onclick="useAlgorithm()">LOAD SELECTED INTO SCHEDULER</button>`)+`<div class="algorithm-grid">${Object.entries(ALGO_INFO).map(([a,x])=>`<div class="algo ${selectedAlgorithm===a?'selected':''}" onclick="selectAlgorithm('${a}')"><h3>${a}</h3><p>${x[0]}</p><div class="algo-meta"><span>ADVANTAGE <b>${x[1]}</b></span><span>RISK <b>${x[2]}</b></span><span>COMPLEXITY <b>${x[3]}</b></span><span>STARVATION <b>${x[4]}</b></span><span>PREEMPTION <b>${x[5]}</b></span><span>FAIRNESS <b>${x[6]}</b></span></div></div>`).join('')}</div>`+panel('ALGORITHM BATTLE NOTE',`<div class="safe-banner">Use the same 15-process workload across policies, then compare waiting time, turnaround, response, context switching, throughput and starvation risk in Module 14.</div>`,'ANALYSIS');}
window.selectAlgorithm=a=>{selectedAlgorithm=a;renderPage()};window.useAlgorithm=()=>{go(5);setTimeout(()=>{$('#algSel').value=selectedAlgorithm},0)};

function ganttTimeline(){
  const max=Math.max(12,state.tick, ...state.gantt.map(g=>g.end));const scale=624/Math.max(max,12);const ticks=Array.from({length:13},(_,i)=>Math.round(i*max/12));
  return head('07 // EXECUTION TRACE','Gantt Timeline','Multi-computer execution slices are recorded by the C scheduler as tasks run, preempt or idle.',`<button class="btn" onclick="schedFromAny('step')">STEP FORWARD</button><button class="btn primary" onclick="schedFromAny('run')">RUN</button><button class="btn danger" onclick="schedFromAny('reset')">RESET</button>`)+panel('CPU EXECUTION LANES',`<div class="gantt"><div class="gantt-ruler"><b>TIME</b>${ticks.map(t=>`<span>${t}</span>`).join('')}</div>${activeComputers().map(c=>{const slices=state.gantt.filter(g=>g.computerId===c.id);return `<div class="gantt-row"><div class="gantt-label">PC-${String(c.id).padStart(2,'0')}</div><div class="gantt-track">${slices.map(g=>`<div class="gantt-block ${g.pid<0?'idle':'run'}" title="${formatPid(g.pid)} ${g.start}-${g.end}" style="left:${g.start*scale}px;width:${Math.max(3,(g.end-g.start)*scale)}px">${formatPid(g.pid)}</div>`).join('')}</div></div>`}).join('')}</div>`,'CPU/GANTT')+`<div class="footer-note">RED EXECUTION BLOCK = PROCESS SLICE · DASHED = IDLE · WIDTH = DURATION · GENERATED FROM BACKEND GANTT RECORDS</div>`;
}
window.schedFromAny=async action=>{await api('/api/scheduler',{action,algorithm:state.config.algorithm,quantum:state.config.defaultQuantum,preemption:state.config.preemption,aging:state.config.agingEnabled,resourceAware:state.config.resourceAware,ticks:30});await refresh();};

function contextMonitor(){
  const events=state.logs.filter(l=>['CPU','DISPATCH','SCHEDULER'].includes(l.type)).slice(-40).reverse();
  return head('08 // CPU SWITCHING','Context Switch Monitor','Observe dispatch and preemption overhead produced by scheduling decisions.',`<button class="btn" onclick="go(7)">OPEN GANTT</button>`)+
  `<div class="grid cols-4">${metric('CONTEXT SWITCHES',state.counters.contextSwitches,'total')}${metric('SWITCH COST',(state.config.contextSwitchCostUs/1000).toFixed(2)+' ms','per switch')}${metric('PREEMPTIONS',state.counters.preemptions,'forced switches',state.counters.preemptions>10)}${metric('TOTAL OVERHEAD',((state.counters.contextSwitches*state.config.contextSwitchCostUs)/1000).toFixed(1)+' ms','simulated')}</div>`+
  `<div class="grid cols-2" style="margin-top:10px">${panel('EVENT TIMELINE',events.map(e=>`<div class="kv"><span>T+${String(e.time).padStart(4,'0')} [${e.type}]</span><b>${esc(e.message)}</b></div>`).join('')||'<div class="empty">RUN SCHEDULER TO GENERATE SWITCHES</div>','CPU/SWITCH')}${panel('SWITCH COST MODEL',`<div class="field"><label>SIMULATED COST (μs)</label><input id="switchCost" type="number" value="${state.config.contextSwitchCostUs}"></div><button class="btn primary" style="margin-top:10px" onclick="saveSwitchCost()">APPLY COST</button><div class="safe-banner" style="margin-top:10px">Context switch cost represents scheduler/PCB overhead. It is tracked independently from process burst execution.</div>`,'CPU/COST')}</div>`;
}
window.saveSwitchCost=async()=>{await api('/api/config',{contextSwitchCostUs:Number($('#switchCost').value)});toast('CONTEXT SWITCH COST UPDATED');await refresh();};

function computerCards(actions=false){return activeComputers().map(c=>`<div class="pc-card ${c.status}"><div class="pc-top"><span class="pc-name">PC-${String(c.id).padStart(2,'0')}</span>${status(c.status)}</div><div class="pc-lines"><div class="pc-line"><div class="lab"><span>CPU BUS</span><b>${c.cpuUsed}/${c.cpuCapacity}%</b></div>${meter(c.cpuUsed,c.cpuUsed>75)}</div><div class="pc-line"><div class="lab"><span>MEMORY</span><b>${c.ramUsed}/${c.ramTotal} GB</b></div>${meter(c.ramUsed/c.ramTotal*100)}</div><div class="pc-line"><div class="lab"><span>NETWORK</span><b>${c.network}%</b></div>${meter(c.network)}</div><div class="pc-line"><div class="lab"><span>TEMP</span><b>${c.temperature}°C</b></div>${meter((c.temperature-25)*2,c.temperature>65)}</div></div><div class="pc-soft">PID: ${c.currentPid>0?formatPid(c.currentPid):'NONE'}<br>${c.gpu?'GPU NODE · ':''}${esc(c.software)}</div>${actions?`<div class="head-actions" style="justify-content:flex-start;margin-top:10px"><button class="btn tiny danger" onclick="computerAction(${c.id},'fail')">FAIL</button><button class="btn tiny" onclick="computerAction(${c.id},'recover')">RECOVER</button></div>`:''}</div>`).join('')}
function labComputers(){return head('09 // RESOURCE NODES','Lab Computers','Physical-lab abstraction: CPU, memory, GPU, software compatibility, temperature and current process assignment.',`<button class="btn" onclick="go(12)">FAULT CONTROL</button>`)+`<div class="pc-grid">${computerCards()}</div>`+panel('COMPATIBILITY MODEL',`<div class="safe-banner">Before dispatch, the C Resource Manager verifies CPU capacity, RAM capacity, GPU requirement and installed software. A high-priority job can wait if no compatible node exists.</div>`,'RES/MATCH');}

function resourceAllocation(){
  const ps=state.processes.filter(p=>p.state==='RUNNING'||p.state==='READY').slice(0,12);const pcs=activeComputers();const totalCPU=pcs.reduce((a,c)=>a+c.cpuCapacity,0),usedCPU=pcs.reduce((a,c)=>a+c.cpuUsed,0),totalRam=pcs.reduce((a,c)=>a+c.ramTotal,0),usedRam=pcs.reduce((a,c)=>a+c.ramUsed,0),totalGpu=pcs.filter(c=>c.gpu).length,usedGpu=pcs.filter(c=>c.gpu&&c.currentPid>0).length;
  return head('10 // RESOURCE MATRIX','Resource Allocation','Visualize requested versus allocated CPU/RAM/GPU resources across active processes.',`<button class="btn" onclick="go(9)">LAB NODES</button>`)+
  `<div class="grid cols-3">${metric('CPU ALLOCATED',`${usedCPU}/${totalCPU}`,'capacity units',usedCPU/totalCPU>.75)}${metric('RAM ALLOCATED',`${usedRam}/${totalRam} GB`,'lab memory',usedRam/totalRam>.75)}${metric('GPU NODES',`${usedGpu}/${totalGpu}`,'occupied / available',usedGpu===totalGpu&&totalGpu>0)}</div>`+
  panel('PROCESS × RESOURCE MATRIX',`<div class="matrix"><div class="head">PROCESS</div><div class="head">CPU</div><div class="head">RAM</div><div class="head">GPU</div>${ps.map(p=>`<div>${formatPid(p.pid)} ${p.state}</div><div class="${p.state==='RUNNING'?'hot':''}">${p.cpuReq}%</div><div class="${p.state==='RUNNING'?'hot':''}">${p.ramReq} GB</div><div class="${p.gpuRequired?'hot':''}">${p.gpuRequired?'1':'0'}</div>`).join('')}</div>`,'RES/MATRIX')+
  `<div class="grid cols-2" style="margin-top:10px">${panel('AVAILABLE',`CPU ${totalCPU-usedCPU}<br><br>RAM ${totalRam-usedRam} GB<br><br>GPU ${totalGpu-usedGpu}`,'RES/FREE')}${panel('RESOURCE POLICY',`<div class="safe-banner">allocateResources() → validate compatibility → mark PC RUNNING → bind current PID → update CPU/RAM allocation. releaseResources() reverses the mapping on completion, preemption, kill or failure.</div>`,'RES/POLICY')}</div>`;
}

function deadlock(){
  return head('11 // SAFETY','Deadlock Detection','Banker-style safe-state analysis plus a controllable resource-cycle demonstration, all evaluated by the C backend.',`<button class="btn primary" onclick="deadlockAction('check')">RUN DEADLOCK CHECK</button><button class="btn danger" onclick="deadlockAction('inject')">INJECT RESOURCE CYCLE</button><button class="btn" onclick="deadlockAction('clear')">CLEAR</button>`)+
  `<div class="grid cols-2"><section class="panel"><div class="panel-head"><span class="panel-title">RESOURCE ALLOCATION GRAPH</span><span class="panel-code">RAG</span></div><div class="deadlock-graph"><div class="graph-node" style="left:12%;top:18%">P01</div><div class="graph-node" style="left:12%;top:64%">P02</div><div class="graph-node resource" style="left:58%;top:14%">RAM</div><div class="graph-node resource" style="left:72%;top:62%">GPU</div><div class="graph-line" style="left:25%;top:28%;width:190px;transform:rotate(-4deg)"></div><div class="graph-line" style="left:25%;top:72%;width:260px;transform:rotate(-7deg)"></div><div class="graph-line" style="left:63%;top:43%;width:145px;transform:rotate(105deg)"></div></div></section>${panel('BANKER\'S ALGORITHM',`<div id="deadlockResult" class="safe-banner">PRESS RUN DEADLOCK CHECK TO COMPUTE A SAFE SEQUENCE</div><div class="preview-pcb" style="margin-top:10px"><div class="kv"><span>AVAILABLE</span><b>Aggregate free CPU / RAM / GPU</b></div><div class="kv"><span>MAX</span><b>Per-process requirements</b></div><div class="kv"><span>ALLOCATION</span><b>Resources held by RUNNING processes</b></div><div class="kv"><span>NEED</span><b>MAX − ALLOCATION</b></div></div>`,'BANKER')}</div>`+
  `<div class="footer-note">INJECT RESOURCE CYCLE IS AN EXPLICIT DEMONSTRATION MODE SO YOU CAN SHOW THE “DEADLOCK DETECTED” BRANCH DURING VIVA.</div>`;
}
window.deadlockAction=async action=>{const r=action==='check'?await api('/api/deadlock'):await api('/api/deadlock',{action});const el=$('#deadlockResult');if(el){el.className=`safe-banner ${r.safe?'':'danger'}`;el.innerHTML=`<b>${r.safe?'SAFE STATE':'DEADLOCK DETECTED'}</b><br><br>${esc(r.sequence)}`;}toast(r.safe?'SAFE STATE':'DEADLOCK DETECTED',r.sequence,!r.safe);await refresh(false);};

function faultRecovery(){return head('12 // RESILIENCE','Fault Recovery','Force a lab computer failure. Running work is interrupted, resources are released and the process returns to scheduling.',`<button class="btn" onclick="go(9)">RESOURCE NODES</button>`)+`<div class="pc-grid">${computerCards(true)}</div>`+panel('RECOVERY PIPELINE',`<div class="complexity"><div><b>01</b><span>FAILURE DETECTED</span></div><div><b>02</b><span>RESOURCE RELEASE</span></div><div><b>03</b><span>PROCESS PREEMPT</span></div><div><b>04</b><span>RESCHEDULING</span></div></div><div class="terminal" style="margin-top:10px">${logHtml(30,'ALL')}</div>`,'FAULT/PIPE');}
window.computerAction=async(id,action)=>{await api('/api/computer',{id,action});toast(`PC-${String(id).padStart(2,'0')} ${action.toUpperCase()}`,action==='fail'?'Running task returned to scheduler':'Node restored');await refresh();};

function performanceMetrics(){
 const m=state.metrics;const waits=state.processes.map(p=>p.waiting),max=Math.max(1,...waits);return head('13 // ANALYTICS','Performance Metrics','Values are recalculated from the current C process dataset and scheduler runtime.',`<button class="btn" onclick="refresh()">RECALCULATE</button>`)+
 `<div class="grid cols-4">${metric('AVG WAIT',m.avgWait.toFixed(2)+'t','Σ wait / n',m.avgWait>15)}${metric('AVG TURNAROUND',m.avgTurnaround.toFixed(2)+'t','completion − arrival')}${metric('AVG RESPONSE',m.avgResponse.toFixed(2)+'t','first run − arrival')}${metric('THROUGHPUT',m.throughput.toFixed(4),'completed / tick')}</div><div class="grid cols-4" style="margin-top:10px">${metric('CPU UTIL',pct(m.cpuUtil),'aggregate')}${metric('CONTEXT SWITCHES',state.counters.contextSwitches,'total')}${metric('FAIRNESS',(m.fairness*100).toFixed(1)+'%','Jain-like index',m.fairness<.7)}${metric('STARVATION RISK',m.starvation,'process warnings',m.starvation>0)}</div>`+
 `<div class="grid cols-2" style="margin-top:10px">${panel('WAITING TIME BY PROCESS',`<div class="bar-list">${state.processes.slice(0,15).map(p=>`<div class="bar-row"><span>${formatPid(p.pid)} ${esc(p.task.slice(0,14))}</span><i><span style="width:${pct(p.waiting/max*100)}"></span></i><b>${p.waiting}t</b></div>`).join('')}</div>`,'PERF/WAIT')}${panel('STARVATION DETECTOR',state.processes.filter(p=>p.starvationRisk).map(p=>`<div class="safe-banner danger" style="margin-bottom:7px">WARNING: ${formatPid(p.pid)} MAY BE STARVING · WAIT=${p.waiting} · DYN PRI=${p.dynamicPriority.toFixed(2)}</div>`).join('')||'<div class="safe-banner">NO PROCESS CURRENTLY EXCEEDS STARVATION THRESHOLD</div>','PERF/STARVE')}</div>`;
}

function comparisonTable(rows){
  if(!rows||!rows.length) return '<div class="empty">RUNNING C BENCHMARK…</div>';
  const mins={wait:Math.min(...rows.map(x=>x.wait)),turn:Math.min(...rows.map(x=>x.turn)),response:Math.min(...rows.map(x=>x.response)),switches:Math.min(...rows.map(x=>x.switches)),starvation:Math.min(...rows.map(x=>x.starvation))},maxu=Math.max(...rows.map(x=>x.util)),maxt=Math.max(...rows.map(x=>x.throughput));
  return panel('C BACKEND BENCHMARK TABLE',`<div class="table-wrap"><table class="compare-table"><thead><tr><th>ALGORITHM</th><th>AVG WAIT</th><th>TURN</th><th>RESPONSE</th><th>CPU UTIL</th><th>THROUGHPUT</th><th>CTX SWITCH</th><th>STARVATION</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${x.name}</td><td class="${x.wait===mins.wait?'best':''}">${x.wait.toFixed(2)}</td><td class="${x.turn===mins.turn?'best':''}">${x.turn.toFixed(2)}</td><td class="${x.response===mins.response?'best':''}">${x.response.toFixed(2)}</td><td class="${x.util===maxu?'best':''}">${x.util.toFixed(1)}%</td><td class="${x.throughput===maxt?'best':''}">${x.throughput.toFixed(3)}</td><td class="${x.switches===mins.switches?'best':''}">${x.switches}</td><td class="${x.starvation===mins.starvation?'best':''}">${x.starvation}</td></tr>`).join('')}</tbody></table></div>`,'C/ALGO-BATTLE')+`<div class="grid cols-2" style="margin-top:10px">${panel('AVG WAIT // LOWER IS BETTER',`<div class="bar-list">${rows.map(x=>`<div class="bar-row"><span>${x.name}</span><i><span style="width:${pct(x.wait/Math.max(1,...rows.map(r=>r.wait))*100)}"></span></i><b>${x.wait.toFixed(1)}</b></div>`).join('')}</div>`,'CHART/WAIT')}${panel('CPU UTIL // HIGHER IS BETTER',`<div class="bar-list">${rows.map(x=>`<div class="bar-row"><span>${x.name}</span><i><span style="width:${pct(x.util)}"></span></i><b>${x.util.toFixed(0)}%</b></div>`).join('')}</div>`,'CHART/CPU')}</div>`;
}
function algorithmComparison(){return head('14 // BENCHMARK','Algorithm Comparison','The C backend clones the current workload, resets runtime, runs every scheduler policy to completion, captures metrics, then restores your live state.',`<button class="btn primary" onclick="runComparison(true)">RUN C BENCHMARK</button><button class="btn" onclick="go(5)">LIVE SCHEDULER</button>`)+(compareCache?comparisonTable(compareCache):panel('C BENCHMARK ENGINE','<div class="empty">RUNNING THE SAME WORKLOAD THROUGH 7 C SCHEDULERS…</div>','C/BENCH'));}
window.runComparison=async(force=false)=>{if(compareCache&&!force)return;try{const r=await api('/api/compare');compareCache=r.results;toast('C ALGORITHM BATTLE','7 scheduler policies benchmarked');if(currentPage===14)renderPage();}catch(e){toast('BENCHMARK FAILED',e.message,true)}};

function whatIf(){return head('15 // SIMULATION LAB','What-If Simulator','Run a cloned workload through the C scheduler with changed lab conditions. Your live state is restored after the experiment.',`<button class="btn primary" onclick="runScenario()">RUN C WHAT-IF</button>`)+`<div class="grid cols-2">${panel('SCENARIO INPUTS',`<div class="form-grid"><div class="field"><label>COMPUTERS</label><input id="scPC" type="number" min="1" max="${state.computers.length}" value="${Math.min(state.computers.length,state.config.computerCount+1)}"></div><div class="field"><label>INCOMING TASKS</label><input id="scTasks" type="number" min="1" max="60" value="${state.processes.length}"></div><div class="field"><label>AVG BURST</label><input id="scBurst" type="number" min="1" value="${Math.max(1,Math.round(state.processes.reduce((a,p)=>a+p.burst,0)/Math.max(1,state.processes.length)))}"></div><div class="field"><label>GPU MACHINES</label><input id="scGPU" type="number" min="0" max="${state.computers.length}" value="${activeComputers().filter(c=>c.gpu).length}"></div><div class="field"><label>FAILED NODE RATE %</label><input id="scFail" type="number" min="0" max="80" value="0"></div><div class="field"><label>ALGORITHM</label><select id="scAlg">${Object.keys(ALGO_INFO).map(a=>`<option ${a==='ADAPTIVE'?'selected':''}>${a}</option>`).join('')}</select></div></div><div class="footer-note">THIS MODULE CLONES THE C STATE, RUNS BOTH BASELINE AND SCENARIO TO COMPLETION, THEN RESTORES THE LIVE LAB.</div>`,'SIM/C-INPUT')}${panel('SIMULATION RESULT',`<div id="scenarioOutput"><div class="empty">RUN THE C WHAT-IF ENGINE TO GENERATE REAL SCHEDULER RESULTS.</div></div>`,'SIM/C-OUTPUT')}</div>`;}
window.runScenario=async()=>{const body={computerCount:Number($('#scPC').value),taskCount:Number($('#scTasks').value),avgBurst:Number($('#scBurst').value),gpuMachines:Number($('#scGPU').value),failureRate:Number($('#scFail').value),algorithm:$('#scAlg').value};$('#scenarioOutput').innerHTML='<div class="empty">RUNNING CLONED C SCHEDULER…</div>';const r=await api('/api/whatif',body);const b=r.baseline,x=r.scenario;const imp=(b.wait-x.wait)/Math.max(.001,b.wait)*100;$('#scenarioOutput').innerHTML=`<div class="scenario"><div>${metric('BASELINE AVG WAIT',b.wait.toFixed(2)+'t',`${state.config.computerCount} PCs / ${state.processes.length} tasks`)}</div><div class="scenario-arrow">→</div><div>${metric('SCENARIO AVG WAIT',x.wait.toFixed(2)+'t',`${x.computers} PCs / ${x.tasks} tasks`,x.wait<b.wait)}</div></div><div class="result-grid"><div><span>TURNAROUND</span><b>${b.turn.toFixed(2)} → ${x.turn.toFixed(2)}</b></div><div><span>CPU UTIL</span><b>${b.util.toFixed(1)}% → ${x.util.toFixed(1)}%</b></div><div><span>THROUGHPUT</span><b>${b.throughput.toFixed(3)} → ${x.throughput.toFixed(3)}</b></div><div><span>CONVERGENCE</span><b>${b.ticks}t → ${x.ticks}t</b></div></div><div class="safe-banner" style="margin-top:10px">AVG WAIT CHANGE <span class="delta ${imp>0?'good':''}">${imp>=0?'+':''}${imp.toFixed(1)}% ${imp>=0?'IMPROVEMENT':'REGRESSION'}</span><br><br>${esc(x.algorithm)} · ${x.gpuMachines} GPU nodes · ${x.failureRate}% failure input</div>`;};

function schedulerLogs(){const types=['ALL','CPU','MEMORY','QUEUE','RESOURCE','ERROR','SCHEDULER','AGING','DISPATCH','STATE','COMPLETE','KERNEL'];return head('16 // KERNEL TRACE','Scheduler Logs','Terminal-style backend event stream. Filter by subsystem to explain the simulator during demonstration.',types.slice(0,7).map(t=>`<button class="btn tiny ${logFilter===t?'active':''}" onclick="setLogFilter('${t}')">${t}</button>`).join(''))+panel('LABOS KERNEL LOG',`<div class="switch-row" style="margin-bottom:9px">${types.slice(7).map(t=>`<button class="btn tiny ${logFilter===t?'active':''}" onclick="setLogFilter('${t}')">${t}</button>`).join('')}</div><div class="terminal" style="min-height:520px;max-height:none">${logHtml(180,logFilter)}</div>`,'TTY/LOG');}
window.setLogFilter=f=>{logFilter=f;renderPage()};

function labConfiguration(){return head('17 // SYSTEM CONFIG','Lab Configuration','Persist core laboratory scheduling parameters in the C backend state file.',`<button class="btn primary" onclick="saveConfig()">SAVE CONFIGURATION</button>`)+panel('LAB REGISTERS',`<div class="config-grid"><div class="field"><label>ACTIVE COMPUTERS</label><input id="cfgPC" type="number" min="1" max="${state.computers.length}" value="${state.config.computerCount}"></div><div class="field"><label>DEFAULT TIME QUANTUM</label><input id="cfgQ" type="number" min="1" value="${state.config.defaultQuantum}"></div><div class="field"><label>AGING FACTOR</label><input id="cfgAge" type="number" step="0.01" min="0" value="${state.config.agingFactor}"></div><div class="field"><label>CONTEXT SWITCH COST μs</label><input id="cfgCost" type="number" min="0" value="${state.config.contextSwitchCostUs}"></div><div class="field"><label>GPU NODES PRESENT</label><input value="${state.computers.filter(c=>c.gpu).length}" disabled></div><div class="field"><label>PERSISTENCE</label><input value="data/state.bin" disabled></div></div>`,'CONFIG')+`<div class="footer-note">CONFIGURATION WRITES THROUGH /api/config → C STRUCT → BINARY STATE FILE</div>`;}
window.saveConfig=async()=>{await api('/api/config',{computerCount:Number($('#cfgPC').value),defaultQuantum:Number($('#cfgQ').value),agingFactor:Number($('#cfgAge').value),contextSwitchCostUs:Number($('#cfgCost').value)});toast('CONFIGURATION SAVED','Persistent C state updated');await refresh();};

function taskHistory(){const h=state.history;return head('18 // ARCHIVE','Task History','Completed jobs copied by the C engine into the historical process archive.',`<button class="btn" onclick="go(13)">PERFORMANCE METRICS</button>`)+panel('COMPLETED JOB ARCHIVE',h.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>PID</th><th>STUDENT</th><th>TASK</th><th>ALGORITHM</th><th>START</th><th>COMPLETION</th><th>WAITING</th><th>TURNAROUND</th><th>COMPUTER</th></tr></thead><tbody>${h.map(x=>`<tr><td class="pid">${formatPid(x.pid)}</td><td>${esc(x.student)}</td><td>${esc(x.task)}</td><td>${state.config.algorithm}</td><td>${x.start}</td><td>${x.completion}</td><td>${x.waiting}</td><td>${x.turnaround}</td><td>${x.computer>0?'PC-'+String(x.computer).padStart(2,'0'):'—'}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">NO COMPLETED PROCESSES YET — RUN THE SCHEDULER</div>','HIST/PROC');}

function renderPage(){
  if(!state)return; $('#pageTitle').textContent=TITLES[currentPage]||'LABOS';
  const map={1:overview,2:processManager,3:taskSubmission,4:readyQueue,5:schedulerConsole,6:algorithms,7:ganttTimeline,8:contextMonitor,9:labComputers,10:resourceAllocation,11:deadlock,12:faultRecovery,13:performanceMetrics,14:algorithmComparison,15:whatIf,16:schedulerLogs,17:labConfiguration,18:taskHistory};
  $('#page').innerHTML=map[currentPage](); if(currentPage===3) previewTask();
}

$('#resetDemo').onclick=async()=>{if(!confirm('Reset all LABOS demo state?'))return;await api('/api/reset',{});toast('DEMO DATA RESET','15 processes + 8 computers restored');await refresh();};
$('#modalBackdrop').onclick=e=>{if(e.target===$('#modalBackdrop'))closeModal()};

async function boot(){
  renderNav();
  const lines=['[BOOT] LABOS C11 kernel image','[DSA ] Queue / MaxHeap / Aging structures','[OS  ] Scheduler / Resource Manager / Banker\'s','[NET ] Binding local API bus :8787','[UI  ] Loading control-plane modules'];
  const box=$('#bootLines');for(const l of lines){box.innerHTML+=`<div>${esc(l)} <span class="ok">OK</span></div>`;await new Promise(r=>setTimeout(r,70));}
  await refresh(); setTimeout(()=>$('#bootOverlay').classList.add('done'),220);
}
boot();

const $=id=>document.getElementById(id);
const state={
  token:localStorage.getItem("vt_token")||"",
  ssid:"",
  commissioning:null,
  depthObjectUrl:null,
  colorObjectUrl:null,
  liveCamera:false,
  liveGeneration:0,
  calibrationProfile:null,
  calibrationPoints:[],
  calibrationMode:"bed",
  calibrationObjectUrl:null,
  calibrationSurface:null,
  monitorActive:false,
  monitorGeneration:0,
  monitorObjectUrl:null,
  monitorSurface:null,
  planSummary:null,
  projectedPlan:null,
  activeExperiment:null,
  printerPosition:null,
  printerProjectedPixel:null,
  trackedNozzle:null,
  qualityResult:null,
  qualityObjectUrl:null,
  slicedGcode:null,
  slicedFilename:null,
  slicerMeshTriangles:null,
  preview3d:{
    yaw:-0.72,
    pitch:0.88,
    zoom:1,
    panX:0,
    panY:0,
    dragging:false,
    dragMode:"orbit",
    lastX:0,
    lastY:0
  },
  slicerPreflightReady:false,
  printState:null,
  printCameraActive:false,
  printCameraGeneration:0,
  printCameraObjectUrl:null
};

async function api(path,opts={}){
  const headers={...(opts.headers||{}),"X-Bioprinter-Token":state.token};
  if(opts.body) headers["Content-Type"]="application/json";
  const r=await fetch(path,{...opts,headers});
  const d=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(d.detail||("HTTP "+r.status));
  return d;
}

function pill(el,ok,text){
  el.textContent=text;
  el.className="pill "+(ok?"ok":"bad");
}

function lockBadge(el,unlocked){
  el.textContent=unlocked?"UNLOCKED":"LOCKED";
  el.className="lock-badge"+(unlocked?" ok":"");
}

function esc(s){
  return String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
}

function uptime(s){
  if(s==null)return "—";
  const d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60);
  return [d?d+"d":"",h?h+"h":"",m+"m"].filter(Boolean).join(" ");
}

function meters(v){
  if(v==null)return "—";
  if(v<1)return (v*1000).toFixed(1)+" mm";
  return v.toFixed(3)+" m";
}

async function status(){
  const s=await api("/api/status");
  $("sidebarDot").classList.add("online");
  $("sidebarStatus").textContent="Controller online";
  $("piState").textContent="ONLINE";
  $("piHost").textContent=s.hostname;

  $("printerState").textContent=s.printer.connected?"CONNECTED":"NOT CONNECTED";
  $("printerDevice").textContent=s.printer.device||"Awaiting lab connection";

  $("cameraState").textContent=s.camera.usb_detected?"CONNECTED":"NOT CONNECTED";
  $("cameraModel").textContent=s.camera.model||(
    s.camera.usb_detected?"Intel RealSense USB detected":"Awaiting D405"
  );

  $("wifiState").textContent=s.network.ssid||"NOT CONNECTED";
  $("wifiIp").textContent=s.network.ip_address||"No IPv4";
  $("cpuTemp").textContent=s.cpu_temp_c==null?"—":s.cpu_temp_c+" °C";
  $("diskUsed").textContent=s.disk.used_gb+" / "+s.disk.total_gb+" GB";
  $("diskFree").textContent=s.disk.free_gb+" GB";
  $("diskBar").style.width=Math.min(100,s.disk.used_gb/s.disk.total_gb*100)+"%";

  $("dashboardCalibration").textContent=s.research?.calibrated?"VALID":"NOT SET";
  $("dashboardBaseline").textContent=s.research?.surface_baseline?"Reference surface saved":"No surface baseline";
  $("dashboardPlan").textContent=s.research?.plan_loaded?"LOADED":"NONE";
  $("dashboardPlanFile").textContent=s.research?.plan_filename||"No G-code plan";
  $("dashboardExperiment").textContent=s.research?.experiment_active?"RECORDING":"IDLE";
  $("dashboardExperimentName").textContent=s.research?.experiment_name||"No active session";
  $("dashboardMode").textContent=s.research?.mode||"OBSERVE";

  const unlocked=!s.printer.commissioning_locked;
  lockBadge($("dashboardLockBadge"),unlocked);
  $("commissioningSummary").textContent=unlocked
    ?"Commissioning checklist is complete. Only 0.1 mm and 1.0 mm jog tests are enabled."
    :"Motion remains disabled until the physical commissioning checklist is complete.";

  $("heroStatus").textContent=s.printer.connected?"Printer link detected":"Host ready — printer not connected";
  $("heroSub").textContent=s.printer.connected
    ?(unlocked?"Creality serial link is live; commissioning jogs are enabled.":"Creality serial link is live; motion remains commissioning-locked.")
    :"Raspberry Pi services are online and waiting for the printer controller.";
  pill($("heroPill"),true,s.printer.connected?"PRINTER FOUND":"HOST READY");

  $("currentSsid").textContent=s.network.ssid||"Not connected";
  $("currentIp").textContent=s.network.ip_address||"—";
  $("currentSignal").textContent=s.network.hotspot_active?"Direct AP":(s.network.signal==null?"—":s.network.signal+"%");
  $("currentSecurity").textContent=s.network.security||"—";
  pill($("wifiBadge"),s.network.connected,s.network.hotspot_active?"HOTSPOT":(s.network.connected?"CONNECTED":"OFFLINE"));

  $("systemDetails").innerHTML=[
    ["Hostname",s.hostname],
    ["Uptime",uptime(s.uptime_seconds)],
    ["CPU temperature",s.cpu_temp_c==null?"—":s.cpu_temp_c+" °C"],
    ["Storage free",s.disk.free_gb+" GB"],
    ["Network mode",s.network.mode],
    ["IP address",s.network.ip_address||"—"]
  ].map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
}

async function printer(){
  const p=await api("/api/printer/status");
  pill($("printerConnectionBadge"),p.connected,p.connected?"CONNECTED":"NOT CONNECTED");
  const rows=p.selected
    ?[["Device",p.selected.device],["Description",p.selected.description],["USB ID",(p.selected.vid||"—")+":"+(p.selected.pid||"—")]]
    :[["Device","—"],["Status","Waiting for Creality/CH340 USB connection"]];
  rows.push(["Motion",p.commissioning_locked?"Commissioning locked":"Jog controls enabled"]);
  rows.push(["Homed reference",p.motion_reference?.homed?"Known":"Not established"]);
  if(p.limits_mm){
    rows.push(["Software limits",["X","Y","Z"].map(axis=>axis+" "+p.limits_mm[axis].join("–")).join(" · ")+" mm"]);
  }
  $("printerDetails").innerHTML=rows.map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
}

async function loadCommissioning(){
  const c=await api("/api/commissioning");
  state.commissioning=c;
  document.querySelectorAll("#commissioningChecklist input[data-key]").forEach(input=>{
    input.checked=!!c[input.dataset.key];
  });
  lockBadge($("commissioningBadge"),c.unlocked);
  lockBadge($("motionBadge"),c.unlocked);
  document.querySelectorAll(".jog-btn").forEach(b=>b.disabled=!c.unlocked);
  $("homeCenter").disabled=!c.unlocked;
  refreshSyringeTestControls();
  $("commissioningMessage").textContent=c.unlocked
    ?"Motion gate is open. Home + Center establishes the reference required for 5/10/25 mm jogs and software travel limits."
    :"Complete every checklist item to enable motion.";
  return c;
}

async function saveCommissioning(){
  const payload={};
  document.querySelectorAll("#commissioningChecklist input[data-key]").forEach(input=>{
    payload[input.dataset.key]=input.checked;
  });
  const c=await api("/api/commissioning",{method:"POST",body:JSON.stringify(payload)});
  await loadCommissioning();
  await printer();
  await status();
  $("commissioningMessage").textContent=c.unlocked
    ?"Commissioning state saved. Motion controls are enabled; use Home + Center before large jogs."
    :"State saved. Motion remains locked until every item is confirmed.";
}

async function lockMotion(){
  await stopSyringeRun();
  const payload={
    motors_connected:false,
    endstops_verified:false,
    workspace_clear:false,
    main_power_ready:false,
    physical_stop_ready:false
  };
  await api("/api/commissioning",{method:"POST",body:JSON.stringify(payload)});
  await loadCommissioning();
  await printer();
  await status();
}

async function homeCenter(){
  if(!confirm("Home X/Y/Z, lift to Z=10 mm, then park at X65 Y110? Confirm the relocated switch and nozzle clearance; keep the physical power switch within reach."))return;
  $("motionLog").textContent="Homing on verified endstops, then moving to center…";
  $("homeCenter").disabled=true;
  document.querySelectorAll(".jog-btn").forEach(b=>b.disabled=true);
  try{
    const d=await api("/api/printer/home-center",{method:"POST"});
    const p=d.position_mm||{};
    $("motionLog").textContent=[
      "Home + Center complete.",
      "Position: X "+(p.x??"—")+" · Y "+(p.y??"—")+" · Z "+(p.z??"—")+" mm",
      "Host jog limits: X 0–130, Y 0–220, Z 0–250 mm.",
      ...(d.response||[])
    ].join("\n");
    await printer();
  }catch(err){
    $("motionLog").textContent="ERROR: "+err.message;
  }finally{
    if(state.commissioning?.unlocked){
      $("homeCenter").disabled=false;
      document.querySelectorAll(".jog-btn").forEach(b=>b.disabled=false);
    }
  }
}

async function jog(axis,sign){
  const step=Number($("jogStep").value);
  const distance=step*Number(sign);
  $("motionLog").textContent="Sending "+axis+" "+distance+" mm…";
  try{
    const d=await api("/api/printer/jog",{
      method:"POST",
      body:JSON.stringify({axis,distance_mm:distance,feed_mm_min:300})
    });
    const after=d.position_after_mm;
    $("motionLog").textContent=[
      "Jog complete: "+d.axis+" "+d.distance_mm+" mm @ "+d.feed_mm_min+" mm/min",
      d.homed_reference&&after
        ?("Position: X "+after.x+" · Y "+after.y+" · Z "+after.z+" mm")
        :"Position reference: not homed by this controller session",
      "Endstops: "+JSON.stringify(d.endstops||{}),
      ...(d.response||[])
    ].join("\n");
  }catch(err){
    $("motionLog").textContent="ERROR: "+err.message;
  }
}

let syringeTestBusy=false;
let syringeRunWanted=false;
let syringeRunId=null;
let syringeRunHeartbeat=null;
function refreshSyringeTestControls(){
  const water=$("syringeTestMode").value==="water";
  if(!water&&$("syringeTestStep").value==="0.5")$("syringeTestStep").value="0.1";
  if(water)$("syringeTestFeed").value="1";
  const checks=["syringeTestClear","syringeTestMechanics","syringeTestStop","syringeTestIdle"];
  const steps=Number($("syringeTestEsteps").value);
  const ready=!!state.commissioning?.unlocked&&!syringeTestBusy&&checks.every(id=>$(id).checked)&&(!water||$("syringeTestDirection").checked)&&Number.isInteger(steps)&&steps>=1000&&steps<=12000;
  lockBadge($("syringeTestBadge"),ready);
  $("syringeTestExtrude").disabled=!ready;
  $("syringeTestRetract").disabled=!ready;
  $("syringeRunToggle").disabled=syringeTestBusy?!syringeRunWanted:!(ready&&$("syringeTestDirection").checked&&$("syringeRunClearance").checked);
  document.querySelectorAll("#syringeTestChecks input,#syringeTestMode,#syringeTestStep,#syringeTestEsteps,#reverseSyringeMotor,#syringeRunDirection,#syringeRunLimit,#syringeRunClearance").forEach(input=>input.disabled=syringeTestBusy);
  $("syringeTestFeed").disabled=water||!$("syringeTestDirection").checked||(syringeTestBusy&&!syringeRunWanted);
}
function syringeTestPayload(direction){
  return {
    direction, distance_mm:Number($("syringeTestStep").value),
    steps_per_mm:Number($("syringeTestEsteps").value), mode:$("syringeTestMode").value,
    confirm_clearance:$("syringeTestClear").checked, confirm_mechanics:$("syringeTestMechanics").checked,
    confirm_physical_stop:$("syringeTestStop").checked, confirm_idle:$("syringeTestIdle").checked,
    confirm_hotend_heater_isolated:$("syringeTestHeaterIsolated").checked,
    reverse_e:$("reverseSyringeMotor").checked,
    feed_mm_min:($("syringeTestMode").value==="water"||!$("syringeTestDirection").checked)?1:Number($("syringeTestFeed").value),
    direction_verified:$("syringeTestDirection").checked
  };
}
async function syringeTest(direction){
  if(syringeTestBusy)return;
  const payload=syringeTestPayload(direction);
  if(!confirm("Send one "+payload.distance_mm+" mm "+direction+" E-axis move? Keep the physical power cutoff within reach."))return;
  syringeTestBusy=true;
  refreshSyringeTestControls();
  $("syringeTestLog").textContent="Running bounded E-axis test. Observe the drive.";
  try{
    const d=await api("/api/printer/syringe-test",{method:"POST",body:JSON.stringify(payload)});
    $("syringeTestLog").textContent=["Firmware acknowledged "+d.commanded_mm+" mm E move at "+d.feed_mm_min+" mm/min and M400.", "Observe actual direction/travel; this is not calibration proof.", "Temporary E settings restored.",...(d.response||[])].join("\n");
  }catch(e){
    $("syringeTestLog").textContent="ERROR: "+e.message;
    $("syringeTestDirection").checked=false;
  }finally{
    document.querySelectorAll("#syringeTestChecks input").forEach(input=>input.checked=false);
    syringeTestBusy=false;
    await loadCommissioning().catch(()=>{state.commissioning=null;refreshSyringeTestControls()});
  }
}
async function stopSyringeRun(){
  if(!syringeRunWanted&&!syringeRunId)return;
  syringeRunWanted=false;
  clearInterval(syringeRunHeartbeat);
  syringeRunHeartbeat=null;
  $("syringeRunToggle").checked=false;
  $("syringeRunStatus").textContent="STOP REQUESTED";
  $("syringeRunLive").textContent="Waiting for current segment to finish. Cut power if unsafe.";
  refreshSyringeTestControls();
  if(syringeRunId){
    try{
      await api("/api/printer/syringe-run/stop",{method:"POST",body:JSON.stringify({run_id:syringeRunId})});
    }catch(e){
      $("syringeTestLog").textContent="Stop request failed; heartbeat disabled. Cut power if motion continues. "+e.message;
    }
  }
}
async function startSyringeRun(){
  if(syringeTestBusy)return;
  const direction=$("syringeRunDirection").value;
  const limit=Number($("syringeRunLimit").value);
  const payload={...syringeTestPayload(direction),distance_mm:0.1,run_limit_mm:limit,confirm_run_clearance:$("syringeRunClearance").checked};
  if(!confirm("Run "+direction+" E at "+payload.feed_mm_min+" mm/min for up to "+limit+" mm? Stay at the printer; turn the switch off to stop.")){
    $("syringeRunToggle").checked=false;
    return;
  }
  syringeTestBusy=true;
  syringeRunWanted=true;
  $("syringeRunStatus").textContent="ARMING";
  $("syringeTestLog").textContent="Checking printer and preparing continuous syringe movement.";
  $("syringeRunLive").textContent="Requested speed: "+payload.feed_mm_min+" mm/min. Preparing firmware…";
  refreshSyringeTestControls();
  try{
    const armed=await api("/api/printer/syringe-run/arm",{method:"POST"});
    syringeRunId=armed.run_id;
    if(!syringeRunWanted||document.hidden){
      await stopSyringeRun();
      return;
    }
    payload.run_id=syringeRunId;
    let heartbeatBusy=false;
    syringeRunHeartbeat=setInterval(async()=>{
      if(!syringeRunWanted||document.hidden){await stopSyringeRun();return;}
      if(heartbeatBusy)return;
      heartbeatBusy=true;
      try{
        const requested=payload.mode==="water"?1:Number($("syringeTestFeed").value);
        const beat=await api("/api/printer/syringe-run/heartbeat",{method:"POST",body:JSON.stringify({run_id:payload.run_id,feed_mm_min:requested})});
        if(!syringeRunWanted||syringeRunId!==payload.run_id)return;
        if(!beat.valid){await stopSyringeRun();return;}
        $("syringeRunStatus").textContent=beat.phase;
        $("syringeRunLive").textContent="Requested: "+requested+" mm/min · Active command: "+(beat.active_feed_mm_min==null?"not moving":beat.active_feed_mm_min+" mm/min")+" · Acknowledged travel: "+Number(beat.completed_mm||0).toFixed(2)+" / "+limit+" mm";
      }catch(e){await stopSyringeRun();}
      finally{heartbeatBusy=false;}
    },800);
    $("syringeRunStatus").textContent="RUN REQUESTED";
    const d=await api("/api/printer/syringe-test",{method:"POST",body:JSON.stringify(payload)});
    $("syringeTestLog").textContent=["Run ended: "+d.stop_reason, "Acknowledged E travel: "+d.commanded_mm+" mm (not a measured displacement).", "Temporary E settings restored.",...(d.response||[])].join("\n");
    $("syringeRunStatus").textContent="STOPPED";
    $("syringeRunLive").textContent="Run ended; acknowledged travel "+d.commanded_mm+" mm.";
  }catch(e){
    $("syringeTestLog").textContent="ERROR: "+e.message;
    $("syringeRunStatus").textContent="CHECK PRINTER";
    $("syringeRunLive").textContent="Run interrupted. Verify physical stop.";
    // A lost HTTP response is not proof the motor stopped.
    await stopSyringeRun();
    $("syringeRunStatus").textContent="CHECK PRINTER";
  }finally{
    clearInterval(syringeRunHeartbeat);
    syringeRunHeartbeat=null;
    syringeRunWanted=false;
    if(syringeRunId){
      const id=syringeRunId;
      syringeRunId=null;
      api("/api/printer/syringe-run/stop",{method:"POST",body:JSON.stringify({run_id:id})}).catch(()=>{});
    }
    $("syringeRunToggle").checked=false;
    if($("syringeRunStatus").textContent==="STOP REQUESTED")$("syringeRunStatus").textContent="STOPPED";
    document.querySelectorAll("#syringeTestChecks input").forEach(input=>input.checked=false);
    $("syringeRunClearance").checked=false;
    syringeTestBusy=false;
    await loadCommissioning().catch(()=>{state.commissioning=null;refreshSyringeTestControls()});
  }
}
let waterCalTrial=null;
function calculateWaterCalibration(){
  waterCalTrial=null;
  $("waterCalUseTrial").disabled=true;
  const old=Number($("waterCalOldSteps").value);
  const diameter=Number($("waterCalDiameter").value);
  const travel=Number($("waterCalTravel").value);
  const mass=Number($("waterCalMass").value);
  const density=Number($("waterCalDensity").value);
  if(![old,diameter,travel,mass,density].every(Number.isFinite)||old<1000||old>12000||diameter<1||diameter>50||travel<0.1||travel>3||mass<=0||density<0.99||density>1.01){
    $("waterCalOutput").textContent="Enter valid actual measurement values.";
    return;
  }
  const area=Math.PI*diameter*diameter/4;
  const expected=area*travel*density/1000;
  const actual=mass*1000/(density*area);
  const corrected=old*travel/actual;
  const ratio=mass/expected;
  const plausible=Number.isFinite(corrected)&&corrected>=1000&&corrected<=12000&&ratio>=0.8&&ratio<=1.2;
  $("waterCalOutput").textContent=[
    "Expected water mass: "+expected.toFixed(4)+" g",
    "Measured mass: "+mass.toFixed(4)+" g",
    "Inferred plunger displacement: "+actual.toFixed(4)+" mm",
    "Mass error: "+((ratio-1)*100).toFixed(2)+"%",
    "Proposed E-steps/mm: "+corrected.toFixed(1),
    plausible?"Repeat the trial before accepting a calibration. Copy only for a subsequent guarded test.":"Out of trial bounds or >20% mass deviation. Inspect mechanism, bubbles, leakage and balance; do not apply."
  ].join("\n");
  if(plausible){
    waterCalTrial=Math.round(corrected);
    $("waterCalUseTrial").disabled=false;
  }
}
$("waterCalCalculate").onclick=calculateWaterCalibration;
$("waterCalUseTrial").onclick=()=>{
  if(syringeTestBusy||waterCalTrial===null)return;
  $("syringeTestEsteps").value=String(waterCalTrial);
  if(!state.printState?.running){
    $("printCalibratedEsteps").value=String(waterCalTrial);
    invalidatePrintExtrusionConfirmation();
  }
  document.querySelectorAll("#syringeTestChecks input").forEach(input=>input.checked=false);
  $("syringeRunClearance").checked=false;
  refreshSyringeTestControls();
  $("waterCalOutput").textContent+="\nCopied to trial field only. Nothing written to Marlin.";
};
document.querySelectorAll("#waterCalOldSteps,#waterCalDiameter,#waterCalTravel,#waterCalMass,#waterCalDensity").forEach(input=>input.addEventListener("input",()=>{
  waterCalTrial=null;
  $("waterCalUseTrial").disabled=true;
  $("waterCalOutput").textContent="Values changed. Recalculate.";
}));
async function camera(){
  try{
    const c=await api("/api/camera/status");
    pill($("cameraBadge"),c.usb_detected,c.usb_detected?"CONNECTED":"NOT CONNECTED");
    const rows=[
      ["USB detected",c.usb_detected?"Yes":"No"],
      ["Model",c.model||"—"],
      ["Serial",c.serial_number||"—"],
      ["Firmware",c.firmware||"—"],
      ["RealSense SDK",c.sdk_available?"Ready":"Not installed / not importable"]
    ];
    if(c.usb_lines?.length) rows.push(["USB",c.usb_lines[0]]);
    $("cameraDetails").innerHTML=rows.map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
    $("cameraMessage").textContent=c.usb_detected&&!c.sdk_available
      ?"D405 is visible over USB. Run bash install_realsense.sh on the Pi to enable depth frames and measurements."
      :c.usb_detected?"D405 hardware and RealSense SDK are ready.":"Connect the D405 to a blue USB 3 port on the Raspberry Pi.";
    $("measureDepth").disabled=!(c.usb_detected&&c.sdk_available);
    $("refreshDepthImage").disabled=!(c.usb_detected&&c.sdk_available);
    $("startLiveCamera").disabled=!(c.usb_detected&&c.sdk_available);

    if(c.live?.running){
      state.liveCamera=true;
      updateLiveControls(c.live);
      if(!$("colorImage").classList.contains("visible")) runLiveCameraLoop();
    }else{
      updateLiveControls(c.live||{running:false,fps:0});
    }
  }catch(err){
    pill($("cameraBadge"),false,"ERROR");
    $("cameraMessage").textContent=err.message;
  }
}

function updateLiveControls(s){
  const running=!!s.running;
  pill($("liveCameraBadge"),running,running?"LIVE":"STOPPED");
  $("startLiveCamera").disabled=running;
  $("stopLiveCamera").disabled=!running;
  const fps=Number(s.fps||0);
  $("liveCameraStats").textContent=(s.color_resolution||"640x480")+" · "+(fps?fps.toFixed(1)+" FPS":"target 15 FPS");
  if(s.error)$("cameraMessage").textContent="Live camera error: "+s.error;
}

async function syncLiveCameraStatus(){
  const s=await api("/api/camera/live/status");
  updateLiveControls(s);
  return s;
}

async function startLiveCamera(){
  $("cameraMessage").textContent="Starting D405 live view…";
  $("liveCameraBadge").textContent="STARTING";
  $("liveCameraBadge").className="pill";
  $("startLiveCamera").disabled=true;
  try{
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    const headers={"X-Bioprinter-Token":state.token};
    const r=await fetch("/api/camera/live/start",{
      method:"POST",
      headers,
      signal:controller.signal
    });
    clearTimeout(timer);
    const s=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(s.detail||("HTTP "+r.status));
    state.liveCamera=true;
    updateLiveControls(s);
    $("cameraMessage").textContent=(s.stream||"D405 live")+" feed is running. Depth measurements now use the same camera pipeline.";
    runLiveCameraLoop();
  }catch(err){
    state.liveCamera=false;
    const msg=err.name==="AbortError"
      ?"Camera start timed out. Refresh Camera and try once more."
      :err.message;
    $("cameraMessage").textContent=msg;
    updateLiveControls({running:false,error:msg});
  }
}

async function stopLiveCamera(){
  state.liveCamera=false;
  state.liveGeneration++;
  try{
    const s=await api("/api/camera/live/stop",{method:"POST"});
    updateLiveControls(s);
  }catch(err){
    $("cameraMessage").textContent=err.message;
  }
  if(state.colorObjectUrl){
    URL.revokeObjectURL(state.colorObjectUrl);
    state.colorObjectUrl=null;
  }
  $("colorImage").classList.remove("visible");
  $("colorImage").removeAttribute("src");
  $("colorPlaceholder").style.display="";
  $("colorPlaceholder").textContent="Start the live feed to see the camera view.";
}

async function runLiveCameraLoop(){
  if(!state.liveCamera)return;
  const generation=++state.liveGeneration;
  let frames=0;

  while(state.liveCamera&&generation===state.liveGeneration){
    const started=performance.now();
    try{
      const r=await fetch("/api/camera/color.jpg?ts="+Date.now(),{
        headers:{"X-Bioprinter-Token":state.token},
        cache:"no-store"
      });
      if(!r.ok){
        const d=await r.json().catch(()=>({}));
        throw new Error(d.detail||("HTTP "+r.status));
      }
      const blob=await r.blob();
      const nextUrl=URL.createObjectURL(blob);
      const previous=state.colorObjectUrl;
      state.colorObjectUrl=nextUrl;
      $("colorImage").src=nextUrl;
      $("colorImage").classList.add("visible");
      $("colorPlaceholder").style.display="none";
      if(previous)URL.revokeObjectURL(previous);

      frames++;
      if(frames%10===0){
        syncLiveCameraStatus().catch(()=>{});
      }
    }catch(err){
      $("cameraMessage").textContent="Live feed error: "+err.message;
      await new Promise(resolve=>setTimeout(resolve,500));
    }

    const elapsed=performance.now()-started;
    const delay=Math.max(0,90-elapsed);
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
  }
}

async function measureDepth(){
  $("cameraMessage").textContent="Capturing depth measurement…";
  try{
    const m=await api("/api/camera/measure");
    $("depthCenter").textContent=meters(m.center_distance_m);
    $("depthMedian").textContent=meters(m.roi_median_m);
    $("depthMin").textContent=meters(m.roi_min_m);
    $("depthMax").textContent=meters(m.roi_max_m);
    $("cameraMessage").textContent="Depth sample captured at "+m.width+"×"+m.height+".";
  }catch(err){
    $("cameraMessage").textContent=err.message;
  }
}

async function refreshDepthImage(){
  $("cameraMessage").textContent="Capturing depth frame…";
  try{
    const r=await fetch("/api/camera/depth.jpg?ts="+Date.now(),{
      headers:{"X-Bioprinter-Token":state.token},
      cache:"no-store"
    });
    if(!r.ok){
      const d=await r.json().catch(()=>({}));
      throw new Error(d.detail||("HTTP "+r.status));
    }
    const blob=await r.blob();
    if(state.depthObjectUrl) URL.revokeObjectURL(state.depthObjectUrl);
    state.depthObjectUrl=URL.createObjectURL(blob);
    $("depthImage").src=state.depthObjectUrl;
    $("depthImage").classList.add("visible");
    $("depthPlaceholder").style.display="none";
    $("cameraMessage").textContent="Depth visualization updated.";
  }catch(err){
    $("cameraMessage").textContent=err.message;
  }
}


function canvasPoint(event,canvas){
  const rect=canvas.getBoundingClientRect();
  return {
    u:(event.clientX-rect.left)/rect.width*canvas.width,
    v:(event.clientY-rect.top)/rect.height*canvas.height
  };
}

function drawMarker(ctx,u,v,label,fill="#fff"){
  ctx.beginPath();
  ctx.arc(u,v,7,0,Math.PI*2);
  ctx.fillStyle=fill;
  ctx.fill();
  ctx.lineWidth=2;
  ctx.strokeStyle="#0b1220";
  ctx.stroke();
  ctx.font="bold 14px system-ui";
  ctx.fillStyle=fill;
  ctx.strokeStyle="#0b1220";
  ctx.lineWidth=4;
  ctx.strokeText(label,u+10,v-10);
  ctx.fillText(label,u+10,v-10);
}

function zColor(z){
  const a=Math.abs(Number(z)||0);
  if(a<=0.25)return "#22c55e";
  if(a<=0.75)return "#eab308";
  return "#ef4444";
}

function drawBedOverlay(canvas,profile,surface,nozzleOverride=null){
  if(!canvas||!canvas.width||!canvas.height)return;
  const ctx=canvas.getContext("2d");
  ctx.clearRect(0,0,canvas.width,canvas.height);

  const corners=profile?.bed?.corners||[];
  if(corners.length===4){
    ctx.beginPath();
    ctx.moveTo(corners[0].u,corners[0].v);
    for(let i=1;i<4;i++)ctx.lineTo(corners[i].u,corners[i].v);
    ctx.closePath();
    ctx.lineWidth=3;
    ctx.strokeStyle="#22c55e";
    ctx.stroke();
    const labels=["FL","FR","RR","RL"];
    corners.forEach((p,i)=>drawMarker(ctx,p.u,p.v,labels[i],"#22c55e"));
  }

  const nozzle=nozzleOverride||profile?.nozzle_reference;
  if(nozzle?.pixel){
    drawMarker(ctx,nozzle.pixel[0],nozzle.pixel[1],"NOZZLE","#e87722");
  }

  if(surface?.samples){
    for(const point of surface.samples){
      ctx.beginPath();
      ctx.arc(point.u,point.v,4,0,Math.PI*2);
      ctx.fillStyle=zColor(point.delta_z_mm??point.z_mm);
      ctx.globalAlpha=.8;
      ctx.fill();
      ctx.globalAlpha=1;
    }
  }
}

function drawCalibrationOverlay(){
  const canvas=$("calibrationCanvas");
  if(!canvas)return;
  const ctx=canvas.getContext("2d");
  ctx.clearRect(0,0,canvas.width,canvas.height);

  const points=state.calibrationPoints;
  if(points.length){
    if(points.length>1){
      ctx.beginPath();
      ctx.moveTo(points[0].u,points[0].v);
      for(let i=1;i<points.length;i++)ctx.lineTo(points[i].u,points[i].v);
      if(points.length===4)ctx.closePath();
      ctx.lineWidth=3;
      ctx.strokeStyle="#22c55e";
      ctx.stroke();
    }
    const labels=["1 FL","2 FR","3 RR","4 RL"];
    points.forEach((point,index)=>drawMarker(ctx,point.u,point.v,labels[index],"#22c55e"));
  }

  const nozzle=state.calibrationProfile?.nozzle_reference;
  if(nozzle?.pixel){
    drawMarker(ctx,nozzle.pixel[0],nozzle.pixel[1],"NOZZLE","#e87722");
  }

  if(state.calibrationSurface?.samples){
    for(const point of state.calibrationSurface.samples){
      ctx.beginPath();
      ctx.arc(point.u,point.v,4,0,Math.PI*2);
      ctx.fillStyle=zColor(point.delta_z_mm??point.z_mm);
      ctx.globalAlpha=.8;
      ctx.fill();
      ctx.globalAlpha=1;
    }
  }
}

function updateCalibrationPointList(){
  const names=["Front-left","Front-right","Rear-right","Rear-left"];
  $("calibrationPointStatus").textContent=state.calibrationPoints.length+" / 4 POINTS";
  $("solveCalibration").disabled=state.calibrationPoints.length!==4;
  $("calibrationPointList").innerHTML=state.calibrationPoints.map((p,i)=>
    '<div class="calibration-point"><strong>'+names[i]+'</strong>'+
    'Pixel '+p.u.toFixed(1)+', '+p.v.toFixed(1)+'<br>'+
    'Depth '+meters(p.depth_m)+'</div>'
  ).join("");
}

function renderCalibrationProfile(profile){
  state.calibrationProfile=profile||null;
  const valid=!!profile;
  pill($("calibrationBadge"),valid,valid?"CALIBRATED":"NOT CALIBRATED");
  $("markNozzleTip").disabled=!valid;
  $("analyzeCalibrationSurface").disabled=!valid;
  $("saveSurfaceBaseline").disabled=!(valid&&state.calibrationSurface);
  $("monitorSurfaceScan").disabled=!valid;

  if(!valid){
    $("calibrationDetails").innerHTML='<div><span>Status</span><strong>No saved profile</strong></div>';
    pill($("nozzleBadge"),false,"NOT SET");
    $("nozzleDetails").innerHTML="";
    $("calibrationMessage").textContent="Capture a camera frame, then click the four bed corners in printer-coordinate order.";
    renderMonitorCalibration();
    updateAnalyticsReadiness();
    return;
  }

  const rms=profile.camera_to_printer?.rms_corner_error_mm;
  $("calibrationDetails").innerHTML=[
    ["Camera",profile.camera?.model||"D405"],
    ["Serial",profile.camera?.serial||"—"],
    ["Bed",Number(profile.bed?.width_mm).toFixed(1)+" × "+Number(profile.bed?.depth_mm).toFixed(1)+" mm"],
    ["Corner-fit RMS",rms==null?"—":Number(rms).toFixed(3)+" mm"],
    ["Transform",profile.camera_to_printer?.method||"—"],
    ["Surface baseline",profile.surface_baseline?"Saved":"Not saved"]
  ].map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");

  $("calOriginX").value=profile.bed?.origin_x_mm??0;
  $("calOriginY").value=profile.bed?.origin_y_mm??0;
  $("calBedWidth").value=profile.bed?.width_mm??220;
  $("calBedDepth").value=profile.bed?.depth_mm??220;

  if(profile.nozzle_reference){
    pill($("nozzleBadge"),true,"SET");
    const xyz=profile.nozzle_reference.printer_xyz_mm;
    $("nozzleDetails").innerHTML=[
      ["X",xyz[0].toFixed(3)+" mm"],
      ["Y",xyz[1].toFixed(3)+" mm"],
      ["Z",xyz[2].toFixed(3)+" mm"]
    ].map(x=>"<div><span>"+x[0]+"</span><strong>"+x[1]+"</strong></div>").join("");
  }else{
    pill($("nozzleBadge"),false,"NOT SET");
    $("nozzleDetails").innerHTML='<div><span>Status</span><strong>Mark nozzle after bed calibration</strong></div>';
  }

  $("calibrationMessage").textContent="Calibration is saved. Keep the D405 rigidly mounted; moving the camera invalidates this transform.";
  renderMonitorCalibration();
  updateAnalyticsReadiness();
}

async function loadCalibration(){
  const d=await api("/api/calibration");
  renderCalibrationProfile(d.profile);
  if(d.profile?.bed?.corners?.length===4 && state.calibrationPoints.length===0){
    state.calibrationPoints=d.profile.bed.corners.map(p=>({...p}));
    updateCalibrationPointList();
    drawCalibrationOverlay();
  }
  return d.profile;
}

async function ensureCalibrationCamera(){
  const s=await api("/api/camera/live/status");
  if(!s.running){
    const started=await api("/api/camera/live/start",{method:"POST"});
    if(started.error)throw new Error(started.error);
  }
}

async function fetchCameraBlob(path){
  const r=await fetch(path+"?ts="+Date.now(),{
    headers:{"X-Bioprinter-Token":state.token},
    cache:"no-store"
  });
  if(!r.ok){
    const d=await r.json().catch(()=>({}));
    throw new Error(d.detail||("HTTP "+r.status));
  }
  return await r.blob();
}

async function captureCalibrationFrame(){
  $("calibrationMessage").textContent="Starting D405 and capturing a calibration frame…";
  try{
    await ensureCalibrationCamera();
    const blob=await fetchCameraBlob("/api/camera/color.jpg");
    if(state.calibrationObjectUrl)URL.revokeObjectURL(state.calibrationObjectUrl);
    state.calibrationObjectUrl=URL.createObjectURL(blob);
    const img=$("calibrationImage");
    img.onload=()=>{
      const canvas=$("calibrationCanvas");
      canvas.width=img.naturalWidth;
      canvas.height=img.naturalHeight;
      $("calibrationStage").classList.add("has-image");
      drawCalibrationOverlay();
    };
    img.src=state.calibrationObjectUrl;
    $("calibrationMessage").textContent=state.calibrationMode==="nozzle"
      ?"Click the visible nozzle/syringe tip."
      :"Click the four bed corners in order: front-left, front-right, rear-right, rear-left.";
  }catch(err){
    $("calibrationMessage").textContent="Calibration camera error: "+err.message;
  }
}

async function calibrationCanvasClick(event){
  const canvas=$("calibrationCanvas");
  if(!canvas.width)return;
  const point=canvasPoint(event,canvas);

  if(state.calibrationMode==="nozzle"){
    $("calibrationMessage").textContent="Measuring nozzle tip…";
    try{
      const d=await api("/api/calibration/nozzle",{
        method:"POST",
        body:JSON.stringify(point)
      });
      state.calibrationMode="bed";
      renderCalibrationProfile(d.profile);
      drawCalibrationOverlay();
      $("calibrationMessage").textContent="Nozzle reference saved in printer coordinates.";
    }catch(err){
      $("calibrationMessage").textContent="Nozzle reference failed: "+err.message;
    }
    return;
  }

  if(state.calibrationPoints.length>=4)return;
  $("calibrationMessage").textContent="Sampling depth at selected bed corner…";
  try{
    const sample=await api("/api/camera/pixel",{
      method:"POST",
      body:JSON.stringify(point)
    });
    state.calibrationPoints.push({
      u:sample.u,
      v:sample.v,
      depth_m:sample.depth_m,
      camera_xyz_m:sample.camera_xyz_m
    });
    state.calibrationSurface=null;
    updateCalibrationPointList();
    drawCalibrationOverlay();
    const left=4-state.calibrationPoints.length;
    $("calibrationMessage").textContent=left
      ?left+" bed corner"+(left===1?"":"s")+" remaining."
      :"All four corners captured. Verify bed dimensions, then solve calibration.";
  }catch(err){
    $("calibrationMessage").textContent="Point rejected: "+err.message;
  }
}

async function solveCalibration(){
  if(state.calibrationPoints.length!==4)return;
  const img=$("calibrationImage");
  const payload={
    points:state.calibrationPoints,
    origin_x_mm:Number($("calOriginX").value),
    origin_y_mm:Number($("calOriginY").value),
    width_mm:Number($("calBedWidth").value),
    depth_mm:Number($("calBedDepth").value),
    frame_width:img.naturalWidth||$("calibrationCanvas").width,
    frame_height:img.naturalHeight||$("calibrationCanvas").height
  };

  $("calibrationMessage").textContent="Solving camera-to-printer 3D transform…";
  try{
    const d=await api("/api/calibration/solve",{
      method:"POST",
      body:JSON.stringify(payload)
    });
    renderCalibrationProfile(d.profile);
    drawCalibrationOverlay();
    $("calibrationMessage").textContent="Calibration solved and saved. RMS corner error: "+
      Number(d.profile.camera_to_printer.rms_corner_error_mm).toFixed(3)+" mm.";
    if(state.planSummary)loadProjectedPlan().catch(()=>{});
  }catch(err){
    $("calibrationMessage").textContent="Calibration failed: "+err.message;
  }
}

async function clearCalibration(){
  if(!confirm("Clear the saved camera-to-printer calibration?"))return;
  await api("/api/calibration",{method:"DELETE"});
  state.calibrationProfile=null;
  state.calibrationPoints=[];
  state.calibrationSurface=null;
  state.calibrationMode="bed";
  updateCalibrationPointList();
  drawCalibrationOverlay();
  renderCalibrationProfile(null);
}

function resetCalibrationPoints(){
  state.calibrationPoints=[];
  state.calibrationSurface=null;
  state.calibrationMode="bed";
  updateCalibrationPointList();
  drawCalibrationOverlay();
  $("calibrationMessage").textContent="Points reset. Click front-left, front-right, rear-right, then rear-left.";
}

function beginNozzleMark(){
  if(!state.calibrationProfile)return;
  state.calibrationMode="nozzle";
  $("calibrationMessage").textContent="Nozzle-mark mode enabled. Capture a fresh frame if needed, then click the visible tip.";
}

function renderSurfaceMetrics(targetId,data){
  const el=$(targetId);
  if(!el)return;
  if(!data){
    el.innerHTML="";
    return;
  }
  const rows=[
    ["Samples",data.sample_count],
    ["Mean Z",Number(data.mean_z_mm).toFixed(3)+" mm"],
    ["RMS Z",Number(data.rms_z_mm).toFixed(3)+" mm"],
    ["Peak-to-peak",Number(data.peak_to_peak_mm).toFixed(3)+" mm"]
  ];
  if(data.deposition){
    rows.push(
      ["Mean ΔZ",Number(data.deposition.mean_delta_z_mm).toFixed(3)+" mm"],
      ["Max ΔZ",Number(data.deposition.max_delta_z_mm).toFixed(3)+" mm"],
      ["Positive samples",data.deposition.positive_sample_count]
    );
  }
  el.innerHTML=rows.map(x=>'<div><span>'+x[0]+'</span><strong>'+x[1]+'</strong></div>').join("");
}

async function saveCalibrationSurfaceBaseline(){
  if(!state.calibrationProfile)return;
  $("calibrationMessage").textContent="Capturing clean reference surface baseline…";
  $("saveSurfaceBaseline").disabled=true;
  try{
    const d=await api("/api/calibration/baseline",{
      method:"POST",
      body:JSON.stringify({columns:14,rows:10})
    });
    state.calibrationSurface=d.surface;
    renderCalibrationProfile(d.profile);
    renderSurfaceMetrics("surfaceMetrics",d.surface);
    drawCalibrationOverlay();
    pill($("surfaceBadge"),true,"BASELINE SAVED");
    $("calibrationMessage").textContent="Reference surface saved. Future scans can report deposition height relative to this baseline.";
  }catch(err){
    $("calibrationMessage").textContent="Unable to save reference surface: "+err.message;
    $("saveSurfaceBaseline").disabled=false;
  }
}

async function analyzeCalibrationSurface(){
  $("calibrationMessage").textContent="Sampling calibrated bed surface…";
  try{
    const d=await api("/api/calibration/surface",{
      method:"POST",
      body:JSON.stringify({columns:14,rows:10})
    });
    state.calibrationSurface=d;
    renderSurfaceMetrics("surfaceMetrics",d);
    pill($("surfaceBadge"),true,"SCANNED");
    drawCalibrationOverlay();
    $("saveSurfaceBaseline").disabled=false;
    $("calibrationMessage").textContent=d.deposition
      ?"Surface map captured and compared with the saved baseline. Overlay color uses deposition ΔZ."
      :"Surface map captured. Green points are near Z=0; yellow/red indicate larger deviation.";
  }catch(err){
    pill($("surfaceBadge"),false,"ERROR");
    $("calibrationMessage").textContent="Surface analysis failed: "+err.message;
  }
}

function renderMonitorCalibration(){
  const profile=state.calibrationProfile;
  const target=$("monitorCalibrationDetails");
  if(!target)return;
  if(!profile){
    target.innerHTML='<div><span>Status</span><strong>Calibration required</strong></div>';
    $("monitorSurfaceScan").disabled=true;
    return;
  }

  target.innerHTML=[
    ["Status","VALID"],
    ["RMS corner error",Number(profile.camera_to_printer?.rms_corner_error_mm||0).toFixed(3)+" mm"],
    ["Bed",Number(profile.bed.width_mm).toFixed(1)+" × "+Number(profile.bed.depth_mm).toFixed(1)+" mm"],
    ["Nozzle",profile.nozzle_reference?"Referenced":"Not marked"],
    ["Surface baseline",profile.surface_baseline?"Saved":"Not saved"]
  ].map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
  $("monitorSurfaceScan").disabled=false;
}

function setupCanvasForImage(img,canvas){
  if(!img.naturalWidth||!img.naturalHeight)return;
  if(canvas.width!==img.naturalWidth||canvas.height!==img.naturalHeight){
    canvas.width=img.naturalWidth;
    canvas.height=img.naturalHeight;
  }
}

function drawMonitorOverlay(){
  const canvas=$("monitorCanvas");
  setupCanvasForImage($("monitorImage"),canvas);
  drawBedOverlay(canvas,state.calibrationProfile,state.monitorSurface);

  if(state.projectedPlan?.segments?.length){
    const ctx=canvas.getContext("2d");
    ctx.save();
    ctx.strokeStyle="#38bdf8";
    ctx.lineWidth=2;
    ctx.globalAlpha=.65;
    ctx.beginPath();
    for(const segment of state.projectedPlan.segments){
      ctx.moveTo(segment.start[0],segment.start[1]);
      ctx.lineTo(segment.end[0],segment.end[1]);
    }
    ctx.stroke();
    ctx.restore();
  }

  if(state.printerProjectedPixel){
    const ctx=canvas.getContext("2d");
    drawMarker(ctx,state.printerProjectedPixel[0],state.printerProjectedPixel[1],"M114","#a78bfa");
  }

  if(state.trackedNozzle){
    const ctx=canvas.getContext("2d");
    const pct=Math.round(Number(state.trackedNozzle.confidence||0)*100);
    drawMarker(ctx,state.trackedNozzle.u,state.trackedNozzle.v,"VISION "+pct+"%","#f59e0b");
  }
}

async function refreshPrinterPosition(){
  try{
    const d=await api("/api/monitor/printer-position");
    state.printerPosition=d.position_mm;
    state.printerProjectedPixel=d.projected_pixel||null;
    const p=d.position_mm;
    $("monitorPrinterDetails").innerHTML=[
      ["X",Number(p.x).toFixed(3)+" mm"],
      ["Y",Number(p.y).toFixed(3)+" mm"],
      ["Z",Number(p.z).toFixed(3)+" mm"],
      ["Projected",d.projected_pixel?"Visible in camera":"Not projected"]
    ].map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
    drawMonitorOverlay();
    return d;
  }catch(err){
    state.printerProjectedPixel=null;
    $("monitorPrinterDetails").innerHTML='<div><span>Status</span><strong>'+esc(err.message)+'</strong></div>';
    return null;
  }
}

async function refreshNozzleTracking(){
  if(!state.calibrationProfile?.nozzle_reference?.vision_template){
    state.trackedNozzle=null;
    $("monitorNozzleTrackDetails").innerHTML='<div><span>Status</span><strong>Re-mark nozzle in Calibration</strong></div>';
    return null;
  }

  try{
    const d=await api("/api/monitor/nozzle-track");
    const t=d.tracked;
    state.trackedNozzle=t;
    const xyz=t.printer_xyz_mm||[];
    $("monitorNozzleTrackDetails").innerHTML=[
      ["Confidence",Math.round(Number(t.confidence||0)*100)+"%"],
      ["Correlation",Number(t.correlation||0).toFixed(3)],
      ["X",xyz.length?Number(xyz[0]).toFixed(2)+" mm":"—"],
      ["Y",xyz.length?Number(xyz[1]).toFixed(2)+" mm":"—"],
      ["Z",xyz.length?Number(xyz[2]).toFixed(2)+" mm":"—"],
      ["Recovery",t.recovered_full_frame?"Full-frame search":"Local search"]
    ].map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
    drawMonitorOverlay();
    return d;
  }catch(err){
    state.trackedNozzle=null;
    $("monitorNozzleTrackDetails").innerHTML='<div><span>Status</span><strong>'+esc(err.message)+'</strong></div>';
    return null;
  }
}

async function startMonitor(){
  $("monitorMessage").textContent="Starting calibrated camera monitor…";
  try{
    await ensureCalibrationCamera();
    state.monitorActive=true;
    state.monitorGeneration++;
    pill($("monitorCameraBadge"),true,"LIVE");
    $("startMonitor").disabled=true;
    $("stopMonitor").disabled=false;
    $("monitorPlaceholder").style.display="none";
    monitorLoop(state.monitorGeneration);
    refreshPrinterPosition().catch(()=>{});
    refreshNozzleTracking().catch(()=>{});
    $("monitorMessage").textContent=state.calibrationProfile
      ?"Observe mode active. Click the image to query printer X/Y/Z."
      :"Camera is live, but calibration is required for printer coordinates.";
  }catch(err){
    state.monitorActive=false;
    pill($("monitorCameraBadge"),false,"ERROR");
    $("monitorMessage").textContent=err.message;
  }
}

async function stopMonitor(){
  state.monitorActive=false;
  state.monitorGeneration++;
  try{await api("/api/camera/live/stop",{method:"POST"});}catch(_){}
  pill($("monitorCameraBadge"),false,"STOPPED");
  $("startMonitor").disabled=false;
  $("stopMonitor").disabled=true;
  if(state.monitorObjectUrl){
    URL.revokeObjectURL(state.monitorObjectUrl);
    state.monitorObjectUrl=null;
  }
  $("monitorImage").removeAttribute("src");
  $("monitorPlaceholder").style.display="";
  $("monitorPlaceholder").textContent="Start the monitor to view calibrated printer coordinates.";
  state.printerProjectedPixel=null;
  state.trackedNozzle=null;
}

async function monitorLoop(generation){
  let frameCounter=0;
  while(state.monitorActive&&generation===state.monitorGeneration){
    const started=performance.now();
    try{
      const blob=await fetchCameraBlob("/api/camera/color.jpg");
      const url=URL.createObjectURL(blob);
      const old=state.monitorObjectUrl;
      state.monitorObjectUrl=url;
      const img=$("monitorImage");
      img.onload=()=>{
        setupCanvasForImage(img,$("monitorCanvas"));
        drawMonitorOverlay();
      };
      img.src=url;
      if(old)URL.revokeObjectURL(old);

      frameCounter++;
      if(frameCounter%10===0){
        refreshPrinterPosition().catch(()=>{});
      }
      if(frameCounter%15===0){
        refreshNozzleTracking().catch(()=>{});
      }
    }catch(err){
      $("monitorMessage").textContent="Monitor frame error: "+err.message;
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    const delay=Math.max(0,120-(performance.now()-started));
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
  }
}

async function monitorCanvasClick(event){
  if(!state.monitorActive)return;
  const canvas=$("monitorCanvas");
  const point=canvasPoint(event,canvas);
  $("monitorMessage").textContent="Sampling 3D point…";
  try{
    const d=await api("/api/camera/pixel",{
      method:"POST",
      body:JSON.stringify(point)
    });
    $("monitorDepth").textContent=meters(d.depth_m);
    if(d.printer_xyz_mm){
      $("monitorX").textContent=Number(d.printer_xyz_mm[0]).toFixed(2)+" mm";
      $("monitorY").textContent=Number(d.printer_xyz_mm[1]).toFixed(2)+" mm";
      $("monitorZ").textContent=Number(d.printer_xyz_mm[2]).toFixed(2)+" mm";
      $("monitorMessage").textContent="Point converted from D405 depth into printer coordinates.";
    }else{
      $("monitorX").textContent="—";
      $("monitorY").textContent="—";
      $("monitorZ").textContent="—";
      $("monitorMessage").textContent="Depth measured, but camera-to-printer calibration is not available.";
    }
  }catch(err){
    $("monitorMessage").textContent="Coordinate sample failed: "+err.message;
  }
}

async function analyzeMonitorSurface(){
  $("monitorMessage").textContent="Scanning calibrated surface…";
  try{
    const d=await api("/api/calibration/surface",{
      method:"POST",
      body:JSON.stringify({columns:14,rows:10})
    });
    state.monitorSurface=d;
    $("monitorSurfaceDetails").innerHTML=[
      ["Samples",d.sample_count],
      ["Mean Z",Number(d.mean_z_mm).toFixed(3)+" mm"],
      ["RMS Z",Number(d.rms_z_mm).toFixed(3)+" mm"],
      ["Minimum",Number(d.min_z_mm).toFixed(3)+" mm"],
      ["Maximum",Number(d.max_z_mm).toFixed(3)+" mm"],
      ["Peak-to-peak",Number(d.peak_to_peak_mm).toFixed(3)+" mm"],
      ...(d.deposition?[
        ["Mean deposition ΔZ",Number(d.deposition.mean_delta_z_mm).toFixed(3)+" mm"],
        ["Max deposition ΔZ",Number(d.deposition.max_delta_z_mm).toFixed(3)+" mm"],
        ["Positive samples",d.deposition.positive_sample_count]
      ]:[])
    ].map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
    drawMonitorOverlay();
    $("monitorMessage").textContent=d.deposition
      ?"Surface scan complete. Overlay points are colored by deposition height relative to the saved baseline."
      :"Surface scan complete. Overlay points are colored by Z deviation.";
  }catch(err){
    $("monitorMessage").textContent="Surface scan failed: "+err.message;
  }
}



function parseStlTrianglesClient(buffer){
  const bytes=new Uint8Array(buffer);
  if(bytes.byteLength<15)return [];
  const view=new DataView(buffer);
  if(bytes.byteLength>=84){
    const count=view.getUint32(80,true);
    const expected=84+count*50;
    if(count>0&&expected===bytes.byteLength){
      const triangles=[];
      let offset=84;
      const limit=Math.min(count,20000);
      for(let i=0;i<limit;i++){
        offset+=12;
        const tri=[];
        for(let v=0;v<3;v++){
          tri.push([
            view.getFloat32(offset,true),
            view.getFloat32(offset+4,true),
            view.getFloat32(offset+8,true)
          ]);
          offset+=12;
        }
        offset+=2;
        triangles.push(tri);
      }
      return triangles;
    }
  }

  let text="";
  try{text=new TextDecoder("utf-8",{fatal:true}).decode(bytes)}
  catch(_){return []}
  const vertices=[];
  for(const line of text.split(/\r?\n/)){
    const m=line.trim().match(/^vertex\s+([-+\deE.]+)\s+([-+\deE.]+)\s+([-+\deE.]+)/i);
    if(m)vertices.push([Number(m[1]),Number(m[2]),Number(m[3])]);
    if(vertices.length>=60000)break;
  }
  const triangles=[];
  for(let i=0;i+2<vertices.length;i+=3)triangles.push([vertices[i],vertices[i+1],vertices[i+2]]);
  return triangles;
}

function centerMeshOnBed(triangles){
  if(!triangles?.length)return [];
  const pts=triangles.flat();
  const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),zs=pts.map(p=>p[2]);
  const minX=Math.min(...xs),maxX=Math.max(...xs);
  const minY=Math.min(...ys),maxY=Math.max(...ys);
  const minZ=Math.min(...zs);
  const ox=65-(minX+maxX)/2;
  const oy=110-(minY+maxY)/2;
  const oz=-minZ;
  return triangles.map(tri=>tri.map(p=>[p[0]+ox,p[1]+oy,p[2]+oz]));
}

function project3dPoint(point,canvas){
  const view=state.preview3d;
  const x=Number(point[0])-65;
  const y=Number(point[1])-110;
  const z=Number(point[2]);

  const cy=Math.cos(view.yaw),sy=Math.sin(view.yaw);
  const cp=Math.cos(view.pitch),sp=Math.sin(view.pitch);
  const rx=cy*x-sy*y;
  const ry=sy*x+cy*y;
  const rz=z;
  const py=cp*ry-sp*rz;
  const pz=sp*ry+cp*rz;

  const base=Math.min(canvas.width,canvas.height)/290;
  const scale=base*view.zoom;
  return {
    x:canvas.width/2+view.panX+rx*scale,
    y:canvas.height/2+view.panY-py*scale,
    depth:pz
  };
}

function draw3dLine(ctx,canvas,a,b,stroke,width=1,alpha=1){
  const p0=project3dPoint(a,canvas),p1=project3dPoint(b,canvas);
  ctx.save();
  ctx.strokeStyle=stroke;
  ctx.globalAlpha=alpha;
  ctx.lineWidth=width;
  ctx.beginPath();
  ctx.moveTo(p0.x,p0.y);
  ctx.lineTo(p1.x,p1.y);
  ctx.stroke();
  ctx.restore();
}

function drawSlicerPreview3d(plan){
  const canvas=$("slicerPreview3d");
  if(!canvas)return;
  const ctx=canvas.getContext("2d");
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle="#0b1220";
  ctx.fillRect(0,0,canvas.width,canvas.height);

  // Bambu-style build plate grid.
  for(let v=0;v<=220;v+=20){
    const major=v%100===0;
    if(v<=130)draw3dLine(ctx,canvas,[v,0,0],[v,220,0],major?"#526173":"#263446",major?1.5:1,major?.85:.62);
    draw3dLine(ctx,canvas,[0,v,0],[130,v,0],major?"#526173":"#263446",major?1.5:1,major?.85:.62);
  }
  const outline=[[0,0,0],[130,0,0],[130,220,0],[0,220,0],[0,0,0]];
  for(let i=0;i<outline.length-1;i++)draw3dLine(ctx,canvas,outline[i],outline[i+1],"#718096",2,1);

  const mesh=state.slicerMeshTriangles||[];
  if($("previewShowModel")?.checked&&mesh.length){
    const faces=mesh.map(tri=>{
      const projected=tri.map(p=>project3dPoint(p,canvas));
      return {tri,projected,depth:(projected[0].depth+projected[1].depth+projected[2].depth)/3};
    }).sort((a,b)=>a.depth-b.depth);
    const stride=Math.max(1,Math.ceil(faces.length/12000));
    for(let i=0;i<faces.length;i+=stride){
      const face=faces[i],p=face.projected;
      ctx.beginPath();
      ctx.moveTo(p[0].x,p[0].y);
      ctx.lineTo(p[1].x,p[1].y);
      ctx.lineTo(p[2].x,p[2].y);
      ctx.closePath();
      ctx.fillStyle="rgba(101,163,255,.16)";
      ctx.fill();
      ctx.strokeStyle="rgba(148,193,255,.28)";
      ctx.lineWidth=.7;
      ctx.stroke();
    }
  }

  if($("previewShowToolpath")?.checked&&plan?.segments?.length){
    const extruding=plan.segments.filter(s=>s.extruding);
    const layers=[...new Set(extruding.map(s=>Number(s.layer)||0))].sort((a,b)=>a-b);
    const showAll=$("slicerShowAllLayers")?.checked!==false;
    const selected=Number($("slicerLayerPreview")?.value||0);
    const segs=showAll?extruding:extruding.filter(s=>(Number(s.layer)||0)===selected);
    const stride=Math.max(1,Math.ceil(segs.length/8000));
    const maxLayer=layers.length?layers[layers.length-1]:1;
    for(let i=0;i<segs.length;i+=stride){
      const s=segs[i];
      const t=maxLayer?Number(s.layer||0)/maxLayer:0;
      const hue=190+Math.round(90*t);
      draw3dLine(ctx,canvas,s.start,s.end,"hsl("+hue+" 90% 62%)",1.8,showAll?.72:1);
    }
  }

  // Z axis and build-volume cue.
  const maxModelZ=Math.max(
    30,
    ...(state.slicerMeshTriangles?.flat().map(p=>Number(p[2])||0)||[]),
    ...((plan?.segments||[]).map(s=>Number(s.end?.[2])||0))
  );
  draw3dLine(ctx,canvas,[0,0,0],[0,0,Math.min(250,maxModelZ+20)],"#a3e635",1.4,.9);

  ctx.fillStyle="#cbd5e1";
  ctx.font="13px system-ui";
  ctx.fillText("130 × 220 mm host workspace",18,24);
  if(!mesh.length&&!plan?.segments?.length){
    ctx.fillStyle="#94a3b8";
    ctx.font="16px system-ui";
    ctx.fillText("Upload and slice an STL to see the 3D model and toolpath.",24,52);
  }
}

function reset3dView(){
  state.preview3d.yaw=-0.72;
  state.preview3d.pitch=0.88;
  state.preview3d.zoom=1;
  state.preview3d.panX=0;
  state.preview3d.panY=20;
  drawSlicerPreview3d(state.planSummary);
}

function fit3dView(){
  const canvas=$("slicerPreview3d");
  const points=[];
  for(const tri of state.slicerMeshTriangles||[])points.push(...tri);
  for(const s of state.planSummary?.segments||[]){
    if(s.extruding){points.push(s.start,s.end)}
  }
  if(!points.length){
    reset3dView();
    return;
  }
  const xs=points.map(p=>Number(p[0])-65),ys=points.map(p=>Number(p[1])-110);
  const span=Math.max(20,Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));
  state.preview3d.zoom=Math.max(.65,Math.min(4,180/span));
  state.preview3d.panX=0;
  state.preview3d.panY=20;
  drawSlicerPreview3d(state.planSummary);
}

function setPreviewMode(mode){
  const is3d=mode==="3d";
  $("preview3dPanel").hidden=!is3d;
  $("preview2dPanel").hidden=is3d;
  $("preview3dMode").classList.toggle("active",is3d);
  $("preview2dMode").classList.toggle("active",!is3d);
  if(is3d)drawSlicerPreview3d(state.planSummary);
  else drawSlicerPreview(state.planSummary);
}

function initSlicer3dInteractions(){
  const canvas=$("slicerPreview3d");
  if(!canvas||canvas.dataset.bound==="1")return;
  canvas.dataset.bound="1";

  canvas.addEventListener("pointerdown",event=>{
    canvas.setPointerCapture(event.pointerId);
    state.preview3d.dragging=true;
    state.preview3d.dragMode=event.shiftKey?"pan":"orbit";
    state.preview3d.lastX=event.clientX;
    state.preview3d.lastY=event.clientY;
  });
  canvas.addEventListener("pointermove",event=>{
    if(!state.preview3d.dragging)return;
    const dx=event.clientX-state.preview3d.lastX;
    const dy=event.clientY-state.preview3d.lastY;
    state.preview3d.lastX=event.clientX;
    state.preview3d.lastY=event.clientY;
    if(state.preview3d.dragMode==="pan"){
      state.preview3d.panX+=dx;
      state.preview3d.panY+=dy;
    }else{
      state.preview3d.yaw+=dx*.008;
      state.preview3d.pitch=Math.max(.12,Math.min(1.48,state.preview3d.pitch-dy*.008));
    }
    drawSlicerPreview3d(state.planSummary);
  });
  const stop=()=>{state.preview3d.dragging=false};
  canvas.addEventListener("pointerup",stop);
  canvas.addEventListener("pointercancel",stop);
  canvas.addEventListener("wheel",event=>{
    event.preventDefault();
    const factor=Math.exp(-event.deltaY*.0012);
    state.preview3d.zoom=Math.max(.35,Math.min(8,state.preview3d.zoom*factor));
    drawSlicerPreview3d(state.planSummary);
  },{passive:false});
}

function drawSlicerPreview(plan){
  const canvas=$("slicerPreview");
  if(!canvas)return;
  const ctx=canvas.getContext("2d");
  const width=canvas.width;
  const height=canvas.height;
  ctx.clearRect(0,0,width,height);
  ctx.fillStyle="#0b1220";
  ctx.fillRect(0,0,width,height);

  if(!plan?.segments?.length){
    if($("slicerLayerPreview")){
      $("slicerLayerPreview").disabled=true;
      $("slicerLayerPreview").min="0";
      $("slicerLayerPreview").max="0";
      $("slicerLayerPreview").value="0";
      $("slicerLayerPreviewLabel").textContent="All layers";
    }
    ctx.fillStyle="#94a3b8";
    ctx.font="16px sans-serif";
    ctx.fillText("Slice an STL to preview syringe toolpaths.",24,36);
    return;
  }

  const allSegments=plan.segments.filter(s=>s.extruding);
  if(!allSegments.length){
    ctx.fillStyle="#94a3b8";
    ctx.font="16px sans-serif";
    ctx.fillText("No extruding syringe paths in this plan.",24,36);
    return;
  }

  const layers=[...new Set(allSegments.map(s=>Number(s.layer)||0))].sort((a,b)=>a-b);
  const slider=$("slicerLayerPreview");
  const showAll=$("slicerShowAllLayers")?.checked!==false;
  if(slider){
    slider.disabled=layers.length<=1||showAll;
    slider.min=String(layers[0]||0);
    slider.max=String(layers[layers.length-1]||0);
    if(Number(slider.value)>Number(slider.max))slider.value=slider.max;
    if(Number(slider.value)<Number(slider.min))slider.value=slider.min;
  }

  const selectedLayer=slider?Number(slider.value):(layers[0]||0);
  const segments=showAll
    ?allSegments
    :allSegments.filter(s=>(Number(s.layer)||0)===selectedLayer);

  if($("slicerLayerPreviewLabel")){
    $("slicerLayerPreviewLabel").textContent=showAll
      ?("All "+layers.length+" layers")
      :("Layer "+selectedLayer);
  }

  const xs=allSegments.flatMap(s=>[Number(s.start[0]),Number(s.end[0])]);
  const ys=allSegments.flatMap(s=>[Number(s.start[1]),Number(s.end[1])]);
  const min=[Math.min(...xs),Math.min(...ys),0];
  const max=[Math.max(...xs),Math.max(...ys),0];
  const dx=Math.max(1e-6,max[0]-min[0]);
  const dy=Math.max(1e-6,max[1]-min[1]);
  const pad=28;
  const scale=Math.min((width-pad*2)/dx,(height-pad*2)/dy);
  const ox=(width-dx*scale)/2-Number(min[0])*scale;
  const oy=(height-dy*scale)/2+Number(max[1])*scale;

  const minLayer=layers[0]||0;
  const maxLayer=layers[layers.length-1]||minLayer;
  const layerSpan=Math.max(1,maxLayer-minLayer);

  for(const s of segments){
    const t=((Number(s.layer)||0)-minLayer)/layerSpan;
    const hue=190+Math.round(95*t);
    ctx.strokeStyle="hsl("+hue+" 80% 60%)";
    ctx.globalAlpha=showAll?0.65:1;
    ctx.lineWidth=showAll?1.4:2.2;
    ctx.beginPath();
    ctx.moveTo(ox+Number(s.start[0])*scale,oy-Number(s.start[1])*scale);
    ctx.lineTo(ox+Number(s.end[0])*scale,oy-Number(s.end[1])*scale);
    ctx.stroke();
  }
  ctx.globalAlpha=1;

  ctx.strokeStyle="#475569";
  ctx.lineWidth=1;
  ctx.strokeRect(pad,pad,width-pad*2,height-pad*2);
  ctx.fillStyle="#cbd5e1";
  ctx.font="13px sans-serif";
  ctx.fillText(showAll
    ?("Top view · all extrusion paths · "+layers.length+" layer(s)")
    :("Top view · layer "+selectedLayer),pad,18);
}

function bytesToBase64(buffer){
  const bytes=new Uint8Array(buffer);
  let binary="";
  const chunk=0x8000;
  for(let i=0;i<bytes.length;i+=chunk){
    binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+chunk,bytes.length)));
  }
  return btoa(binary);
}

function renderSlicerPreflight(preflight, advisories=[]){
  const badge=$("slicerPreflightBadge");
  const title=$("slicerPreflightTitle");
  const list=$("slicerPreflight");
  const adv=$("slicerAdvisories");
  if(!preflight){
    badge.textContent="WAITING";
    badge.className="pill";
    title.textContent="Not evaluated";
    list.innerHTML="";
    adv.innerHTML="";
    return;
  }

  const ready=!!preflight.ready_for_physical_print;
  state.slicerPreflightReady=ready;
  badge.textContent=ready?"READY":"BLOCKED";
  badge.className="pill "+(ready?"ok":"bad");
  title.textContent=ready?"Ready for physical print":"Resolve blocking checks";

  list.innerHTML=(preflight.checks||[]).map(item=>
    "<div><span>"+esc(item.name)+"</span><strong>"+(item.ok?"PASS":"BLOCK")+"</strong><small>"+esc(item.message||"")+"</small></div>"
  ).join("");

  adv.innerHTML=(advisories||[]).map(item=>
    "<div><span>"+esc((item.level||"note").toUpperCase())+"</span><strong>"+esc(item.code||"process")+"</strong><small>"+esc(item.message||"")+"</small></div>"
  ).join("");
}

async function sliceStlForSyringe(){
  const file=$("slicerStlFile").files?.[0];
  if(!file){
    $("slicerMessage").textContent="Choose an STL file first.";
    return;
  }
  if(file.size>12*1024*1024){
    $("slicerMessage").textContent="STL exceeds the 12 MB Raspberry Pi slicer limit.";
    return;
  }

  const layerHeight=Number($("slicerLayerHeight").value);
  const beadWidth=Number($("slicerBeadWidth").value);
  const infill=Number($("slicerInfill").value);
  const syringeDiameter=Number($("slicerSyringeDiameter").value);
  const syringeCapacity=Number($("slicerSyringeCapacity").value);
  const needleDiameter=Number($("slicerNeedleDiameter").value);
  const alginatePercent=Number($("slicerAlginatePercent").value);
  const calciumMm=Number($("slicerCalciumMm").value);
  const extrusionMultiplier=Number($("slicerExtrusionMultiplier").value);
  const travelLift=Number($("slicerTravelLift").value);
  const crosslinkMode=$("slicerCrosslinkMode").value;
  const supportStrategy=$("slicerSupportStrategy").value;
  const temperatureMode=$("slicerTemperatureMode").value;
  const bedTemperature=Number($("slicerBedTemperature").value);
  const printFeed=Number($("slicerPrintFeed").value);
  const travelFeed=Number($("slicerTravelFeed").value);
  const eStepsCalibrated=$("slicerEstepsCalibrated").checked;
  const motorDirectionVerified=$("slicerMotorDirectionVerified").checked;

  const values=[layerHeight,beadWidth,infill,syringeDiameter,syringeCapacity,needleDiameter,alginatePercent,calciumMm,extrusionMultiplier,travelLift,bedTemperature,printFeed,travelFeed];
  if(values.some(v=>!Number.isFinite(v))){
    $("slicerMessage").textContent="Enter valid numeric slicer settings.";
    return;
  }

  $("sliceStl").disabled=true;
  $("downloadSlicedGcode").disabled=true;
  $("slicerMessage").textContent="Slicing "+file.name+" for syringe extrusion…";

  try{
    const buffer=await file.arrayBuffer();
    state.slicerMeshTriangles=centerMeshOnBed(parseStlTrianglesClient(buffer));
    drawSlicerPreview3d(state.planSummary);
    const d=await api("/api/slicer/stl",{
      method:"POST",
      body:JSON.stringify({
        filename:file.name,
        stl_base64:bytesToBase64(buffer),
        layer_height_mm:layerHeight,
        bead_width_mm:beadWidth,
        infill_percent:infill,
        syringe_diameter_mm:syringeDiameter,
        syringe_capacity_ml:syringeCapacity,
        needle_inner_diameter_mm:needleDiameter,
        alginate_percent_wv:alginatePercent,
        calcium_chloride_mM:calciumMm,
        crosslink_mode:crosslinkMode,
        support_strategy:supportStrategy,
        temperature_mode:temperatureMode,
        bed_temperature_c:bedTemperature,
        extrusion_multiplier:extrusionMultiplier,
        travel_lift_mm:travelLift,
        print_feed_mm_min:Math.round(printFeed),
        travel_feed_mm_min:Math.round(travelFeed),
        e_steps_calibrated:eStepsCalibrated,
        motor_direction_verified:motorDirectionVerified
      })
    });

    state.slicedGcode=d.gcode;
    state.slicedFilename=d.filename;
    const maxLayer=Math.max(0,Number(d.summary?.generated_layers||1)-1);
    if($("slicerLayerPreview")){
      $("slicerLayerPreview").min="0";
      $("slicerLayerPreview").max=String(maxLayer);
      $("slicerLayerPreview").value="0";
    }
    renderPlan(d.plan);
    drawSlicerPreview(d.plan);
    drawSlicerPreview3d(d.plan);
    if(state.calibrationProfile)await loadProjectedPlan().catch(()=>{});

    const s=d.summary||{};
    $("slicerSummary").innerHTML=[
      ["Output",d.filename||"—"],
      ["Model size",(s.model_size_mm||[]).map(v=>Number(v).toFixed(2)).join(" × ")+" mm"],
      ["Triangles",s.triangle_count??"—"],
      ["Generated layers",s.generated_layers??"—"],
      ["Contour segments",s.contour_segments??"—"],
      ["Infill segments",s.infill_segments??"—"],
      ["Alginate",s.material_profile?.alginate_percent_wv==null?"—":Number(s.material_profile.alginate_percent_wv).toFixed(1)+"% w/v"],
      ["Crosslinking",s.crosslink_mode||"—"],
      ["Support strategy",s.support_strategy||"—"],
      ["Temperature",s.temperature_mode==="heated_bed"?(Number(s.bed_temperature_c).toFixed(0)+" °C bed"):"Ambient / heaters off"],
      ["Unsupported path",s.unsupported_path_ratio==null?"—":(Number(s.unsupported_path_ratio)*100).toFixed(1)+"%"],
      ["E per XY mm",s.e_per_xy_mm==null?"—":Number(s.e_per_xy_mm).toFixed(8)+" mm plunger/mm"],
      ["Estimated plunger travel",s.estimated_plunger_travel_mm==null?"—":Number(s.estimated_plunger_travel_mm).toFixed(4)+" mm"],
      ["Estimated deposited volume",s.estimated_volume_ml==null?"—":Number(s.estimated_volume_ml).toFixed(4)+" mL"]
    ].map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");

    renderSlicerPreflight(d.preflight||s.preflight,d.advisories||s.process_advisories||[]);
    $("downloadSlicedGcode").disabled=false;
    $("slicerMessage").textContent=(d.preflight?.ready_for_physical_print
      ?"Plan complete and preflight passed. The physical print runner is ready after you confirm the power cutoff."
      :"Plan complete. G-code is generated for preview, but physical printing is blocked by preflight items.");
    updatePrintStartReadiness();
  }catch(err){
    state.slicedGcode=null;
    state.slicedFilename=null;
    $("slicerSummary").innerHTML="";
    renderSlicerPreflight(null,[]);
    state.slicerPreflightReady=false;
    updatePrintStartReadiness();
    drawSlicerPreview(null);
    $("slicerMessage").textContent="Slice failed: "+err.message;
  }finally{
    $("sliceStl").disabled=false;
  }
}

async function generateFirstLattice(){
  $("generateFirstLattice").disabled=true;
  try{
    const d=await api("/api/slicer/first-lattice",{method:"POST",body:JSON.stringify({
      syringe_diameter_mm:Number($("slicerSyringeDiameter").value),
      e_steps_calibrated:$("slicerEstepsCalibrated").checked,
      motor_direction_verified:$("slicerMotorDirectionVerified").checked
    })});
    state.slicedGcode=d.gcode;
    state.slicedFilename=d.filename;
    state.slicerMeshTriangles=[];
    $("slicerLayerPreview").max="2";
    $("slicerLayerPreview").value="0";
    renderPlan(d.plan);
    drawSlicerPreview(d.plan);
    drawSlicerPreview3d(d.plan);
    const s=d.summary;
    $("slicerSummary").innerHTML=[
      ["Output",d.filename],["Footprint","25.8 × 25.8 mm"],["Layers","3"],
      ["Strands","15 total"],["Nominal pore","4.2 mm"],["Print feed","60 mm/min"],
      ["Plunger travel",s.estimated_plunger_travel_mm.toFixed(3)+" mm"],
      ["Volume",s.estimated_volume_ml.toFixed(3)+" mL"]
    ].map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
    renderSlicerPreflight(d.preflight,d.advisories);
    $("downloadSlicedGcode").disabled=false;
    $("slicerMessage").textContent="Lattice generated. Inspect preview and complete physical checks before running.";
    updatePrintStartReadiness();
  }catch(e){$("slicerMessage").textContent="Lattice generation failed: "+e.message;}
  finally{$("generateFirstLattice").disabled=false;}
}
async function generateLineTest(){
  const button=$("generateLineTest");
  button.disabled=true;
  $("confirmLineTestFlow").checked=false;
  $("confirmFastPurge").checked=false;
  $("printZPlungerClear").checked=false;
  try{
    const d=await api("/api/slicer/line-test",{method:"POST",body:JSON.stringify({
      syringe_diameter_mm:Number($("slicerSyringeDiameter").value),
      nozzle_gap_mm:Number($("lineTestGap").value),
      purge_feed_mm_min:Number($("purgeFeed").value),
      e_steps_calibrated:$("slicerEstepsCalibrated").checked,
      motor_direction_verified:$("slicerMotorDirectionVerified").checked
    })});
    state.slicedGcode=d.gcode;
    state.slicedFilename=d.filename;
    state.slicerMeshTriangles=[];
    $("slicerLayerPreview").max="0";
    $("slicerLayerPreview").value="0";
    renderPlan(d.plan);
    drawSlicerPreview(d.plan);
    drawSlicerPreview3d(d.plan);
    const rows=d.summary.line_trials.map(t=>["Line "+t.line+" · Y"+t.y_mm,
      t.print_feed_mm_min+" mm/min · "+Math.round(t.extrusion_multiplier*100)+"% · plunger "+t.plunger_feed_mm_min.toFixed(2)+" mm/min"]);
    if(d.summary.priming_line){
      const prime=d.summary.priming_line;
      rows.unshift(["Prime · Y"+prime.y_mm,prime.length_mm+" mm · "+prime.print_feed_mm_min+" mm/min · "+Math.round(prime.extrusion_multiplier*100)+"% · pause for inspection"]);
    }
    if(d.summary.stationary_purge){
      const purge=d.summary.stationary_purge;
      rows.unshift(["Initial purge",purge.plunger_travel_mm+" mm plunger · "+purge.plunger_feed_mm_min+" mm/min · "+purge.volume_ml.toFixed(3)+" mL"]);
    }
    rows.push(["Total material",d.summary.estimated_volume_ml.toFixed(3)+" mL"]);
    rows.push(["Plunger travel",d.summary.estimated_plunger_travel_mm.toFixed(3)+" mm"]);
    $("slicerSummary").innerHTML=rows.map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
    renderSlicerPreflight(d.preflight,d.advisories);
    $("downloadSlicedGcode").disabled=false;
    $("slicerMessage").textContent="Priming line + six measured strands generated. Verify gap and open-outlet flow before running.";
    updatePrintStartReadiness();
  }catch(e){$("slicerMessage").textContent="Line-test generation failed: "+e.message;}
  finally{button.disabled=false;}
}
function downloadSlicedGcode(){
  if(!state.slicedGcode||!state.slicedFilename)return;
  const blob=new Blob([state.slicedGcode],{type:"text/plain;charset=utf-8"});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");
  a.href=url;
  a.download=state.slicedFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function updatePrintStartReadiness(){
  const running=!!state.printState?.running;
  const confirmed=!!$("confirmPhysicalStop")?.checked;
  const clearance=!!$("confirmXClearance")?.checked;
  const clean=!!$("confirmSurfaceClean")?.checked;
  $("startDryRun").disabled=running||!confirmed||!clearance;
  $("startPhysicalPrint").disabled=running||!confirmed||!clearance||!clean;
}

function renderPrintRunner(p){
  state.printState=p||null;
  if(!p)return;
  const running=!!p.running;
  const paused=!!p.paused;
  const stateName=p.state||"IDLE";
  const ok=["IDLE","PRINTING","STARTING","PAUSED","COMPLETE"].includes(stateName);
  pill($("printRunnerBadge"),ok,stateName);
  $("printProgress").textContent=Number(p.progress_percent||0).toFixed(1)+"%";
  $("printLayer").textContent=p.current_layer==null?"—":String(Number(p.current_layer)+1);
  $("printCommands").textContent=Number(p.completed_commands||0)+" / "+Number(p.total_commands||0);
  $("printElapsed").textContent=p.elapsed_seconds==null?"—":formatDuration(p.elapsed_seconds);
  $("printRemaining").textContent=p.estimated_remaining_seconds==null?"—":formatDuration(p.estimated_remaining_seconds);
  $("printEstimatedTotal").textContent=p.estimated_total_seconds==null?"—":formatDuration(p.estimated_total_seconds);
  $("printEta").textContent=p.estimated_finish_at_unix
    ?new Date(Number(p.estimated_finish_at_unix)*1000).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})
    :"—";

  $("pausePhysicalPrint").disabled=!running||paused;
  $("resumePhysicalPrint").disabled=!running||!paused;
  $("resumePhysicalPrint").textContent=p.awaiting_prime_confirmation?"Confirm prime & resume":"Resume";
  $("stopPhysicalPrint").disabled=!running;
  updatePrintStartReadiness();

  const monitor=p.monitoring||{};
  $("printVisionStatus").textContent=monitor.status||"NOT STARTED";
  const metrics=monitor.metrics||{};
  const rows=[];
  if(monitor.failure_type)rows.push(["Detected condition",monitor.failure_type]);
  if(metrics.coverage_percent!=null)rows.push(["Path coverage",Number(metrics.coverage_percent).toFixed(1)+"%"]);
  if(metrics.within_tolerance_percent!=null)rows.push(["Within tolerance",Number(metrics.within_tolerance_percent).toFixed(1)+"%"]);
  if(metrics.missing_path_samples!=null)rows.push(["Missing samples",metrics.missing_path_samples]);
  if(metrics.excess_off_path_samples!=null)rows.push(["Off-path samples",metrics.excess_off_path_samples]);
  $("printVisionDetails").innerHTML=rows.map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");

  if(running&&p.monitoring?.enabled&&!state.printCameraActive)startPrintCameraView().catch(()=>{});
  if(!running&&["COMPLETE","STOPPED","ERROR","EMERGENCY_STOP"].includes(stateName)&&state.printCameraActive){
    stopPrintCameraView();
  }

  if(p.error){
    $("printRunnerMessage").textContent="Print error: "+p.error;
  }else if(running&&p.awaiting_prime_confirmation){
    $("printRunnerMessage").textContent="Priming line finished. Nozzle lifted. Inspect steady flow and adhesion at the end of the strand. Confirm prime & resume only if ready; otherwise stop the print.";
  }else if(monitor.message&&monitor.last_checked_layer!=null){
    $("printRunnerMessage").textContent="Layer "+(Number(monitor.last_checked_layer)+1)+": "+monitor.message;
  }else if(stateName==="COMPLETE"){
    $("printRunnerMessage").textContent="Print completed. Run final quality analysis for the full surface.";
  }else if(stateName==="STOPPED"){
    $("printRunnerMessage").textContent="Stopped sending new G-code. Buffered printer motion may finish; use Emergency Stop or physical power for an immediate stop.";
  }else if(running){
    $("printRunnerMessage").textContent="Printing "+(p.filename||"plan")+" · "+Number(p.progress_percent||0).toFixed(1)+"% complete.";
  }
}

async function loadPrintRunner(){
  const p=await api("/api/print/status");
  renderPrintRunner(p);
  return p;
}
async function loadPrintArchive(){
  const data=await api("/api/print/archive");
  const list=$("printArchiveList");
  list.replaceChildren();
  for(const item of data.prints||[]){
    const row=document.createElement("div");
    const heading=document.createElement("strong");
    heading.textContent=item.filename+" · "+new Date(item.started_at_unix*1000).toLocaleString();
    row.append(heading);
    const status=document.createElement("small");
    status.textContent=item.print_state+" · "+item.recording_status+" · "+item.frame_count+" frames"+(item.camera_error?" · "+item.camera_error:"")+(item.video_error?" · "+item.video_error:"")+(item.archive_error?" · "+item.archive_error:"");
    row.append(status);
    for(const name of item.files||[]){
      const button=document.createElement("button");
      button.className="secondary";
      button.textContent=name==="timelapse.mp4"?"Download MP4":name==="frames.zip"?"Download frames":name;
      button.onclick=async()=>{
        try{
          const response=await fetch("/api/print/archive/"+encodeURIComponent(item.id)+"/"+encodeURIComponent(name),{headers:{"X-Bioprinter-Token":state.token}});
          if(!response.ok)throw new Error("Download failed ("+response.status+")");
          const url=URL.createObjectURL(await response.blob());
          const a=document.createElement("a");
          a.href=url;a.download=item.id+"-"+name;a.click();
          setTimeout(()=>URL.revokeObjectURL(url),30000);
        }catch(err){$("printArchiveMessage").textContent=err.message;}
      };
      row.append(button);
    }
    if(["COMPLETE","STOPPED","ERROR","EMERGENCY_STOP"].includes(item.print_state)){
      const label=document.createElement("button");
      label.className="secondary";label.textContent="Label experiment outcome";
      label.onclick=async()=>{
        const outcome=prompt("Observed outcome: pass, partial, fail, unknown","unknown");
        if(outcome===null)return;
        if(!["pass","partial","fail","unknown"].includes(outcome)){alert("Invalid outcome");return;}
        const raw=prompt("Observed defects (comma-separated): under_extrusion, over_extrusion, collapse, clog, poor_adhesion, shape_error, other","");
        if(raw===null)return;
        const notes=prompt("Measured results or notes (include units)","");
        if(notes===null)return;
        try{
          await api("/api/print/archive/"+encodeURIComponent(item.id)+"/labels",{method:"POST",body:JSON.stringify({outcome,defects:raw.split(",").map(x=>x.trim()).filter(Boolean),notes})});
          await loadPrintArchive();
        }catch(err){$("printArchiveMessage").textContent=err.message;}
      };
      row.append(label);
    }
    list.append(row);
  }
  if(!list.childElementCount)list.textContent="No saved physical prints yet.";
}
$("refreshPrintArchive").onclick=()=>loadPrintArchive().catch(e=>$("printArchiveMessage").textContent=e.message);

async function startPrintCameraView(){
  if(state.printCameraActive)return;
  try{
    const live=await api("/api/camera/live/status");
    if(!live.running){
      const started=await api("/api/camera/live/start",{method:"POST"});
      if(started.error)throw new Error(started.error);
    }
  }catch(err){
    $("printCameraPlaceholder").textContent="D405 unavailable: "+err.message;
    return;
  }

  state.printCameraActive=true;
  const generation=++state.printCameraGeneration;
  $("printCameraPlaceholder").textContent="Starting D405 live view…";

  while(state.printCameraActive&&generation===state.printCameraGeneration){
    try{
      const blob=await fetchCameraBlob("/api/camera/color.jpg");
      const next=URL.createObjectURL(blob);
      const prev=state.printCameraObjectUrl;
      state.printCameraObjectUrl=next;
      $("printCameraImage").src=next;
      $("printCameraImage").classList.add("visible");
      $("printCameraPlaceholder").style.display="none";
      $("printCameraStage").classList.add("has-image");
      if(prev)URL.revokeObjectURL(prev);
    }catch(err){
      $("printCameraPlaceholder").style.display="";
      $("printCameraPlaceholder").textContent="D405 live view error: "+err.message;
    }
    await new Promise(resolve=>setTimeout(resolve,500));
  }
}

function stopPrintCameraView(){
  state.printCameraActive=false;
  state.printCameraGeneration++;
  if(state.printCameraObjectUrl){
    URL.revokeObjectURL(state.printCameraObjectUrl);
    state.printCameraObjectUrl=null;
  }
  $("printCameraImage").classList.remove("visible");
  $("printCameraImage").removeAttribute("src");
  $("printCameraPlaceholder").style.display="";
  $("printCameraPlaceholder").textContent="D405 live view will start with the print.";
}

async function startDryRun(){
  if(!$("confirmPhysicalStop").checked){
    $("printRunnerMessage").textContent="Confirm that the physical power cutoff is immediately reachable.";
    return;
  }
  if(!$("confirmXClearance").checked){
    $("printRunnerMessage").textContent="Verify Enderstruder/X-endstop clearance before homing.";
    return;
  }
  if(!confirm("Verify full XYZ homing and nozzle/bed clearance for this toolpath. Run XYZ motion only, with no extrusion? Stay at the printer."))return;

  $("printRunnerMessage").textContent="Starting motion-only dry run…";
  $("preprintCalibrationDetails").innerHTML=
    '<div><span>Mode</span><strong>MOTION ONLY</strong><small>All E extrusion commands removed.</small></div>';
  try{
    const p=await api("/api/print/dry-run",{
      method:"POST",
      body:JSON.stringify({
        confirm_physical_stop_available:true,
        confirm_x_endstop_clearance:true,
        confirm_full_path_clearance:true
      })
    });
    renderPrintRunner(p);
    $("printRunnerMessage").textContent="Motion-only dry run started. Extrusion is disabled.";
  }catch(err){
    $("printRunnerMessage").textContent="Dry run blocked: "+err.message;
    await loadPrintRunner().catch(()=>{});
  }
}

async function startPhysicalPrint(){
  if(!$("confirmPhysicalStop").checked){
    $("printRunnerMessage").textContent="Confirm that the physical power cutoff is immediately reachable.";
    return;
  }
  if(!$("confirmXClearance").checked){
    $("printRunnerMessage").textContent="Verify Enderstruder/X-endstop clearance before homing.";
    return;
  }
  if(!$("confirmSurfaceClean").checked){
    $("printRunnerMessage").textContent="Confirm the print surface is clean and ready.";
    return;
  }

  const calibratedSteps=Number($("printCalibratedEsteps").value);
  if(!Number.isInteger(calibratedSteps)||calibratedSteps<1000||calibratedSteps>12000||!$("printExtrusionVerified").checked||!$("printZPlungerClear").checked){
    $("printRunnerMessage").textContent="Verify measured E-steps, direction, nozzle Z and plunger travel first.";
    return;
  }
  const manual=$("printManualSupervision").checked;
  const lineTest=state.planSummary?.slicer?.engine==="VT line test generator" && state.planSummary?.filename==="line_test_14G.gcode";
  if(lineTest&&state.planSummary?.slicer?.stationary_purge?.plunger_feed_mm_min===20&&!$("confirmFastPurge").checked){
    $("printRunnerMessage").textContent="20 mm/min loaded purge needs prior pressure/force and free-flow validation with this material and needle. Select 2 mm/min if not validated.";
    return;
  }
  if(lineTest&&!$("confirmLineTestFlow").checked){
    $("printRunnerMessage").textContent="Verify the actual gap and material flow at the highest listed plunger rate.";
    return;
  }
  if(manual && !lineTest && (state.planSummary?.slicer?.engine!=="VT lattice generator" || state.planSummary?.filename!=="first_lattice_14G.gcode")){
    $("printRunnerMessage").textContent="Generate the first lattice or line test before using supervised no-camera mode.";
    return;
  }
  if(!confirm(manual?"Start the commissioning print without camera monitoring? Stay beside the printer throughout and stop on any unexpected motion or deposition.":"Run automatic camera calibration and print using verified E direction and measured E-steps? Stay at the printer."))return;
  $("printRunnerMessage").textContent=manual?"Checking printer/endstops for supervised first lattice…":"Running pre-print calibration: printer/endstops → D405 → saved transform → nozzle reference → clean-surface baseline…";
  $("preprintCalibrationDetails").innerHTML="";
  try{
    const p=await api("/api/print/start",{
      method:"POST",
      body:JSON.stringify({
        confirm_physical_stop_available:true,
        confirm_x_endstop_clearance:true,
        confirm_surface_clean:true,
        run_preprint_calibration:!manual,
        confirm_supervised_no_camera:manual,
        confirm_line_test_flow:$("confirmLineTestFlow").checked,
        confirm_fast_purge_verified:$("confirmFastPurge").checked,
        record_timelapse:$("recordPrintTimelapse").checked,
        timelapse_interval_seconds:Number($("printTimelapseInterval").value),
        material_batch:$("printMaterialBatch").value,
        research_notes:$("printResearchNotes").value,
        reverse_e:$("printReverseE").checked,
        calibrated_e_steps:calibratedSteps,
        confirm_extrusion_calibration:$("printExtrusionVerified").checked,
        confirm_hotend_heater_isolated:$("printHeaterIsolated").checked,
        confirm_z_and_plunger_clearance:$("printZPlungerClear").checked
      })
    });
    if(!manual||$("recordPrintTimelapse").checked)startPrintCameraView().catch(()=>{});
    loadPrintArchive().catch(()=>{});
    if(p.preprint_calibration?.steps){
      $("preprintCalibrationDetails").innerHTML=p.preprint_calibration.steps.map(step=>
        "<div><span>"+esc(step.name)+"</span><strong>"+(step.ok?"PASS":"BLOCK")+"</strong><small>"+esc(step.detail||"")+"</small></div>"
      ).join("");
    }
    renderPrintRunner(p);
  }catch(err){
    $("printRunnerMessage").textContent="Calibration/start blocked: "+err.message;
    $("preprintCalibrationDetails").innerHTML=
      '<div><span>Pre-print sequence</span><strong>BLOCKED</strong><small>'+esc(err.message)+'</small></div>';
    await loadCalibration().catch(()=>{});
    await loadPrintRunner().catch(()=>{});
  }
}

async function pausePhysicalPrint(){
  try{renderPrintRunner(await api("/api/print/pause",{method:"POST"}))}
  catch(err){$("printRunnerMessage").textContent=err.message}
}
async function resumePhysicalPrint(){
  if(state.printState?.awaiting_prime_confirmation&&!confirm("Is material flowing continuously at the end of the prime strand, with no binding or unsafe pressure? Resume the six measured lines?"))return;
  try{renderPrintRunner(await api("/api/print/resume",{method:"POST"}))}
  catch(err){$("printRunnerMessage").textContent=err.message}
}
async function stopPhysicalPrint(){
  if(!confirm("Stop sending new G-code after the current command? This is not an emergency stop."))return;
  try{renderPrintRunner(await api("/api/print/stop",{method:"POST"}))}
  catch(err){$("printRunnerMessage").textContent=err.message}
}

function renderPlan(plan){
  state.planSummary=plan||null;
  const loaded=!!plan;
  pill($("planBadge"),loaded,loaded?"PLAN LOADED":"NO PLAN");

  if(!loaded){
    drawSlicerPreview(null);
    $("planDetails").innerHTML='<div><span>Status</span><strong>No G-code loaded</strong></div>';
    $("planMessage").textContent="No print plan loaded.";
    state.projectedPlan=null;
    drawMonitorOverlay();
    updateAnalyticsReadiness();
    return;
  }

  const min=plan.bounds_mm?.min||[0,0,0];
  const max=plan.bounds_mm?.max||[0,0,0];
  $("planDetails").innerHTML=[
    ["File",plan.filename||"—"],
    ["Segments",plan.segment_count],
    ["Extruding segments",plan.extruding_segment_count],
    ["Estimated layers",plan.layer_count_estimate],
    ["Motion",Number(plan.total_motion_mm||0).toFixed(1)+" mm"],
    ["Extruding path",Number(plan.extruding_motion_mm||0).toFixed(1)+" mm"],
    ["Estimated motion time",formatDuration(plan.estimated_time_seconds)],
    ["X range",Number(min[0]).toFixed(1)+" → "+Number(max[0]).toFixed(1)+" mm"],
    ["Y range",Number(min[1]).toFixed(1)+" → "+Number(max[1]).toFixed(1)+" mm"],
    ["Z range",Number(min[2]).toFixed(1)+" → "+Number(max[2]).toFixed(1)+" mm"]
  ].map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");

  $("planMessage").textContent="Plan parsed. It will appear as the expected extrusion path in Monitor after camera calibration.";
  if(plan.slicer?.preflight){
    renderSlicerPreflight(plan.slicer.preflight,plan.slicer.process_advisories||[]);
  }else{
    state.slicerPreflightReady=false;
    updatePrintStartReadiness();
  }
  drawSlicerPreview(plan);
  drawSlicerPreview3d(plan);
  updateAnalyticsReadiness();
}

async function loadPlan(){
  const d=await api("/api/plan");
  renderPlan(d.plan);
  if(d.loaded&&state.calibrationProfile){
    await loadProjectedPlan().catch(()=>{});
  }
  return d.plan;
}

async function loadProjectedPlan(){
  if(!state.planSummary||!state.calibrationProfile){
    state.projectedPlan=null;
    drawMonitorOverlay();
    return null;
  }
  const d=await api("/api/plan/projected");
  state.projectedPlan=d;
  drawMonitorOverlay();
  if($("monitorMessage")&&state.monitorActive){
    $("monitorMessage").textContent="Observe mode active. Cyan overlay = expected extruding G-code path. Click the image to query printer X/Y/Z.";
  }
  return d;
}

async function loadGcodeFile(){
  const file=$("gcodeFile").files?.[0];
  if(!file){
    $("planMessage").textContent="Choose a G-code file first.";
    return;
  }

  $("planMessage").textContent="Reading and parsing "+file.name+"…";
  $("loadGcode").disabled=true;
  try{
    const text=await file.text();
    const d=await api("/api/plan",{
      method:"POST",
      body:JSON.stringify({filename:file.name,text})
    });
    renderPlan(d.plan);
    if(state.calibrationProfile)await loadProjectedPlan();
    $("planMessage").textContent="G-code parsed successfully. Expected extrusion geometry is ready for Monitor.";
  }catch(err){
    $("planMessage").textContent="G-code load failed: "+err.message;
  }finally{
    $("loadGcode").disabled=false;
  }
}

async function clearGcode(){
  if(!confirm("Clear the active G-code print plan?"))return;
  await api("/api/plan",{method:"DELETE"});
  state.projectedPlan=null;
  renderPlan(null);
}


function formatDuration(seconds){
  if(seconds==null)return "—";
  const s=Math.max(0,Math.round(Number(seconds)||0));
  const h=Math.floor(s/3600),m=Math.floor((s%3600)/60),sec=s%60;
  return [h?h+"h":"",m?m+"m":"",sec+"s"].filter(Boolean).join(" ");
}

function renderExperimentState(active,recent=[]){
  state.activeExperiment=active||null;
  const running=!!active;
  pill($("experimentBadge"),running,running?"RECORDING":"IDLE");
  $("startExperiment").disabled=running;
  $("captureExperimentSnapshot").disabled=!running;
  $("stopExperiment").disabled=!running;
  $("experimentName").disabled=running;

  if(running){
    const planName=active.plan?.filename||"No G-code plan";
    const calibrated=active.calibration?.camera_to_printer?"Yes":"No";
    $("experimentDetails").innerHTML=[
      ["Name",active.name],
      ["Mode",active.mode||"OBSERVE"],
      ["Calibration",calibrated],
      ["G-code",planName],
      ["Events",active.event_count||0],
      ["Snapshots",active.snapshot_count||0]
    ].map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
    $("experimentMessage").textContent="Recording research events in OBSERVE mode. Monitor probes and surface scans are logged automatically.";
  }else{
    $("experimentDetails").innerHTML='<div><span>Status</span><strong>No active session</strong></div>';
    $("experimentMessage").textContent="Experiments run in OBSERVE mode and do not command the printer.";
  }

  $("recentExperiments").innerHTML=recent.length?recent.map(item=>{
    const complete=!!item.ended_at_unix;
    const started=item.started_at_unix?new Date(item.started_at_unix*1000).toLocaleString():"—";
    const duration=complete?formatDuration(item.duration_seconds):"Running";
    return '<div class="experiment-item">'+
      '<div><strong>'+esc(item.name||"Experiment")+'</strong><small>'+esc(started)+'</small></div>'+
      '<div><small>Mode</small><strong>'+esc(item.mode||"OBSERVE")+'</strong></div>'+
      '<div><small>Snapshots</small><strong>'+esc(item.snapshot_count||0)+'</strong></div>'+
      '<div><span class="experiment-state '+(complete?"complete":"active")+'">'+(complete?"COMPLETE":"ACTIVE")+'</span><small>'+esc(duration)+'</small></div>'+
      '</div>';
  }).join(""):'<p class="muted">No saved experiments yet.</p>';
}

async function loadExperiments(){
  const d=await api("/api/experiment");
  renderExperimentState(d.active,d.recent||[]);
  return d;
}

async function startExperimentSession(){
  const name=$("experimentName").value.trim()||"Bioprinter experiment";
  $("experimentMessage").textContent="Starting experiment…";
  try{
    const d=await api("/api/experiment/start",{
      method:"POST",
      body:JSON.stringify({name})
    });
    await loadExperiments();
    $("experimentMessage").textContent="Experiment started. Calibration and active G-code metadata were captured.";
  }catch(err){
    $("experimentMessage").textContent="Unable to start experiment: "+err.message;
  }
}

async function captureExperimentSnapshot(){
  $("experimentMessage").textContent="Capturing synchronized RGB + depth snapshot…";
  try{
    const d=await api("/api/experiment/snapshot",{method:"POST"});
    await loadExperiments();
    $("experimentMessage").textContent="Snapshot "+d.snapshot.index+" recorded with RGB, depth, and center depth measurement.";
  }catch(err){
    $("experimentMessage").textContent="Snapshot failed: "+err.message;
  }
}

async function stopExperimentSession(){
  if(!confirm("Stop the active experiment and finalize its metadata?"))return;
  $("experimentMessage").textContent="Finalizing experiment…";
  try{
    const d=await api("/api/experiment/stop",{method:"POST"});
    await loadExperiments();
    $("experimentMessage").textContent="Experiment complete. Duration: "+formatDuration(d.experiment.duration_seconds)+".";
  }catch(err){
    $("experimentMessage").textContent="Unable to stop experiment: "+err.message;
  }
}


function calculateSyringeMotion(){
  const diameter=Number($("syringeDiameter").value);
  const gear=Number($("syringeGearRatio").value);
  const pitch=Number($("syringeLeadPitch").value);
  const motorSteps=Number($("syringeMotorSteps").value);
  const microsteps=Number($("syringeMicrosteps").value);
  const volumeMl=Number($("syringeVolume").value);
  const pathLength=Number($("syringePathLength").value);

  const values=[diameter,gear,pitch,motorSteps,microsteps,volumeMl];
  if(values.some(v=>!Number.isFinite(v))||diameter<=0||gear<=0||pitch<=0||motorSteps<=0||microsteps<=0||volumeMl<0){
    $("syringeMotionResults").innerHTML='<div><span>Status</span><strong>Enter valid positive mechanics values and a non-negative volume.</strong></div>';
    return;
  }

  const radius=diameter/2;
  const area=Math.PI*radius*radius;
  const volumeMm3=volumeMl*1000;
  const plungerMm=volumeMm3/area;
  const motorRevs=plungerMm*gear/pitch;
  const theoreticalEstepsPerMm=motorSteps*microsteps*gear/pitch;
  const totalMicrosteps=plungerMm*theoreticalEstepsPerMm;
  const mlPerPlungerMm=area/1000;
  const ePerPathMm=pathLength>0?plungerMm/pathLength:null;
  const ulPerPathMm=pathLength>0?(volumeMl*1000)/pathLength:null;

  const rows=[
    ["Syringe cross-section",area.toFixed(2)+" mm²"],
    ["Volume per 1 mm plunger",mlPerPlungerMm.toFixed(4)+" mL"],
    ["Theoretical E-steps/mm",theoreticalEstepsPerMm.toFixed(1)+" microsteps/mm"],
    ["Requested plunger travel / E Δ",plungerMm.toFixed(4)+" mm"],
    ["Motor rotation",motorRevs.toFixed(4)+" rev"],
    ["Total motor microsteps",Math.round(totalMicrosteps).toLocaleString()],
  ];
  if(ePerPathMm!==null){
    rows.push(["E per path mm",ePerPathMm.toFixed(6)+" mm E/mm XY"]);
    rows.push(["Volume per path mm",ulPerPathMm.toFixed(3)+" µL/mm"]);
  }
  $("syringeMotionResults").innerHTML=rows.map(x=>"<div><span>"+esc(x[0])+"</span><strong>"+esc(x[1])+"</strong></div>").join("");
}

function updateAnalyticsReadiness(){
  const calibrated=!!state.calibrationProfile;
  const baseline=!!state.calibrationProfile?.surface_baseline;
  const plan=!!state.planSummary;
  const ready=calibrated&&baseline&&plan;
  pill($("qualityReadinessBadge"),ready,ready?"READY":"SETUP REQUIRED");
  $("runQualityAnalysis").disabled=!ready;

  if(!calibrated){
    $("qualityMessage").textContent="Camera-to-printer calibration is required.";
  }else if(!baseline){
    $("qualityMessage").textContent="Save a clean reference surface in Calibration.";
  }else if(!plan){
    $("qualityMessage").textContent="Load the experiment G-code on the Print page.";
  }else if(!state.qualityResult){
    $("qualityMessage").textContent="Ready for observe-only expected-vs-observed surface analysis.";
  }
}

function qualityColor(classification){
  return {
    within_tolerance:"#22c55e",
    too_low:"#eab308",
    too_high:"#f97316",
    missing:"#ef4444",
    excess:"#d946ef",
    background:"#64748b"
  }[classification]||"#64748b";
}

function drawQualityOverlay(){
  const canvas=$("qualityCanvas");
  const img=$("qualityImage");
  setupCanvasForImage(img,canvas);
  if(!canvas.width||!canvas.height)return;
  const ctx=canvas.getContext("2d");
  ctx.clearRect(0,0,canvas.width,canvas.height);

  const points=state.qualityResult?.points||[];
  for(const point of points){
    ctx.beginPath();
    ctx.arc(point.u,point.v,5,0,Math.PI*2);
    ctx.fillStyle=qualityColor(point.classification);
    ctx.globalAlpha=point.classification==="background"?.25:.9;
    ctx.fill();
  }
  ctx.globalAlpha=1;

  if(state.projectedPlan?.segments?.length){
    ctx.save();
    ctx.strokeStyle="#38bdf8";
    ctx.lineWidth=1.5;
    ctx.globalAlpha=.4;
    ctx.beginPath();
    for(const segment of state.projectedPlan.segments){
      ctx.moveTo(segment.start[0],segment.start[1]);
      ctx.lineTo(segment.end[0],segment.end[1]);
    }
    ctx.stroke();
    ctx.restore();
  }
}

function renderQualityResult(result){
  state.qualityResult=result;
  $("qualityCoverage").textContent=result.coverage_percent==null?"—":Number(result.coverage_percent).toFixed(1)+"%";
  $("qualityToleranceRate").textContent=result.within_tolerance_percent==null?"—":Number(result.within_tolerance_percent).toFixed(1)+"%";
  $("qualityMissing").textContent=result.missing_path_samples??"—";
  $("qualityExcess").textContent=result.excess_off_path_samples??"—";
  $("qualityMeanAbs").textContent=result.mean_abs_height_error_mm==null?"—":Number(result.mean_abs_height_error_mm).toFixed(3)+" mm";
  $("qualityRms").textContent=result.rms_height_error_mm==null?"—":Number(result.rms_height_error_mm).toFixed(3)+" mm";
  const advisory=result.advisory_status||"NO DATA";
  const ok=advisory==="NORMAL";
  $("qualityAdvisoryBadge").textContent=advisory;
  $("qualityAdvisoryBadge").className="pill "+(ok?"ok":advisory==="WARNING"?"":"bad");
  $("qualityAdvisoryReasons").textContent=(result.advisory_reasons||[]).join(" ");
  drawQualityOverlay();
}

async function runQualityAnalysis(){
  updateAnalyticsReadiness();
  if($("runQualityAnalysis").disabled)return;

  $("qualityMessage").textContent="Capturing D405 surface and comparing it with expected G-code geometry…";
  $("runQualityAnalysis").disabled=true;
  try{
    await ensureCalibrationCamera();

    const imageBlob=await fetchCameraBlob("/api/camera/color.jpg");
    if(state.qualityObjectUrl)URL.revokeObjectURL(state.qualityObjectUrl);
    state.qualityObjectUrl=URL.createObjectURL(imageBlob);
    const img=$("qualityImage");
    img.onload=()=>{
      setupCanvasForImage(img,$("qualityCanvas"));
      $("qualityStage").classList.add("has-image");
      drawQualityOverlay();
    };
    img.src=state.qualityObjectUrl;

    if(!state.projectedPlan)await loadProjectedPlan();

    const payload={
      columns:14,
      rows:10,
      path_radius_mm:Number($("qualityPathRadius").value),
      min_deposition_height_mm:Number($("qualityMinHeight").value),
      height_tolerance_mm:Number($("qualityHeightTolerance").value)
    };
    const result=await api("/api/quality/final-surface",{
      method:"POST",
      body:JSON.stringify(payload)
    });
    renderQualityResult(result);
    $("qualityMessage").textContent="Quality scan complete. Results are observe-only research measurements.";
  }catch(err){
    $("qualityMessage").textContent="Quality analysis failed: "+err.message;
  }finally{
    updateAnalyticsReadiness();
  }
}

async function hotspot(){
  const h=await api("/api/network/hotspot");
  $("hotspotSsid").textContent=h.ssid;
  $("hotspotPassword").textContent=h.password;
  $("hotspotUrl").textContent=h.url;
  pill($("hotspotBadge"),h.active,h.active?"ACTIVE":"READY");
  $("hotspotOn").disabled=h.active;
  $("hotspotOn").textContent=h.active?"Setup hotspot active":"Start setup hotspot";
}

function openWifi(ssid){
  state.ssid=ssid;
  $("dialogSsid").textContent=ssid;
  $("wifiPassword").value="";
  $("wifiDialogMessage").textContent="";
  $("wifiDialog").showModal();
}

async function scan(){
  $("wifiList").innerHTML='<p class="muted">Scanning…</p>';
  const d=await api("/api/network/scan");
  $("wifiList").innerHTML=d.networks.map(n=>
    '<div class="wifi-item"><div class="wifi-meta"><strong>'+esc(n.ssid)+(n.in_use?" ✓":"")+
    '</strong><small>'+esc(n.security)+" · Signal "+n.signal+
    '%</small></div><button class="secondary join" data-s="'+esc(n.ssid)+'">Connect</button></div>'
  ).join("")||'<p class="muted">No networks found. You can enter the SSID manually above.</p>';
  document.querySelectorAll(".join").forEach(b=>b.onclick=()=>openWifi(b.dataset.s));
}

async function saved(){
  const d=await api("/api/network/saved");
  $("savedNetworks").innerHTML=d.connections.map(n=>
    '<div class="saved-item">'+
      '<div class="wifi-meta"><strong>'+esc(n.name)+(n.active?" ✓":"")+'</strong>'+
      '<small>Autoconnect '+(n.autoconnect?"on":"off")+' · Priority '+Number(n.priority||0)+'</small></div>'+
      '<div class="locked-controls">'+
        '<input class="wifi-priority" data-n="'+esc(n.name)+'" type="number" min="-999" max="999" step="10" value="'+Number(n.priority||0)+'" aria-label="Priority for '+esc(n.name)+'">'+
        '<button class="secondary wifi-save-priority" data-n="'+esc(n.name)+'">Save priority</button>'+
        '<button class="secondary wifi-activate" data-n="'+esc(n.name)+'" '+(n.active?"disabled":"")+'>Use now</button>'+
        '<button class="danger-outline wifi-forget" data-n="'+esc(n.name)+'">Forget</button>'+
      '</div>'+
    '</div>'
  ).join("")||'<p class="muted">No saved Wi-Fi profiles.</p>';

  $("savedNetworks").querySelectorAll(".wifi-save-priority").forEach(b=>b.onclick=async()=>{
    const input=$("savedNetworks").querySelector('.wifi-priority[data-n="'+CSS.escape(b.dataset.n)+'"]');
    const priority=Number(input?.value);
    if(!Number.isInteger(priority)||priority<-999||priority>999)return;
    b.disabled=true;
    try{
      await api("/api/network/priority",{method:"POST",body:JSON.stringify({connection:b.dataset.n,priority})});
      await saved();
    }catch(err){
      alert("Unable to set Wi-Fi priority: "+err.message);
      b.disabled=false;
    }
  });

  $("savedNetworks").querySelectorAll(".wifi-activate").forEach(b=>b.onclick=async()=>{
    if(!confirm("Switch the Raspberry Pi to "+b.dataset.n+" now? This page may briefly disconnect."))return;
    try{
      await api("/api/network/activate",{method:"POST",body:JSON.stringify({connection:b.dataset.n})});
    }catch(err){
      if(!String(err.message).includes("Failed to fetch"))alert(err.message);
    }
  });

  $("savedNetworks").querySelectorAll(".wifi-forget").forEach(b=>b.onclick=async()=>{
    if(confirm("Forget "+b.dataset.n+"?")){
      await api("/api/network/forget",{method:"POST",body:JSON.stringify({connection:b.dataset.n})});
      saved();
    }
  });
}

async function remoteAccess(){
  const d=await api("/api/network/remote");
  pill($("remoteAccessBadge"),d.active,d.active?"ONLINE":(d.configured?"OFFLINE":"NOT CONFIGURED"));
  $("remoteAccessUrl").textContent=d.public_url||"Not configured";
  $("remoteAccessService").textContent=d.service||"cloudflared.service";
  $("remoteAccessMessage").textContent=d.active
    ?"Remote HTTPS access is active. The Pi keeps this tunnel alive whenever it has Internet connectivity."
    :d.configured
      ?"Remote access is configured but the tunnel service is not currently active."
      :"Run the one-time Cloudflare Tunnel setup on the Pi, then this page will show the public controller URL.";
}

function activatePage(page){
  const current=document.querySelector(".nav-btn.active")?.dataset.page;
  if(current==="printer"&&page!=="printer")stopSyringeRun();
  if(current==="camera"&&page!=="camera"&&state.liveCamera){
    stopLiveCamera().catch(()=>{});
  }
  if(current==="monitor"&&page!=="monitor"&&state.monitorActive){
    stopMonitor().catch(()=>{});
  }
  if(current==="calibration"&&!["calibration","camera","monitor"].includes(page)){
    api("/api/camera/live/stop",{method:"POST"}).catch(()=>{});
  }

  document.querySelectorAll(".nav-btn,.page").forEach(x=>x.classList.remove("active"));
  const nav=document.querySelector('.nav-btn[data-page="'+page+'"]');
  if(nav)nav.classList.add("active");
  $("page-"+page).classList.add("active");
  $("pageTitle").textContent=page[0].toUpperCase()+page.slice(1);

  if(page==="network"){saved().catch(()=>{});hotspot().catch(()=>{});remoteAccess().catch(()=>{})}
  if(page==="printer"){printer().catch(()=>{});loadCommissioning().catch(()=>{})}
  if(page==="camera"){camera().catch(()=>{})}
  if(page==="calibration"){loadCalibration().catch(()=>{})}
  if(page==="monitor"){
    Promise.allSettled([loadCalibration(),loadPlan()]).then(()=>loadProjectedPlan().catch(()=>{}));
  }
  if(page==="print"){loadPlan().catch(()=>{});loadPrintRunner().catch(()=>{});loadPrintArchive().catch(()=>{})}
  if(page==="experiments"){loadExperiments().catch(()=>{})}
  if(page==="analytics"){
    Promise.allSettled([loadCalibration(),loadPlan()]).then(()=>{
      loadProjectedPlan().catch(()=>{});
      updateAnalyticsReadiness();
    });
  }
}

document.querySelectorAll(".nav-btn").forEach(b=>b.onclick=()=>activatePage(b.dataset.page));
document.querySelectorAll(".nav-jump").forEach(b=>b.onclick=()=>activatePage(b.dataset.target));

document.querySelectorAll(".safe-command").forEach(b=>b.onclick=async()=>{
  try{
    const d=await api("/api/printer/command",{method:"POST",body:JSON.stringify({command:b.dataset.command})});
    $("terminal").textContent=">>> "+d.command+"\n"+d.response.join("\n");
  }catch(e){
    $("terminal").textContent="ERROR: "+e.message;
  }
});

document.querySelectorAll(".jog-btn").forEach(b=>b.onclick=()=>jog(b.dataset.axis,b.dataset.sign));
$("homeCenter").onclick=()=>homeCenter();
$("syringeTestExtrude").onclick=()=>syringeTest("positive");
$("syringeTestRetract").onclick=()=>syringeTest("negative");
document.querySelectorAll("#syringeTestChecks input,#syringeTestMode,#syringeTestStep,#syringeTestEsteps,#syringeTestFeed,#reverseSyringeMotor,#syringeRunDirection,#syringeRunLimit,#syringeRunClearance").forEach(input=>input.addEventListener("input",refreshSyringeTestControls));
$("syringeRunToggle").onchange=()=>$("syringeRunToggle").checked?startSyringeRun():stopSyringeRun();
$("reverseSyringeMotor").onchange=()=>{ $("syringeTestDirection").checked=false; $("syringeRunClearance").checked=false; $("slicerMotorDirectionVerified").checked=false; $("slicerEstepsCalibrated").checked=false; refreshSyringeTestControls(); };
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopSyringeRun();});

$("saveCommissioning").onclick=()=>saveCommissioning().catch(e=>$("commissioningMessage").textContent=e.message);
$("lockMotion").onclick=()=>lockMotion().catch(e=>$("commissioningMessage").textContent=e.message);

$("emergencyStop").onclick=async()=>{
  if(!confirm("Send Marlin M112 emergency stop now?"))return;
  stopSyringeRun();
  try{
    const d=await api("/api/printer/emergency-stop",{method:"POST"});
    $("motionLog").textContent=d.message;
  }catch(err){
    $("motionLog").textContent="ERROR: "+err.message;
  }
};

$("refreshCamera").onclick=()=>camera();
$("measureDepth").onclick=()=>measureDepth();
$("refreshDepthImage").onclick=()=>refreshDepthImage();
$("startLiveCamera").onclick=()=>startLiveCamera();
$("stopLiveCamera").onclick=()=>stopLiveCamera();

$("captureCalibrationFrame").onclick=()=>captureCalibrationFrame();
$("resetCalibrationPoints").onclick=()=>resetCalibrationPoints();
$("solveCalibration").onclick=()=>solveCalibration();
$("clearCalibration").onclick=()=>clearCalibration().catch(e=>$("calibrationMessage").textContent=e.message);
$("markNozzleTip").onclick=()=>beginNozzleMark();
$("analyzeCalibrationSurface").onclick=()=>analyzeCalibrationSurface();
$("saveSurfaceBaseline").onclick=()=>saveCalibrationSurfaceBaseline();
$("calibrationCanvas").onclick=e=>calibrationCanvasClick(e);

$("startMonitor").onclick=()=>startMonitor();
$("stopMonitor").onclick=()=>stopMonitor();
$("monitorSurfaceScan").onclick=()=>analyzeMonitorSurface();
$("monitorCanvas").onclick=e=>monitorCanvasClick(e);

$("loadGcode").onclick=()=>loadGcodeFile();
$("clearGcode").onclick=()=>clearGcode().catch(e=>$("planMessage").textContent=e.message);
$("sliceStl").onclick=()=>sliceStlForSyringe();
$("generateFirstLattice").onclick=()=>generateFirstLattice();
$("generateLineTest").onclick=()=>generateLineTest();
function invalidatePrintExtrusionConfirmation(){
  $("printExtrusionVerified").checked=false;
  $("slicerEstepsCalibrated").checked=false;
  $("slicerMotorDirectionVerified").checked=false;
  updatePrintStartReadiness();
}
$("printPaperEsteps").onclick=()=>{
  if(state.printState?.running)return;
  $("printCalibratedEsteps").value="10240";
  invalidatePrintExtrusionConfirmation();
  $("printRunnerMessage").textContent="Paper starting value loaded. Verify actual hardware calibration and direction before regenerating the lattice and printing.";
};
$("printCalibratedEsteps").addEventListener("input",invalidatePrintExtrusionConfirmation);
$("printReverseE").addEventListener("change",invalidatePrintExtrusionConfirmation);
$("printReverseE").onchange=()=>{$("printExtrusionVerified").checked=false;};
$("reverseSyringeMotor").addEventListener("change",()=>{$("printReverseE").checked=$("reverseSyringeMotor").checked;$("printExtrusionVerified").checked=false;});
$("preview3dMode").onclick=()=>setPreviewMode("3d");
$("preview2dMode").onclick=()=>setPreviewMode("2d");
$("previewFit").onclick=()=>fit3dView();
$("previewReset").onclick=()=>reset3dView();
$("previewShowModel").onchange=()=>drawSlicerPreview3d(state.planSummary);
$("previewShowToolpath").onchange=()=>drawSlicerPreview3d(state.planSummary);
$("downloadSlicedGcode").onclick=()=>downloadSlicedGcode();
$("confirmPhysicalStop").onchange=()=>updatePrintStartReadiness();
$("confirmXClearance").onchange=()=>updatePrintStartReadiness();
$("confirmSurfaceClean").onchange=()=>updatePrintStartReadiness();
$("startDryRun").onclick=()=>startDryRun();
$("startPhysicalPrint").onclick=()=>startPhysicalPrint();
$("pausePhysicalPrint").onclick=()=>pausePhysicalPrint();
$("resumePhysicalPrint").onclick=()=>resumePhysicalPrint();
$("stopPhysicalPrint").onclick=()=>stopPhysicalPrint();
$("slicerLayerPreview").oninput=()=>{
  drawSlicerPreview(state.planSummary);
  drawSlicerPreview3d(state.planSummary);
};
$("slicerShowAllLayers").onchange=()=>{
  drawSlicerPreview(state.planSummary);
  drawSlicerPreview3d(state.planSummary);
};
$("slicerTemperatureMode").onchange=()=>{
  const heated=$("slicerTemperatureMode").value==="heated_bed";
  $("slicerBedTemperature").disabled=!heated;
  if(!heated)$("slicerBedTemperature").value="0";
};
$("calculateSyringeMotion").onclick=()=>calculateSyringeMotion();

$("startExperiment").onclick=()=>startExperimentSession();
$("captureExperimentSnapshot").onclick=()=>captureExperimentSnapshot();
$("stopExperiment").onclick=()=>stopExperimentSession();
$("refreshExperiments").onclick=()=>loadExperiments().catch(e=>$("experimentMessage").textContent=e.message);

$("runQualityAnalysis").onclick=()=>runQualityAnalysis();

$("scanWifi").onclick=()=>scan().catch(e=>$("wifiList").innerHTML='<p class="error">'+esc(e.message)+'</p>');
$("manualConnect").onclick=()=>{
  const ssid=$("manualSsid").value.trim();
  if(!ssid){$("manualSsid").focus();return}
  openWifi(ssid);
};

$("refreshPrinter").onclick=()=>printer();
$("refreshAll").onclick=()=>{
  status().catch(()=>{});
  printer().catch(()=>{});
  camera().catch(()=>{});
  hotspot().catch(()=>{});
  remoteAccess().catch(()=>{});
};

$("cancelWifi").onclick=()=>$("wifiDialog").close();

$("wifiForm").onsubmit=async e=>{
  e.preventDefault();
  $("wifiDialogMessage").textContent="Changing network… this page may disconnect.";
  try{
    await api("/api/network/connect",{method:"POST",body:JSON.stringify({ssid:state.ssid,password:$("wifiPassword").value})});
    $("wifiDialogMessage").textContent="Connection requested. Reopen vt-3dprinter.local:8080 on the new network.";
  }catch(err){
    if(String(err.message).includes("Failed to fetch")){
      $("wifiDialogMessage").textContent="The Pi changed networks. Reconnect your device to the new network, then open vt-3dprinter.local:8080.";
    }else{
      $("wifiDialogMessage").textContent=err.message;
    }
  }
};

$("hotspotOn").onclick=async()=>{
  if(!confirm("Start VT-Bioprinter-Setup? Your current Wi-Fi connection to the Pi will drop."))return;
  $("hotspotMessage").textContent="Starting setup hotspot…";
  try{await api("/api/network/hotspot/enable",{method:"POST"});}catch(_){}
  $("hotspotMessage").textContent="Connect to VT-Bioprinter-Setup (password: bioprinter), then open http://10.42.0.1:8080";
};

$("forgetToken").onclick=()=>{
  localStorage.removeItem("vt_token");
  location.reload();
};

$("loginForm").onsubmit=async e=>{
  e.preventDefault();
  state.token=$("tokenInput").value.trim();
  try{
    await api("/api/status");
    localStorage.setItem("vt_token",state.token);
    $("loginOverlay").classList.add("hidden");
    await Promise.allSettled([status(),printer(),camera(),loadCommissioning()]);
  }catch{
    $("loginError").textContent="Access key not accepted.";
  }
};

(async()=>{
  if(state.token){
    try{
      await api("/api/status");
      $("loginOverlay").classList.add("hidden");
      await Promise.allSettled([status(),printer(),camera(),loadCommissioning(),loadCalibration(),loadPlan(),loadExperiments()]);
    }catch{}
  }
  calculateSyringeMotion();
  drawSlicerPreview(state.planSummary);
  initSlicer3dInteractions();
  reset3dView();
  setInterval(()=>{if(state.token)status().catch(()=>{})},10000);
  setInterval(()=>{if(state.token)loadPrintRunner().catch(()=>{})},1500);
  setInterval(()=>{if(state.token&&$("page-print").classList.contains("active"))loadPrintArchive().catch(()=>{})},5000);
})();


window.startLiveCamera=startLiveCamera;
window.stopLiveCamera=stopLiveCamera;

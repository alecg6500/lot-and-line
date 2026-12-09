'use strict';
const byId = id => document.getElementById(id);
const canvas = byId('drawing');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;
const drawingDensity = 2;
canvas.width = W * drawingDensity;
canvas.height = H * drawingDensity;
const colors = {heated:['#a5d8be','#175141'],garage:['#b8d0db','#30586e'],front_covered:['#ead2a8','#765524'],rear_covered:['#ead2a8','#765524']};
const captions = {heated:'Heated',garage:'Garage',front_covered:'Front covered',rear_covered:'Rear covered'};
let survey = null, source = null, pdf = null, page = 1, loading = false, request = 0;
let surveyRequired = false;
let boundary = [], draft = [], points = [], pxPerFoot = null, anchor = null, angle = 0;
let selected = null, brief = null, view = 'lot', mode = '', note = '';
let refreshQueued = false;
let concepts = [];
let surveyAnalysis = null;
let siteInputs = {constraints:[],access:[]};
let siteDraft = [], placementCheck = null;
const fitCamera = () => ({scale:1,x:0,y:0});
const cameras = {lot:fitCamera(),plan:fitCamera()};
const zoomLevels = [1,1.25,1.5,2,2.5,3,4,5,6];
let panMode = false, drag = null;
const tourRooms = {
  arrival:['outside','living'],
  service:['garage','kitchen'],
  suite:['laundry','primary_bed'],
  outdoor:['living','rear_covered']
};
const roomNames = {
  front_covered:'Front porch',rear_covered:'Rear patio',garage:'Garage',entry:'Entry',
  primary_bed:'Primary bedroom',primary_bath:'Primary bath',mini_bed:'Guest suite',
  mini_bath:'Guest bath',mini_closet:'Guest closet',mud:'Mudroom',
  cross_hall:'Entry hall',bedroom_hall:'Bedroom hall',
  primary_closet:'Walk-in closet',primary_hall:'Primary suite hall',arrival_hall:'Foyer hall',
  closet_his:'Closet 1',closet_hers:'Closet 2'
};
const roomName = id => roomNames[id] || id.replace(/^bed_/, 'bedroom_').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
const roomColor = group => ({arrival:'#faf2e3',public:'#eaf2ed',primary:'#eeedf5',service:'#ebf1f6'})[group] || '#f6f2eb';
let planTour = [];

function queueRender() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {refreshQueued = false; render();});
}
function polygon(ring, color, stroke, width = 1.5) {
  if (!ring.length) return;
  ctx.beginPath(); ctx.moveTo(...ring[0]);
  ring.slice(1).forEach(p => ctx.lineTo(...p));
  ctx.closePath();
  if (color) { ctx.fillStyle = color; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}
function label(value,x,y,size=14,color='#254e40',align='left') {
  ctx.fillStyle=color; ctx.font=size+'px system-ui'; ctx.textAlign=align; ctx.fillText(value,x,y);
}
function line(a,b,color='#46695a',width=1) {
  ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
}
function demoDrawing() {
  ctx.fillStyle='#f6f7f1';ctx.fillRect(0,0,W,H);
  for(let x=20;x<W;x+=25) line([x,0],[x,H],'#e6eae0');
  for(let y=0;y<H;y+=25) line([0,y],[W,y],'#e6eae0');
  polygon([[35,0],[112,0],[132,650],[45,650]],'#e1e6de','#b9c6ba');
  ctx.setLineDash([10,11]);line([75,0],[89,650],'#8c9e91',2);ctx.setLineDash([]);
  ctx.save();ctx.translate(64,425);ctx.rotate(-Math.PI/2);label('CEDAR RIDGE ROAD',0,0,13);ctx.restore();
  for(let i=0;i<13;i++) {
    const y=40+i*48;
    ctx.beginPath();ctx.moveTo(133,y);
    ctx.bezierCurveTo(395,y-99,632,y+116,995,y-20);
    ctx.lineWidth=1.4;ctx.strokeStyle='#b0beb0';ctx.stroke();
  }
  label('SAMPLE SURVEY',153,47,15);
  label('Illustrative contours',153,67,12);
  line([948,90],[948,50],'#345d4c',2);
  polygon([[948,44],[943,57],[953,57]],'#345d4c');label('N',948,37,13,'#345d4c','center');
}
function displayRect(im) {
  const scale=Math.min(W/im.width,H/im.height);
  return [(W-im.width*scale)/2,(H-im.height*scale)/2,im.width*scale,im.height*scale];
}
function centerOfTemplate(template) {
  const points=template.footprints.flatMap(f=>f.polygon_ft);
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  return [(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2];
}
function projectPoint(point,origin,rotation,scale,center) {
  const radians=rotation*Math.PI/180, x=(point[0]-center[0])*scale, y=(center[1]-point[1])*scale;
  return [origin[0]+x*Math.cos(radians)-y*Math.sin(radians),origin[1]+x*Math.sin(radians)+y*Math.cos(radians)];
}
function drawTemplate(origin,rotation,scale,showRooms) {
  const template=selected.template, center=centerOfTemplate(template);
  const project=p=>projectPoint(p,origin,rotation,scale,center);
  template.footprints.forEach(f=>{
    const [fill,stroke]=colors[f.id];
    ctx.globalAlpha=showRooms?1:0.58;
    const planFill={heated:'#f1f2f0',garage:'#e8eef2',front_covered:'#f9efd9',rear_covered:'#f9efd9'};
    polygon(f.polygon_ft.map(project),showRooms?planFill[f.id]:fill,null);
    ctx.globalAlpha=1;
    polygon(f.polygon_ft.map(project),null,showRooms?'#31433d':stroke,showRooms?(f.id==='heated'?3:1.7):2.5);
  });
  if(!showRooms)return;
  for(const room of template.rooms){
    const ring=room.polygon_ft.map(project);
    const active=planTour.includes(room.id);
    ctx.setLineDash(active?[]:[4,2]);
    polygon(ring,roomColor(room.group),active?'#9d591c':'#87938c',active?2.2:1);
    ctx.setLineDash([]);
  }
  for(const room of template.rooms){
    const [x,y]=project(room.center_ft);
    const ring=room.polygon_ft.map(project);
    const width=Math.max(...ring.map(p=>p[0]))-Math.min(...ring.map(p=>p[0]));
    const height=Math.max(...ring.map(p=>p[1]))-Math.min(...ring.map(p=>p[1]));
    const size=Math.min(15, Math.max(10,scale*2.2));
    const lines=width<size*7&&height>=size*3 ? roomName(room.id).split(' ') : [roomName(room.id)];
    ctx.font='600 '+size+'px system-ui';
    ctx.fillStyle='#203a32';ctx.textAlign='center';
    const dimensions=rectangularSpans(room.polygon_ft);
    const showDimensions=dimensions&&height>(lines.length+1)*size+9;
    const start=y-(lines.length-1+(showDimensions?1:0))*size*.5;
    lines.forEach((value,i)=>ctx.fillText(value,x,start+size*i+size*.3,Math.max(14,width-5)));
    if(showDimensions){
      ctx.font='11px system-ui';
      ctx.fillText(dimensions.map(formatFeet).join(' × '),x,start+size*lines.length+2,Math.max(14,width-5));
    }
  }
  for(const footprint of template.footprints.filter(f=>f.id!=='heated')){
    const [x,y]=footprintLabelPoint(footprint.polygon_ft.map(project));
    label(roomName(footprint.id),x,y+5,16,'#254e40','center');
  }
}
function footprintLabelPoint(ring){
  const ys=ring.map(p=>p[1]), top=Math.min(...ys), bottom=Math.max(...ys);
  let bestWidth=0, center=ring[0];
  for(const step of [6,5,7,4,8,3,9,2,10,1,11]){
    const y=top+(bottom-top)*step/12;
    const crossings=[];
    ring.forEach(([x1,y1],i)=>{
      const [x2,y2]=ring[(i+1)%ring.length];
      if((y1>y)!==(y2>y))crossings.push(x1+(x2-x1)*(y-y1)/(y2-y1));
    });
    crossings.sort((a,b)=>a-b);
    for(let i=0;i<crossings.length;i+=2){
      const width=crossings[i+1]-crossings[i];
      if(width>bestWidth+.01){
        bestWidth=width;
        center=[(crossings[i]+crossings[i+1])/2,y];
      }
    }
  }
  return center;
}
function rectangularSpans(ring){
  const xs=ring.map(p=>p[0]), ys=ring.map(p=>p[1]);
  const width=Math.max(...xs)-Math.min(...xs), height=Math.max(...ys)-Math.min(...ys);
  const area=Math.abs(ring.reduce((sum,[x,y],i)=>{
    const [nextX,nextY]=ring[(i+1)%ring.length];
    return sum+x*nextY-y*nextX;
  },0))/2;
  return Math.abs(area-width*height)<.01?[width,height]:null;
}
function formatFeet(feet){
  const inches=Math.round(feet*4)*3;
  return Math.floor(inches/12)+'′'+(inches%12?' '+inches%12+'″':'');
}
function drawTourMarkers(project, template) {
  planTour.forEach((id,i)=>{
    const room=template.rooms.find(r=>r.id===id);
    const footprint=template.footprints.find(f=>f.id===id);
    const ring=(room?.polygon_ft||footprint.polygon_ft).map(project);
    const [x,y]=room?project(room.center_ft):footprintLabelPoint(ring);
    const top=Math.min(...ring.map(point=>point[1]));
    const markerY=Math.min(y-10,top+10);
    ctx.beginPath();ctx.arc(x,markerY,9,0,Math.PI*2);ctx.fillStyle='#914b17';ctx.fill();
    label(String(i+1),x,markerY+4,12,'#fff','center');
  });
}
function drawPlanView() {
  ctx.fillStyle='#fafbf9';ctx.fillRect(0,0,W,H);
  if(!selected) { label('Select a library plan to preview its layout.',W/2,H/2,18,'#254e40','center'); return; }
  const template=selected.template, center=centerOfTemplate(template);
  const points=template.footprints.flatMap(f=>f.polygon_ft);
  const sx=Math.max(...points.map(p=>Math.abs(p[0]-center[0])));
  const sy=Math.max(...points.map(p=>Math.abs(p[1]-center[1])));
  const scale=Math.min(431/sx,274/sy);
  const origin=[W/2,H/2];
  const grid=scale*5;
  for(let x=origin[0]%grid;x<W;x+=grid)line([x,0],[x,H],'#ebefeb');
  for(let y=origin[1]%grid;y<H;y+=grid)line([0,y],[W,y],'#ebefeb');
  drawTemplate(origin,0,scale,true);
  const project=p=>projectPoint(p,origin,0,scale,center);
  if(byId('show-clearances').checked){
    ctx.setLineDash([4,3]);
    for(const zone of template.furnishing_zones||[]){
      polygon(zone.polygon_ft.map(project),'#537a9a1c','#59758b',1.1);
    }
    ctx.setLineDash([]);
  }
  for(const opening of template.access_graph||[]){
    if(!opening.segment)continue;
    const [a,b]=opening.segment.map(project);
    line(a,b,'#fff',4);
    line(a,b,'#59758b',1.5);
  }
  drawTourMarkers(project,template);
  drawPlanDimensions(origin,sx,sy,scale);
  return scale;
}
function drawPlanDimensions([x,y],halfWidth,halfDepth,scale){
  const left=x-halfWidth*scale, right=x+halfWidth*scale;
  const top=y-halfDepth*scale, bottom=y+halfDepth*scale;
  const rulerY=top-18, rulerX=right+20, ink='#65746e';
  line([left,rulerY],[right,rulerY],ink);
  for(const edge of [left,right])line([edge,rulerY-5],[edge,top-4],ink);
  line([rulerX,top],[rulerX,bottom],ink);
  for(const edge of [top,bottom])line([right+5,edge],[rulerX+5,edge],ink);
  label(formatFeet(halfWidth*2)+' overall',x,rulerY-7,12,ink,'center');
  ctx.save();ctx.translate(rulerX+15,y);ctx.rotate(-Math.PI/2);
  label(formatFeet(halfDepth*2)+' overall',0,0,12,ink,'center');
  ctx.restore();
}
function drawScale(x,y,scale){
  const ft=[50,20,10,5,2,1].find(value=>value*scale<=150)||0.5, end=x+scale*ft;
  ctx.fillStyle='#fffffff2';ctx.fillRect(x-8,y-11,Math.max(53,end-x+16),38);
  line([x,y],[end,y],'#254e40',2);line([x,y-4],[x,y+4]);line([end,y-4],[end,y+4]);
  label(ft+' ft',x,y+20,12);
}
function renderDrawing(camera=cameras[view]) {
  ctx.setTransform(drawingDensity,0,0,drawingDensity,0,0);
  ctx.fillStyle='#e9eee8';ctx.fillRect(0,0,W,H);
  ctx.translate(camera.x,camera.y);
  ctx.scale(camera.scale,camera.scale);
  let scale;
  if(view==='plan') scale=drawPlanView();
  else {
    ctx.fillStyle='#e9eee8';ctx.fillRect(0,0,W,H);
    if(!survey) label('Open a survey or load the sample to start.',W/2,H/2,18,'#254e40','center');
    else if(survey==='demo') demoDrawing();
    else ctx.drawImage(survey,...displayRect(survey));
    if(boundary.length) {
      ctx.setLineDash([9,5]);polygon(boundary,'#d8ecdf3d','#245d46',2.5);ctx.setLineDash([]);
    }
    for(const zone of siteInputs.constraints){
      ctx.setLineDash([4,3]);polygon(zone.ring,'#d0613a28','#a6492d',1.5);ctx.setLineDash([]);
    }
    if(selected&&pxPerFoot&&anchor) drawTemplate(anchor,angle,pxPerFoot,false);
    ctx.setLineDash([6,4]);
    siteInputs.access.slice(1).forEach((point,i)=>line(siteInputs.access[i],point,'#495e81',2.5));
    if(placementCheck?.driveway){
      const route=placementCheck.driveway.points;
      route.slice(siteInputs.access.length).forEach((point,i)=>line(route[siteInputs.access.length+i-1],point,'#195c9b',3));
    }
    ctx.setLineDash([]);
    if(surveyAnalysis?.status==='needs_review'&&mode==='place'&&!surveyAnalysis.manual_scale){
      const measurement=surveyAnalysis.dimensions[0];
      line(measurement.start,measurement.end,'#a2541b',3);
      for(const [x,y] of [measurement.start,measurement.end]){
        ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fillStyle='#a2541b';ctx.fill();
      }
    }
    scale=pxPerFoot;
    const edits=mode==='boundary'?draft:mode==='scale'?points:['constraint','access'].includes(mode)?siteDraft:[];
    edits.forEach((p,i)=>{
      if(i)line(edits[i-1],p,'#9c521b',2);
      ctx.beginPath();ctx.arc(...p,5,0,Math.PI*2);ctx.fillStyle='#9c521b';ctx.fill();
    });
  }
  ctx.setTransform(drawingDensity,0,0,drawingDensity,0,0);
  if(scale)drawScale(25,H-34,scale*camera.scale);
}
function updatePlanTour(){
  const template=view==='plan'&&selected?.template;
  byId('planflow').hidden=!template;
  const tour=tourRooms[byId('plantour').value];
  const available=template?[...template.rooms,...template.footprints].map(item=>item.id):[];
  const endpoints=tour?.map(id=>id==='outside'?'front_covered':id);
  planTour=(template&&endpoints?conceptEngine.walkRoute(template,...endpoints):[]).filter(id=>available.includes(id));
  byId('toursequence').textContent=planTour.length
    ?planTour.map((id,i)=>(i+1)+'. '+roomName(id)).join(' → ')
    :template&&tour?'This concept has no proposed route between these spaces.':'';
}
function updateDrawingControls(){
  const camera=cameras[view];
  const canZoom=view==='lot'?Boolean(survey):Boolean(selected);
  const level=String(Math.round(camera.scale*100))+'%';
  if(byId('zoomlevel').textContent!==level)byId('zoomlevel').textContent=level;
  byId('zoomout').disabled=camera.scale===1;
  byId('zoomin').disabled=!canZoom||camera.scale===zoomLevels.at(-1);
  byId('zoomfit').disabled=camera.scale===1;
  byId('zoompan').disabled=camera.scale===1;
  byId('zoompan').setAttribute('aria-pressed',panMode);
  byId('clearance-label').hidden=view!=='plan'||!selected;
  canvas.classList.toggle('panning',panMode);
}
function constrainCamera(camera){
  camera.x=Math.max(W*(1-camera.scale),Math.min(0,camera.x));
  camera.y=Math.max(H*(1-camera.scale),Math.min(0,camera.y));
}
function changeZoom(direction){
  const camera=cameras[view];
  const scale=zoomLevels[zoomLevels.indexOf(camera.scale)+direction];
  if(!scale)return;
  const ratio=scale/camera.scale;
  camera.x=W/2-(W/2-camera.x)*ratio;
  camera.y=H/2-(H/2-camera.y)*ratio;
  camera.scale=scale;
  constrainCamera(camera);
  if(scale===1)panMode=false;
  render();
}
function drawingPoint(event){
  const rect=canvas.getBoundingClientRect();
  return [(event.clientX-rect.left)*W/rect.width,(event.clientY-rect.top)*H/rect.height];
}
function render() {
  updatePlanTour();
  renderDrawing();
  updateDrawingControls();
  const instructions={
    constraint:'Click around the area to keep clear of structures, then save the outline.',
    access:'Start at the road entry, then follow the known driveway toward the house area. Add a point at each bend and save.',
    scale:'Click two points with a known distance, then enter the distance in feet.',
    boundary:'Click around the property line in order. Close boundary when finished.',
    place:'Click the drawing to place the plan. Arrow keys nudge it when the drawing is focused.'
  };
  byId('hint').textContent=panMode?'Drag the drawing or use arrow keys while it is focused. Select Pan again to return to editing.'
    :view==='plan'
    ?(selected?'Dimensions are approximate spans of this drawing. Gray space inside the footprint has no labeled room trace.':'Find a starting plan from the project brief.')
    :note||instructions[mode]||(!survey?'Survey files stay in this browser.':!pxPerFoot?'Set a scale using a labeled survey dimension.':!boundary.length?'Trace the boundary to check placement.':'Placement checks use the traced property line. Setbacks and terrain require review.');
  updateSurveySetup();
  surveyAnalyzer.update();
  byId('surveyauto').hidden ||= view!=='lot';
  byId('lottools').hidden=view!=='lot';
  byId('legend').hidden=!selected;
  byId('activeplan').textContent=selected?selected.name:'';
  byId('anglelabel').hidden=view!=='lot'||!selected||!pxPerFoot;
  byId('angle').value=angle;
  byId('angle').disabled=!anchor;
  byId('calibration').hidden=view!=='lot'||mode!=='scale';
  byId('trace').hidden=view!=='lot'||mode!=='boundary';
  byId('applyscale').disabled=points.length!==2;
  canvas.style.cursor=!panMode&&view==='lot'&&survey&&(mode==='scale'||mode==='boundary')?'crosshair':'';
  byId('undo').disabled=!draft.length;
  byId('close').disabled=draft.length<3;
  const siteEditing=view==='lot'&&['constraint','access'].includes(mode);
  byId('siteedit').hidden=!siteEditing;
  byId('constraintlabel').hidden=mode!=='constraint';
  byId('constraintdrive').hidden=mode!=='constraint';
  byId('siteundo').disabled=!siteDraft.length;
  byId('sitesave').disabled=siteDraft.length<(mode==='constraint'?3:2);
  byId('constraint').disabled=!survey||!pxPerFoot||!boundary.length;
  byId('access').disabled=byId('constraint').disabled;
  for(const id of ['scale','boundary','place','fit','constraint','access']) byId(id).classList.toggle('active',mode===id);
  byId('scale').disabled=!survey;
  byId('boundary').disabled=!survey;
  byId('place').disabled=!survey||!pxPerFoot||!selected;
  byId('fit').disabled=!pxPerFoot||!selected||!boundary.length;
  byId('result').hidden=!selected;
  if(selected) displayResult();
}
function updateSurveySetup(){
  byId('surveysetup').hidden=loading||!survey||(pxPerFoot&&boundary.length>0);
  const title=byId('setuptitle'), message=byId('setuptext');
  if(!pxPerFoot){
    title.textContent='Step 1 of 2 · Set the survey scale';
    message.textContent=points.length===2
      ?'Enter the printed distance between your two points in feet, then select Apply scale.'
      :'Click both ends of a dimension printed on the survey. Each upload needs its own scale.';
  }else{
    title.textContent='Step 2 of 2 · Trace the property line';
    message.textContent='Click the property corners in order, then select Close boundary. The app will place the concept automatically. '+(draft.length?draft.length+' points marked.':'');
  }
}
function resetSurvey(){
  cameras.lot=fitCamera();
  panMode=false;
  drag=null;
  surveyAnalysis=null;
  siteInputs={constraints:[],access:[]};siteDraft=[];placementCheck=null;
  surveyAnalyzer.invalidate();
  boundary=[];draft=[];points=[];pxPerFoot=null;anchor=null;angle=0;mode=survey&&survey!=='demo'?'scale':'';note='';view='lot';
  byId('feet').value='';
  updateTabs();
  if(brief)generateConcept();
}
function setView(next){view=next;panMode=false;drag=null;note='';updateTabs();render();}
function updateTabs() {
  byId('lotview').setAttribute('aria-pressed',view==='lot');
  byId('planview').setAttribute('aria-pressed',view==='plan');
}
function showError(message=''){
  byId('error').textContent=message;
  byId('error').hidden=!message;
}
async function renderPage(target,token){
  const doc=pdf;
  const pdfPage=await doc.getPage(target);
  const size=pdfPage.getViewport({scale:1}); const viewport=pdfPage.getViewport({scale:Math.min(2400/size.width,1800/size.height)});
  const surface=document.createElement('canvas');
  surface.width=Math.ceil(viewport.width);surface.height=Math.ceil(viewport.height);
  await pdfPage.render({canvas:surface,viewport}).promise;
  if(token!==request)return;
  survey=surface; page=target; resetSurvey();
  byId('pdfpages').hidden=doc.numPages===1;
  byId('pagenum').textContent='Page '+page+' of '+doc.numPages;
  byId('prev').disabled=page===1;byId('next').disabled=page===doc.numPages;
}
async function openFile(file){
  const token=++request;
  surveyRequired=true;
  if(pdf)pdf.destroy().catch(()=>{});
  loading=true;survey=null;source=null;pdf=null;resetSurvey();showError();render();
  byId('pdfpages').hidden=true;
  byId('filename').textContent='Opening '+file.name+'…';
  try {
    if(file.size>50*1024*1024)throw Error('Choose a file under 50 MB.');
    if(file.type==='application/pdf'||/\.pdf$/i.test(file.name)){
      const engine=await window.loadSurveyPdf();
      const data=await file.arrayBuffer();
      const doc=await engine.getDocument({data,isEvalSupported:false,useWasm:false,disableFontFace:true}).promise;
      if(token!==request){await doc.destroy();return;}
      pdf=doc;await renderPage(1,token);
    } else {
      const bitmap=await createImageBitmap(file);
      if(token!==request){bitmap.close();return;}
      survey=bitmap;
      resetSurvey();
    }
    if(token!==request)return;
    source={name:file.name,kind:pdf?'pdf':'image'};
    byId('filename').textContent=file.name;
  } catch(error){
    if(token!==request)return;
    showError('Could not open this survey. '+error.message);
    byId('filename').textContent='Choose a PDF or image';
  } finally{if(token===request){loading=false;render();}}
}
async function changePage(step){
  if(loading||!pdf||page+step<1||page+step>pdf.numPages)return;
  const token=request;
  loading=true;showError();
  try{await renderPage(page+step,token);}catch(error){if(token===request)showError('Could not render page. '+error.message);}
  finally{if(token===request){loading=false;render();}}
}
function loadDemo(){
  surveyRequired=false;
  request++; loading=false;if(pdf)pdf.destroy().catch(()=>{});pdf=null;page=1;survey='demo';resetSurvey();showError();
  source={name:'Cedar Ridge sample survey',kind:'sample'};
  byId('filename').textContent=source.name;
  byId('pdfpages').hidden=true;
  boundary=[[135,122],[695,87],[917,217],[879,528],[715,583],[155,526]];
  pxPerFoot=3.8;
  if(brief) generateConcept();
  render();
}
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
function onSegment(p,a,b) {
  return Math.abs(cross(sub(b,a),sub(p,a)))<.01 &&
    p[0]>=Math.min(a[0],b[0])-.001 && p[0]<=Math.max(a[0],b[0])+.001 &&
    p[1]>=Math.min(a[1],b[1])-.001 && p[1]<=Math.max(a[1],b[1])+.001;
}
function hit(a,b,c,d) {
  const v=sub(b,a),w=sub(d,c),div=cross(v,w);
  if(Math.abs(div)<1e-8)return null;
  const t=cross(sub(c,a),w)/div,u=cross(sub(c,a),v)/div;
  return t>=0&&t<=1&&u>=0&&u<=1?t:null;
}
function inPolygon(p,ring){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[j],b=ring[i];
    if(onSegment(p,a,b))return true;
    if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
  }
  return inside;
}
function validateBoundary(ring){
  if(ring.length<3)return false;
  let area=0;
  for(let i=0;i<ring.length;i++){
    const a=ring[i],b=ring[(i+1)%ring.length];
    if(Math.hypot(...sub(b,a))<2)return false;
    area+=cross(a,b);
    for(let j=i+2;j<ring.length;j++){
      if(i===0&&j===ring.length-1)continue;
      const c=ring[j],d=ring[(j+1)%ring.length];
      if(hit(a,b,c,d)!==null||onSegment(c,a,b)||onSegment(d,a,b)||onSegment(a,c,d)||onSegment(b,c,d))return false;
    }
  }
  return Math.abs(area)>20;
}
function ringFits(ring,lot){
  return ring.every((a,i)=>{
    if(!inPolygon(a,lot))return false;
    const b=ring[(i+1)%ring.length], times=[0,1];
    lot.forEach((c,j)=>{
      const t=hit(a,b,c,lot[(j+1)%lot.length]);
      if(t!==null)times.push(t);
      if(onSegment(c,a,b)){
        const dx=b[0]-a[0],dy=b[1]-a[1];
        if(dx||dy)times.push(Math.abs(dx)>Math.abs(dy)?(c[0]-a[0])/dx:(c[1]-a[1])/dy);
      }
    });
    times.sort((a,b)=>a-b);
    return times.slice(1).every((t,j)=>{
      const mid=(t+times[j])/2;
      return inPolygon([a[0]+(b[0]-a[0])*mid,a[1]+(b[1]-a[1])*mid],lot);
    });
  });
}
function fits(origin,rotation) {
  const center=centerOfTemplate(selected.template);
  return selected.template.footprints.every(f=>ringFits(f.polygon_ft.map(p=>projectPoint(p,origin,rotation,pxPerFoot,center)),boundary));
}
function autoPlace(){
  if(!selected||!pxPerFoot||!boundary.length)return;
  const placement=selected.placement;
  anchor=placement?placement.anchor.slice():null;
  angle=placement?placement.rotation:0;
  mode='place';
  placementNote();
  if(!placement)note='No placement cleared the traced property line and marked exclusions. Open Floor plan to review the concept.';
}
function programDiff(plan){
  return ['bedrooms','full_baths','half_baths','stories'].filter(k=>plan.program[k]!==brief[k]);
}
function selectPlan(id){
  selected=concepts.find(p=>p.id===id)||null;
  note='';
  placementCheck=null;
  if(boundary.length&&pxPerFoot)autoPlace();
  else if(survey&&pxPerFoot){
    anchor=anchor||[W/2,H/2];
    if(mode!=='boundary'&&mode!=='scale')mode='boundary';
  }
  else if(!survey)setView('plan');
  render();
}
function generateConcept(){
  if(surveyRequired&&(!pxPerFoot||!boundary.length)){
    concepts=[];
    byId('candidate').replaceChildren();
    selected=null;
    render();
    return;
  }
  concepts=conceptEngine.generate(window.PLAN_LIBRARY,brief,boundary,pxPerFoot,siteInputs);
  const picker=byId('candidate');
  const siteLabel={inside_trace:' · fits the trace',no_fit_found:' · no fit found',awaiting_survey:''};
  picker.replaceChildren(...concepts.map(p=>new Option(
    p.name+siteLabel[p.siteStatus]+(p.issues.length?' · layout issues':'')+(siteInputs.access.length&&p.placement?(p.placement.driveway?' · driveway found':' · driveway unresolved'):'')+(programDiff(p).length?' · program differs':''),p.id)));
  selectPlan(picker.value);
}
function displayLayoutChecks(){
  const items=selected.issues.map(issue=>issue.message);
  if(programDiff(selected).length)items.push('The floor count in the brief exceeds one-story generation.');
  if(selected.siteStatus==='awaiting_survey')items.push('Site fit is pending survey setup.');
  if(selected.siteStatus==='no_fit_found'&&!placementCheck?.inside)items.push('The search found no footprint placement inside the traced boundary and outside marked exclusions.');
  if(placementCheck&&!placementCheck.inside)items.push('The current footprint crosses the property line.');
  if(placementCheck?.conflicts.length)items.push('The current footprint crosses marked exclusions: '+placementCheck.conflicts.join(', ')+'.');
  if(siteInputs.access.length&&!(placementCheck?.driveway||(!placementCheck&&selected.placement?.driveway))){
    items.push('No driveway approach was found along the marked access in the tested routes.');
  }
  const pending=selected.siteStatus==='awaiting_survey';
  byId('layout-check-status').textContent=items.length
    ?pending&&items.length===1?'Layout checks passed. Site fit is pending.':'Needs review before recommendation.'
    :'Passed the prototype layout and site checks.';
  if(!items.length)items.push('Openings, hall widths, clearance zones and parking bays meet the generator’s concept targets.');
  for(const route of selected.dailyRoutes){
    if(route.spaces.length)items.push(route.spaces.map(roomName).join(' → '));
  }
  if(!siteInputs.access.length)items.push('Driveway fit is untested. Add a survey access guide to screen it.');
  const listItem=text=>{
    const item=document.createElement('li');
    item.textContent=text;
    return item;
  };
  byId('layout-check-list').replaceChildren(...items.map(listItem));
  byId('reference-check-list').replaceChildren(...selected.precedent.map(rule=>listItem(
    rule.label+' · '+(rule.met?'Met':'Needs review')+' · '+
    (rule.sources.length?'Observed in '+rule.sources.join(', '):'No documented match in the traced references')+'.'
  )));
}
function displayResult(){
  const panel=byId('result');panel.hidden=false;
  byId('chosen').textContent=selected?selected.name:'No editable concept';
  const stats=byId('stats'); stats.replaceChildren();
  if(!selected)return;
  displayLayoutChecks();
  for(const f of selected.template.footprints){
    const cell=document.createElement('div'),name=document.createElement('span'),value=document.createElement('strong');
    name.textContent=captions[f.id];value.textContent=Math.round(f.derived_area_sqft).toLocaleString()+' sq ft';
    cell.append(name,value);stats.append(cell);
  }
  const heated=selected.template.footprints.find(f=>f.id==='heated').derived_area_sqft;
  const delta=Math.round(heated-brief.heated_sqft);
  const p=selected.program;
  const mismatches=programDiff(selected);
  const sizeText=delta?Math.abs(delta).toLocaleString()+' sq ft '+(delta>0?'above':'below')+' target':'On target to the nearest sq ft';
  byId('assessment').textContent=[p.bedrooms+' beds · '+p.full_baths+' full / '+p.half_baths+' half baths · '+p.stories+(p.stories===1?' story':' stories')+'.',sizeText+'.',mismatches.length?'This concept differs from your brief in '+mismatches.map(k=>k.replaceAll('_',' ')).join(', ')+'.':'',selected.template.status.includes('discrepancies')?'Source dimensions need review.':''].filter(Boolean).join(' ');
  byId('features').textContent=selected.adjustedForLot
    ?'This layout uses a shallower patio and a narrower footprint where room sizes allow to improve site fit.'
    :'New layout generated for the brief. Library examples informed room relationships and patio proportions.';
  const status=selected.siteStatus==='inside_trace'
    ?'The search found about '+Math.floor(selected.placement.clearance_ft)+' ft of clearance to the traced property line.'
    :selected.siteStatus==='no_fit_found'?'No tested placement cleared the property line and marked exclusions.'
    :'Set the survey scale and trace the property line to factor the lot into the recommendation.';
  byId('comparison').textContent=selected.model.records+' archive records informed the design. '+concepts.length+
    ' new layouts were tested'+(selected.siteStatus==='awaiting_survey'?' against the brief. ':' against the brief and lot. ')+status;
  byId('siteassessment').textContent=!boundary.length?'':placementText();
  const zoneList=byId('zone-list');
  zoneList.replaceChildren(...siteInputs.constraints.map((zone,index)=>{
    const li=document.createElement('li'), button=document.createElement('button');
    li.textContent=zone.name+(zone.blocksDriveway?' · also excludes driveways':'')+' ';
    button.textContent='Remove';button.setAttribute('aria-label','Remove '+zone.name);
    button.onclick=()=>{siteInputs.constraints.splice(index,1);generateConcept();};
    li.append(button);return li;
  }));
  byId('clearaccess').hidden=!siteInputs.access.length;
  displayDesignRecommendations();
  const list=byId('patterns');
  list.replaceChildren(...selected.model.patterns.map(pattern=>{
    const li=document.createElement('li');
    li.textContent=pattern.description[0].toUpperCase()+pattern.description.slice(1)+' · also seen in '+pattern.sources.join(', ');
    return li;
  }));
  byId('patternbox').hidden=!list.children.length;
  byId('evidence').textContent='Archive reviewed: '+selected.model.reviewedReferences.join(', ')+'.';

}
function displayDesignRecommendations(){
  const design=selected.design;
  byId('design-reason').textContent=design.family;
  const priority=byId('priority-reason');
  priority.hidden=design.priority_matched===null;
  const alternative=concepts.find(candidate=>candidate.id!==selected.id&&candidate.design.priority_matched);
  let tradeoff='';
  if(alternative){
    if(alternative.siteStatus==='no_fit_found')tradeoff=alternative.name+' has it, but the placement search found no fit.';
    else if(alternative.programDifference>selected.programDifference)tradeoff=alternative.name+' has it, but differs more from the requested room counts.';
    else if(siteInputs.access.length&&!alternative.placement?.driveway)tradeoff=alternative.name+' has it, but its driveway connection is unresolved.';
    else tradeoff=alternative.name+' is an alternative with this feature.';
  }
  priority.textContent=design.priority_matched===null?'':design.priority_label+
    (design.priority_matched?' is represented in this layout.':' is missing from this layout. '+tradeoff);
  const cards=design.recommendations.map(item=>{
    const card=document.createElement('article'),title=document.createElement('h4'),action=document.createElement('strong');
    const text=document.createElement('p'),archive=document.createElement('p');
    title.textContent=item.title;action.textContent=item.decision;text.textContent=item.text;
    archive.className='fine';
    archive.textContent='Archive evidence: '+item.archive.projects+' of '+item.archive.total+' project groups · '+item.archive.precedents.slice(0,4).join(', ');
    card.append(title,action,text,archive);
    if(brief.market_guidance&&item.market.length){
      const links=document.createElement('p');links.className='market-references';
      links.append('Market research: ');
      item.market.forEach((entry,i)=>{
        if(i)links.append(' · ');
        const link=document.createElement('a');link.href=entry.url;link.target='_blank';link.rel='noopener noreferrer';
        link.textContent=entry.name;link.title=entry.scope;links.append(link);
      });
      card.append(links);
    }
    return card;
  });
  byId('decision-cards').replaceChildren(...cards);
}

function submitBrief(event){
  event.preventDefault();
  const f=new FormData(event.currentTarget);
  brief={heated_sqft:+f.get('area'),bedrooms:+f.get('beds'),full_baths:+f.get('baths'),half_baths:+f.get('half'),stories:+f.get('stories'),garage:f.get('garage').trim(),notes:f.get('notes').trim(),design_priority:f.get('priority')||'balanced',market_guidance:f.has('market')};
  if(survey){view='lot';updateTabs();}
  generateConcept();
  if(survey&&(!pxPerFoot||!boundary.length)){
    if(surveyAnalyzer.ready()){
      byId('surveyauto').scrollIntoView({block:'nearest'});
      void surveyAnalyzer.analyzeCurrent();
      return;
    }
    if(!pxPerFoot&&mode!=='scale')beginMode('scale');
    if(pxPerFoot&&mode!=='boundary')beginMode('boundary');
    byId('surveysetup').scrollIntoView({block:'nearest'});
  }
}
function beginMode(next){
  panMode=false;
  mode=next;note='';
  if(next==='scale'){points=[];byId('feet').value='';}
  if(next==='boundary')draft=[];
  if(['constraint','access'].includes(next))siteDraft=[];
  render();
}
function drawClick(event){
  if(panMode||!survey||view!=='lot')return;
  const camera=cameras.lot;
  const [x,y]=drawingPoint(event);
  const p=[(x-camera.x)/camera.scale,(y-camera.y)/camera.scale];
  if(survey!=='demo'){
    const [x,y,w,h]=displayRect(survey);
    if(p[0]<x||p[0]>x+w||p[1]<y||p[1]>y+h)return;
  }
  note='';
  if(mode==='scale'){
    if(points.length===2)points=[];
    points.push(p);
    if(points.length===2)byId('feet').focus({preventScroll:true});
  }
  if(mode==='boundary')draft.push(p);
  if(['constraint','access'].includes(mode))siteDraft.push(p);
  if(mode==='place'&&selected&&pxPerFoot)anchor=p;
  placementNote();
  render();
}
function placementText(){
  if(!placementCheck)return 'Placement is waiting for survey scale and boundary.';
  if(!placementCheck.inside)return 'Part of the footprint extends beyond the traced boundary.';
  if(placementCheck.conflicts.length)return 'Footprint crosses marked exclusions: '+placementCheck.conflicts.join(', ')+'.';
  const zoning=siteInputs.constraints.length?'Footprint clears the marked exclusions.':'Footprint is inside the traced boundary. No exclusion areas are marked.';
  if(!siteInputs.access.length)return zoning+' Driveway access is untested.';
  const route=placementCheck.driveway;
  return zoning+(route?' A 12 ft driveway corridor was screened, with an extension of about '+Math.round(route.extension_ft)+' ft. Turning and grades need review.':' No driveway connection was found in the paths tested.');
}
function placementNote(){
  if(mode!=='place'||!anchor||!boundary.length||!selected)return;
  placementCheck=conceptEngine.assess(selected.template,anchor,angle,boundary,pxPerFoot,siteInputs.constraints,siteInputs.access);
  note=placementText();
}
function exportHandoff(){
  const box=survey==='demo'?[0,0,W,H]:survey?displayRect(survey):null;
  const record={
    schema_version:2,brief,concept:selected.id,proposed_study:selected.template,changes:selected.changes,
    layout_checks:{issues:selected.issues,routes:selected.dailyRoutes,precedent:selected.precedent},
    survey_analysis:surveyAnalysis,design_recommendations:selected.design,library_evidence:selected.model,alternatives:concepts.map(c=>({reference:c.id,status:c.siteStatus,program_differences:programDiff(c),heated_sqft:c.template.footprints.find(f=>f.id==='heated').derived_area_sqft})),survey:source?{...source,page:pdf?page:null}:null,
    placement:{status:!pxPerFoot?'awaiting_scale':!boundary.length?'awaiting_boundary':anchor&&fits(anchor,angle)?'inside_trace':'outside_trace',units:'canvas pixels, x right/y down',canvas_size:[W,H],survey_display_rect:box,pixels_per_foot:pxPerFoot,property_ring:boundary,center:anchor,rotation_clockwise_degrees:angle,
      inside_traced_boundary:anchor&&boundary.length?fits(anchor,angle):null,
      marked_exclusions:siteInputs.constraints, driveway_guide:siteInputs.access, screening:placementCheck},
    review:'Concept study. Resolve walls, door locations, setbacks, access and grading before relying on it.'
  };
  const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='lot-and-line-handoff.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
byId('file').addEventListener('change',e=>{if(e.target.files[0])openFile(e.target.files[0]);});
byId('brief').addEventListener('submit',submitBrief);
byId('demo').onclick=()=>{byId('file').value='';loadDemo();};
byId('prev').onclick=()=>changePage(-1);
byId('next').onclick=()=>changePage(1);
byId('lotview').onclick=()=>setView('lot');
byId('planview').onclick=()=>setView('plan');
byId('zoomin').onclick=()=>changeZoom(1);
byId('zoomout').onclick=()=>changeZoom(-1);
byId('zoomfit').onclick=()=>{
  cameras[view]=fitCamera();
  panMode=false;
  render();
};
byId('zoompan').onclick=()=>{
  panMode=!panMode;
  render();
  if(panMode)canvas.focus({preventScroll:true});
};
byId('plantour').onchange=render;
byId('show-clearances').onchange=()=>renderDrawing();
for(const id of ['scale','boundary','place','constraint','access'])byId(id).onclick=()=>beginMode(id);
byId('fit').onclick=()=>{autoPlace();render();};
byId('siteundo').onclick=()=>{siteDraft.pop();note='';render();};
byId('clearaccess').onclick=()=>{siteInputs.access=[];generateConcept();};
byId('sitesave').onclick=()=>{
  if(mode==='constraint'){
    if(!validateBoundary(siteDraft)){note='Use a closed outline without crossing edges.';render();return;}
    const name=byId('constraintname').value.trim()||'Marked exclusion';
    siteInputs.constraints.push({name,ring:siteDraft.slice(),blocksDriveway:byId('blocksdrive').checked});
    byId('constraintname').value='';
  }else if(mode==='access'){
    if(siteDraft.length<2||siteDraft.some((p,i)=>i&&Math.hypot(...sub(p,siteDraft[i-1]))<2)){
      note='Mark at least two distinct driveway points.';render();return;
    }
    siteInputs.access=siteDraft.slice();
  }else return;
  siteDraft=[];
  generateConcept();
};
byId('undo').onclick=()=>{draft.pop();note='';render();};
byId('close').onclick=()=>{
  if(!validateBoundary(draft)){note='Trace a closed outline with at least three distinct corners and no crossing edges.';render();return;}
  boundary=draft.slice();mode='';note='';
  if(surveyAnalysis){surveyAnalysis.status='needs_review';surveyAnalysis.manual_boundary=true;}
  if(brief)generateConcept();
  render();
};
byId('applyscale').onclick=()=>{
  const feet=byId('feet').valueAsNumber,distance=Math.hypot(...sub(points[0],points[1]));
  if(!Number.isFinite(feet)||feet<=0||distance<2){note='Use a positive distance and two distinct points.';render();return;}
  pxPerFoot=distance/feet;mode=boundary.length?'':'boundary';note='';
  if(surveyAnalysis){surveyAnalysis.status='needs_review';surveyAnalysis.manual_scale=true;}
  if(!boundary.length)draft=[];
  if(brief)generateConcept();
  render();
};
byId('feet').addEventListener('keydown',event=>{
  if(event.key==='Enter'&&points.length===2)byId('applyscale').click();
});
byId('candidate').onchange=e=>selectPlan(e.target.value);
byId('angle').onchange=e=>{
  const value=e.target.valueAsNumber;
  if(Number.isFinite(value))angle=((value%360)+360)%360;
  placementNote();render();
};
canvas.addEventListener('click',drawClick);
canvas.addEventListener('pointerdown',event=>{
  if(!panMode||drag||event.button!==0)return;
  drag={id:event.pointerId,point:drawingPoint(event)};
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove',event=>{
  if(drag?.id!==event.pointerId)return;
  const point=drawingPoint(event);
  const camera=cameras[view];
  camera.x+=point[0]-drag.point[0];
  camera.y+=point[1]-drag.point[1];
  drag.point=point;
  constrainCamera(camera);
  renderDrawing();
});
canvas.addEventListener('lostpointercapture',event=>{
  if(drag?.id===event.pointerId)drag=null;
});
canvas.addEventListener('keydown',event=>{
  const steps={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
  if(!steps[event.key])return;
  if(panMode){
    event.preventDefault();
    const camera=cameras[view];
    camera.x-=steps[event.key][0]*44;
    camera.y-=steps[event.key][1]*44;
    constrainCamera(camera);
    renderDrawing();
    return;
  }
  if(view!=='lot'||mode!=='place'||!anchor)return;
  event.preventDefault();const factor=event.shiftKey?10:2;
  anchor=anchor.map((value,i)=>value+steps[event.key][i]*factor);
  placementNote();queueRender();
});
byId('download').onclick=exportHandoff;
byId('print').onclick=()=>window.print();
window.addEventListener('beforeprint',()=>renderDrawing(fitCamera()));
window.addEventListener('afterprint',()=>renderDrawing());
loadDemo();
byId('brief').requestSubmit();
surveyAnalyzer.connect();

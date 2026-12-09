'use strict';

const surveyAnalyzer = (() => {
  let connected = false, checking = true, busy = false, operation = 0;

  async function connect() {
    bindControls();
    try {
      if (location.protocol === 'http:' && location.hostname === '127.0.0.1') {
        const response = await fetch('/api/status');
        connected = response.ok && (await response.json()).ready === true;
      }
    } catch {
      connected = false;
    }
    checking = false;
    update();
  }

  function invalidate() {
    operation++;
    busy = false;
    byId('analysisnote').textContent = '';
  }

  function update() {
    const visible = Boolean(survey && survey !== 'demo');
    byId('surveyauto').hidden = !visible;
    const button = byId('analyzesurvey');
    button.hidden = !connected;
    button.disabled = !connected || busy || loading;
    byId('analysisfile').disabled = loading || busy;
    button.textContent = busy ? 'Reading survey…' : 'Analyze survey';
    const modeStatus = checking ? 'Checking automatic survey analysis…'
      : connected ? 'Automatic survey analysis is available.'
        : 'Automatic survey analysis is unavailable in this preview.';
    const mode = byId('analysismode');
    if (mode.textContent !== modeStatus) mode.textContent = modeStatus;
    byId('analysisavailability').textContent = connected
      ? 'Generate concept reads this sheet when the lot boundary or scale is missing.'
      : 'Import Codex analysis or mark the survey scale and boundary to generate a concept.';
    byId('apidisclosure').hidden = !connected;
    byId('generate').textContent = busy ? 'Reading survey…'
      : connected && visible && (!boundary.length || !pxPerFoot) ? 'Analyze survey and generate concept'
        : 'Generate concept';
    byId('generate').disabled = loading || busy || (surveyRequired && !survey);
    byId('confirmmarks').hidden = surveyAnalysis?.status !== 'needs_review';
    byId('clearmarks').hidden = !surveyAnalysis;
  }

  function canvasPoint(value, rect) {
    if (!value || ![value.x, value.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1000)) {
      throw Error('A survey mark fell outside the sheet. Try a clearer survey page or use manual setup.');
    }
    const [left, top, width, height] = rect;
    return [left + value.x * width / 1000, top + value.y * height / 1000];
  }

  function validatedMarks(result, sheet) {
    if (!Array.isArray(result.boundary) || result.boundary.length < 3 || result.boundary.length > 96) {
      throw Error('The parcel outline was unclear. Try the boundary sheet or trace it manually.');
    }
    const rect = displayRect(sheet);
    const ring = result.boundary.map(point => canvasPoint(point, rect));
    if (!validateBoundary(ring)) throw Error('The detected property line did not form a reliable closed outline.');
    if (!Array.isArray(result.dimensions) || !result.dimensions.length || result.dimensions.length > 3) {
      throw Error('A readable dimension with both endpoints is needed to calculate scale.');
    }
    const dimensions = result.dimensions.map(d => {
      const start = canvasPoint(d.start, rect), end = canvasPoint(d.end, rect);
      const length = Math.hypot(...sub(end, start));
      if (!Number.isFinite(d.feet) || d.feet <= 0 || length < 12 || !d.printed_label?.trim()) {
        throw Error('The detected dimension could not establish scale.');
      }
      return {start, end, feet:d.feet, label:d.printed_label.slice(0,120), scale:length/d.feet, length};
    }).sort((a,b) => b.length - a.length);
    const scale = dimensions[0].scale;
    if (!Number.isFinite(scale) || scale < .03 || scale > 50 ||
        dimensions.some(d => Math.abs(d.scale/scale-1) > .10)) {
      throw Error('The detected measurements disagree or give an implausible scale. Check the sheet or enter a known dimension.');
    }
    const uncertainties = Array.isArray(result.uncertainties)
      ?result.uncertainties.filter(v=>typeof v==='string'&&v.trim()).slice(0,5).map(v=>v.slice(0,240)):[];
    const zones=result.constraints??[];
    const driveway=result.driveway??[];
    if(!Array.isArray(zones)||zones.length>20||!Array.isArray(driveway)||driveway.length>30||driveway.length===1){
      throw Error('The survey constraints or driveway guide were malformed.');
    }
    const constraints=zones.map(zone=>{
      if(typeof zone?.name!=='string'||!zone.name.trim()||!Array.isArray(zone.ring)||zone.ring.length>96){
        throw Error('A marked exclusion was malformed.');
      }
      const outline=zone.ring.map(p=>canvasPoint(p,rect));
      if(!validateBoundary(outline))throw Error('A marked exclusion did not form a closed outline.');
      return {name:zone.name.slice(0,100),ring:outline,blocksDriveway:zone.blocks_driveway===true};
    });
    const access=driveway.map(p=>canvasPoint(p,rect));
    if(access.some((p,i)=>i&&Math.hypot(...sub(p,access[i-1]))<2))throw Error('Two driveway guide points overlap.');
    return {ring, scale, evidence:String(result.evidence||'').slice(0,350), dimensions, uncertainties, constraints, access};
  }

  function renderImage(sheet) {
    const longEdge = Math.max(sheet.width, sheet.height);
    const size = Math.min(1, 2800/longEdge);
    const surface = document.createElement('canvas');
    surface.width = Math.max(1, Math.round(sheet.width*size));
    surface.height = Math.max(1, Math.round(sheet.height*size));
    const imageContext = surface.getContext('2d', {alpha:false});
    imageContext.fillStyle='#fff';
    imageContext.fillRect(0,0,surface.width,surface.height);
    imageContext.drawImage(sheet,0,0,surface.width,surface.height);
    return surface.toDataURL('image/png');
  }

  async function analyzeCurrent() {
    if (!connected || busy || loading || !survey || survey === 'demo') return;
    const sheet = survey, sheetPage = page, document = pdf, token = ++operation;
    busy = true;
    byId('analysisnote').textContent = 'Reading the visible property line and printed dimensions on this sheet…';
    update();
    try {
      let sheetText = '';
      if (document) {
        try {
          const pdfPage = await document.getPage(sheetPage);
          const content = await pdfPage.getTextContent();
          sheetText = content.items.map(item=>item.str||'').join(' ').slice(0,18000);
        } catch { /* Scanned or inaccessible text can still be read from the image. */ }
      }
      if (token !== operation) return;
      const response = await fetch('/api/survey',{
        method:'POST',
        headers:{'Content-Type':'application/json','X-Lot-Line-Request':'survey'},
        body:JSON.stringify({image:renderImage(sheet),sheetText}),
        signal:AbortSignal.timeout(125000)
      });
      const payload = await response.json();
      if (token !== operation) return;
      if (!response.ok) throw Error(payload.error||'Survey analysis could not finish.');
      applyMarks(payload,sheet,'api');
    } catch (error) {
      if (token === operation) {
        const message = error.name==='TimeoutError'?'Analysis timed out.':error.message;
        byId('analysisnote').textContent = message+' You can still set the scale and trace the boundary manually.';
      }
    } finally {
      if (token === operation) {
        busy = false;
        update();
      }
    }
  }

  function applyMarks(payload,sheet,method){
    const marks = validatedMarks(payload,sheet);
    surveyAnalysis = {method, status:'needs_review', evidence:marks.evidence, dimensions:marks.dimensions, uncertainties:marks.uncertainties};
    boundary = marks.ring;
    siteInputs={constraints:marks.constraints,access:marks.access};
    pxPerFoot = marks.scale;
    anchor = null;
    points = []; draft = []; view = 'lot';
    updateTabs();
    if (brief) generateConcept();
    const dimension = marks.dimensions[0];
    const check = marks.dimensions.length===1
      ?' Scale uses one printed dimension.'
      :' Detected lengths agree within 10%.';
    byId('analysisnote').textContent = [
      'Review the orange dimension, dashed property line, and any marked easements or driveway guide.',
      marks.evidence,
      'Scale based on '+dimension.label+' ('+dimension.feet+' ft).'+check,
      ...marks.uncertainties
    ].filter(Boolean).join(' ');
    render();
  }

  async function importCodexAnalysis(file){
    if(!survey||survey==='demo'||loading||busy)return;
    const sheet=survey, sheetPage=pdf?page:null, token=operation;
    try {
      if(file.size>128000)throw Error('Choose a Codex survey analysis JSON file.');
      const packet=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
      if(token!==operation||sheet!==survey||loading)return;
      if(packet.schema!=='lot-and-line/survey-analysis@1')throw Error('This file is not a Lot & Line survey analysis.');
      if(typeof packet.survey?.name!=='string'||packet.survey.name.toLowerCase()!==source?.name.toLowerCase()){
        throw Error('This analysis belongs to a different survey. Open '+(packet.survey?.name||'the matching survey')+' first.');
      }
      if(packet.survey.page!==sheetPage)throw Error('Open survey page '+packet.survey.page+' before importing these marks.');
      applyMarks(packet,sheet,'codex_import');
    } catch(error) {
      if(token===operation)byId('analysisnote').textContent=error instanceof SyntaxError?'Choose a valid survey analysis JSON file.':error.message;
    }
  }

  function bindControls(){
    byId('analyzesurvey').onclick=analyzeCurrent;
    byId('analysisfile').onchange=event=>{
      const file=event.target.files[0];
      event.target.value='';
      if(file)importCodexAnalysis(file);
    };
    byId('confirmmarks').onclick=()=>{
      if(!surveyAnalysis || !pxPerFoot || !boundary.length)return;
      surveyAnalysis.status='user_confirmed';
      byId('analysisnote').textContent='Survey marks confirmed for this concept study.';
      render();
    };
    byId('clearmarks').onclick=()=>{
      resetSurvey();
      render();
    };
  }
  return {connect, invalidate, update, ready:()=>connected, analyzeCurrent};
})();

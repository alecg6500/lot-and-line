'use strict';

// Archive observations and market research are evaluated separately.
const designLogic = (() => {
  const modelVersion = '2026-12-03';
  const families={
    'generated-compact':'A compact gathering core sits between a separate bedroom hall and the primary suite.',
    'generated-wide':'A separate foyer hall reaches the living area beside the covered patio. The garage-to-kitchen route takes an extra turn.',
    'generated-side':'A side-entry garage connects directly to the kitchen through the mudroom. The driveway needs room along the garage side.',
    'angled-suite-service':'An angled service and suite hinge keeps garage arrival and the primary wing organized.',
    'angled-garage-court':'The garage turns at the service cluster while the house wings shape the rear patio.',
    'rotated-living-axis':'A rotated living and bedroom wing keeps its relationship to dining, patio and garage.',
    'orthogonal-split-wing':'Straight, offset wings separate the primary/service side from secondary rooms.',
    'layered-family-wing':'A central family room and porch sequence organize the secondary and primary wings.'
  };
  const archiveRules=[
    {id:'core',label:'Defined living, kitchen and dining zones in one connected core',tags:['open_core']},
    {id:'privacy',label:'A distinct primary suite',tags:['primary_suite']},
    {id:'pantry',label:'Dedicated pantry storage',tags:['pantry','bakers_pantry','butlers_pantry']},
    {id:'service',label:'An organized garage/service transition',tags:['service_link','mud_laundry_link','laundry_service_band','laundry_mudroom']},
    {id:'patio',label:'A rear outdoor room integrated with the layout',tags:['rear_outdoor_room']},
    {id:'guest',label:'A distinct secondary suite',tags:['mini_primary']},
    {id:'dual',label:'Two primary closets',tags:['dual_primary_closets']},
    {id:'flex',label:'Labeled office or study',tags:['front_office','front_study']},
    {id:'prep',label:'A butler’s or baker’s pantry',tags:['butlers_pantry','bakers_pantry']},
    {id:'drop',label:'An explicit mud/laundry arrangement',tags:['mud_laundry_link','laundry_mudroom']}
  ];
  const sources={
    aia:{name:'AIA Home Design Trends Survey, Q3 2026',url:'https://hdts.aia.org/2026/reports/2026-q3/2026-Q3-Home-Design-Trends-Survey.pdf',
      scope:'Residential architecture firms'},
    nahb:{name:'NAHB, New Home Design Trends, April 2026',url:'https://www.nahb.org/news-and-economics/press-releases/2026/04/builders-respond-to-affordability-challenges-with-buyer-incentives-and-innovative-designs',
      scope:'U.S. home builders and new construction'},
    houzz:{name:'2026 U.S. Houzz Kitchen Trends Study',url:'https://www.houzz.com/magazine/2026-u-s-houzz-kitchen-trends-study-stsetivw-vs~184213864',
      scope:'1,780 U.S. Houzz renovation respondents'}
  };
  const priorities={
    balanced:'Balanced',
    outdoor:'Outdoor living',
    guest:'Private guest suite',
    storage:'Kitchen prep and storage',
    flex:'Dedicated flex room'
  };
  const has=(p,id)=>archiveRules.find(rule=>rule.id===id).tags.some(tag=>p.modules.includes(tag));
  const area=(template,id)=>template.footprints.find(f=>f.id===id)?.derived_area_sqft||0;
  const nearest=(a,b)=>Math.max(-1,Math.min(1,(a-b)/.10));

  function archive(cards){
    const groupCount=new Set(cards.map(p=>p.project_group)).size;
    return archiveRules.map(rule=>{
      const matches=new Map();
      for(const card of cards)if(has(card,rule.id))matches.set(card.project_group,card.name);
      return {id:rule.id,label:rule.label,projects:matches.size,total:groupCount,precedents:[...matches.values()]};
    });
  }

  function variantAdjustment(parent,template,brief,patioRatio,marketEnabled=true){
    const priority=brief.design_priority||'balanced';
    const ratio=area(template,'rear_covered')/Math.max(1,area(template,'heated'));
    // Market research nudges choices among viable options. Units are product weights.
    let market=0;
    if(marketEnabled){
      const patioSignal=has(parent,'patio') ? .75*nearest(ratio,patioRatio) : 0;
      market=patioSignal+(has(parent,'drop')?.25:0);
    }
    let client=0;
    if(priority==='outdoor')client=has(parent,'patio')?2.5+4*nearest(ratio,patioRatio):0;
    if(priority==='guest'&&has(parent,'guest'))client=6;
    if(priority==='storage'&&has(parent,'prep'))client=5;
    if(priority==='flex'&&has(parent,'flex'))client=8;
    return {market,client,priority,patio_ratio:ratio};
  }

  function recommend(candidate,brief,archiveEvidence){
    const p=candidate;
    const priority=p.designAdjustment.priority;
    const records=Object.fromEntries(archiveEvidence.map(rule=>[rule.id,rule]));
    const fitNotes={
      inside_trace:p.placement?.driveway?'The tested footprint clears the marked areas and has a preliminary garage approach.':'The tested footprint clears the traced property line and any marked exclusions.',
      no_fit_found:'No sampled placement cleared the traced property line and marked exclusions.',
      awaiting_survey:'Survey fit is pending. This recommendation uses the brief and archive.'
    };
    const recommendations=[];
    function record(id,title,decision,market,text){
      recommendations.push({id,title,decision,archive:records[id],market:market.map(key=>sources[key]),text});
    }
    record('core','Protect the core and bedroom privacy','Preserve',[],
      'Keep the living, kitchen and dining functions legible and the primary suite distinct while adapting dimensions.');
    record('service','Make garage arrival work','Preserve · detail', ['nahb','aia'],
      'Check the garage-to-kitchen route and keep laundry and storage usable. Add a compact keys-and-coats drop zone within that route if the clearances support it.');
    record('pantry','Size kitchen storage for daily use','Preserve · detail',['houzz'],
      has(p,'prep')?'The pantry is wider for appliance storage or a prep counter. Verify the cabinet runs before adding a separate prep room.':'Keep dedicated pantry storage. Consider pull-outs or a compact appliance counter before taking heated area for a separate prep room.');
    record('patio','Use the rear patio as an outdoor room',p.changes.some(q=>q.kind==='patio')?'Adapted':'Preserve',['aia','nahb'],
      p.changes.some(q=>q.kind==='patio')?'The fit study shortened an exposed edge. Keep direct access from the gathering area, then check shade, furnishings and circulation.':'Keep the rear patio connected to dining or living. Size and shape it around site clearance and use.');
    if(priority==='guest'||has(p,'guest')){
      record('guest','Allow privacy for overnight guests',has(p,'guest')?'Preserve':'Explore if needed',['aia'],
        has(p,'guest')?'Retain the secondary suite’s bath, storage and approach. Confirm actual door circulation during drafting.':'If the household needs a private guest suite, compare Basketweaver or Sundagger and keep the requested bedroom count.');
    }
    if(priority==='flex'||has(p,'flex')){
      record('flex','Plan for a dedicated flexible room',has(p,'flex')?'Preserve':'Explore if needed',['aia','nahb'],
        has(p,'flex')?'Keep the labeled office or study available for changing uses. Keep its area separate from the requested bedrooms.':'Explore a buffered flex room only if the program and area budget allow. Ridenour and Vintage Oaks provide precedents.');
    }
    const requested={guest:'guest',storage:'prep',flex:'flex',outdoor:'patio'}[priority];
    return {
      version:modelVersion, family:familyDescription(p.family), fit:fitNotes[p.siteStatus],
      priority_label:priorities[priority]||priorities.balanced, priority_matched:requested?has(p,requested):null,
      recommendations,
      market_basis:'AIA reports continued interest in outdoor living and flex space. NAHB reports builder use of drop zones and multipurpose rooms. Houzz renovation data supports dedicated kitchen storage and treats a separate prep kitchen as an optional upgrade.',
      ranking:{program_difference:p.programDifference,boundary_clearance:p.placement?.clearance_ft??null,driveway_found:p.placement?.driveway?true:null,client_preference_weight:p.designAdjustment.client,market_weight:p.designAdjustment.market},
      archive_evidence:archiveEvidence
    };
  }
  function familyDescription(id){return families[id]||'Keep the selected precedent’s organizing relationships.';}

  return {archive,recommend,variantAdjustment};
})();

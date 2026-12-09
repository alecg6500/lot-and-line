'use strict';
// Polygons and survey placement share the same local drawing units as studio.js.
const conceptEngine = (() => {
  const PROGRAM = ['bedrooms','full_baths','half_baths','stories'];
  const roomMeaning = {
    open_core:'a connected kitchen, living and dining core',
    mini_primary:'a distinct secondary suite',
    dual_primary_closets:'two primary closets',
    rear_outdoor_room:'a shaped covered outdoor room',
    service_link:'an organized garage-to-house service connection',
    mud_laundry_link:'a mudroom and laundry service connection',
    primary_suite:'a private primary suite'
  };
  const area = ring => Math.abs(ring.reduce((sum,p,i)=>sum+cross(p,ring[(i+1)%ring.length]),0))/2;
  const ringBounds = ring => {
    const xs=ring.map(p=>p[0]),ys=ring.map(p=>p[1]);
    return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
  };
  const clamp = (v,min,max) => Math.max(min,Math.min(max,v));

  function programDistance(card, brief) {
    const weights={stories:8,bedrooms:4,full_baths:3,half_baths:1};
    return PROGRAM.reduce((sum,key)=>sum+weights[key]*Math.abs(card.program[key]-brief[key]),0);
  }

  function evidence(library,parent,brief) {
    // Prefer related programs and families and keep one observation per project.
    const neighbors = [...library].filter(p=>p.project_group!==parent.project_group).sort((a,b)=>{
      const distance=p=>programDistance(p,brief)+ (p.family===parent.family?0:2) +
        Math.abs((p.areas.heated||brief.heated_sqft)-brief.heated_sqft)/brief.heated_sqft;
      return distance(a)-distance(b);
    });
    const groups=new Set();
    const independent=neighbors.filter(p=>{
      if(groups.has(p.project_group))return false;
      groups.add(p.project_group);return true;
    });
    const patterns=[];
    for(const [id,description] of Object.entries(roomMeaning)){
      if(!parent.modules.includes(id))continue;
      const sources=independent.filter(p=>p.modules.includes(id));
      if(sources.length)patterns.push({id,description,sources:sources.slice(0,3).map(p=>p.name)});
    }
    const outdoor=independent.filter(p=>p.areas.rear_covered>0&&p.areas.heated>0);
    const comparable=outdoor.filter(p=>programDistance(p,brief)===0);
    const sample=(comparable.length>=3?comparable:outdoor).slice(0,6);
    const ratios=sample.map(p=>p.areas.rear_covered/p.areas.heated).sort((a,b)=>a-b);
    const midpoint=Math.floor(ratios.length/2);
    const patioRatio=ratios.length?(ratios[midpoint]+ratios[Math.floor((ratios.length-1)/2)])/2:0.16;
    return {patterns,patioRatio,patioSources:sample.map(p=>p.name),compared:independent.length+1,records:library.length,reviewedReferences:library.map(p=>p.name)};
  }

  function siteGrid(lot, constraints=[], access=[]) {
    const [left,top,right,bottom]=ringBounds(lot);
    const middle=[(left+right)/2,(top+bottom)/2];
    const positions=[];
    for(let i=1;i<=7;i++)for(let j=1;j<=7;j++){
      const point=[left+(right-left)*i/8,top+(bottom-top)*j/8];
      if(inPolygon(point,lot))positions.push(point);
    }
    positions.sort((a,b)=>Math.hypot(...sub(a,middle))-Math.hypot(...sub(b,middle)));
    if(constraints.length||access.length){
      // The wide lobe of a flag lot may occupy only a few coarse grid cells.
      const refined=[];
      for(let i=1;i<16;i++)for(let j=1;j<16;j++){
        if(i%2===0&&j%2===0)continue;
        const point=[left+(right-left)*i/16,top+(bottom-top)*j/16];
        if(inPolygon(point,lot)&&!constraints.some(zone=>inPolygon(point,zone.ring)))refined.push(point);
      }
      positions.push(...refined);
    }
    const angles=new Set(Array.from({length:12},(_,i)=>i*30));
    const edges=lot.map((a,i)=>sub(lot[(i+1)%lot.length],a)).sort((a,b)=>Math.hypot(...b)-Math.hypot(...a));
    for(const [dx,dy] of edges.slice(0,3)){
      const angle=Math.round(Math.atan2(dy,dx)*180/Math.PI);
      for(const offset of [0,90,180,270])angles.add(((angle+offset)%360+360)%360);
    }
    return {lot,bounds:[left,top,right,bottom],middle,positions,angles:[...angles],constraints,access};
  }

  function pointLineDistance(p,a,b){
    const delta=sub(b,a),length=delta[0]**2+delta[1]**2;
    const t=length?clamp(((p[0]-a[0])*delta[0]+(p[1]-a[1])*delta[1])/length,0,1):0;
    return Math.hypot(p[0]-a[0]-t*delta[0],p[1]-a[1]-t*delta[1]);
  }
  function clearance(rings,lot) {
    let distance=Infinity;
    for(const ring of rings)for(let i=0;i<ring.length;i++)for(let j=0;j<lot.length;j++){
      const a=ring[i],b=ring[(i+1)%ring.length],c=lot[j],d=lot[(j+1)%lot.length];
      distance=Math.min(distance,pointLineDistance(a,c,d),pointLineDistance(c,a,b));
    }
    return distance;
  }
  function ringIntersects(a,b){
    const aa=ringBounds(a),bb=ringBounds(b);
    if(aa[2]<bb[0]||bb[2]<aa[0]||aa[3]<bb[1]||bb[3]<aa[1])return false;
    return a.some(p=>inPolygon(p,b))||b.some(p=>inPolygon(p,a))||
      a.some((p,i)=>b.some((q,j)=>hit(p,a[(i+1)%a.length],q,b[(j+1)%b.length])!==null));
  }
  const add=(a,b)=>[a[0]+b[0],a[1]+b[1]];
  const mul=(a,t)=>[a[0]*t,a[1]*t];
  const distance=(a,b)=>Math.hypot(...sub(a,b));
  function roadStrip(a,b,halfWidth){
    const length=distance(a,b);
    if(length<.01)return [];
    const direction=mul(sub(b,a),1/length),normal=[-direction[1],direction[0]];
    const n=mul(normal,halfWidth);
    return [add(a,n),add(b,n),sub(b,n),sub(a,n)];
  }
  function driveway(garage,entry,rings,grid,scale){
    if(grid.access.length<2||!entry||distance(...entry)<scale*10)return null;
    const halfWidth=6*scale;
    const [a,b]=entry;
    const door=mul(add(a,b),.5),axis=mul(sub(b,a),1/distance(a,b));
    let normal=[-axis[1],axis[0]];
    if(inPolygon(add(door,mul(normal,scale*2)),garage))normal=mul(normal,-1);
    const edge=add(door,mul(normal,scale*.8));
    const apron=add(door,mul(normal,scale*18));
    const tail=grid.access.at(-1);
    const block=grid.constraints.filter(zone=>zone.blocksDriveway).map(zone=>zone.ring);
    const obstacles=[...rings,...block];
    const clear=(x,y)=>{
      const strip=roadStrip(x,y,halfWidth);
      return !strip.length||(ringFits(strip,grid.lot)&&!obstacles.some(r=>ringIntersects(strip,r)));
    };
    // The marked approach across the frontage is shown from its survey point.
    // Start the width check just inside the road entry to avoid projecting onto the road.
    const first=grid.access[0], second=grid.access[1];
    if(distance(first,second)<12*scale)return null;
    const start=add(first,mul(sub(second,first),12*scale/distance(first,second)));
    const existing=[start,...grid.access.slice(1)];
    if(!existing.slice(1).every((p,i)=>clear(existing[i],p))||!clear(apron,edge))return null;
    const bends=[[],[add(apron,mul(normal,20*scale))],
      [add(add(apron,mul(normal,12*scale)),mul(axis,18*scale))],
      [add(add(apron,mul(normal,12*scale)),mul(axis,-18*scale))]];
    let best=null;
    for(const bend of bends){
      const route=[tail,...bend,apron,edge];
      if(!route.slice(1).every((p,i)=>clear(route[i],p)))continue;
      const firstNew=sub(route[1],tail),previous=sub(tail,grid.access.at(-2));
      const beforeApron=sub(apron,route.at(-3));
      // Screen for a direction reversal at the driveway tie-in and garage approach.
      if(firstNew[0]*previous[0]+firstNew[1]*previous[1]<0||
         beforeApron[0]*normal[0]+beforeApron[1]*normal[1]>0)continue;
      const length=route.slice(1).reduce((sum,p,i)=>sum+distance(p,route[i]),0)/scale;
      if(!best||length<best.extension_ft)best={points:[...grid.access,...route.slice(1),door], width_ft:12,extension_ft:length};
    }
    return best;
  }
  function assess(template, origin, rotation, lot, scale, constraints=[], access=[]){
    if(!origin||!scale||lot.length<3)return null;
    const center=centerOfTemplate(template);
    const place=p=>projectPoint(p,origin,rotation,scale,center);
    const rings=template.footprints.map(f=>f.polygon_ft.map(place));
    const inside=rings.every(r=>ringFits(r,lot));
    const conflicts=constraints.filter(zone=>rings.some(r=>ringIntersects(r,zone.ring))).map(z=>z.name);
    const route=inside&&!conflicts.length&&access.length
      ?driveway(rings[template.footprints.findIndex(f=>f.id==='garage')],template.garage_entry?.map(place),
        rings,{lot,constraints,access},scale):null;
    return {inside,conflicts,driveway:route};
  }
  function locate(template,grid,scale) {
    const center=centerOfTemplate(template);
    let best=null;
    const hasAccess=grid.access.length>=2;
    for(const rotation of grid.angles){
      const rotated=template.footprints.map(f=>f.polygon_ft.map(p=>projectPoint(p,[0,0],rotation,scale,center)));
      const [x0,y0,x1,y1]=ringBounds(rotated.flat());
      const [left,top,right,bottom]=grid.bounds;
      if(x1-x0>right-left||y1-y0>bottom-top)continue;
      const centerOnBounds=[(left+right-x0-x1)/2,(top+bottom-y0-y1)/2];
      let found=0;
      for(const anchor of [centerOnBounds,...grid.positions]){
        if(anchor[0]+x0<left||anchor[0]+x1>right||anchor[1]+y0<top||anchor[1]+y1>bottom)continue;
        const placed=rotated.map(r=>r.map(([x,y])=>[x+anchor[0],y+anchor[1]]));
        if(!placed.every(r=>ringFits(r,grid.lot)))continue;
        if(grid.constraints.some(zone=>placed.some(r=>ringIntersects(r,zone.ring))))continue;
        const garage=placed[template.footprints.findIndex(f=>f.id==='garage')];
        const entry=template.garage_entry?.map(p=>projectPoint(p,anchor,rotation,scale,center));
        const route=hasAccess?driveway(garage,entry,placed,grid,scale):null;
        const clearance_ft=clearance(placed,grid.lot)/scale;
        const rank=(hasAccess&&!route?200:0)+(route?route.extension_ft/3:0)-Math.min(clearance_ft,40);
        if(!best||rank<best.rank)best={anchor,rotation,clearance_ft,driveway:route,rank};
        if((!hasAccess||route)&&++found===3)break;
      }
    }
    return best;
  }

  function compare(a,b){
    for(let i=0;i<a.gates.length;i++){
      const difference=a.gates[i]-b.gates[i];
      if(difference)return difference;
    }
    return a.score-b.score;
  }

  const layoutOptions=[
    {id:'compact-core',name:'Compact core',family:'generated-compact',widths:[23,18,16],extraWidth:.36},
    {id:'patio-core',name:'Patio-centered plan',family:'generated-wide',widths:[24,25,17],extraWidth:.65,patioFirst:true},
    {id:'garage-first',name:'Garage-first plan',family:'generated-side',widths:[23,20,18],extraWidth:.45,sideEntry:true}
  ];
  const rectangle=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
  const footprint=(id,x,y,w,h)=>({id,polygon_ft:rectangle(x,y,w,h),derived_area_sqft:w*h});
  const room=(id,group,x,y,w,h)=>({
    id,group,polygon_ft:rectangle(x,y,w,h),center_ft:[x+w/2,y+h/2],approx_region_area_sqft:w*h
  });

  function buildLayout(option,brief,model,adaptToFit=false){
    const secondary=[];
    const guestSuite=brief.design_priority==='guest'&&brief.bedrooms>=2&&brief.full_baths>=3;
    for(let i=guestSuite?3:2;i<=brief.bedrooms;i++)secondary.push({id:'bed_'+i,length:10});
    for(let i=guestSuite?3:2;i<=brief.full_baths;i++)secondary.push({id:'bath_'+i,length:7});
    for(let i=1;i<=brief.half_baths;i++)secondary.push({id:'powder_'+i,length:5});
    if(brief.design_priority==='flex')secondary.push({id:'study',length:10});
    const wings=[{length:0,spaces:[]},{length:0,spaces:[]}];
    if(guestSuite)wings[0]={length:19,spaces:[{id:'bed_2',length:12},{id:'bath_2',length:7}]};
    for(const space of secondary){
      const wing=wings[0].length<=wings[1].length?wings[0]:wings[1];
      wing.spaces.push(space);
      wing.length+=space.length;
    }
    const frontHall=5;
    const minDepth=Math.max(40,frontHall+Math.max(...wings.map(wing=>wing.length)));
    const baseWidth=option.widths.reduce((sum,width)=>sum+width,0);
    const areaTarget=Math.max(brief.heated_sqft,baseWidth*minDepth);
    const factor=Math.sqrt(areaTarget/(baseWidth*minDepth));
    const defaultDepth=minDepth*(1+(factor-1)*(1.5-option.extraWidth));
    const depth=adaptToFit?Math.min(areaTarget/baseWidth,defaultDepth*1.08):defaultDepth;
    const width=areaTarget/depth;
    const [left,core,right]=option.widths.map(value=>value*width/baseWidth);
    const rightX=left+core;
    const rooms=[];
    const addRoom=(...args)=>rooms.push(room(...args));
    const routes=[['front_covered','entry'],['kitchen','living'],['living','dining'],
      ['living','rear_covered'],['living','primary_bed'],['primary_bed','primary_bath'],
      ['primary_bath','primary_closet'],['primary_closet','laundry'],['garage','mud'],['mud','entry'],['mud','laundry'],['kitchen','pantry'],
      ['entry','cross_hall'],['cross_hall','bedroom_hall']];
    if(option.patioFirst)routes.push(['entry','arrival_hall'],['arrival_hall','living'],['arrival_hall','kitchen']);
    else routes.push(['entry','kitchen']);
    if(option.sideEntry)routes.push(['mud','kitchen']);
    const hallWidth=4;
    const bay=(left-hallWidth)/2;
    addRoom('cross_hall','circulation',0,0,left,frontHall);
    addRoom('bedroom_hall','circulation',bay,frontHall,hallWidth,depth-frontHall);
    wings.forEach((wing,side)=>{
      let y=frontHall;
      for(const {id,length} of wing.spaces){
        const run=length*(depth-frontHall)/wing.length;
        addRoom(id,'secondary',side*(bay+hallWidth),y,bay,run);
        routes.push([guestSuite&&id==='bath_2'?'bed_2':'bedroom_hall',id]);
        y+=run;
      }
    });
    const entryDepth=option.sideEntry?6:7, serviceDepth=11;
    const livingStart=Math.max(18,depth*.51);
    const suiteStart=Math.max(21,livingStart)+2;
    const pantryWidth=brief.design_priority==='storage'?7:5;
    const diningWidth=Math.max(8,core*.36);
    addRoom('entry','arrival',left,0,core,entryDepth);
    addRoom('pantry','service',left,entryDepth,pantryWidth,6);
    const arrivalWidth=option.patioFirst?4:0;
    addRoom('kitchen','public',left+pantryWidth,entryDepth,core-pantryWidth-arrivalWidth,livingStart-entryDepth);
    if(arrivalWidth)addRoom('arrival_hall','circulation',rightX-arrivalWidth,entryDepth,arrivalWidth,livingStart-entryDepth);
    if(option.patioFirst){
      const diningDepth=12, diningWidth=11;
      addRoom('living','public',left+diningWidth,livingStart,core-diningWidth,depth-livingStart);
      addRoom('dining','public',left,depth-diningDepth,diningWidth,diningDepth);
      routes.push(['dining','rear_covered']);
    }else{
      addRoom('living','public',left+diningWidth,livingStart,core-diningWidth,depth-livingStart);
      addRoom('dining','public',left,livingStart,diningWidth,depth-livingStart);
    }
    addRoom('mud','service',rightX,0,right*.57,serviceDepth);
    addRoom('laundry','service',rightX+right*.57,0,right*.43,serviceDepth);
    addRoom('primary_bath','primary',rightX,serviceDepth,right*.62,suiteStart-serviceDepth);
    addRoom('primary_closet','primary',rightX+right*.62,serviceDepth,right*.38,suiteStart-serviceDepth);
    addRoom('primary_bed','primary',rightX,suiteStart,right,depth-suiteStart);
    const cars=Number(brief.garage?.match(/\b([1-4])\s*[- ]?\s*car\b/i)?.[1]||2);
    const garageWidth=option.sideEntry?24:5+10*cars;
    const garageDepth=option.sideEntry?5+10*cars:24;
    const patioLimit=adaptToFit?8:brief.design_priority==='outdoor'?16:option.patioFirst&&brief.market_guidance!==false?14:11;
    const patioDepth=clamp(areaTarget*model.patioRatio/core,8,patioLimit);
    const porchWidth=Math.min(core,12);
    const footprints=[footprint('heated',0,0,width,depth),footprint('garage',rightX,-garageDepth,garageWidth,garageDepth),
      footprint('front_covered',left+(core-porchWidth)/2,-6,porchWidth,6),
      footprint('rear_covered',left,depth,core,patioDepth)];
    const garageEntry=option.sideEntry
      ?[[rightX+garageWidth,-garageDepth+2],[rightX+garageWidth,-2]]
      :[[rightX+2,-garageDepth],[rightX+garageWidth-2,-garageDepth]];
    return {
      footprints,rooms,garage_entry:garageEntry,status:'generated_concept',
      route_intents:routes,garage_bays:cars
    };
  }

  function sharedOpening(a,b,width,nearEnd){
    const tolerance=1e-5;
    for(const axis of [0,1]){
      const crossAxis=1-axis;
      const wall=Math.abs(a[axis+2]-b[axis])<tolerance?b[axis]
        :Math.abs(b[axis+2]-a[axis])<tolerance?a[axis]:null;
      if(wall===null)continue;
      const low=Math.max(a[crossAxis],b[crossAxis]), high=Math.min(a[crossAxis+2],b[crossAxis+2]);
      if(high-low<width+.5-tolerance)continue;
      const center=nearEnd?low+width/2+.25:(low+high)/2;
      return axis===0?[[wall,center-width/2],[wall,center+width/2]]
        :[[center-width/2,wall],[center+width/2,wall]];
    }
    return null;
  }

  const overlaps=(a,b)=>Math.min(a[2],b[2])-Math.max(a[0],b[0])>1e-5&&
    Math.min(a[3],b[3])-Math.max(a[1],b[1])>1e-5;
  function furnish(bounds,openings,sizes){
    const [left,bottom,right,top]=bounds;
    const landing=openings.map(({segment:[[x1,y1],[x2,y2]]})=>
      x1===x2?[x1-3,y1,x2+3,y2]:[x1,y1-3,x2,y2+3]);
    for(const [width,depth] of sizes){
      for(const x of [left+.25,(left+right-width)/2,right-width-.25]){
        for(const y of [bottom+.25,(bottom+top-depth)/2,top-depth-.25]){
          const envelope=[x,y,x+width,y+depth];
          if(x<left+.25-1e-5||y<bottom+.25-1e-5||envelope[2]>right-.25+1e-5||envelope[3]>top-.25+1e-5)continue;
          if(!landing.some(box=>overlaps(box,envelope)))return rectangle(x,y,width,depth);
        }
      }
    }
    return null;
  }

  function walkRoute(template,start,end){
    const queue=[[start]];
    const visited=new Set([start]);
    for(const route of queue){
      const last=route.at(-1);
      if(last===end)return route;
      for(const {from,to} of template.access_graph||[]){
        const next=from===last?to:to===last?from:null;
        if(next&&!visited.has(next)){
          visited.add(next);
          queue.push([...route,next]);
        }
      }
    }
    return [];
  }

  function checkLayout(template){
    const issues=[];
    const bounds=new Map([...template.footprints,...template.rooms].map(space=>[space.id,ringBounds(space.polygon_ft)]));
    const [left,bottom,right,top]=bounds.get('heated');
    template.rooms.forEach((space,index)=>{
      const box=bounds.get(space.id);
      if(box[0]<left-1e-5||box[1]<bottom-1e-5||box[2]>right+1e-5||box[3]>top+1e-5){
        issues.push({rule:'envelope',message:space.id.replaceAll('_',' ')+' extends outside the heated footprint.'});
      }
      for(const next of template.rooms.slice(index+1)){
        if(overlaps(box,bounds.get(next.id)))issues.push({rule:'overlap',
          message:space.id.replaceAll('_',' ')+' overlaps '+next.id.replaceAll('_',' ')+'.'});
      }
    });
    const beds=template.rooms.filter(r=>r.id==='primary_bed'||r.id.startsWith('bed_'));
    const baths=template.rooms.filter(r=>r.id==='primary_bath'||r.id.startsWith('bath_')||r.id.startsWith('powder_'));
    const openings=[];
    for(const [from,to] of template.route_intents){
      const openPlan=[from,to].every(id=>['kitchen','living','dining'].includes(id));
      const width=openPlan?5:3;
      const segment=sharedOpening(bounds.get(from),bounds.get(to),width,to.startsWith('bed_'));
      if(segment)openings.push({from,to,segment,width_ft:width,kind:openPlan?'open_passage':'door_opening'});
      else issues.push({rule:'opening',message:'No '+width+' ft opening fits between '+from.replaceAll('_',' ')+' and '+to.replaceAll('_',' ')+'.'});
    }
    const furnished=[];
    for(const space of [...beds,...baths]){
      const bath=baths.includes(space), halfBath=space.id.startsWith('powder_');
      const sizes=bath?(halfBath?[[3,2],[2,3]]:[[3,4],[4,3]])
        :space.id==='primary_bed'?[[8.5,8],[8,8.5]]:[[7.5,7.5]];
      const spaceDoors=openings.filter(o=>o.from===space.id||o.to===space.id);
      const polygon=furnish(bounds.get(space.id),spaceDoors,sizes);
      if(polygon)furnished.push({space:space.id,kind:bath?'fixture_clearance_zone':'bed_and_clearance_zone',polygon_ft:polygon});
      else issues.push({rule:'clearance',message:'The '+(bath?'fixture':'bed')+' clearance zone conflicts with available space or door approach in '+space.id.replaceAll('_',' ')+'.'});
    }
    for(const id of ['living','dining']){
      const sizes=id==='living'?[[8,6],[6,8]]:[[7,7]];
      const polygon=furnish(bounds.get(id),openings.filter(o=>o.from===id||o.to===id),sizes);
      if(polygon)furnished.push({space:id,kind:'furniture_clearance_zone',polygon_ft:polygon});
      else issues.push({rule:'clearance',message:'A furniture clearance zone did not fit the '+id+' room outside its door approaches.'});
    }
    for(const space of template.rooms.filter(r=>r.group==='circulation')){
      const [x,y,right,top]=bounds.get(space.id);
      if(Math.min(right-x,top-y)<4-1e-5)issues.push({rule:'hall',message:'A proposed hall is narrower than the 4 ft planning target.'});
    }
    const [gx,gy,gr,gt]=bounds.get('garage');
    const sideEntry=template.garage_entry[0][0]===template.garage_entry[1][0];
    const across=sideEntry?gt-gy:gr-gx, depth=sideEntry?gr-gx:gt-gy;
    if(across<template.garage_bays*10||depth<22){
      issues.push({rule:'garage',message:'The requested parking bays do not fit the garage envelope.'});
    }else{
      for(let i=0;i<template.garage_bays;i++){
        const offset=(sideEntry?1:(across-template.garage_bays*10)/2)+i*10;
        furnished.push({space:'garage',kind:'parking_bay',polygon_ft:sideEntry
          ?rectangle(gx+1,gy+offset,20,10):rectangle(gx+offset,gy+1,10,20)});
      }
    }
    const checked={...template,access_graph:openings,furnishing_zones:furnished};
    const dailyRoutes=[
      ['garage','kitchen','Garage to kitchen'],
      ['front_covered','living','Front porch to living'],
      ['living','rear_covered','Living to rear patio'],
      ['laundry','primary_bed','Laundry through walk-in closet and bath to primary bedroom']
    ].map(([from,to,label])=>({label,spaces:walkRoute(checked,from,to)}));
    for(const route of dailyRoutes){
      if(!route.spaces.length)issues.push({rule:'route',message:route.label+' has no connected sequence of openings.'});
    }
    return {template:checked,issues,dailyRoutes};
  }

  function precedentChecks(library,template){
    const relationships=[
      {label:'Connected kitchen and living',start:'kitchen',end:'living',maxLinks:1},
      {label:'Garage to kitchen in three connections or fewer',start:'garage',end:'kitchen',maxLinks:3},
      {label:'Living room opens to the rear patio',start:'living',end:'rear_covered',maxLinks:1}
    ];
    return relationships.map(({label,start,end,maxLinks})=>{
      const matches=p=>{
        const route=walkRoute(p,start,end);
        return route.length>0&&route.length-1<=maxLinks;
      };
      const sources=new Map();
      for(const plan of library){
        if(plan.template&&matches(plan.template))sources.set(plan.project_group,plan.name);
      }
      return {label,met:matches(template),sources:[...sources.values()]};
    });
  }

  function generate(library,brief,lot,scale,siteInputs={}) {
    const {constraints=[],access=[]}=siteInputs;
    const grid=scale&&lot.length>=3?siteGrid(lot,constraints,access):null;
    const options=[];
    const archiveEvidence=designLogic.archive(library);
    for(const layout of layoutOptions){
      const modules=['open_core','primary_suite','pantry','mud_laundry_link','rear_outdoor_room'];
      if(brief.design_priority==='storage')modules.push('bakers_pantry');
      if(brief.design_priority==='flex')modules.push('front_study');
      if(brief.design_priority==='guest'&&brief.bedrooms>=2&&brief.full_baths>=3)modules.push('mini_primary');
      const program={bedrooms:brief.bedrooms,full_baths:brief.full_baths,half_baths:brief.half_baths,stories:1};
      const option={id:layout.id,name:layout.name,family:layout.family,program,modules};
      const model=evidence(library,option,brief);
      let {template,issues,dailyRoutes}=checkLayout(buildLayout(layout,brief,model));
      let placement=grid?locate(template,grid,scale):null;
      let adjustedForLot=false;
      if(grid&&(!placement||access.length&&!placement.driveway)){
        const alternate=checkLayout(buildLayout(layout,brief,model,true));
        const fit=locate(alternate.template,grid,scale);
        if(fit&&alternate.issues.length<=issues.length&&(!placement||fit.driveway)){
          ({template,issues,dailyRoutes}=alternate);
          placement=fit;
          adjustedForLot=true;
        }
      }
      const precedent=precedentChecks(library,template);
      const heated=template.footprints[0].derived_area_sqft;
      const programDifference=programDistance(option,brief);
      const designAdjustment=designLogic.variantAdjustment(option,template,brief,model.patioRatio,brief.market_guidance!==false);
      const sizeScore=Math.abs(heated-brief.heated_sqft)/Math.max(1000,brief.heated_sqft)*80;
      const siteScore=placement?(placement.driveway?.extension_ft||0)*.06-Math.min(placement.clearance_ft,24)*.22:0;
      const candidate={
        ...option,template,placement,model,designAdjustment,programDifference,changes:[],issues,dailyRoutes,precedent,adjustedForLot,
        score:sizeScore+siteScore-designAdjustment.market-designAdjustment.client+
          precedent.filter(check=>!check.met&&check.sources.length).length*3,
        gates:[issues.length||grid&&!placement||access.length&&!placement?.driveway?1:0,
          programDifference,issues.length,grid&&!placement?1:0,access.length&&!placement?.driveway?1:0],
        siteStatus:!grid?'awaiting_survey':placement?'inside_trace':'no_fit_found'
      };
      candidate.design=designLogic.recommend(candidate,brief,archiveEvidence);
      options.push(candidate);
    }
    return options.sort(compare);
  }

  return {generate,area,locate,siteGrid,assess,walkRoute};
})();

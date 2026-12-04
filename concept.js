'use strict';
// Polygons and survey placement share the same local drawing units as studio.js.
const conceptEngine = (() => {
  // Approximate overhead-door frontage segments from the traced garage sheets.
  const GARAGE_EDGE = {
    sundagger:[7,8], guitierrez:[7,8], basketweaver:[4,5], ridenour:[3,4], vintage:[0,1]
  };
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

  function mapRing(ring, axis, cuts, transform) {
    const result=[];
    ring.forEach((p,i)=>{
      const q=ring[(i+1)%ring.length];
      result.push(transform(p));
      const changes=cuts.map(c=>(c-p[axis])/(q[axis]-p[axis])).filter(t=>t>1e-7&&t<1-1e-7).sort((a,b)=>a-b);
      for(const t of changes)result.push(transform([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]));
    });
    return result;
  }

  function reshape(template,cuts,axis,amount) {
    const width=cuts[1]-cuts[0];
    const transform=p=>{
      const q=p.slice();
      q[axis]+=amount*clamp((p[axis]-cuts[0])/width,0,1);
      return q;
    };
    const polygon=ring=>mapRing(ring,axis,cuts,transform);
    return {
      ...template,
      garage_entry:template.garage_entry?.map(transform),
      footprints:template.footprints.map(f=>{
        const polygon_ft=polygon(f.polygon_ft);
        const {polygon_px: originalTrace, ...record}=f;
        return {...record,polygon_ft,derived_area_sqft:area(polygon_ft)};
      }),
      rooms:template.rooms.map(r=>{
        const polygon_ft=polygon(r.polygon_ft);
        return {...r,polygon_ft,center_ft:transform(r.center_ft),approx_region_area_sqft:area(polygon_ft)};
      })
    };
  }

  function trimPatio(template,target) {
    const patio=template.footprints.find(f=>f.id==='rear_covered');
    if(!patio||area(patio.polygon_ft)<target+15)return null;
    const ring=patio.polygon_ft;
    const protectedRings=template.footprints.filter(f=>f.id!=='rear_covered').map(f=>f.polygon_ft);
    const protectedPoints=protectedRings.flat();
    // Clip only an exposed band beyond every heated, garage and front-porch vertex.
    // This leaves existing connections and covered-space interfaces intact.
    let best=null;
    for(const axis of [0,1])for(const sign of [-1,1]){
      const exposed=ring.map(p=>sign*p[axis]);
      const max=Math.max(...exposed);
      const lower=Math.max(...protectedPoints.map(p=>sign*p[axis]))+0.5;
      if(max-lower<2)continue;
      for(let inset=1;inset<=Math.min(8,max-lower);inset++){
        const limit=max-inset;
        const result=[];
        let crossings=0;
        ring.forEach((a,i)=>{
          const b=ring[(i+1)%ring.length],av=sign*a[axis]-limit,bv=sign*b[axis]-limit;
          if(av<=0)result.push(a);
          if((av<0&&bv>0)||(av>0&&bv<0)){
            crossings++;
            const t=av/(av-bv);
            result.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);
          }
        });
        if(crossings!==2||result.length<3)continue;
        const revised=area(result);
        if(revised<target*0.94||area(ring)-revised<15)continue;
        if(!best||Math.abs(revised-target)<Math.abs(best.revised-target))best={ring:result,revised,inset};
      }
    }
    if(!best)return null;
    const {polygon_px: originalTrace, ...patioProperties}=patio;
    return {
      template:{...template,footprints:template.footprints.map(f=>f===patio?
        {...patioProperties,polygon_ft:best.ring,derived_area_sqft:best.revised}:f)},
      change:{kind:'patio',feet:best.inset,from:area(ring),to:best.revised}
    };
  }

  function preservesRoomBudget(original,proposal) {
    const areaFor=(template,id)=>template.footprints.find(f=>f.id===id).derived_area_sqft;
    if(areaFor(proposal,'garage')<areaFor(original,'garage')*.92)return false;
    return proposal.rooms.every((room,i)=>{
      const base=area(original.rooms[i].polygon_ft);
      const floor=room.id.includes('bed')?.91:.86;
      return area(room.polygon_ft)>=base*floor;
    });
  }

  function variants(parent,brief,model,hasSite) {
    const garage=parent.template.footprints.find(f=>f.id==='garage');
    const entry=GARAGE_EDGE[parent.id]?.map(i=>garage.polygon_ft[i]);
    const original={...parent.template,garage_entry:entry};
    const heated=original.footprints.find(f=>f.id==='heated');
    const core=original.rooms.filter(r=>['living','kitchen','dining'].includes(r.id));
    const bandRoom=core.find(r=>r.id==='living')||core[0];
    const variants=[{template:original,changes:[],cost:0}];
    if(bandRoom){
      const bounds=ringBounds(bandRoom.polygon_ft);
      for(const axis of [0,1]){
        const span=bounds[axis+2]-bounds[axis];
        const cuts=[bounds[axis]+span*.22,bounds[axis+2]-span*.22];
        const limit=Math.min(5,(cuts[1]-cuts[0])*.19);
        const probe=reshape(original,cuts,axis,1);
        const sensitivity=probe.footprints.find(f=>f.id==='heated').derived_area_sqft-area(heated.polygon_ft);
        if(sensitivity<3||limit<0.55)continue;
        const goal=clamp((brief.heated_sqft-area(heated.polygon_ft))/sensitivity,-limit,limit);
        const amounts=[goal, ...(hasSite?[-limit]:[])];
        const used=new Set();
        for(const value of amounts){
          const amount=Math.round(value*2)/2;
          if(Math.abs(amount)<.5||used.has(amount))continue;
          used.add(amount);
          const proposal=reshape(original,cuts,axis,amount);
          if(!preservesRoomBudget(original,proposal))continue;
          variants.push({template:proposal,
            changes:[{kind:'core_band',axis:axis===0?'plan width':'plan depth',feet:amount,band_ft:cuts}],
            cost:Math.abs(amount)*.45});
        }
      }
    }
    if(hasSite){
      // Outdoor precedent sizes guide how much to keep if the untrimmed patio is a tight fit.
      for(const v of [...variants]){
        const target=area(v.template.footprints.find(f=>f.id==='heated').polygon_ft)*model.patioRatio;
        const trimmed=trimPatio(v.template,target);
        if(trimmed)variants.push({template:trimmed.template,changes:[...v.changes,trimmed.change],cost:v.cost+2.5});
      }
    }
    return variants;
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

  function generate(library,brief,lot,scale,siteInputs={}) {
    const {constraints=[],access=[]}=siteInputs;
    const grid=scale&&lot.length>=3?siteGrid(lot,constraints,access):null;
    const options=[];
    const archiveEvidence=designLogic.archive(library);
    for(const parent of library.filter(p=>p.template)){
      const model=evidence(library,parent,brief);
      let best=null;
      for(const v of variants(parent,brief,model,!!grid)){
        const placement=grid?locate(v.template,grid,scale):null;
        const heated=v.template.footprints.find(f=>f.id==='heated').derived_area_sqft;
        const sizeScore=Math.abs(heated-brief.heated_sqft)/Math.max(1000,brief.heated_sqft)*80;
        const program=programDistance(parent,brief);
        // Boundary fit and meaningful garage/house room dimensions take precedence over tiny area differences.
        const siteScore=grid?(placement? -Math.min(placement.clearance_ft,24)*.22+(access.length?(placement.driveway?placement.driveway.extension_ft*.06:24):0):60):0;
        const uncertainty=parent.template.status.includes('discrepancies')?0.8:0;
        const designAdjustment=designLogic.variantAdjustment(parent,v.template,brief,model.patioRatio,brief.market_guidance!==false);
        const score=sizeScore+siteScore+v.cost+uncertainty-designAdjustment.market-designAdjustment.client;
        const gates=[grid&&!placement?1:0,program,access.length&&!placement?.driveway?1:0];
        if(!best||compare({gates,score},best)<0)best={
          ...parent,template:v.template,changes:v.changes,placement,model,score,gates,designAdjustment,programDifference:program,
          siteStatus:!grid?'awaiting_survey':placement?'inside_trace':'no_fit_found',
          originalHeated:parent.template.footprints.find(f=>f.id==='heated').derived_area_sqft
        };
      }
      best.design=designLogic.recommend(best,brief,archiveEvidence);
      options.push(best);
    }
    return options.sort(compare);
  }

  return {generate,area,locate,siteGrid,assess};
})();

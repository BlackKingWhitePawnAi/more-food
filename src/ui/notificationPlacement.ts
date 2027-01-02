/** Rectangles in layout-viewport coordinates. Placement never changes the dialog. */
export type NoticeRect={left:number;right:number;top:number;bottom:number}
export type NoticePlacement={rect:NoticeRect;mode:'full'|'compact'|'deferred';edge:'top'|'bottom'}
const width=(r:NoticeRect)=>r.right-r.left
const height=(r:NoticeRect)=>r.bottom-r.top
const clip=(r:NoticeRect,b:NoticeRect):NoticeRect=>({left:Math.max(r.left,b.left),right:Math.min(r.right,b.right),top:Math.max(r.top,b.top),bottom:Math.min(r.bottom,b.bottom)})
const valid=(r:NoticeRect)=>width(r)>0&&height(r)>0
/** Find actual free rectangles by sweeping a bounded set of useful horizontal
 * spans, then merging the occupied vertical intervals for each span. All
 * candidates depend on modal geometry, not the previous notification box. */
export function chooseNoticePlacement(view:NoticeRect,modal:NoticeRect,obstacles:NoticeRect[],maxWidth:number,preferredHeight:number,minimumHeight:number,target:number,gap:number):NoticePlacement{
  if(width(view)<target||height(view)<target)return {rect:view,mode:'deferred',edge:'top'}
  const clipped=obstacles.map(r=>clip(r,view)).filter(valid)
  // A passive notice may start after one or two dense control rows at
  // either edge, never in an interior gap. Limit the edge band to one
  // quarter of a short viewport so keyboard panes cannot become midpoint.
  const edgeBand=Math.min(target*2+gap,height(view)/4)
  function find(boxes:NoticeRect[],minWidth:number,minHeight:number,wantedHeight:number,edge:'top'|'bottom'){
    const edges=[view.left,view.right,...boxes.flatMap(b=>[b.left,b.right])]
    const sizes=[Math.min(maxWidth,width(view)),Math.min(maxWidth,width(view)-target-gap),Math.min(maxWidth,width(view)*.75),Math.min(maxWidth,width(view)*.5),minWidth]
    const spans=new Map<string,{left:number;right:number}>()
    function add(left:number,right:number){
      const l=Math.max(view.left,left),r=Math.min(view.right,right)
      if(r-l+0.01<minWidth||r-l>maxWidth+0.01)return
      spans.set(Math.round(l*2)+':'+Math.round(r*2),{left:l,right:r})
    }
    for(const edge of edges){add(view.left,edge);add(edge,view.right)}
    for(const size of sizes)if(size>=minWidth){
      add((view.left+view.right-size)/2,(view.left+view.right+size)/2)
      for(const edge of edges){add(edge,edge+size);add(edge-size,edge)}
    }
    let best:NoticeRect|undefined,score=-Infinity
    for(const span of spans.values()){
      const relevant=boxes.filter(b=>b.left<span.right&&b.right>span.left).sort((a,b)=>a.top-b.top)
      let start=view.top
      function consider(end:number){
        const available=end-start
        if(available<minHeight||edge==='top'&&start-view.top>edgeBand||edge==='bottom'&&view.bottom-end>edgeBand)return
        const rect={...span,top:start,bottom:end}
        // Prefer a comfortably wide readable stack with capacity for the
        // requested queue. Ties favor the selected edge and central alignment.
        const value=Math.min(1,available/wantedHeight)*4+width(rect)/maxWidth*3
          + (edge==='top'?(view.bottom-start)/height(view):(end-view.top)/height(view))*.25-Math.abs((span.left+span.right-view.left-view.right)/width(view))*.05
        if(value>score){score=value;best=rect}
      }
      for(const occupied of relevant){consider(occupied.top);start=Math.max(start,occupied.bottom)}
      consider(view.bottom)
    }
    return best
  }
  const minimumWidth=Math.min(maxWidth,target*4+gap*2)
  const outside=clip(modal,view)
  // Prefer a readable top-edge card, then the bottom edge. A desktop
  // side strip is still preferred over covering noninteractive modal text.
  for(const edge of ['top','bottom'] as const){
    const full=find([...clipped,...(valid(outside)?[outside]:[])],minimumWidth,minimumHeight,preferredHeight,edge)
      ??find(clipped,minimumWidth,minimumHeight,preferredHeight,edge)
    if(full)return {rect:full,mode:'full',edge}
  }
  // No passive free card at either edge: expose the explicit disclosure
  // only if its complete touch target fits near an edge. Interior holes
  // are intentionally not candidates even when they are larger.
  for(const edge of ['top','bottom'] as const){
    const compact=find(clipped,target,target,target,edge)
    if(compact)return {rect:compact,mode:'compact',edge}
  }
  return {rect:view,mode:'deferred',edge:'top'}
}

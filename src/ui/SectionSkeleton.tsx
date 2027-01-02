import {useState} from 'react'
import type {SectionId} from '../app/navigation'
import styles from './SectionSkeleton.module.css'

/** Query data is initially absent, but filter/date refreshes must never hide
 * the already revealed page or reset its activation animation. */
export function useInitialSectionReady(ready:boolean):boolean{
  const [revealed,setRevealed]=useState(ready)
  if(ready&&!revealed)setRevealed(true)
  return ready||revealed
}

function Line({width='wide'}:{width?:'wide'|'medium'|'short'}){
  return <span className={styles.line} data-width={width}/>
}
function Card({children}:{children:React.ReactNode}){
  return <div className={styles.card}>{children}</div>
}
function Controls(){return <div className={styles.controls}><span/><span/></div>}
function Rows({count=3}:{count?:number}){return Array.from({length:count},(_,i)=><Card key={i}><Line width="medium"/><Line width="wide"/><Line width="short"/></Card>)}

/** Paint-only placeholders: never represent actual counts, values or controls. */
export function SectionSkeleton({section,label,bodyOnly=false,testId,className}:{section:SectionId;label:string;bodyOnly?:boolean;testId?:string;className?:string}){
  return <div className={[styles.root,className].filter(Boolean).join(' ')} role="status" data-testid={testId} data-skeleton-section={section}>
    <span className={styles.srOnly}>{label}</span>
    <div aria-hidden="true" className={styles.stack} data-body-only={bodyOnly||undefined}>
      {section==='meal-plan'?<>
        {!bodyOnly&&<Card><Line width="short"/><div className={styles.ration}><div><Line/><Line width="medium"/></div><span className={styles.ring}/><div><Line/><Line width="medium"/></div></div><Line/><Line/><Line/><Controls/></Card>}
        <Controls/><Rows count={2}/>
      </>:section==='shopping'?<>
        {!bodyOnly&&<><div className={styles.metrics}><Card><Line width="medium"/><Line width="short"/></Card><Card><Line width="medium"/><Line width="short"/></Card></div><Controls/></>}
        {[0,1,2].map(i=><Card key={i}><div className={styles.disclosure}><Line/><Line width="short"/></div></Card>)}
      </>:section==='analytics'?<>
        {!bodyOnly&&<><Controls/><Card><Line width="medium"/><Controls/><Line width="short"/></Card></>}
        <Card><Line width="medium"/><div className={styles.metrics}>{[0,1,2,3].map(i=><div key={i} className={styles.metric}><Line/><Line width="medium"/></div>)}</div></Card>
        <Card><Line width="medium"/><div className={styles.chart}>{[44,72,55,84,65,92,70].map(h=><span key={h} style={{height:h+'%'}}/>)}</div></Card>
      </>:section==='recipes'?<>
        {!bodyOnly&&<><div className={styles.disclosure}><Line width="medium"/><span className={styles.field}/></div><Controls/><Controls/><span className={styles.field}/></>}
        {[0,1,2].map(i=><Card key={i}><Line width="medium"/><div className={styles.controls}><Line/><Line/></div><Line/><Line width="short"/></Card>)}
      </>:<>
        {!bodyOnly&&<Card><Line width="short"/><span className={styles.field}/><Controls/><Controls/></Card>}
        <Rows count={3}/>
      </>}
    </div>
  </div>
}

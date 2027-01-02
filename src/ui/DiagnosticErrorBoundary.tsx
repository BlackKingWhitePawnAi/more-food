import {useLocale} from '../i18n/react'
import {Component,type ReactNode} from 'react'
import {EmergencyErrorReportDialog} from '../features/diagnostics/ErrorReportDialog'
import styles from './DiagnosticErrorBoundary.module.css'
import {Button} from './components'
import {captureDiagnosticError,type IncidentRef} from '../infrastructure/diagnostics/journal'

function Failure({incident,reportOpen,openReport,closeReport}:{incident?:IncidentRef;reportOpen:boolean;openReport:()=>void;closeReport:()=>void}){
 const {t}=useLocale()
 return <main role="alert" className={styles.fallback}><h1>{t('shell.boundaryTitle')}</h1><p>{t('shell.boundaryMessage')}</p><Button data-testid="shared.error.reload" onClick={()=>window.location.reload()}>{t('shell.reload')}</Button><Button data-testid="shared.error.report" variant="outlined" onClick={openReport}>{t('diagnostics.reportError')}</Button>{reportOpen&&<EmergencyErrorReportDialog incident={incident} onClose={closeReport}/>}</main>
}

/** React catches render failures separately from the window error listener.
 * Report a closed error code, never messages, component stacks or props. */
export class DiagnosticErrorBoundary extends Component<{children:ReactNode},{failed:boolean;incident?:IncidentRef;reportOpen:boolean}> {
 state:{failed:boolean;incident?:IncidentRef;reportOpen:boolean}={failed:false,reportOpen:false}
 static getDerivedStateFromError(){return {failed:true}}
 componentDidCatch(error:Error){this.setState({incident:captureDiagnosticError('boundaryError',error)})}
 render(){return this.state.failed?<Failure incident={this.state.incident} reportOpen={this.state.reportOpen} openReport={()=>this.setState({reportOpen:true})} closeReport={()=>this.setState({reportOpen:false})}/>:this.props.children}
}

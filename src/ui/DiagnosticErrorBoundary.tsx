import {Component,type ReactNode} from 'react'
import {EmergencyErrorReportDialog} from '../features/diagnostics/ErrorReportDialog'
import styles from './DiagnosticErrorBoundary.module.css'
import {Button} from './components'
import {captureDiagnosticError,type IncidentRef} from '../infrastructure/diagnostics/journal'

/** React catches render failures separately from the window error listener.
 * Report a closed error code, never messages, component stacks or props. */
export class DiagnosticErrorBoundary extends Component<{children:ReactNode},{failed:boolean;incident?:IncidentRef;reportOpen:boolean}> {
 state:{failed:boolean;incident?:IncidentRef;reportOpen:boolean}={failed:false,reportOpen:false}
 static getDerivedStateFromError(){return {failed:true}}
 componentDidCatch(error:Error){this.setState({incident:captureDiagnosticError('boundaryError',error)})}
 render(){return this.state.failed?<main role="alert" className={styles.fallback}><h1>Не удалось открыть приложение</h1><p>Перезагрузите приложение и попробуйте снова.</p><Button onClick={()=>window.location.reload()}>Перезагрузить</Button><Button variant="outlined" onClick={()=>this.setState({reportOpen:true})}>Сообщить об ошибке</Button>{this.state.reportOpen&&<EmergencyErrorReportDialog incident={this.state.incident} onClose={()=>this.setState({reportOpen:false})}/>}</main>:this.props.children}
}

import {useLocale} from '../i18n/react'
import {Component,type ReactNode} from 'react'
import {captureDiagnosticError} from '../infrastructure/diagnostics/journal'

function Failure(){const {t}=useLocale();return <main role="alert"><h1>{t('shell.boundaryTitle')}</h1><p>{t('shell.boundaryMessage')}</p><button type="button" onClick={()=>window.location.reload()}>{t('shell.reload')}</button></main>}

/** React catches render failures separately from the window error listener.
 * Report a closed error code, never messages, component stacks or props. */
export class DiagnosticErrorBoundary extends Component<{children:ReactNode},{failed:boolean}> {
 state={failed:false}
 static getDerivedStateFromError(){return {failed:true}}
 componentDidCatch(error:Error){captureDiagnosticError('boundaryError',error)}
 render(){return this.state.failed?<Failure/>:this.props.children}
}

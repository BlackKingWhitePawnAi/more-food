import {Component,type ReactNode} from 'react'
import {captureDiagnosticError} from '../infrastructure/diagnostics/journal'

/** React catches render failures separately from the window error listener.
 * Report a closed error code, never messages, component stacks or props. */
export class DiagnosticErrorBoundary extends Component<{children:ReactNode},{failed:boolean}> {
 state={failed:false}
 static getDerivedStateFromError(){return {failed:true}}
 componentDidCatch(error:Error){captureDiagnosticError('boundaryError',error)}
 render(){return this.state.failed?<main role="alert"><h1>Не удалось открыть приложение</h1><p>Перезагрузите приложение и попробуйте снова.</p><button type="button" onClick={()=>window.location.reload()}>Перезагрузить</button></main>:this.props.children}
}

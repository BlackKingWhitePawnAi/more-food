import {DiagnosticErrorBoundary} from './ui/DiagnosticErrorBoundary'
import {initializeDiagnostics} from './infrastructure/diagnostics/journal'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './app/App'
import './styles.css'
import {applyTheme,readTheme,resolveTheme} from './features/settings/theme'
import {ThemeProvider} from './features/settings/ThemeProvider'
initializeDiagnostics(window)
applyTheme(resolveTheme(readTheme(),new Date()))

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(
  <StrictMode>
    <DiagnosticErrorBoundary><ThemeProvider><App /></ThemeProvider></DiagnosticErrorBoundary>
  </StrictMode>,
)

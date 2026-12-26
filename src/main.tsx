import { installNativeLinks } from './lib/native'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { initPersistence } from './lib/persistence'
import { preparePublic } from './lib/publicData'
import ErrorBoundary from './components/ErrorBoundary'
import './styles.css'
import './mobile.css'

installNativeLinks()

async function start() {
  await Promise.all([initPersistence(), preparePublic()])
  const { default: App } = await import('./App')
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  )
}

void start()

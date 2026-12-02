import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './index.css'

// Test Draw kept hands and overrides here; it's gone, so drop what it left.
try {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('practice-')) localStorage.removeItem(key)
  }
} catch { /* storage unavailable */ }

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import 'tldraw/tldraw.css'
import { AppShell } from './app/AppShell'
import { Dashboard } from './pages/Dashboard'
import { Editor } from './pages/Editor'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AppShell>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/p/:id" element={<Editor />} />
        </Routes>
      </AppShell>
    </BrowserRouter>
  </StrictMode>,
)

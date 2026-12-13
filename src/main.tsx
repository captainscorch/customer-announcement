import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import 'tldraw/tldraw.css'
import { AppShell } from './app/AppShell'
import { Dashboard } from './pages/Dashboard'
import { EditorRoute, NotFound } from './pages/Editor'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/*
      Without transitions: the router would otherwise change the page in a React transition, which
      every more urgent update interrupts. A playing preview reports its position on every frame,
      so on a busy machine "All videos" changed the address and left the editor on screen.
    */}
    <BrowserRouter useTransitions={false}>
      <AppShell>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/p/:id" element={<EditorRoute />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </AppShell>
    </BrowserRouter>
  </StrictMode>,
)

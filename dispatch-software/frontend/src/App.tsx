import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { ToastProvider } from './components/ui'
import DispatchApp from './dispatch/DispatchApp'

/** The dispatch software dashboard. Every screen lives under /dispatch. */
export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/dispatch/*" element={<DispatchApp />} />
          <Route path="*" element={<Navigate to="/dispatch" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}

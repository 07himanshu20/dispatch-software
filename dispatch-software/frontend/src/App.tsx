import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { ToastProvider } from './components/ui'
import DispatchApp from './dispatch/DispatchApp'
import DriverApp from './driver/DriverApp'

/** The dispatch software dashboard lives under /dispatch; the driver phone app under /driver. */
export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/dispatch/*" element={<DispatchApp />} />
          <Route path="/driver/*" element={<DriverApp />} />
          <Route path="*" element={<Navigate to="/dispatch" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}

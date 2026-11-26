import { BrowserRouter, Route, Routes } from 'react-router-dom'
import ClientApp from './client/ClientApp'
import { ToastProvider } from './components/ui'
import DispatchApp from './dispatch/DispatchApp'

/** Two products in one app: the client booking portal at / and the dispatch dashboard at /dispatch. */
export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/dispatch/*" element={<DispatchApp />} />
          <Route path="/*" element={<ClientApp />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}

import { BrowserRouter } from 'react-router-dom'
import ClientApp from './client/ClientApp'
import { ToastProvider } from './components/ui'

/** The client booking portal: homepage, sign-in and the four passenger sections. */
export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <ClientApp />
      </BrowserRouter>
    </ToastProvider>
  )
}

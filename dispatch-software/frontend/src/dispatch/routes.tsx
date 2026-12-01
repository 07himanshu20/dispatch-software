/* Route table of the dispatch dashboard (paths relative to /dispatch). Keep in step with nav.ts. */
import type { ReactNode } from 'react'
import Bookings from './pages/Bookings'
import Dashboard from './pages/Dashboard'
import Inbox from './pages/Inbox'
import MapPage from './pages/MapPage'
import NewBooking from './pages/NewBooking'
import * as S from './pages/sections'

export const ROUTES: { path: string; element: ReactNode }[] = [
  { path: '', element: <Dashboard /> },
  { path: 'inbox', element: <Inbox /> },
  { path: 'bookings', element: <Bookings scope="open" /> },
  { path: 'cleared', element: <Bookings scope="cleared" /> },
  { path: 'map', element: <MapPage /> },
  { path: 'new-booking', element: <NewBooking /> },
  { path: 'shared', element: <S.SharedPlatform /> },
  { path: 'clients/directory', element: <S.ClientDirectory /> },
  { path: 'clients/corporate', element: <S.CorporateAccounts /> },
  { path: 'drivers/roster', element: <S.DriverRoster /> },
  { path: 'drivers/vehicles', element: <S.Vehicles /> },
  { path: 'drivers/documents', element: <S.DriverDocuments /> },
  { path: 'crm/leads', element: <S.Leads /> },
  { path: 'crm/feedback', element: <S.CustomerFeedback /> },
  { path: 'affiliate/partners', element: <S.AffiliatePartners /> },
  { path: 'affiliate/jobs', element: <S.AffiliateJobs /> },
  { path: 'finance/report', element: <S.FinanceReport /> },
  { path: 'finance/invoices', element: <S.InvoiceSummary /> },
  { path: 'finance/archived', element: <S.ArchivedInvoices /> },
  { path: 'finance/generate', element: <S.GenerateInvoice /> },
  { path: 'finance/payment-links', element: <S.PaymentLinks /> },
  { path: 'finance/driver-payments', element: <S.DriverPayments /> },
  { path: 'finance/refunds', element: <S.Refunds /> },
  { path: 'compliance/tfl-summary', element: <S.TflSummary /> },
  { path: 'compliance/service-failures', element: <S.ServiceFailures /> },
  { path: 'compliance/complaints', element: <S.Complaints /> },
  { path: 'compliance/lost-property', element: <S.LostProperty /> },
  { path: 'compliance/staff-register', element: <S.StaffRegister /> },
  { path: 'compliance/tfl-weekly', element: <S.TflWeekly /> },
  { path: 'open-api', element: <S.OpenApi /> },
  { path: 'help-desk', element: <S.HelpDesk /> },
]

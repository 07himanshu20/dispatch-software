/* Every "section" screen of the dispatch dashboard (routes.tsx imports these by name). */
import './sections.css'

export {
  AffiliateJobs, AffiliatePartners, ArchivedInvoices, ClientDirectory, Complaints, CorporateAccounts, CustomerFeedback,
  DriverDocuments, DriverPayments, DriverRoster, HelpDesk, InvoiceSummary, Leads, LostProperty, PaymentLinks, Refunds,
  ServiceFailures, StaffRegister, Vehicles,
} from './sections/lists'
export { TflSummary, TflWeekly } from './sections/compliance'
export { FinanceReport, GenerateInvoice } from './sections/finance'
export { OpenApi } from './sections/open-api'
export { SharedPlatform } from './sections/shared-platform'

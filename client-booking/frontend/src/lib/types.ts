export type Realm = 'client' | 'dispatch'

export interface User {
  id: number
  username: string
  email: string
  phone: string
  first_name: string
  last_name: string
  name: string
  role: 'customer' | 'dispatcher' | 'admin'
  id_type: string
  id_type_label: string
  id_number: string
  has_id_document: boolean
  address: string
  joined: string
}

export interface Place {
  label: string
  lat: number
  lng: number
  name?: string
  city?: string
  country?: string
}

export type LatLng = [number, number]

export interface RouteOption {
  index: number
  label: string
  summary: string
  distance_m: number
  duration_s: number
  fare: number
  /** Fare for each vehicle class on this route, e.g. { executive: 95.03, luxury: 140.2 }. */
  fares: Record<string, number>
  approximate: boolean
  geometry: LatLng[]
  via?: { name: string; lat: number; lng: number }[]
}

export interface RoutePlan {
  routes: RouteOption[]
  selected: number
  note: string
  vehicle_class: string
  currency: string
}

export type BookingStatus = 'pending' | 'allocated' | 'en_route' | 'arrived' | 'on_trip' | 'completed' | 'cancelled'

export interface BookingDriver {
  id: number
  name: string
  phone: string
  rating: number
  pco_licence_no: string
  languages: string
}

export interface BookingVehicle {
  id: number
  registration: string
  make: string
  model: string
  colour: string
  description: string
}

export interface Booking {
  id: number
  reference: string
  status: BookingStatus
  status_label: string
  source: string
  source_label: string
  customer: number | null
  customer_name: string
  corporate: number | null
  passenger_name: string
  passenger_phone: string
  passenger_email: string
  pickup_address: string
  pickup_lat: number
  pickup_lng: number
  dropoff_address: string
  dropoff_lat: number
  dropoff_lng: number
  has_pet: boolean
  pet_details: string
  amenities: string[]
  amenity_labels: string[]
  guests: number
  vehicle_class: string
  vehicle_class_label: string
  booking_type: 'now' | 'scheduled'
  scheduled_at: string
  route_preference: string
  route_summary: string
  route_note: string
  distance_m: number
  duration_s: number
  fare: string
  payment_status: string
  payment_method: string
  notes: string
  driver: BookingDriver | null
  vehicle: BookingVehicle | null
  allocated_at: string | null
  dispatched_at: string | null
  arrived_at: string | null
  trip_started_at: string | null
  completed_at: string | null
  cancelled_at: string | null
  cancel_reason: string
  created_at: string
  /** Only present on single-booking (detail) responses. */
  route_geometry?: LatLng[]
  approach_geometry?: LatLng[]
}

export interface Tracking {
  reference: string
  status: BookingStatus
  status_label: string
  position: { lat: number; lng: number } | null
  bearing: number
  progress: number
  eta_seconds: number | null
  eta_label: string
  phase: string
}

export interface Meta {
  brand: string
  currency: string
  amenities: { key: string; label: string; price: number }[]
  vehicle_classes: { key: string; label: string; example: string; seats: number; suitcases: number; carry_on: number }[]
  pet_surcharge: number
}

export interface FleetDriver {
  id: number
  name: string
  status: string
  lat: number
  lng: number
  bearing: number
  vehicle: string
  booking: string | null
  phase: string
  eta_label?: string
}

/** A row from the generic dispatch resource endpoint (/api/dispatch/r/<name>/). */
export type Row = Record<string, any> & { id: number }

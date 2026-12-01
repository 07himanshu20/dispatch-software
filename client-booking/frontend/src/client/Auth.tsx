import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, FileUp, RefreshCw, ShieldCheck } from 'lucide-react'
import { api, ApiError } from '../lib/api'
import type { Session } from '../lib/api'
import { useSession } from '../lib/session'
import { Field, Spinner } from '../components/ui'
import { Brand } from './Home'

function AuthShell({ title, lead, children, wide }: { title: string; lead: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className="auth">
      <aside className="auth-side on-dark">
        <Brand />
        <div>
          <h1>{title}</h1>
          <p>{lead}</p>
          <ul>
            {['Fixed fares shown before you book', 'Choose your own route on the map', 'Live tracking and an AI concierge'].map((t) => (
              <li key={t}><Check size={16} color="var(--gold)" /> {t}</li>
            ))}
          </ul>
        </div>
        <span className="small" style={{ opacity: 0.5 }}>Licensed private hire operator</span>
      </aside>
      <main className="auth-main">
        <div className={`auth-card ${wide ? 'wide' : ''}`}>{children}</div>
      </main>
    </div>
  )
}

/** When a form is shown inside the booking steps it has no page of its own and reports back when done. */
export interface Embedded { onDone: () => void }

function Frame({ embedded, children, ...shell }: { embedded: boolean; title: string; lead: string; wide?: boolean; children: ReactNode }) {
  return embedded ? <div className="auth-embed">{children}</div> : <AuthShell {...shell}>{children}</AuthShell>
}

/** Captcha image + answer box. Call `refresh()` after any failed attempt: each captcha works once. */
export function useCaptcha() {
  const [captcha, setCaptcha] = useState<{ id: string; svg: string } | null>(null)
  const [answer, setAnswer] = useState('')
  const refresh = useCallback(async () => {
    setAnswer('')
    try {
      setCaptcha(await api('/api/auth/captcha/', { anonymous: true }))
    } catch {
      setCaptcha(null)
    }
  }, [])
  useEffect(() => {
    void refresh()
  }, [refresh])
  return { captcha, answer, setAnswer, refresh }
}

export function CaptchaField({ state, error }: { state: ReturnType<typeof useCaptcha>; error?: string }) {
  return (
    <Field label="Security check" error={error} hint="Type the characters shown. Not case-sensitive.">
      <div className="captcha">
        <div className="captcha-img" dangerouslySetInnerHTML={{ __html: state.captcha?.svg ?? '' }} aria-label="Captcha image" />
        <button type="button" className="btn icon" onClick={() => void state.refresh()} aria-label="New captcha" title="New captcha"><RefreshCw size={16} /></button>
        <input className={`input ${error ? 'invalid' : ''}`} value={state.answer} onChange={(e) => state.setAnswer(e.target.value)} placeholder="Characters" maxLength={5} autoComplete="off" autoCapitalize="characters" style={{ textTransform: 'uppercase', letterSpacing: '0.2em', fontWeight: 600 }} />
      </div>
    </Field>
  )
}

export function Login({ embedded }: { embedded?: Embedded } = {}) {
  const { signIn } = useSession()
  const navigate = useNavigate()
  const captcha = useCaptcha()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    setField('')
    try {
      const session = await api<Session>('/api/auth/login/', {
        anonymous: true,
        body: { email, password, captcha_id: captcha.captcha?.id, captcha_answer: captcha.answer, portal: 'client' },
      })
      if (session.user.role !== 'customer') {
        setError('This is a dispatch staff account. Please use the dispatch desk login.')
        void captcha.refresh()
        return
      }
      signIn(session)
      if (embedded) embedded.onDone()
      else navigate('/app/new')
    } catch (err) {
      setError((err as Error).message)
      setField(err instanceof ApiError ? err.field ?? '' : '')
      void captcha.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Frame embedded={!!embedded} title="Welcome back." lead="Log in to book a chauffeur, manage your journeys and follow your car live.">
      {!embedded && <>
        <h2>Log in</h2>
        <p className="muted" style={{ margin: '6px 0 22px' }}>New to Meridian? <Link className="link" to="/signup">Create an account</Link></p>
      </>}
      <form className="stack" onSubmit={submit}>
        <Field label="Email">
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com" />
        </Field>
        <Field label="Password">
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
        </Field>
        <CaptchaField state={captcha} error={field === 'captcha' ? error : undefined} />
        {error && field !== 'captcha' && <div className="alert bad">{error}</div>}
        <button className="btn primary lg block" disabled={busy || !captcha.answer}>{busy && <Spinner />} Log in</button>
        <div className="row between">
          <Link className="link small" to="/forgot" target={embedded ? '_blank' : undefined}>Forgot password?</Link>
          {!embedded && <Link className="small muted" to="/">Back to homepage</Link>}
        </div>
      </form>
      <div className="demo-hint">
        <b>Demo account</b> — demo@meridian.test / Demo@12345{' '}
        <button type="button" className="link small" onClick={() => { setEmail('demo@meridian.test'); setPassword('Demo@12345') }}>Fill in</button>
      </div>
    </Frame>
  )
}

const ID_TYPES = [
  { value: 'driving_licence', label: 'Driving licence' },
  { value: 'passport', label: 'Passport' },
  { value: 'govt_id', label: 'Government ID' },
]

export function Signup({ embedded }: { embedded?: Embedded } = {}) {
  const { signIn } = useSession()
  const navigate = useNavigate()
  const [form, setForm] = useState({ full_name: '', username: '', email: '', phone: '', password: '', id_type: 'passport', id_number: '' })
  const [file, setFile] = useState<File | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErrors({})
    setError('')
    const data = new FormData()
    Object.entries(form).forEach(([k, v]) => data.append(k, v))
    if (file) data.append('id_document', file)
    try {
      signIn(await api<Session>('/api/auth/signup/', { anonymous: true, form: data }))
      if (embedded) embedded.onDone()
      else navigate('/app/new')
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      else setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Frame embedded={!!embedded} wide title="Travel the Meridian way." lead="Create your account once. After that, a chauffeur is never more than a minute away.">
      {!embedded && <>
        <h2>Create your account</h2>
        <p className="muted" style={{ margin: '6px 0 22px' }}>Already registered? <Link className="link" to="/login">Log in</Link></p>
      </>}
      <form className="stack" onSubmit={submit}>
        <div className="grid c2">
          <Field label="Full name" error={errors.full_name}><input className="input" value={form.full_name} onChange={set('full_name')} autoComplete="name" placeholder="Alex Carter" /></Field>
          <Field label="Username" error={errors.username}><input className={`input ${errors.username ? 'invalid' : ''}`} value={form.username} onChange={set('username')} required autoComplete="username" placeholder="alex.carter" /></Field>
          <Field label="Email" error={errors.email}><input className={`input ${errors.email ? 'invalid' : ''}`} type="email" value={form.email} onChange={set('email')} required autoComplete="email" /></Field>
          <Field label="Phone number" error={errors.phone}><input className={`input ${errors.phone ? 'invalid' : ''}`} value={form.phone} onChange={set('phone')} required inputMode="tel" autoComplete="tel" placeholder="+44 7700 900123" /></Field>
        </div>
        <Field label="Password" error={errors.password} hint="At least 8 characters; avoid common passwords.">
          <input className={`input ${errors.password ? 'invalid' : ''}`} type="password" value={form.password} onChange={set('password')} required minLength={8} autoComplete="new-password" />
        </Field>
        <div className="section-label" style={{ marginTop: 6 }}>Proof of identity</div>
        <div className="grid c2">
          <Field label="ID type" error={errors.id_type}>
            <select className="select" value={form.id_type} onChange={set('id_type')}>{ID_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
          </Field>
          <Field label="ID number" error={errors.id_number}><input className={`input ${errors.id_number ? 'invalid' : ''}`} value={form.id_number} onChange={set('id_number')} required /></Field>
        </div>
        <Field label="Upload your ID (optional)" error={errors.id_document} hint="PDF, JPG, PNG or WebP, up to 5 MB. Stored privately and never shown publicly.">
          <label className="file-drop">
            <FileUp size={20} color="var(--muted)" />
            <span className="grow truncate">{file ? file.name : 'Choose a file…'}</span>
            {file && <ShieldCheck size={18} color="var(--ok)" />}
            <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        </Field>
        {error && <div className="alert bad">{error}</div>}
        <button className="btn primary lg block" disabled={busy}>{busy && <Spinner />} Sign up</button>
        {!embedded && <Link className="small muted" to="/" style={{ textAlign: 'center' }}>Back to homepage</Link>}
      </form>
    </Frame>
  )
}

export function Forgot() {
  const navigate = useNavigate()
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email')
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState<{ sent_to: string; demo_code: string } | null>(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const request = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError('')
    try {
      setSent(await api('/api/auth/forgot/request/', { anonymous: true, body: { email } }))
      setCode('')
      setStep('code')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const verify = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/auth/forgot/verify/', { anonymous: true, body: { email, code, new_password: password } })
      setStep('done')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell title="Let's get you back in." lead="We confirm it is you with a one-time code sent to your registered mobile, then you choose a new password.">
      {step === 'email' && (
        <form className="stack" onSubmit={request}>
          <h2>Forgot password</h2>
          <p className="muted">Enter your account email and we will send a 6-digit verification code.</p>
          <Field label="Email"><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
          {error && <div className="alert bad">{error}</div>}
          <button className="btn primary lg block" disabled={busy}>{busy && <Spinner />} Send verification code</button>
          <Link className="link small" to="/login">Back to log in</Link>
        </form>
      )}
      {step === 'code' && sent && (
        <form className="stack" onSubmit={verify}>
          <h2>Two-factor verification</h2>
          <p className="muted">We sent a 6-digit code to your mobile ending <b>{sent.sent_to.slice(-3)}</b>. It expires in 10 minutes.</p>
          <div className="alert info">
            <b>Demo mode:</b> text messages are not sent yet. Your code is <b className="mono" style={{ fontSize: 15 }}>{sent.demo_code}</b>{' '}
            <button type="button" className="link small" onClick={() => setCode(sent.demo_code)}>Fill in</button>
          </div>
          <Field label="Verification code">
            <input className="input otp" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" required autoFocus />
          </Field>
          <Field label="New password" hint="At least 8 characters.">
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required autoComplete="new-password" />
          </Field>
          {error && <div className="alert bad">{error}</div>}
          <button className="btn primary lg block" disabled={busy || code.length !== 6}>{busy && <Spinner />} Verify and reset password</button>
          <div className="row between">
            <button type="button" className="link small" onClick={() => void request()}>Resend code</button>
            <button type="button" className="link small" onClick={() => setStep('email')}>Use a different email</button>
          </div>
        </form>
      )}
      {step === 'done' && (
        <div className="stack" style={{ textAlign: 'center' }}>
          <div className="confirm-badge"><Check size={40} /></div>
          <h2>Password updated</h2>
          <p className="muted">You can now log in with your new password.</p>
          <button className="btn primary lg block" onClick={() => navigate('/login')}>Go to log in</button>
        </div>
      )}
    </AuthShell>
  )
}

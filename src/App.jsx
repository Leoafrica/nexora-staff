import { useCallback, useEffect, useMemo, useState } from 'react'
import { configReady, supabase } from './supabase'

const money = (n, currency = 'USD') => {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(n || 0)) }
  catch { return `${Number(n || 0).toFixed(2)} ${currency}` }
}
const date = value => value ? new Date(value).toLocaleString() : '—'
const rolesLabel = roles => roles.map(r => r.replaceAll('_', ' ')).join(' · ')
const can = (roles, allowed) => roles.some(r => allowed.includes(r))

export default function App() {
  const [session, setSession] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [roles, setRoles] = useState([])
  const [page, setPageState] = useState(() => {
    try { return localStorage.getItem('nexora_staff_active_page') || 'overview' } catch { return 'overview' }
  })
  const [pageHistory, setPageHistory] = useState([])
  const setPage = next => {
    setPageHistory(previous => page === next ? previous : [...previous.slice(-19), page])
    setPageState(next)
  }
  const goBack = () => {
    setPageHistory(previous => {
      const next = previous[previous.length - 1] || 'overview'
      setPageState(next)
      return previous.slice(0, -1)
    })
  }
  const [data, setData] = useState({ customers: [], accounts: [], withdrawals: [], transactions: [], tickets: [], orders: [], products: [], deposits: [], paymentAccounts: [], activity: [] })
  const [paymentAccountForm, setPaymentAccountForm] = useState({ payment_method: 'Bank Transfer', account_label: '', account_name: '', bank_name: '', account_number: '', routing_details: '', currency: 'USD', instructions: '' })
  const [depositAccountChoice, setDepositAccountChoice] = useState({})
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [credit, setCredit] = useState({ userId: '', amount: '', note: '' })
  const [menuOpen, setMenuOpen] = useState(false)

  const loadWorkspace = useCallback(async (user) => {
    setBusy(true); setError('')
    try {
      const { data: roleRows, error: roleError } = await supabase.from('user_roles').select('role').eq('user_id', user.id)
      if (roleError) throw roleError
      const assigned = (roleRows || []).map(row => row.role)
      const allowed = ['admin', 'manager', 'cashier', 'password_support']
      const authorised = assigned.filter(role => allowed.includes(role))
      if (!authorised.length) {
        await supabase.auth.signOut()
        setSession(null); setRoles([])
        throw new Error('This account does not have staff access. Please contact an administrator.')
      }
      setRoles(authorised)
      const finance = can(authorised, ['admin', 'manager', 'cashier'])
      const support = can(authorised, ['admin', 'manager', 'password_support'])
      const admin = authorised.includes('admin')
      const management = can(authorised, ['admin', 'manager'])
      const jobs = await Promise.all([
        supabase.from('profiles').select('user_id,full_name,phone,country_code,created_at,account_tier,tier3_status,identity_document_path,proof_of_address_path').order('created_at', { ascending: false }).limit(100),
        finance ? supabase.from('customer_accounts').select('user_id,account_reference,account_currency,account_status,created_at').order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
        finance ? supabase.from('withdrawal_requests').select('id,user_id,amount,currency,payout_method,payout_details,status,staff_note,created_at').order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
        finance ? supabase.from('ledger_transactions').select('id,user_id,transaction_type,amount,currency,status,created_at').order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
        support ? supabase.from('support_tickets').select('id,ticket_number,user_id,subject,message,status,created_at,last_activity_at,expired_at,support_ticket_messages(id,sender_role,message,attachment_path,created_at)').order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
        finance ? supabase.from('investment_orders').select('id,user_id,product_id,instrument_id,order_type,amount,currency,status,customer_note,created_at,investment_products(name),market_instruments(name,symbol,exchange,asset_type)').order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
        management ? supabase.from('investment_products').select('*').order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
        finance ? supabase.from('deposit_requests').select('*, deposit_payment_accounts(*)').order('created_at', { ascending: false }).limit(150) : Promise.resolve({ data: [], error: null }),
        finance ? supabase.from('deposit_payment_accounts').select('*').order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
        admin ? supabase.rpc('admin_list_users') : Promise.resolve({ data: [], error: null }),
        supabase.from('audit_logs').select('id,action,target_table,target_id,details,created_at').eq('actor_user_id', user.id).order('created_at', { ascending: false }).limit(200),
      ])
      for (const result of jobs) if (result.error) throw result.error
      const customers = jobs[0].data || []
      if (admin) {
        for (const customer of customers) {
          if (customer.identity_document_path) {
            const { data: file } = await supabase.storage.from('customer-kyc').createSignedUrl(customer.identity_document_path, 300)
            customer.identity_document_url = file?.signedUrl || null
          }
          if (customer.proof_of_address_path) {
            const { data: file } = await supabase.storage.from('customer-kyc').createSignedUrl(customer.proof_of_address_path, 300)
            customer.proof_of_address_url = file?.signedUrl || null
          }
        }
      }
      for (const ticket of (jobs[4].data || [])) {
        for (const message of (ticket.support_ticket_messages || [])) {
          if (message.attachment_path) { const { data: signed } = await supabase.storage.from('support-screenshots').createSignedUrl(message.attachment_path, 3600); message.attachment_url = signed?.signedUrl || null }
        }
      }
      setData({ customers, accounts: jobs[1].data || [], withdrawals: jobs[2].data || [], transactions: jobs[3].data || [], tickets: jobs[4].data || [], orders: jobs[5].data || [], products: jobs[6].data || [], deposits: jobs[7].data || [], paymentAccounts: jobs[8].data || [], staff: jobs[9].data || [], activity: jobs[10].data || [] })
    } catch (e) { setError(e.message || 'Unable to load staff workspace.') }
    finally { setBusy(false) }
  }, [])

  useEffect(() => {
    if (!configReady) return
    supabase.auth.getSession().then(({ data: { session: current } }) => {
      setSession(current)
      if (current?.user) loadWorkspace(current.user)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      if (!next) {
        setRoles([])
        setData({ customers: [], accounts: [], withdrawals: [], transactions: [], tickets: [], orders: [], products: [] })
      }
    })
    return () => subscription.unsubscribe()
  }, [loadWorkspace])

  useEffect(() => {
    if (session?.user?.id) {
      try { localStorage.setItem('nexora_staff_active_page', page) } catch {}
    }
  }, [page, session?.user?.id])

  // Keep the finance withdrawal queue synchronized across customer, staff and admin portals.
  useEffect(() => {
    if (!session?.user?.id || !can(roles, ['admin', 'manager', 'cashier'])) return
    let active = true
    const syncWithdrawals = async () => {
      const { data: rows, error: syncError } = await supabase.from('withdrawal_requests').select('id,user_id,amount,currency,payout_method,payout_details,status,staff_note,created_at').order('created_at', { ascending: false }).limit(100)
      if (active && !syncError) setData(previous => ({ ...previous, withdrawals: rows || [] }))
    }
    syncWithdrawals()
    const channel = supabase.channel('staff-withdrawal-status-sync').on('postgres_changes', { event: '*', schema: 'public', table: 'withdrawal_requests' }, syncWithdrawals).subscribe()
    const timer = window.setInterval(syncWithdrawals, 10000)
    return () => { active = false; window.clearInterval(timer); supabase.removeChannel(channel) }
  }, [session?.user?.id, roles.join('|')])

  const refresh = () => session?.user && loadWorkspace(session.user)
  const customersById = useMemo(() => Object.fromEntries(data.customers.map(c => [c.user_id, c])), [data.customers])
  const notify = message => { setNotice(message); setTimeout(() => setNotice(''), 4000) }

  async function signIn(e) {
    e.preventDefault(); setBusy(true); setError('')
    const { data: result, error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    setBusy(false)
    if (authError) setError('Sign in failed. Check your details and try again.')
    else { setSession(result.session); await loadWorkspace(result.user) }
  }
  async function signOut() { await supabase.auth.signOut(); setSession(null); setRoles([]) }

  async function reviewWithdrawal(id, status) {
    if (!confirm(`Change this withdrawal to ${status.replaceAll('_', ' ')}?`)) return
    setBusy(true); setError('')
    const { error: actionError } = await supabase.rpc('staff_review_withdrawal', { p_request_id: id, p_status: status, p_note: null })
    setBusy(false)
    if (actionError) setError(actionError.message)
    else { notify('Withdrawal status updated.'); refresh() }
  }
  async function reviewTicket(id, status) {
    setBusy(true); setError('')
    const { error: actionError } = await supabase.rpc('staff_update_support_ticket', { p_ticket_id: id, p_status: status, p_note: null })
    setBusy(false)
    if (actionError) setError(actionError.message)
    else { notify('Support ticket updated.'); refresh() }
  }
  async function uploadTicketScreenshot(id, file, input) {
    if (!file) return
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) { setError('Choose a JPG, PNG or WebP screenshot up to 5 MB.'); input.value=''; return }
    setBusy(true); setError('')
    try {
      const extension = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/png' ? 'png' : 'webp'
      const path = `${id}/${session.user.id}/${crypto.randomUUID()}.${extension}`
      const { error: uploadError } = await supabase.storage.from('support-screenshots').upload(path,file,{contentType:file.type,upsert:false})
      if (uploadError) throw uploadError
      const { error: attachError } = await supabase.rpc('staff_send_support_attachment',{p_ticket_id:id,p_path:path})
      if (attachError) throw attachError
      notify('Screenshot sent to the customer.')
      await refresh()
    } catch (e) { setError(e.message || 'Screenshot could not be sent.') }
    finally { setBusy(false); input.value='' }
  }

  async function replyTicket(id, message) {
    if (!message.trim()) return
    setBusy(true); setError('')
    const { error: actionError } = await supabase.rpc('staff_reply_support_ticket', { p_ticket_id: id, p_message: message.trim() })
    setBusy(false)
    if (actionError) { setError(actionError.message); return false }
    notify('Reply sent under the existing Support ID.')
    refresh()
    return true
  }
  async function creditCustomer(e) {
    e.preventDefault()
    const amount = Number(credit.amount)
    if (!credit.userId || !Number.isFinite(amount) || amount <= 0) return setError('Choose a customer and enter a valid amount.')
    if (!confirm(`Credit ${money(amount)} to the selected customer’s internal account ledger?`)) return
    setBusy(true); setError('')
    const { error: actionError } = await supabase.rpc('admin_credit_customer', { p_user_id: credit.userId, p_amount: amount, p_description: credit.note || null })
    setBusy(false)
    if (actionError) setError(actionError.message)
    else { setCredit({ userId: '', amount: '', note: '' }); notify('Internal account ledger credit recorded.'); refresh() }
  }

  async function savePaymentAccount(event) {
    event.preventDefault()
    setBusy(true); setError('')
    const { error: saveError } = await supabase.from('deposit_payment_accounts').insert({ ...paymentAccountForm, created_by: session.user.id, is_active: true })
    setBusy(false)
    if (saveError) setError(saveError.message)
    else { setPaymentAccountForm({ payment_method: 'Bank Transfer', account_label: '', account_name: '', bank_name: '', account_number: '', routing_details: '', currency: 'USD', instructions: '' }); notify('Payment account saved and made available for deposit requests.'); refresh() }
  }

  async function togglePaymentAccount(account) {
    setBusy(true); setError('')
    const { error: updateError } = await supabase.from('deposit_payment_accounts').update({ is_active: !account.is_active, updated_at: new Date().toISOString() }).eq('id', account.id)
    setBusy(false)
    if (updateError) setError(updateError.message)
    else { notify(account.is_active ? 'Payment account deactivated.' : 'Payment account activated.'); refresh() }
  }

  async function sendPaymentInstructions(requestId) {
    const accountId = depositAccountChoice[requestId]
    if (!accountId) { setError('Choose a payment account before sending instructions.'); return }
    if (!confirm('Send these saved payment details to the customer?')) return
    setBusy(true); setError('')
    const sentAt = new Date()
    const expiresAt = new Date(sentAt.getTime() + 24 * 60 * 60 * 1000).toISOString()
    const { error: updateError } = await supabase.from('deposit_requests').update({ payment_account_id: accountId, status: 'instructions_sent', assigned_by: session.user.id, expires_at: expiresAt, updated_at: sentAt.toISOString() }).eq('id', requestId).in('status', ['submitted','instructions_sent'])
    setBusy(false)
    if (updateError) setError(updateError.message)
    else { notify('Payment instructions are now visible in the customer portal.'); refresh() }
  }

  async function updateDepositStatus(requestId, status) {
    setBusy(true); setError('')
    const { error: updateError } = await supabase.from('deposit_requests').update({ status, reviewed_by: session.user.id, updated_at: new Date().toISOString() }).eq('id', requestId)
    setBusy(false)
    if (updateError) setError(updateError.message)
    else { notify('Deposit request status updated.'); refresh() }
  }

  async function completeDeposit(requestId) {
    if (!confirm('Confirm that the funds have been received and independently verified? This will credit the customer ledger once.')) return
    setBusy(true); setError('')
    const { error: completeError } = await supabase.rpc('staff_complete_deposit', { p_request_id: requestId, p_note: 'Payment independently verified by finance staff.' })
    setBusy(false)
    if (completeError) setError(completeError.message)
    else { notify('Verified deposit recorded in the customer ledger.'); refresh() }
  }

  async function reviewTier(userId, approved) {
    const note = prompt(approved ? 'Optional approval note:' : 'Reason for declining the verification:')
    if (note === null) return
    setBusy(true); setError('')
    const { error: actionError } = await supabase.rpc('admin_review_customer_tier3', { p_user_id: userId, p_approved: approved, p_note: note || null })
    setBusy(false)
    if (actionError) setError(actionError.message)
    else { notify('Verification review saved.'); refresh() }
  }

  if (!configReady) return <div className="config-screen"><div className="login-card"><div className="brand-mark">N</div><p className="eyebrow">NEXORA CAPITAL</p><h1>Staff workspace setup</h1><p>Add the two Supabase build secrets to this repository to connect the portal.</p><code>VITE_SUPABASE_URL</code><code>VITE_SUPABASE_PUBLISHABLE_KEY</code></div></div>

  if (!session) return <div className="login-screen"><div className="login-aside"><div className="brand-lockup"><span className="brand-mark">N</span><span>NEXORA <small>CAPITAL & INVESTMENTS</small></span></div><div className="aside-copy"><p className="eyebrow">PRIVATE STAFF ACCESS</p><h1>Clarity for every decision.</h1><p>A secure workspace for authorised Nexora team members.</p></div><div className="aside-foot">STAFF WORKSPACE <span>•</span> SECURE ACCESS</div></div><div className="login-main"><form className="login-card" onSubmit={signIn}><p className="eyebrow">WELCOME BACK</p><h2>Staff sign in</h2><p className="muted">Use your existing authorised staff account.</p><label>Email address<input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></label><label>Password<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>{error && <div className="alert error">{error}</div>}<button className="primary-btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in securely'} <span>→</span></button><p className="login-note">Staff accounts are created and authorised by an administrator. Public registration is disabled.</p></form></div></div>

  const nav = [
    ['overview', 'Overview', '◫', true],
    ['customers', 'Customers', '◎', true],
    ['withdrawals', 'Withdrawals', '↗', can(roles, ['admin', 'manager', 'cashier'])],
    ['deposits', 'Deposits', '↓', can(roles, ['admin', 'manager', 'cashier'])],
    ['support', 'Support', '✳', can(roles, ['admin', 'manager', 'password_support'])],
    ['investments', 'Investment requests', '◇', can(roles, ['admin', 'manager', 'cashier'])],
    ['staff', 'Staff access', '♙', roles.includes('admin')],
    ['activity', 'My activity', '◷', true],
    ['profile', 'My profile', '◉', true],
  ].filter(item => item[3])

  return <div className="app-shell"><aside className={`sidebar ${menuOpen ? "menu-open" : ""}`}><div className="brand-lockup"><span className="brand-mark">N</span><span>NEXORA <small>CAPITAL & INVESTMENTS</small></span></div><div className="side-label">WORKSPACE</div><nav>{nav.map(([id, label, icon]) => <button key={id} className={page === id ? 'nav-item active' : 'nav-item'} onClick={() => { setPage(id); setMenuOpen(false) }}><span>{icon}</span>{label}</button>)}</nav><div className="sidebar-bottom"><div className="secure-dot">● <span>Protected staff session</span></div><button className="signout" onClick={signOut}>↗ Sign out</button></div></aside>{menuOpen && <button className="menu-backdrop" aria-label="Close navigation menu" onClick={() => setMenuOpen(false)} />}<main className="main-area"><header className="topbar"><div className="staff-heading"><button type="button" className="menu-toggle" aria-label="Open navigation menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(v => !v)}><span></span><span></span><span></span></button><button type="button" className="back-btn" onClick={goBack}>← Back</button><div><p className="eyebrow">NEXORA / STAFF</p><h1>{nav.find(n => n[0] === page)?.[1] || (page === 'profile' ? 'My profile' : 'Workspace')}</h1></div></div><div className="top-actions"><span className="role-chip">{rolesLabel(roles)}</span><button className="icon-btn" onClick={refresh} title="Refresh workspace">↻</button><button type="button" className="avatar profile-trigger" title="Open my profile" aria-label="Open my profile" onClick={() => setPage('profile')}>{(session.user.email || 'S').slice(0,1).toUpperCase()}</button></div></header><div className="content">
      {error && <div className="alert error">{error}<button onClick={() => setError('')}>×</button></div>}{notice && <div className="alert success">{notice}</div>}
      {busy && <div className="loading-line">Updating workspace…</div>}
      {page === 'profile' && <div className="panel profile-panel"><div className="panel-head"><div><p className="eyebrow">ACCOUNT SETTINGS</p><h3>My staff profile</h3><p className="muted">Your signed-in staff account details and assigned access.</p></div></div><div className="profile-grid"><div className="profile-avatar-large">{(session.user.email || 'S').slice(0,1).toUpperCase()}</div><div><strong>{session.user.email || 'Staff account'}</strong><small>{rolesLabel(roles)}</small></div><div><span>Email address</span><strong>{session.user.email || '—'}</strong></div><div><span>Assigned roles</span><strong>{rolesLabel(roles) || '—'}</strong></div><div><span>Account user ID</span><strong className="profile-id">{session.user.id}</strong></div><div><span>Account created</span><strong>{date(session.user.created_at)}</strong></div><div><span>Last sign-in</span><strong>{date(session.user.last_sign_in_at)}</strong></div></div></div>}
      {page === 'overview' && <><div className="welcome-row"><div><p className="eyebrow">OPERATIONS SNAPSHOT</p><h2>Good to have you here.</h2><p className="muted">A live view of records your staff role is permitted to access.</p></div><span className="date-pill">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</span></div><div className="stat-grid"><Stat label="Customer profiles" value={data.customers.length} hint="Latest 100 records" /><Stat label="Withdrawals under review" value={data.withdrawals.filter(x => x.status === 'under_review').length} hint="Currently being reviewed" /><Stat label="Rejected withdrawals" value={data.withdrawals.filter(x => x.status === 'rejected').length} hint="Declined requests" /><Stat label="Approved withdrawals" value={data.withdrawals.filter(x => x.status === 'approved').length} hint="Approved requests" /><Stat label="Open support cases" value={data.tickets.filter(x => !['closed','resolved'].includes(x.status)).length} hint="Support access" /><Stat label="Investment requests" value={data.orders.length} hint="Latest 100 records" /></div><div className="panel"><div className="panel-head"><div><p className="eyebrow">RECENT ACTIVITY</p><h3>Latest account transactions</h3></div><button className="text-btn" onClick={() => setPage('customers')}>Customer directory →</button></div><DataTable headers={['Type','Amount','Status','Date']} rows={data.transactions.slice(0,7).map(t => [t.transaction_type, money(t.amount,t.currency), <Status value={t.status}/>, date(t.created_at)])} empty="No transaction records available for this role." /></div></>}
      {page === 'customers' && <><div className="section-intro"><div><p className="eyebrow">CLIENT RECORDS</p><h2>Customer directory</h2><p className="muted">Customer details and verification status. Sensitive documents are available to administrators only.</p></div></div><div className="panel"><DataTable headers={['Customer','Phone','Tier','Verification','Joined']} rows={data.customers.map(c => [<div className="customer-cell"><b>{c.full_name || 'Unnamed customer'}</b><small>{c.user_id}</small></div>, [c.country_code,c.phone].filter(Boolean).join(' ') || '—', c.account_tier || 'tier_1', <Status value={c.tier3_status || 'not_submitted'}/>, date(c.created_at)])} empty="No customer records found." /></div>{roles.includes('admin') && <div className="panel"><div className="panel-head"><div><p className="eyebrow">ADMINISTRATION</p><h3>Manual account credit</h3><p className="muted">Records an internal ledger credit; it is not a bank transfer or verified cash deposit.</p></div></div><form className="credit-form" onSubmit={creditCustomer}><label>Customer<select value={credit.userId} onChange={e => setCredit({...credit,userId:e.target.value})} required><option value="">Select customer</option>{data.customers.map(c => <option key={c.user_id} value={c.user_id}>{c.full_name || c.user_id}</option>)}</select></label><label>Amount (USD)<input type="number" min="0.01" step="0.01" value={credit.amount} onChange={e => setCredit({...credit,amount:e.target.value})} required /></label><label>Description<input value={credit.note} onChange={e => setCredit({...credit,note:e.target.value})} placeholder="Optional ledger description" /></label><button className="primary-btn compact" disabled={busy}>Record credit</button></form></div>}{roles.includes('admin') && <div className="panel"><div className="panel-head"><div><p className="eyebrow">TIER 3 REVIEW</p><h3>Identity verification queue</h3></div></div><DataTable headers={['Customer','Identity document','Address proof','Review']} rows={data.customers.filter(c => c.tier3_status === 'pending').map(c => [c.full_name || c.user_id, c.identity_document_url ? <a href={c.identity_document_url} target="_blank" rel="noreferrer">Open file ↗</a> : 'Missing', c.proof_of_address_url ? <a href={c.proof_of_address_url} target="_blank" rel="noreferrer">Open file ↗</a> : 'Missing', <div className="button-row"><button className="small-btn" onClick={() => reviewTier(c.user_id,true)}>Approve</button><button className="small-btn danger" onClick={() => reviewTier(c.user_id,false)}>Decline</button></div>])} empty="No pending Tier 3 reviews." /></div>}</>}
      {page === 'deposits' && <>
         <div className="section-intro"><div><p className="eyebrow">INCOMING PAYMENTS</p><h2>Deposit requests</h2><p className="muted">Send approved receiving details, review transfer references and verify actual receipt before crediting an account.</p></div></div>
         <div className="panel"><div className="panel-head"><div><p className="eyebrow">SAVED RECEIVING DETAILS</p><h3>Available payment accounts</h3><p className="muted">Only add accounts owned or officially authorised by Nexora.</p></div></div>
           <form className="deposit-account-form" onSubmit={savePaymentAccount}>
             <label>Payment method<select value={paymentAccountForm.payment_method} onChange={e=>setPaymentAccountForm({...paymentAccountForm,payment_method:e.target.value})}><option>Bank Transfer</option><option>International Transfer</option><option>Cryptocurrency</option><option>Other</option></select></label>
             <label>Account label<input value={paymentAccountForm.account_label} onChange={e=>setPaymentAccountForm({...paymentAccountForm,account_label:e.target.value})} placeholder="e.g. NGN receiving account" required/></label>
             <label>Account name<input value={paymentAccountForm.account_name} onChange={e=>setPaymentAccountForm({...paymentAccountForm,account_name:e.target.value})} required/></label>
             <label>Bank / provider<input value={paymentAccountForm.bank_name} onChange={e=>setPaymentAccountForm({...paymentAccountForm,bank_name:e.target.value})} placeholder="Bank or wallet provider"/></label>
             <label>Account / wallet number<input value={paymentAccountForm.account_number} onChange={e=>setPaymentAccountForm({...paymentAccountForm,account_number:e.target.value})} placeholder="Receiving account number"/></label>
             <label>Currency<select value={paymentAccountForm.currency} onChange={e=>setPaymentAccountForm({...paymentAccountForm,currency:e.target.value})}><option>USD</option><option>NGN</option><option>GBP</option><option>EUR</option></select></label>
             <label>Routing / extra details<input value={paymentAccountForm.routing_details} onChange={e=>setPaymentAccountForm({...paymentAccountForm,routing_details:e.target.value})} placeholder="Sort code, SWIFT, network, etc."/></label>
             <label>Customer instructions<textarea rows="2" value={paymentAccountForm.instructions} onChange={e=>setPaymentAccountForm({...paymentAccountForm,instructions:e.target.value})} placeholder="Any exact transfer instructions"/></label>
             <button className="primary-btn compact" disabled={busy}>Save payment account</button>
           </form>
           <DataTable headers={['Method','Label','Account','Currency','Availability']} rows={data.paymentAccounts.map(a=>[a.payment_method,a.account_label,<details><summary>View details</summary><pre>{[a.account_name,a.bank_name,a.account_number,a.routing_details,a.instructions].filter(Boolean).join('\n')}</pre></details>,a.currency,<div className="button-row"><Status value={a.is_active?'active':'inactive'}/><button className="small-btn" disabled={busy} onClick={()=>togglePaymentAccount(a)}>{a.is_active?'Deactivate':'Activate'}</button></div>])} empty="No receiving accounts saved yet."/>
         </div>
         <div className="panel"><div className="panel-head"><div><p className="eyebrow">CUSTOMER QUEUE</p><h3>Incoming deposit requests</h3></div></div>
           <DataTable headers={['Customer','Amount','Method','Status','Transfer reference','Submitted','Staff action']} rows={data.deposits.map(d=>[customersById[d.user_id]?.full_name||d.user_id,money(d.amount,d.currency),d.payment_method,<Status value={d.status==='instructions_sent'&&d.expires_at&&new Date(d.expires_at).getTime()<=Date.now()?'expired':d.status}/>,d.customer_reference||'—',date(d.created_at),<div className="deposit-staff-actions">{(d.status==='submitted'||(d.status==='instructions_sent'&&d.expires_at&&new Date(d.expires_at).getTime()<=Date.now()))&&<><select aria-label="Choose receiving account" value={depositAccountChoice[d.id]||''} onChange={e=>setDepositAccountChoice(prev=>({...prev,[d.id]:e.target.value}))}><option value="">Select account</option>{data.paymentAccounts.filter(a=>a.is_active&&a.payment_method===d.payment_method&&a.currency===d.currency).map(a=><option key={a.id} value={a.id}>{a.account_label}</option>)}</select><button className="small-btn" disabled={busy||!depositAccountChoice[d.id]} onClick={()=>sendPaymentInstructions(d.id)}>{d.status==='submitted'?'Send details':'Resend details'}</button></>}{d.status==='proof_submitted'&&<><button className="small-btn" disabled={busy} onClick={()=>updateDepositStatus(d.id,'verifying')}>Mark verifying</button><button className="small-btn" disabled={busy} onClick={()=>completeDeposit(d.id)}>Verify & credit</button></>}{d.status==='verifying'&&<button className="small-btn" disabled={busy} onClick={()=>completeDeposit(d.id)}>Verify & credit</button>}{['submitted','instructions_sent','proof_submitted'].includes(d.status)&&<button className="small-btn danger" disabled={busy} onClick={()=>updateDepositStatus(d.id,'rejected')}>Reject</button>}</div>])} empty="No deposit requests received yet."/>
         </div>
       </>}
       {page === 'withdrawals' && <div className="panel"><div className="panel-head"><div><p className="eyebrow">FINANCE OPERATIONS · WITHDRAWAL HISTORY</p><h3>Customer withdrawal history</h3><p className="muted">Every request is linked to its customer account. Review the customer identity, payout destination, amount, status and submission date. Status approval does not confirm funds were sent.</p></div></div><DataTable headers={['Customer','Customer user ID','Amount','Method','Destination details','Status','Submitted','Action']} rows={data.withdrawals.map(w => [<b>{customersById[w.user_id]?.full_name || 'Unnamed customer'}</b>, <small>{w.user_id}</small>, money(w.amount,w.currency), w.payout_method, <details><summary>View details</summary><pre>{JSON.stringify(w.payout_details,null,2)}</pre></details>, <Status value={w.status}/>, date(w.created_at), <div className="button-row"><button className="small-btn" disabled={busy} onClick={() => reviewWithdrawal(w.id,'under_review')}>Review</button><button className="small-btn" disabled={busy} onClick={() => reviewWithdrawal(w.id,'approved')}>Approve</button><button className="small-btn danger" disabled={busy} onClick={() => reviewWithdrawal(w.id,'rejected')}>Decline</button></div>])} empty="No withdrawal history is available yet." /></div>}
      {page === 'support' && <div className="panel"><div className="panel-head"><div><p className="eyebrow">CLIENT CARE</p><h3>Support inbox</h3><p className="muted">Open a customer case below, read the conversation and reply using the same Support ID. Cases expire after 2 hours without customer or staff activity.</p></div></div><div className="support-case-list">{(data.tickets||[]).map(t=><section className="support-case-card" key={t.id}><div className="support-case-top"><div><span className="support-case-id">{t.ticket_number || t.id}</span><h4>{customersById[t.user_id]?.full_name || 'Customer'}</h4><small>{t.subject || 'Customer support request'} · {date(t.last_activity_at||t.created_at)}</small></div><Status value={t.expired_at ? 'expired' : t.status}/></div><div className="support-thread support-thread-open">{(t.support_ticket_messages||[]).length ? (t.support_ticket_messages||[]).map(m=><p key={m.id}><b>{m.sender_role==='customer'?'Customer':'Nexora staff'}:</b> {m.message}{m.attachment_url && <a className="support-attachment-link" href={m.attachment_url} target="_blank" rel="noreferrer"><img src={m.attachment_url} alt="Customer support screenshot"/></a>}<small>{date(m.created_at)}</small></p>) : <p>{t.message || 'No messages yet.'}</p>}</div><form className="support-reply-form support-reply-form-card" onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const message=String(new FormData(form).get('reply')||'');replyTicket(t.id,message).then(sent=>{if(sent)form.reset()})}}><input name="reply" placeholder="Type your reply to this customer…" maxLength="5000" required disabled={busy || Boolean(t.expired_at) || ['closed','resolved'].includes(t.status)}/><button className="small-btn" disabled={busy || Boolean(t.expired_at) || ['closed','resolved'].includes(t.status)}>Send reply</button></form><label className="support-screenshot-upload">Send screenshot<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy || Boolean(t.expired_at) || ['closed','resolved'].includes(t.status)} onChange={e=>uploadTicketScreenshot(t.id,e.target.files?.[0],e.currentTarget)}/></label><div className="support-case-actions"><button className="small-btn" disabled={busy||Boolean(t.expired_at)||['closed','resolved'].includes(t.status)} onClick={() => reviewTicket(t.id,'in_progress')}>Mark in progress</button><button className="small-btn danger" disabled={busy||['closed','resolved'].includes(t.status)} onClick={() => reviewTicket(t.id,'resolved')}>Resolve case</button></div></section>)}{!data.tickets?.length && <div className="empty-state"><b>No support cases yet</b><small>New customer messages will appear here.</small></div>}</div></div>}
      {page === 'investments' && <div className="panel"><div className="panel-head"><div><p className="eyebrow">MARKET OPERATIONS</p><h3>Investment plan requests</h3><p className="muted">Review customers’ selected investment plans or market instruments, requested amounts and notes. Approve or decline each request. A decision records staff review only; it does not execute a trade, debit funds or create a holding.</p></div></div><DataTable headers={['Customer','Market / Asset','Requested amount','Request type','Customer note','Status','Submitted','Staff action']} rows={data.orders.map(o => [customersById[o.user_id]?.full_name || o.user_id, o.market_instruments ? <div><b>{o.market_instruments.symbol}</b><small>{o.market_instruments.name} · {o.market_instruments.exchange || o.market_instruments.asset_type || 'Market'}</small></div> : o.investment_products?.name || 'Investment product', money(o.amount,o.currency), o.order_type === 'buy' ? 'Buy / Invest' : o.order_type, o.customer_note || '—', <Status value={o.status}/>, date(o.created_at), <div className="button-row"><button className="small-btn" disabled={busy || ['rejected','executed','cancelled'].includes(o.status)} onClick={async()=>{const note=prompt('Optional staff note for the customer:');if(note===null)return;setBusy(true);const {error:e}=await supabase.rpc('staff_review_investment_order',{p_order_id:o.id,p_status:'under_review',p_note:note||null});setBusy(false);if(e)setError(e.message);else{notify('Request moved to review.');refresh()}}}>Review</button><button className="small-btn" disabled={busy || ['rejected','executed','cancelled'].includes(o.status)} onClick={async()=>{if(!confirm('Approve this request for internal review workflow only? No trade or debit will occur.'))return;setBusy(true);const {error:e}=await supabase.rpc('staff_review_investment_order',{p_order_id:o.id,p_status:'approved',p_note:null});setBusy(false);if(e)setError(e.message);else{notify('Request approved for follow-up.');refresh()}}}>Approve</button><button className="small-btn danger" disabled={busy || ['rejected','executed','cancelled'].includes(o.status)} onClick={async()=>{const note=prompt('Reason for declining this request:');if(note===null)return;setBusy(true);const {error:e}=await supabase.rpc('staff_review_investment_order',{p_order_id:o.id,p_status:'rejected',p_note:note||null});setBusy(false);if(e)setError(e.message);else{notify('Request declined.');refresh()}}}>Decline</button></div>])} empty="No customer investment requests have been submitted yet." /></div>}
      {page === 'staff' && <div className="panel"><div className="panel-head"><div><p className="eyebrow">ACCESS CONTROL</p><h3>Staff directory</h3><p className="muted">Role assignments are managed by the existing secure admin controls.</p></div></div><DataTable headers={['Staff account','User ID']} rows={(data.staff || []).map(s => [s.email || s.full_name || 'Staff member', s.id || s.user_id || '—'])} empty="No staff records returned." /></div>}
      {page === 'activity' && <div className="panel"><div className="panel-head"><div><p className="eyebrow">PERSONAL ACCOUNTABILITY</p><h3>My activity</h3><p className="muted">A private history of actions recorded under your staff account. You can only see your own activity.</p></div><span className="role-chip">{data.activity.length} records</span></div><DataTable headers={['Action','Area','Record reference','Change details','Date']} rows={data.activity.map(a => [a.action, a.target_table || '—', <small>{a.target_id || '—'}</small>, <details><summary>View details</summary><pre>{JSON.stringify(a.details || {}, null, 2)}</pre></details>, date(a.created_at)])} empty="No activity has been recorded under your account yet." /></div>}
      <footer className="footer-note">Nexora Capital & Investments · Internal staff workspace <span>Access is enforced by Supabase roles and database policies.</span></footer>
    </div></main></div>
}

function Stat({label,value,hint}) { return <div className="stat-card"><span>{label}</span><strong>{value}</strong><small>{hint}</small></div> }
function Status({value}) { const v=String(value || 'unknown'); return <span className={`status status-${v.toLowerCase().replaceAll(' ','-')}`}>{v.replaceAll('_',' ')}</span> }
function DataTable({headers,rows,empty}) { return <div className="table-wrap">{rows.length ? <table><thead><tr>{headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody></table> : <div className="empty-state"><span>◇</span><b>{empty}</b><small>New records will appear here when available.</small></div>}</div> }

// Navigation state is persisted locally so staff can resume the selected workspace page.

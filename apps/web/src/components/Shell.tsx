import { BookOpen, Bot, Home, List, LogOut, MessageCircle, Plus, Settings, UsersRound, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { ConnectionContext, useOnlineStatus } from '../lib/network'
import { AppLink, type AppPath, useRouter } from '../lib/router'
import { ThemeControl } from './ThemeControl'

const navigation = [
  { to: '/' as AppPath, label: 'Home', icon: Home },
  { to: '/transactions' as AppPath, label: 'Transactions', icon: List },
  { to: '/shared' as AppPath, label: 'Shared', icon: UsersRound },
  { to: '/assistant' as AppPath, label: 'Assistant', icon: Bot }
]

export function Shell({ children, userEmail, onSignOut, moneyWorkspace = false, privateNavigation = false }: { children: ReactNode; userEmail?: string; onSignOut?: () => Promise<void>; moneyWorkspace?: boolean; privateNavigation?: boolean }) {
  const { path } = useRouter()
  const { connection, recheck } = useOnlineStatus()
  const isQuickAdd = path === '/add'
  const overviewLabel = new Intl.DateTimeFormat('en-IN', { month: 'long' }).format(new Date())
  const privateDestinations = [
    {to:'/money',label:'Money chat',icon:MessageCircle,active:['/', '/assistant', '/money', '/add'].includes(path)},
    {to:'/money/dashboard',label:'Dashboard',icon:BookOpen,active:['/dashboard','/money/dashboard','/money/review'].includes(path)},
    {to:'/transactions',label:'Activity',icon:List,active:['/transactions','/shared'].includes(path)}
  ] as const

  return (
    <div className={`min-h-screen bg-canvas text-ink ${privateNavigation ? 'private-workspace' : ''}`}>
      <a href="#main-content" className="sr-only fixed left-4 top-4 z-50 rounded-xl bg-white px-4 py-3 font-semibold text-ink shadow-card focus:not-sr-only focus-visible:ring-2 focus-visible:ring-moss-400">Skip to Main Content</a>
      <header className={`sticky top-0 z-30 border-b border-line/80 dark:border-night-border ${privateNavigation ? 'bg-canvas dark:bg-night-canvas' : 'bg-canvas/90 backdrop-blur-xl dark:bg-night-canvas/95'}`}>
        <div className={`mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 sm:px-8 ${privateNavigation ? 'h-14 md:h-16' : 'h-[72px]'}`}>
          <AppLink to={privateNavigation ? '/money' : '/'} className="flex min-h-11 items-center gap-3 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400" aria-label={privateNavigation ? 'Go to Money chat' : 'Go to Home'}>
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-moss-900 font-display text-lg font-bold text-white dark:bg-[#27604e]">A</span>
            <div className="text-left"><p className="font-display text-lg font-bold leading-none tracking-[-0.03em]">Artha</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#839089] tone-subtle">Private ledger</p></div>
          </AppLink>
          {privateNavigation && <nav className="workspace-navigation" aria-label="Money workspace">{privateDestinations.map(({to,label,icon:Icon,active})=><AppLink key={to} to={to} aria-current={active?'page':undefined}><Icon size={18} aria-hidden="true"/><span>{label}</span></AppLink>)}</nav>}
          <div className="flex items-center gap-2">{!privateNavigation && <span className="hidden rounded-full bg-moss-100 px-3 py-1.5 text-xs font-semibold text-moss-800 sm:block">{overviewLabel} overview</span>}
            <div hidden={privateNavigation && path!=='/settings'}><ThemeControl /></div>
            <AppLink to="/settings" aria-current={path==='/settings'?'page':undefined} className="grid min-h-11 min-w-11 place-items-center rounded-xl border border-line bg-white text-[#66736d] tone-muted transition hover:border-moss-300 hover:text-moss-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 dark:border-night-border dark:bg-night-surface" aria-label="Open settings"><Settings className="h-4 w-4" aria-hidden="true" /></AppLink>
            {onSignOut && (!privateNavigation || path==='/settings') && <button onClick={() => void onSignOut()} title={userEmail ? `Signed in as ${userEmail}` : undefined} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-white px-3 text-sm font-semibold text-[#66736d] tone-muted transition hover:border-moss-300 hover:text-moss-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 dark:border-night-border dark:bg-night-surface" aria-label="Sign out"><LogOut className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">Sign out</span></button>}
          </div>
        </div>
      </header>

      {connection !== 'online' && (
        <div className="border-b border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/70 dark:text-amber-100">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 text-sm font-medium sm:px-4">
            <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1" role="status">{connection === 'checking' ? 'Checking your connection to Artha…' : 'Artha couldn’t verify your connection. You can review what’s on screen. Reconnect before saving changes.'}</span>
            <button type="button" disabled={connection === 'checking'} onClick={recheck} className="min-h-11 rounded-lg px-2 font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60">Check connection</button>
          </div>
        </div>
      )}

      <main id="main-content" tabIndex={-1} className={`mx-auto max-w-6xl scroll-mt-24 px-4 pb-32 pt-5 sm:px-8 sm:pt-8 ${isQuickAdd ? 'max-w-3xl' : ''}`}><ConnectionContext.Provider value={connection}>{children}</ConnectionContext.Provider></main>

      {!isQuickAdd && !privateNavigation && !moneyWorkspace && (
        <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 px-4 pt-2 backdrop-blur-xl dark:border-night-border dark:bg-night-surface/95 sm:left-1/2 sm:bottom-5 sm:w-[430px] sm:-translate-x-1/2 sm:rounded-[24px] sm:border sm:shadow-float" aria-label="Main navigation">
          <div className="relative grid grid-cols-5 items-end">
            {navigation.slice(0, 2).map((item) => <NavItem key={item.to} {...item} active={path === item.to} />)}
            <div className="flex justify-center"><AppLink to="/add" className="-mt-7 grid h-14 w-14 place-items-center rounded-[20px] bg-moss-900 text-white shadow-float transition hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 focus-visible:ring-offset-2 dark:bg-[#27604e]" aria-label="Quick Add Transaction"><Plus className="h-6 w-6" strokeWidth={2.5} aria-hidden="true" /></AppLink></div>
            {navigation.slice(2).map((item) => <NavItem key={item.to} {...item} active={path === item.to} />)}
          </div>
        </nav>
      )}
    </div>
  )
}

function NavItem({ label, icon: Icon, active, to }: (typeof navigation)[number] & { active: boolean }) {
  return <AppLink to={to} className={`flex min-h-[54px] w-full flex-col items-center justify-center gap-1 rounded-xl text-[10px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-moss-400 ${active ? 'text-moss-800' : 'text-[#8a958f] tone-subtle hover:text-moss-700'}`} aria-current={active ? 'page' : undefined}><Icon className={`h-5 w-5 ${active ? 'fill-moss-100' : ''}`} aria-hidden="true" /><span>{label}</span></AppLink>
}

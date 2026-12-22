import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  PhoneCall,
  Users,
  History,
  CalendarClock,
  BarChart2,
  UserCog,
  HardDrive,
  ShieldAlert,
  Activity,
  Settings,
  LogOut,
  Menu,
  X,
  UserPlus,
  Loader2,
} from 'lucide-react';
import { PartManLogo } from './components/PartManLogo';
import { SetupWizard, type SetupChecks } from './components/SetupWizard';
import { LoginPage } from './components/LoginPage';
import { CallWorkspace } from './components/CallWorkspace';
import { ContactsView } from './components/ContactsView';
import { FollowUpsView } from './components/FollowUpsView';
import { AdminDashboard } from './components/AdminDashboard';
import { ReportsView } from './components/ReportsView';
import { CallHistoryView } from './components/CallHistoryView';
import { AddContactModal } from './components/AddContactModal';
import {
  AuditLogsView,
  BackupsView,
  SettingsView,
  SystemHealthView,
  UsersManagementView,
} from './components/AdminSystemViews';
import { apiFetch, clearAuthTokens, setCsrfToken } from './lib/api';
import type { AuthUser, ContactRecord } from '../shared/types';
import { formatIsoDateToJalali, getTehranDateString } from '../shared/jalali';

type NavView =
  | 'dashboard'
  | 'queue'
  | 'contacts'
  | 'history'
  | 'followups'
  | 'reports'
  | 'users'
  | 'backups'
  | 'audit'
  | 'health'
  | 'settings';

interface SetupStatusResponse {
  setup_completed: boolean;
  setup_key_required: boolean;
  runtime?: string;
  checks?: SetupChecks;
}

export function App() {
  const [bootState, setBootState] = useState<'loading' | 'setup' | 'login' | 'ready'>('loading');
  const [setupInfo, setSetupInfo] = useState<SetupStatusResponse | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [serverJalaliDate, setServerJalaliDate] = useState<string>(
    formatIsoDateToJalali(getTehranDateString()),
  );

  const [activeView, setActiveView] = useState<NavView>('queue');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // Cross-view selection bridges
  const [externalQueueContactId, setExternalQueueContactId] = useState<number | null>(null);
  const [externalProfileContactId, setExternalProfileContactId] = useState<number | null>(null);

  const bootstrap = useCallback(async () => {
    setBootState('loading');
    try {
      const setup = await apiFetch<SetupStatusResponse>('/api/setup/status');
      setSetupInfo(setup);
      if (!setup.setup_completed) {
        setBootState('setup');
        return;
      }

      // Try restoring active HttpOnly cookie session
      try {
        const me = await apiFetch<{
          user: AuthUser;
          csrf_token: string;
          server_jalali_date: string;
        }>('/api/auth/me');
        setCsrfToken(me.csrf_token);
        setUser(me.user);
        setServerJalaliDate(me.server_jalali_date);
        setActiveView(me.user.role === 'admin' ? 'dashboard' : 'queue');
        setBootState('ready');
      } catch {
        setBootState('login');
      }
    } catch {
      setBootState('login');
    }
  }, []);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  const handleLoginSuccess = (loggedUser: AuthUser) => {
    setUser(loggedUser);
    setActiveView(loggedUser.role === 'admin' ? 'dashboard' : 'queue');
    setBootState('ready');
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network failure during logout
    }
    clearAuthTokens();
    setUser(null);
    setMobileMenuOpen(false);
    setBootState('login');
  };

  const handleContactCreated = (_contact: ContactRecord) => {
    setRefreshTick((n) => n + 1);
  };

  const openContactProfile = (contactId: number) => {
    setExternalProfileContactId(contactId);
    setActiveView('contacts');
  };

  const jumpToCallContact = (contactId: number) => {
    setExternalQueueContactId(contactId);
    setActiveView('queue');
  };

  if (bootState === 'loading') {
    return (
      <div className="min-h-screen bg-[#F4F7F8] flex flex-col items-center justify-center gap-3 text-sm text-[#5B6B76]">
        <Loader2 className="w-7 h-7 animate-spin text-[#075052]" />
        <span>در حال اتصال به سامانه PartMan CRM...</span>
      </div>
    );
  }

  if (bootState === 'setup') {
    return (
      <SetupWizard
        checks={setupInfo?.checks}
        setupKeyRequired={Boolean(setupInfo?.setup_key_required)}
        runtime={setupInfo?.runtime}
        onCompleted={() => setBootState('login')}
      />
    );
  }

  if (bootState === 'login' || !user) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} />;
  }

  const isAdmin = user.role === 'admin';

  // Exact role-based menus per §49
  const adminNavItems: Array<{ id: NavView; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: 'داشبورد', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'queue', label: 'صف تماس امروز', icon: <PhoneCall className="w-4 h-4" /> },
    { id: 'contacts', label: 'بانک مخاطبان', icon: <Users className="w-4 h-4" /> },
    { id: 'history', label: 'تاریخچه تماس‌ها', icon: <History className="w-4 h-4" /> },
    { id: 'followups', label: 'پیگیری‌ها', icon: <CalendarClock className="w-4 h-4" /> },
    { id: 'reports', label: 'گزارش عملکرد', icon: <BarChart2 className="w-4 h-4" /> },
    { id: 'users', label: 'کاربران', icon: <UserCog className="w-4 h-4" /> },
    { id: 'backups', label: 'پشتیبان‌گیری', icon: <HardDrive className="w-4 h-4" /> },
    { id: 'audit', label: 'گزارش امنیتی و رخدادها', icon: <ShieldAlert className="w-4 h-4" /> },
    { id: 'health', label: 'سلامت سامانه', icon: <Activity className="w-4 h-4" /> },
    { id: 'settings', label: 'تنظیمات', icon: <Settings className="w-4 h-4" /> },
  ];

  const agentNavItems: Array<{ id: NavView | 'add_contact'; label: string; icon: React.ReactNode }> = [
    { id: 'queue', label: 'تماس‌های امروز', icon: <PhoneCall className="w-4 h-4" /> },
    { id: 'contacts', label: 'بانک مخاطبان', icon: <Users className="w-4 h-4" /> },
    { id: 'add_contact', label: 'افزودن مخاطب', icon: <UserPlus className="w-4 h-4" /> },
    { id: 'followups', label: 'پیگیری‌ها', icon: <CalendarClock className="w-4 h-4" /> },
    { id: 'reports', label: 'عملکرد من', icon: <BarChart2 className="w-4 h-4" /> },
  ];

  const navItems = isAdmin ? adminNavItems : agentNavItems;

  const currentTitle =
    navItems.find((item) => item.id === activeView)?.label || 'PartMan CRM';

  const handleNavClick = (id: NavView | 'add_contact') => {
    setMobileMenuOpen(false);
    if (id === 'add_contact') {
      setAddContactOpen(true);
      return;
    }
    setActiveView(id);
  };

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white">
      <div className="h-16 px-5 border-b border-[#E2E8EC] flex items-center justify-between shrink-0">
        <PartManLogo />
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-[#5B6B76] hover:bg-[#F4F7F8]"
          aria-label="بستن منو"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {navItems.map((item) => {
          const isActive = item.id === activeView;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[#075052] text-white font-semibold'
                  : 'text-[#374151] hover:bg-[#F4F7F8] hover:text-[#075052]'
              }`}
            >
              <span className="shrink-0">{item.icon}</span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-[#E2E8EC] space-y-2 shrink-0">
        <div className="px-3 py-2 rounded-xl bg-[#F8FAFB]">
          <div className="text-xs font-bold text-[#1F2937] truncate">{user.full_name}</div>
          <div className="text-[11px] text-[#5B6B76]">
            {isAdmin ? 'مدیر مجموعه' : 'کارشناس فروش'}
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-red-700 hover:bg-red-50 transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>خروج از سامانه</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F4F7F8] flex">
      {/* Desktop Right Sidebar (RTL) */}
      <aside className="hidden lg:block w-64 border-l border-[#E2E8EC] shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[82vw] h-full shadow-xl border-l border-[#E2E8EC]">
            {SidebarContent}
          </div>
          <button
            type="button"
            aria-label="بستن منو"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-slate-900/45"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Single-Row Top Header */}
        <header className="h-16 bg-white border-b border-[#E2E8EC] px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="باز کردن منو"
              className="lg:hidden p-2 rounded-xl border border-[#E2E8EC] text-[#1F2937] hover:bg-[#F4F7F8]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-bold text-[#1F2937] truncate">
                {currentTitle}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 sm:gap-5 shrink-0">
            <span className="hidden md:inline text-xs text-[#5B6B76] whitespace-nowrap">
              {serverJalaliDate}
            </span>
            <button
              type="button"
              onClick={() => setAddContactOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-[#075052] text-white text-xs font-semibold hover:bg-[#063f41] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">افزودن مخاطب</span>
              <span className="sm:hidden">جدید</span>
            </button>
          </div>
        </header>

        {/* Active View Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {activeView === 'dashboard' && isAdmin && <AdminDashboard />}

          {activeView === 'queue' && (
            <CallWorkspace
              user={user}
              onOpenAddContact={() => setAddContactOpen(true)}
              onOpenContactProfile={openContactProfile}
              queueRefreshTrigger={refreshTick}
              selectedContactIdExternal={externalQueueContactId}
              onClearExternalSelection={() => setExternalQueueContactId(null)}
            />
          )}

          {activeView === 'contacts' && (
            <ContactsView
              user={user}
              onOpenAddContact={() => setAddContactOpen(true)}
              onCallContact={jumpToCallContact}
              refreshTrigger={refreshTick}
              initialSelectedContactId={externalProfileContactId}
              onClearInitialContact={() => setExternalProfileContactId(null)}
            />
          )}

          {activeView === 'history' && (
            <CallHistoryView onOpenContactProfile={openContactProfile} />
          )}

          {activeView === 'followups' && (
            <FollowUpsView
              onCallContact={jumpToCallContact}
              onOpenContactProfile={openContactProfile}
            />
          )}

          {activeView === 'reports' && <ReportsView user={user} />}

          {activeView === 'users' && isAdmin && <UsersManagementView currentUser={user} />}
          {activeView === 'backups' && isAdmin && <BackupsView />}
          {activeView === 'audit' && isAdmin && <AuditLogsView />}
          {activeView === 'health' && isAdmin && <SystemHealthView />}
          {activeView === 'settings' && isAdmin && <SettingsView />}
        </main>
      </div>

      {/* Global Quick Add Contact Modal */}
      <AddContactModal
        isOpen={addContactOpen}
        onClose={() => setAddContactOpen(false)}
        onCreated={handleContactCreated}
        onOpenExistingContact={openContactProfile}
      />
    </div>
  );
}

export default App;

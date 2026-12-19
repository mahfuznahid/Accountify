import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BrowserRouter,
  NavLink,
  Route,
  Routes,
  useNavigate,
  useParams,
} from "react-router-dom";
import {
  LayoutDashboard,
  Users,
  CalendarDays,
  Globe2,
  BarChart3,
  DatabaseBackup,
  Settings,
  Search,
  Plus,
  Menu,
  X,
  Wifi,
  WifiOff,
  RefreshCw,
  ChevronRight,
  Pencil,
  Trash2,
  TrendingUp,
  DollarSign,
  WalletCards,
  Upload,
  Download,
  Save,
  Eye,
  AlertTriangle,
  CheckCircle2,
  Info,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { db } from "./database/dexie";
import { repository } from "./database/repositories";
import {
  calculateRecord,
  formatMoney,
  toCents,
} from "./services/calculationService";
import {
  getCloudBackupCounts,
  processSyncQueue,
  resetLocalApplicationData,
  restoreCloudBackup,
} from "./services/syncService";
import {
  exportJsonBackup,
  importBackup,
  parseBackup,
  recordsToCsv,
} from "./services/backupService";
import {
  claimOwnerSession,
  isCloudConfigured,
  sendOwnerMagicLink,
  signOutOwner,
  supabase,
  supabaseConfigurationError,
  verifyOwnerSession,
} from "./services/supabase";
import "./App.css";

const navItems = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/users", label: "Users", icon: Users },
  { to: "/records", label: "Daily Records", icon: CalendarDays },
  { to: "/countries", label: "Countries", icon: Globe2 },
  { to: "/reports", label: "Reports", icon: BarChart3 },
  { to: "/backup", label: "Backup & Restore", icon: DatabaseBackup },
  { to: "/settings", label: "Settings", icon: Settings },
];

function localDate() {
  const date = new Date();
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 10);
}

function useAppData() {
  const [users, setUsers] = useState([]);
  const [countries, setCountries] = useState([]);
  const [records, setRecords] = useState([]);
  const [queueCount, setQueueCount] = useState(0);
  const [lastSync, setLastSync] = useState(null);
  const [backupError, setBackupError] = useState(null);
  const [dataReady, setDataReady] = useState(false);
  const [dataLoading, setDataLoading] = useState(true);
  const [dataLoadError, setDataLoadError] = useState(null);
  const dataReadyRef = useRef(false);
  const [auth, setAuth] = useState(() => ({
    status: isCloudConfigured ? "loading" : "unauthenticated",
    session: null,
    isOwner: false,
    offline: false,
    error: null,
  }));
  const authRef = useRef(auth);
  const setAuthState = (nextAuth) => {
    authRef.current = nextAuth;
    setAuth(nextAuth);
  };

  const refresh = useCallback(async () => {
    if (!dataReadyRef.current) setDataLoading(true);
    try {
      await repository.initialize();
      const users = await repository.users.list();
      const countries = await repository.countries.list();
      const records = await repository.records.list();
      const queueCount = await db.syncQueue.count();
      const syncSetting = await db.settings.get("lastSuccessfulSync");
      const errorSetting = await db.settings.get("backupError");
      setUsers(users);
      setCountries(countries);
      setRecords(records);
      setQueueCount(queueCount);
      setLastSync(syncSetting?.value || null);
      setBackupError(errorSetting?.value || null);
      dataReadyRef.current = true;
      setDataReady(true);
      setDataLoadError(null);
    } catch (error) {
      setDataLoadError(error);
      throw error;
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh().catch(() => {});
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);
  useEffect(() => {
    let active = true;
    let requestId = 0;
    const updateSession = async (session) => {
      const currentRequestId = ++requestId;
      if (!session) {
        if (active)
          setAuthState({
            status: "unauthenticated",
            session: null,
            isOwner: false,
            offline: false,
            error: null,
          });
        return;
      }
      if (active)
        setAuthState({
          status: "loading",
          session,
          isOwner: false,
          offline: false,
          error: null,
        });
      try {
        const result = await claimOwnerSession(session);
        if (active && currentRequestId === requestId) {
          setAuthState({
            status: result.isOwner ? "authenticated" : "unauthenticated",
            session,
            isOwner: result.isOwner,
            offline: Boolean(result.offline),
            error: result.error,
          });
        }
      } catch (error) {
        if (active && currentRequestId === requestId) {
          setAuthState({
            status: "unauthenticated",
            session,
            isOwner: false,
            offline: false,
            error,
          });
        }
      }
    };

    if (!isCloudConfigured || !supabase) {
      return () => {
        active = false;
      };
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      window.setTimeout(() => {
        const currentAuth = authRef.current;
        if (
          event === "TOKEN_REFRESHED" &&
          session &&
          currentAuth.status === "authenticated" &&
          !currentAuth.offline &&
          currentAuth.session?.user.id === session.user.id
        ) {
          setAuthState({ ...currentAuth, session });
          return;
        }
        void updateSession(session);
      }, 0);
    });
    const initialRequestId = ++requestId;
    verifyOwnerSession()
      .then((result) => {
        if (active && initialRequestId === requestId) {
          setAuthState({
            status: result.isOwner ? "authenticated" : "unauthenticated",
            session: result.session,
            isOwner: result.isOwner,
            offline: Boolean(result.offline),
            error: result.error,
          });
        }
      })
      .catch((error) => {
        if (active && initialRequestId === requestId) {
          setAuthState({
            status: "unauthenticated",
            session: null,
            isOwner: false,
            offline: false,
            error,
          });
        }
      });
    return () => {
      active = false;
      requestId += 1;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!auth.session) return undefined;
    let active = true;
    let requestId = 0;
    const retryOwnerAuthorization = async () => {
      const session = auth.session;
      const sessionId = session.user.id;
      const currentRequestId = ++requestId;
      const result = await claimOwnerSession(session);
      const currentAuth = authRef.current;
      if (
        active &&
        currentRequestId === requestId &&
        currentAuth.session?.user.id === sessionId
      ) {
        setAuthState({
          status: result.isOwner ? "authenticated" : "unauthenticated",
          session,
          isOwner: result.isOwner,
          offline: Boolean(result.offline),
          error: result.error,
        });
      }
    };
    window.addEventListener("online", retryOwnerAuthorization);
    return () => {
      active = false;
      requestId += 1;
      window.removeEventListener("online", retryOwnerAuthorization);
    };
  }, [auth.session]);

  const backupStatus =
    !isCloudConfigured || !auth.isOwner
      ? "Local Only"
      : backupError
        ? "Backup Failed"
        : queueCount
          ? "Pending Backup"
          : lastSync
            ? "Backed Up"
            : "Pending Backup";
  return {
    users,
    countries,
    records,
    queueCount,
    lastSync,
    backupError,
    dataReady,
    dataLoading,
    dataLoadError,
    backupStatus,
    auth,
    refresh,
  };
}

function AppShell({ data, addUser, addRecord }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const forceNextSync = useRef(false);
  const navigate = useNavigate();

  useEffect(() => {
    const on = () => {
      forceNextSync.current = true;
      setOnline(true);
    };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [sidebarOpen]);

  const ownerId = data.auth.isOwner ? data.auth.session?.user?.id : null;
  const refreshData = data.refresh;
  useEffect(() => {
    if (!online || !ownerId) return;
    const sync = () => {
      const force = forceNextSync.current;
      forceNextSync.current = false;
      return processSyncQueue(ownerId, { force, automatic: true }).finally(() =>
        refreshData(),
      );
    };
    sync();
    const timer = window.setInterval(sync, 30_000);
    return () => window.clearInterval(timer);
  }, [online, ownerId, data.queueCount, refreshData]);

  const searchResults = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return { users: [], records: [], countries: [] };
    return {
      users: data.users
        .filter((user) => user.name.toLowerCase().includes(term))
        .slice(0, 4),
      records: data.records
        .filter((record) => record.recordDate.includes(term))
        .slice(0, 4),
      countries: data.countries
        .filter((country) =>
          `${country.countryName} ${country.callingCode}`
            .toLowerCase()
            .includes(term),
        )
        .slice(0, 4),
    };
  }, [search, data.users, data.records, data.countries]);

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <img src="/accountify-logo.png" alt="Accountify" />
          </div>
          <div>
            <strong>Accountify</strong>
            <span>Financial OS</span>
          </div>
          <button
            className="icon-button sidebar-close"
            type="button"
            aria-label="Close navigation"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={18} />
          </button>
        </div>
        <nav id="app-navigation" aria-label="Main navigation">
          {navItems.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `nav-item ${isActive ? "active" : ""}`
              }
            >
              <Icon size={18} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className={`sync-pill ${online ? "online" : "offline"}`}>
            {online ? <Wifi size={14} /> : <WifiOff size={14} />}
            {online ? "Online" : "Offline"}
          </div>
          <small className={data.backupError ? "backup-failed-text" : ""}>
            {data.backupStatus}
            {data.queueCount ? ` · ${data.queueCount} queued` : ""}
          </small>
        </div>
      </aside>
      {sidebarOpen && (
        <button
          className="sidebar-backdrop"
          aria-label="Close menu"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <main className="main-area">
        <header className="topbar">
          <button
            className="icon-button menu-button"
            type="button"
            aria-label="Open navigation"
            aria-expanded={sidebarOpen}
            aria-controls="app-navigation"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu size={20} />
          </button>
          <div className="global-search">
            <Search size={17} />
            <input
              aria-label="Search users, countries, and records"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              placeholder="Search users, countries, records..."
            />
            {searchOpen && search && (
              <div className="search-popover">
                {[
                  ...searchResults.users.map((item) => ({
                    type: "User",
                    label: item.name,
                    action: () => navigate(`/users/${item.id}`),
                  })),
                  ...searchResults.records.map((item) => ({
                    type: "Record",
                    label: item.recordDate,
                    action: () => navigate(`/records/${item.id}`),
                  })),
                  ...searchResults.countries.map((item) => ({
                    type: "Country",
                    label: `${item.countryName} (${item.callingCode})`,
                    action: () => navigate("/countries"),
                  })),
                ].length === 0 ? (
                  <div className="search-empty">No results found</div>
                ) : (
                  [
                    ...searchResults.users.map((item) => ({
                      type: "User",
                      label: item.name,
                      action: () => navigate(`/users/${item.id}`),
                    })),
                    ...searchResults.records.map((item) => ({
                      type: "Record",
                      label: item.recordDate,
                      action: () => navigate(`/records/${item.id}`),
                    })),
                    ...searchResults.countries.map((item) => ({
                      type: "Country",
                      label: `${item.countryName} (${item.callingCode})`,
                      action: () => navigate("/countries"),
                    })),
                  ].map((item, index) => (
                    <button
                      key={index}
                      onClick={() => {
                        item.action();
                        setSearchOpen(false);
                        setSearch("");
                      }}
                    >
                      <span>{item.type}</span>
                      <strong>{item.label}</strong>
                      <ChevronRight size={14} />
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          <div className="top-actions">
            <button
              className="icon-button sync-button"
              type="button"
              onClick={() =>
                processSyncQueue(ownerId, { force: true }).finally(() =>
                  data.refresh(),
                )
              }
              aria-label="Back up now"
              title="Back up now"
            >
              <RefreshCw size={17} />
            </button>
            <button
              className="primary-button compact"
              aria-label="Add record"
              onClick={addRecord}
            >
              <Plus size={16} /> Add Record
            </button>
          </div>
        </header>

        <div className="content">
          {data.dataLoading && !data.dataReady && (
            <div className="app-loading-state" role="status" aria-live="polite">
              <RefreshCw
                className="loading-spinner"
                size={20}
                aria-hidden="true"
              />
              Loading your local Accountify data…
            </div>
          )}
          {data.dataLoadError && !data.dataLoading && (
            <div className="workspace-load-error" role="alert">
              <span>
                {data.dataReady
                  ? `Could not refresh local data: ${data.dataLoadError?.message || "Unexpected database error."}`
                  : `Could not load local data: ${data.dataLoadError?.message || "Unexpected database error."}`}
              </span>
              <button
                className="secondary-button compact"
                onClick={() => data.refresh().catch(() => {})}
              >
                Try again
              </button>
            </div>
          )}
          {data.dataReady && (
            <Routes>
              <Route
                path="/"
                element={
                  <Dashboard
                    data={data}
                    addUser={addUser}
                    addRecord={addRecord}
                  />
                }
              />
              <Route
                path="/users"
                element={<UsersPage data={data} addUser={addUser} />}
              />
              <Route
                path="/users/:id"
                element={<UserDetails data={data} addRecord={addRecord} />}
              />
              <Route
                path="/records"
                element={<RecordsPage data={data} addRecord={addRecord} />}
              />
              <Route
                path="/records/:id"
                element={<RecordView data={data} addRecord={addRecord} />}
              />
              <Route
                path="/countries"
                element={<CountriesPage data={data} />}
              />
              <Route path="/reports" element={<ReportsPage data={data} />} />
              <Route path="/backup" element={<BackupPage data={data} />} />
              <Route path="/settings" element={<SettingsPage data={data} />} />
            </Routes>
          )}
        </div>
      </main>
    </div>
  );
}

function PageHeader({ title, subtitle, action }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

function StatCard({ label, value, icon: Icon, accent, trend }) {
  return (
    <div className={`stat-card ${accent || ""}`}>
      <div className="stat-card-top">
        <span>{label}</span>
        <div className="stat-icon">{Icon && <Icon size={18} />}</div>
      </div>
      <strong>{value}</strong>
      {trend && <small>{trend}</small>}
    </div>
  );
}

function Dashboard({ data, addUser, addRecord }) {
  const stats = getStats(data.users, data.records);
  const profitByDate = Object.values(
    data.records.reduce((group, record) => {
      group[record.recordDate] ||= {
        date: record.recordDate,
        profit: 0,
        revenue: 0,
        cost: 0,
      };
      group[record.recordDate].profit += record.totalProfitCents || 0;
      group[record.recordDate].revenue += record.totalRevenueCents || 0;
      group[record.recordDate].cost += record.totalCostCents || 0;
      return group;
    }, {}),
  )
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14)
    .map((item) => ({
      ...item,
      profit: item.profit / 100,
      revenue: item.revenue / 100,
      cost: item.cost / 100,
    }));
  const userNames = Object.fromEntries(
    data.users.map((user) => [user.id, user.name]),
  );
  const profitableUsers = data.users
    .map((user) => ({
      name: user.name,
      profit: lifetimeProfit(user.id, data.records) / 100,
    }))
    .sort((a, b) => b.profit - a.profit)
    .slice(0, 6);
  const recent = [...data.records]
    .sort((a, b) => b.updatedAt?.localeCompare(a.updatedAt || "") || 0)
    .slice(0, 6);

  return (
    <>
      <PageHeader
        title="Welcome to Accountify"
        subtitle="Here is your financial overview"
        action={
          <div className="header-actions">
            <button className="secondary-button" onClick={() => addUser()}>
              <Plus size={16} /> Add User
            </button>
            <button className="primary-button" onClick={addRecord}>
              <Plus size={16} /> Add Record
            </button>
          </div>
        }
      />
      <div className="stats-grid">
        <StatCard
          label="Global Lifetime Profit"
          value={formatMoney(stats.globalProfit)}
          icon={TrendingUp}
          accent="prominent"
        />
        <StatCard label="Total Users" value={stats.totalUsers} icon={Users} />
        <StatCard
          label="Total Revenue"
          value={formatMoney(stats.totalRevenue)}
          icon={DollarSign}
        />
        <StatCard
          label="Total Cost"
          value={formatMoney(stats.totalCost)}
          icon={WalletCards}
        />
        <StatCard
          label="OTPs Received"
          value={stats.totalOtpCount}
          icon={CalendarDays}
        />
        <StatCard
          label="WhatsApp Created"
          value={stats.whatsappCreated}
          icon={Users}
        />
        <StatCard
          label="Telegram Created"
          value={stats.telegramCreated}
          icon={Users}
        />
        <StatCard
          label="Accounts Sold"
          value={stats.accountsSold}
          icon={TrendingUp}
        />
      </div>

      <div className="dashboard-grid">
        <section className="panel chart-panel">
          <div className="panel-header">
            <div>
              <h2>Profit trend</h2>
              <p>Last 14 active dates</p>
            </div>
          </div>
          {profitByDate.length ? (
            <ResponsiveContainer width="100%" height={280}>
              <AreaChart data={profitByDate}>
                <defs>
                  <linearGradient id="profitFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22c55e" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#263248" strokeDasharray="3 3" />
                <XAxis
                  dataKey="date"
                  interval="preserveStartEnd"
                  tick={{ fill: "#94a3b8", fontSize: 12 }}
                />
                <YAxis tick={{ fill: "#94a3b8", fontSize: 12 }} />
                <Tooltip
                  contentStyle={{
                    background: "#151f30",
                    border: "1px solid #263248",
                    borderRadius: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="profit"
                  stroke="#22c55e"
                  fill="url(#profitFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <EmptyState icon={BarChart3} text="No profit data yet" />
          )}
        </section>
        <section className="panel chart-panel">
          <div className="panel-header">
            <div>
              <h2>Revenue vs Cost</h2>
              <p>Daily comparison</p>
            </div>
          </div>
          {profitByDate.length ? (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={profitByDate}>
                <CartesianGrid stroke="#263248" strokeDasharray="3 3" />
                <XAxis
                  dataKey="date"
                  interval="preserveStartEnd"
                  tick={{ fill: "#94a3b8", fontSize: 12 }}
                />
                <YAxis tick={{ fill: "#94a3b8", fontSize: 12 }} />
                <Tooltip
                  contentStyle={{
                    background: "#151f30",
                    border: "1px solid #263248",
                    borderRadius: 12,
                  }}
                />
                <Legend />
                <Bar dataKey="revenue" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="cost" fill="#ef4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <EmptyState icon={BarChart3} text="No revenue or cost data yet" />
          )}
        </section>
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Recent records</h2>
              <p>Latest daily activity</p>
            </div>
          </div>
          {recent.length ? (
            <div className="activity-list">
              {recent.map((record) => (
                <button
                  className="activity-row"
                  key={record.id}
                  onClick={() =>
                    window.location.assign(`/records/${record.id}`)
                  }
                >
                  <div className="activity-date">
                    <CalendarDays size={16} />
                    <span>{record.recordDate}</span>
                  </div>
                  <div>
                    <strong>
                      {userNames[record.userId] || "Unknown user"}
                    </strong>
                    <small>{record.totalOtpCount || 0} OTPs</small>
                  </div>
                  <b
                    className={
                      (record.totalProfitCents || 0) >= 0
                        ? "positive"
                        : "negative"
                    }
                  >
                    {formatMoney(record.totalProfitCents)}
                  </b>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState icon={CalendarDays} text="No daily records" />
          )}
        </section>
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Top users</h2>
              <p>Lifetime profit</p>
            </div>
          </div>
          {profitableUsers.length ? (
            <div className="rank-list">
              {profitableUsers.map((user, index) => (
                <div className="rank-row" key={user.name}>
                  <span className="rank-number">{index + 1}</span>
                  <strong>{user.name}</strong>
                  <b className={user.profit >= 0 ? "positive" : "negative"}>
                    {formatMoney(Math.round(user.profit * 100))}
                  </b>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={Users} text="No users yet" />
          )}
        </section>
      </div>
    </>
  );
}

function getStats(users, records) {
  return records.reduce(
    (stats, record) => {
      stats.totalRevenue += record.totalRevenueCents || 0;
      stats.totalCost += record.totalCostCents || 0;
      stats.totalOtpCount += record.totalOtpCount || 0;
      stats.whatsappCreated += record.whatsappCreated || 0;
      stats.telegramCreated += record.telegramCreated || 0;
      stats.accountsSold +=
        (record.whatsappSold || 0) + (record.telegramSold || 0);
      return stats;
    },
    {
      totalUsers: users.length,
      totalRevenue: 0,
      totalCost: 0,
      totalOtpCount: 0,
      whatsappCreated: 0,
      telegramCreated: 0,
      accountsSold: 0,
      globalProfit: records.reduce(
        (sum, record) => sum + (record.totalProfitCents || 0),
        0,
      ),
    },
  );
}

function lifetimeProfit(userId, records) {
  return records
    .filter((record) => record.userId === userId)
    .reduce((sum, record) => sum + (record.totalProfitCents || 0), 0);
}

function EmptyState({ icon: Icon, text }) {
  return (
    <div className="empty-state" role="status">
      <Icon size={28} aria-hidden="true" />
      <p>{text}</p>
    </div>
  );
}

function UsersPage({ data, addUser }) {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const filtered = data.users.filter((user) =>
    user.name.toLowerCase().includes(query.toLowerCase()),
  );
  const removeUser = async (user) => {
    if (
      !window.confirm(
        `Delete ${user.name}? Their associated records will be archived and remain in backups.`,
      )
    )
      return;
    await repository.users.remove(user.id);
    data.refresh();
  };

  return (
    <>
      <PageHeader
        title="Users"
        subtitle={`${data.users.length} profiles`}
        action={
          <button className="primary-button" onClick={() => addUser()}>
            <Plus size={16} /> Add User
          </button>
        }
      />
      <div className="toolbar">
        <div className="table-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search users..."
          />
        </div>
      </div>
      {filtered.length ? (
        <div className="user-grid">
          {filtered.map((user) => {
            const records = data.records.filter(
              (record) => record.userId === user.id,
            );
            const stats = getStats([user], records);
            return (
              <article className="user-card" key={user.id}>
                <div className="user-card-top">
                  <div className="avatar">
                    {user.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="card-menu">
                    <button
                      className="icon-button"
                      onClick={() => navigate(`/users/${user.id}`)}
                      aria-label={`View ${user.name}`}
                      title="View"
                    >
                      <Eye size={16} />
                    </button>
                    <button
                      className="icon-button"
                      onClick={() => addUser(user)}
                      aria-label={`Edit ${user.name}`}
                      title="Edit"
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      className="icon-button"
                      onClick={() => removeUser(user)}
                      aria-label={`Delete ${user.name}`}
                      title="Delete"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
                <h2>{user.name}</h2>
                <p>{user.notes || "No notes"}</p>
                <div className="user-card-stats">
                  <div>
                    <span>OTPs</span>
                    <strong>{stats.totalOtpCount}</strong>
                  </div>
                  <div>
                    <span>Created</span>
                    <strong>
                      {stats.whatsappCreated + stats.telegramCreated}
                    </strong>
                  </div>
                  <div>
                    <span>Revenue</span>
                    <strong>{formatMoney(stats.totalRevenue)}</strong>
                  </div>
                </div>
                <div className="lifetime-row">
                  <span>Lifetime profit</span>
                  <strong
                    className={
                      stats.globalProfit >= 0 ? "positive" : "negative"
                    }
                  >
                    {formatMoney(stats.globalProfit)}
                  </strong>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState icon={Users} text="No users match your search" />
      )}
    </>
  );
}

function UserDetails({ data, addRecord }) {
  const { id } = useParams();
  const user = data.users.find((item) => item.id === id);
  const records = data.records.filter((record) => record.userId === id);
  if (!user) return <EmptyState icon={Users} text="User not found" />;
  const stats = getStats([user], records);
  const totals = records.reduce(
    (sum, record) => ({
      whatsappSold: sum.whatsappSold + (record.whatsappSold || 0),
      telegramSold: sum.telegramSold + (record.telegramSold || 0),
    }),
    { whatsappSold: 0, telegramSold: 0 },
  );
  return (
    <>
      <PageHeader
        title={user.name}
        subtitle={user.notes || "User financial profile"}
        action={
          <button className="primary-button" onClick={() => addRecord(user.id)}>
            <Plus size={16} /> Add Record
          </button>
        }
      />
      <div className="stats-grid">
        <StatCard
          label="Lifetime Profit"
          value={formatMoney(stats.globalProfit)}
          icon={TrendingUp}
          accent="prominent"
        />
        <StatCard
          label="Lifetime Revenue"
          value={formatMoney(stats.totalRevenue)}
          icon={DollarSign}
        />
        <StatCard
          label="Lifetime Cost"
          value={formatMoney(stats.totalCost)}
          icon={WalletCards}
        />
        <StatCard
          label="OTPs"
          value={stats.totalOtpCount}
          icon={CalendarDays}
        />
        <StatCard
          label="WhatsApp Created"
          value={stats.whatsappCreated}
          icon={Users}
        />
        <StatCard
          label="Telegram Created"
          value={stats.telegramCreated}
          icon={Users}
        />
        <StatCard
          label="WhatsApp Sold"
          value={totals.whatsappSold}
          icon={TrendingUp}
        />
        <StatCard
          label="Telegram Sold"
          value={totals.telegramSold}
          icon={TrendingUp}
        />
      </div>
      <RecordTable records={records} users={data.users} data={data} />
    </>
  );
}

function RecordsPage({ data, addRecord }) {
  return (
    <>
      <PageHeader
        title="Daily Records"
        subtitle="Search and manage daily financial activity"
        action={
          <button className="primary-button" onClick={() => addRecord()}>
            <Plus size={16} /> Add Record
          </button>
        }
      />
      <RecordTable records={data.records} users={data.users} data={data} />
    </>
  );
}

function RecordTable({ records, users, data }) {
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const navigate = useNavigate();
  const userNames = Object.fromEntries(
    users.map((user) => [user.id, user.name]),
  );
  const filtered = records
    .filter((record) => {
      const matchesQuery =
        `${record.recordDate} ${userNames[record.userId] || ""}`
          .toLowerCase()
          .includes(query.toLowerCase());
      return (
        matchesQuery &&
        (!from || record.recordDate >= from) &&
        (!to || record.recordDate <= to)
      );
    })
    .sort((a, b) => b.recordDate.localeCompare(a.recordDate));
  const remove = async (record) => {
    if (
      !window.confirm(
        "Delete this daily record? It will be archived and can be recovered from a backup.",
      )
    )
      return;
    await repository.records.remove(record.id);
    data.refresh();
  };
  return (
    <section className="panel table-panel">
      <div className="toolbar">
        <div className="table-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search records..."
          />
        </div>
        <div className="date-filters">
          <input
            type="date"
            aria-label="Filter records from date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
          <span>to</span>
          <input
            type="date"
            aria-label="Filter records through date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </div>
      </div>
      {filtered.length ? (
        <div
          className="table-wrap"
          role="region"
          aria-label="Daily records table"
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>User</th>
                <th>OTPs</th>
                <th>OTP Cost</th>
                <th>WA Created</th>
                <th>WA Sold</th>
                <th>WA Revenue</th>
                <th>TG Created</th>
                <th>TG Sold</th>
                <th>TG Revenue</th>
                <th>Revenue</th>
                <th>Cost</th>
                <th>Profit</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((record) => (
                <tr key={record.id}>
                  <td>{record.recordDate}</td>
                  <td>{userNames[record.userId] || "Unknown"}</td>
                  <td>{record.totalOtpCount || 0}</td>
                  <td>{formatMoney(record.totalOtpCostCents)}</td>
                  <td>{record.whatsappCreated || 0}</td>
                  <td>{record.whatsappSold || 0}</td>
                  <td>{formatMoney(record.whatsappRevenueCents)}</td>
                  <td>{record.telegramCreated || 0}</td>
                  <td>{record.telegramSold || 0}</td>
                  <td>{formatMoney(record.telegramRevenueCents)}</td>
                  <td>{formatMoney(record.totalRevenueCents)}</td>
                  <td>{formatMoney(record.totalCostCents)}</td>
                  <td>
                    <b
                      className={
                        (record.totalProfitCents || 0) >= 0
                          ? "positive"
                          : "negative"
                      }
                    >
                      {formatMoney(record.totalProfitCents)}
                    </b>
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        className="icon-button"
                        onClick={() => navigate(`/records/${record.id}`)}
                        aria-label={`View record from ${record.recordDate}`}
                        title="View"
                      >
                        <Eye size={15} />
                      </button>
                      <button
                        className="icon-button"
                        onClick={() => navigate(`/records/${record.id}?edit=1`)}
                        aria-label={`Edit record from ${record.recordDate}`}
                        title="Edit"
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="icon-button danger"
                        onClick={() => remove(record)}
                        aria-label={`Delete record from ${record.recordDate}`}
                        title="Delete"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon={CalendarDays} text="No daily records found" />
      )}
    </section>
  );
}

function RecordView({ data, addRecord }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const record = data.records.find((item) => item.id === id);
  const user = record
    ? data.users.find((item) => item.id === record.userId)
    : null;
  if (!record)
    return <EmptyState icon={CalendarDays} text="Daily record not found" />;
  const remove = async () => {
    if (!window.confirm("Delete this daily record?")) return;
    await repository.records.remove(record.id);
    await data.refresh();
    navigate("/records");
  };
  return (
    <>
      <PageHeader
        title={`Daily record — ${record.recordDate}`}
        subtitle={user?.name || "Unknown user"}
        action={
          <div className="header-actions">
            <button
              className="secondary-button"
              onClick={() => addRecord(record.userId, record)}
            >
              <Pencil size={16} /> Edit
            </button>
            <button className="secondary-button danger-button" onClick={remove}>
              <Trash2 size={16} /> Delete
            </button>
          </div>
        }
      />
      <div className="stats-grid">
        <StatCard
          label="OTP Count"
          value={record.totalOtpCount || 0}
          icon={CalendarDays}
        />
        <StatCard
          label="OTP Cost"
          value={formatMoney(record.totalOtpCostCents)}
          icon={WalletCards}
        />
        <StatCard
          label="Total Revenue"
          value={formatMoney(record.totalRevenueCents)}
          icon={DollarSign}
        />
        <StatCard
          label="Net Profit"
          value={formatMoney(record.totalProfitCents)}
          icon={TrendingUp}
          accent={record.totalProfitCents >= 0 ? "prominent" : "loss"}
        />
      </div>
      <div className="detail-grid">
        <section className="panel">
          <div className="panel-header">
            <h2>WhatsApp</h2>
          </div>
          <dl className="details">
            <div>
              <dt>Created</dt>
              <dd>{record.whatsappCreated || 0}</dd>
            </div>
            <div>
              <dt>Sold</dt>
              <dd>{record.whatsappSold || 0}</dd>
            </div>
            <div>
              <dt>Unit price</dt>
              <dd>{formatMoney(record.whatsappPriceCents)}</dd>
            </div>
            <div>
              <dt>Revenue</dt>
              <dd>{formatMoney(record.whatsappRevenueCents)}</dd>
            </div>
          </dl>
        </section>
        <section className="panel">
          <div className="panel-header">
            <h2>Telegram</h2>
          </div>
          <dl className="details">
            <div>
              <dt>Created</dt>
              <dd>{record.telegramCreated || 0}</dd>
            </div>
            <div>
              <dt>Sold</dt>
              <dd>{record.telegramSold || 0}</dd>
            </div>
            <div>
              <dt>Unit price</dt>
              <dd>{formatMoney(record.telegramPriceCents)}</dd>
            </div>
            <div>
              <dt>Revenue</dt>
              <dd>{formatMoney(record.telegramRevenueCents)}</dd>
            </div>
          </dl>
        </section>
        <section className="panel otp-detail">
          <div className="panel-header">
            <h2>OTP Countries</h2>
          </div>
          {record.otpEntries?.length ? (
            <div className="otp-table">
              {record.otpEntries.map((entry) => (
                <div className="otp-row" key={entry.id || entry.countryId}>
                  <div>
                    <strong>{entry.countryName}</strong>
                    <small>{entry.callingCode}</small>
                  </div>
                  <span>{entry.otpCount} OTPs</span>
                  <span>{formatMoney(entry.totalCostCents)}</span>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={Globe2} text="No OTP activity" />
          )}
        </section>
      </div>
    </>
  );
}

function CountriesPage({ data }) {
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState(null);
  const filtered = data.countries.filter((country) =>
    `${country.countryName} ${country.callingCode}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const remove = async (country) => {
    if (
      !window.confirm(
        `Delete ${country.countryName}? Historical record snapshots will be preserved.`,
      )
    )
      return;
    await repository.countries.remove(country.id);
    data.refresh();
  };
  return (
    <>
      <PageHeader
        title="Countries"
        subtitle={`${data.countries.length} available countries`}
        action={
          <button
            className="primary-button"
            onClick={() =>
              setModal({ countryName: "", callingCode: "", isDefault: false })
            }
          >
            <Plus size={16} /> Add Country
          </button>
        }
      />
      <div className="toolbar">
        <div className="table-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search countries..."
          />
        </div>
      </div>
      {filtered.length ? (
        <div className="country-grid">
          {filtered.map((country) => (
            <article className="country-card" key={country.id}>
              <div className="country-code">{country.callingCode}</div>
              <div>
                <h2>{country.countryName}</h2>
                <p>
                  {country.isDefault ? "Default country" : "Custom country"}
                </p>
              </div>
              <div className="card-menu">
                <button
                  className="icon-button"
                  onClick={() => setModal(country)}
                  title="Edit"
                >
                  <Pencil size={16} />
                </button>
                {!country.isDefault && (
                  <button
                    className="icon-button danger"
                    onClick={() => remove(country)}
                    title="Delete"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState icon={Globe2} text="No countries found" />
      )}
      {modal && (
        <CountryModal
          country={modal}
          countries={data.countries}
          onClose={() => setModal(null)}
          onSaved={async () => {
            await data.refresh();
            setModal(null);
          }}
        />
      )}
    </>
  );
}

function CountryModal({ country, countries, onClose, onSaved }) {
  const [form, setForm] = useState(country);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async (event) => {
    event.preventDefault();
    setError("");
    const name = form.countryName.trim();
    const code = form.callingCode.trim();
    if (!name || !/^\+?[0-9]{1,5}$/.test(code)) {
      setError("Enter a country name and valid calling code.");
      return;
    }
    if (
      countries.some(
        (item) =>
          item.id !== form.id &&
          (item.countryName.toLowerCase() === name.toLowerCase() ||
            item.callingCode === code),
      )
    ) {
      setError("Country name or calling code already exists.");
      return;
    }
    setSaving(true);
    try {
      await repository.countries.save({
        ...form,
        countryName: name,
        callingCode: code.startsWith("+") ? code : `+${code}`,
      });
      await onSaved();
    } catch (saveError) {
      setError(saveError.message || "Unable to save country.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={form.id ? "Edit Country" : "Add Country"} onClose={onClose}>
      <form onSubmit={save} className="form-grid">
        <label>
          Country Name
          <input
            value={form.countryName}
            onChange={(event) =>
              setForm({ ...form, countryName: event.target.value })
            }
            required
          />
        </label>
        <label>
          Calling Code
          <input
            value={form.callingCode}
            onChange={(event) =>
              setForm({ ...form, callingCode: event.target.value })
            }
            placeholder="+593"
            required
          />
        </label>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={saving}>
            <Save size={16} /> {saving ? "Saving…" : "Save Country"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ReportsPage({ data }) {
  const [range, setRange] = useState({ from: "", to: "" });
  const [userId, setUserId] = useState("");
  const filtered = data.records.filter(
    (record) =>
      (!range.from || record.recordDate >= range.from) &&
      (!range.to || record.recordDate <= range.to) &&
      (!userId || record.userId === userId),
  );
  const daily = Object.values(
    filtered.reduce((group, record) => {
      group[record.recordDate] ||= {
        date: record.recordDate,
        profit: 0,
        revenue: 0,
        otpCost: 0,
        whatsapp: 0,
        telegram: 0,
      };
      group[record.recordDate].profit += record.totalProfitCents || 0;
      group[record.recordDate].revenue += record.totalRevenueCents || 0;
      group[record.recordDate].otpCost += record.totalOtpCostCents || 0;
      group[record.recordDate].whatsapp += record.whatsappRevenueCents || 0;
      group[record.recordDate].telegram += record.telegramRevenueCents || 0;
      return group;
    }, {}),
  )
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((item) => ({
      ...item,
      profit: item.profit / 100,
      revenue: item.revenue / 100,
      otpCost: item.otpCost / 100,
      whatsapp: item.whatsapp / 100,
      telegram: item.telegram / 100,
    }));
  const totals = filtered.reduce(
    (sum, record) => ({
      revenue: sum.revenue + (record.totalRevenueCents || 0),
      cost: sum.cost + (record.totalCostCents || 0),
      profit: sum.profit + (record.totalProfitCents || 0),
      whatsapp: sum.whatsapp + (record.whatsappRevenueCents || 0),
      telegram: sum.telegram + (record.telegramRevenueCents || 0),
    }),
    { revenue: 0, cost: 0, profit: 0, whatsapp: 0, telegram: 0 },
  );
  const countryStats = filtered
    .flatMap((record) => record.otpEntries || [])
    .reduce((group, entry) => {
      const key = `${entry.countryName} (${entry.callingCode})`;
      group[key] ||= { name: key, count: 0, cost: 0 };
      group[key].count += entry.otpCount || 0;
      group[key].cost += entry.totalCostCents || 0;
      return group;
    }, {});
  return (
    <>
      <PageHeader
        title="Reports & Analytics"
        subtitle="Analyze revenue, cost, and profit"
      />
      <div className="report-filters">
        <label>
          Date from
          <input
            type="date"
            value={range.from}
            onChange={(event) =>
              setRange({ ...range, from: event.target.value })
            }
          />
        </label>
        <label>
          Date to
          <input
            type="date"
            value={range.to}
            onChange={(event) => setRange({ ...range, to: event.target.value })}
          />
        </label>
        <label>
          User
          <select
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
          >
            <option value="">All users</option>
            {data.users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="stats-grid">
        <StatCard
          label="Revenue"
          value={formatMoney(totals.revenue)}
          icon={DollarSign}
        />
        <StatCard
          label="OTP Cost"
          value={formatMoney(totals.cost)}
          icon={WalletCards}
        />
        <StatCard
          label="Profit"
          value={formatMoney(totals.profit)}
          icon={TrendingUp}
          accent="prominent"
        />
        <StatCard
          label="WhatsApp Sales"
          value={formatMoney(totals.whatsapp)}
          icon={TrendingUp}
        />
        <StatCard
          label="Telegram Sales"
          value={formatMoney(totals.telegram)}
          icon={TrendingUp}
        />
      </div>
      <div className="dashboard-grid">
        <section className="panel chart-panel">
          <div className="panel-header">
            <h2>Profit timeline</h2>
          </div>
          {daily.length ? (
            <ResponsiveContainer width="100%" height={300}>
              <AreaChart data={daily}>
                <CartesianGrid stroke="#263248" strokeDasharray="3 3" />
                <XAxis
                  dataKey="date"
                  interval="preserveStartEnd"
                  tick={{ fill: "#94a3b8", fontSize: 12 }}
                />
                <YAxis tick={{ fill: "#94a3b8", fontSize: 12 }} />
                <Tooltip
                  contentStyle={{
                    background: "#151f30",
                    border: "1px solid #263248",
                    borderRadius: 12,
                  }}
                />
                <Area
                  dataKey="profit"
                  stroke="#22c55e"
                  fill="#22c55e"
                  fillOpacity={0.18}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <EmptyState icon={BarChart3} text="No report data for this range" />
          )}
        </section>
        <section className="panel">
          <div className="panel-header">
            <h2>Country-wise OTP</h2>
          </div>
          {Object.values(countryStats).length ? (
            <div className="country-stats">
              {Object.values(countryStats)
                .sort((a, b) => b.count - a.count)
                .map((item) => (
                  <div key={item.name}>
                    <div>
                      <strong>{item.name}</strong>
                      <b>{item.count} OTPs</b>
                    </div>
                    <small>{formatMoney(item.cost)}</small>
                  </div>
                ))}
            </div>
          ) : (
            <EmptyState icon={Globe2} text="No OTP statistics" />
          )}
        </section>
      </div>
    </>
  );
}

function BackupPage({ data }) {
  const [preview, setPreview] = useState(null);
  const [status, setStatus] = useState("");
  const [statusType, setStatusType] = useState("info");
  const [mode, setMode] = useState("merge");
  const [cloudCounts, setCloudCounts] = useState(null);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [importLoading, setImportLoading] = useState(false);
  const updateStatus = (message, type = "info") => {
    setStatus(message);
    setStatusType(type);
  };
  const readFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setPreview(null);
    updateStatus("");
    try {
      const backup = parseBackup(await file.text());
      setPreview(backup);
    } catch (error) {
      updateStatus(
        error.message || "Unable to read this backup file.",
        "error",
      );
    } finally {
      event.target.value = "";
    }
  };
  const restore = async () => {
    if (!preview || importLoading) return;
    if (
      mode === "full" &&
      !window.confirm(
        "Full restore replaces matching IDs. Existing records with different IDs are preserved. Continue?",
      )
    )
      return;
    setImportLoading(true);
    try {
      await importBackup(preview, mode);
      setPreview(null);
      updateStatus("Backup imported successfully.", "success");
      try {
        await data.refresh();
      } catch (error) {
        updateStatus(
          `Backup imported, but the page could not refresh: ${error.message}`,
          "error",
        );
      }
    } catch (error) {
      updateStatus(error.message || "Unable to import this backup.", "error");
    } finally {
      setImportLoading(false);
    }
  };
  const inspectCloud = async () => {
    setCloudLoading(true);
    updateStatus("");
    try {
      setCloudCounts(await getCloudBackupCounts(data.auth.session.user.id));
    } catch (error) {
      updateStatus(
        error.message || "Unable to inspect the cloud backup.",
        "error",
      );
    } finally {
      setCloudLoading(false);
    }
  };
  const restoreCloud = async () => {
    if (
      !window.confirm(
        "Restore missing cloud records to this PC? Existing local records will not be overwritten.",
      )
    )
      return;
    setCloudLoading(true);
    try {
      const restored = await restoreCloudBackup(data.auth.session.user.id);
      updateStatus(
        `Restored ${restored.restored.users} users, ${restored.restored.countries} countries, and ${restored.restored.dailyRecords} daily records. Skipped ${restored.skipped.users + restored.skipped.countries + restored.skipped.dailyRecords} existing or duplicate records; preserved ${restored.coalesced.countries} equivalent default country entries as local aliases.`,
        "success",
      );
      setCloudCounts(null);
      await data.refresh();
    } catch (error) {
      updateStatus(error.message || "Cloud restore failed.", "error");
    } finally {
      setCloudLoading(false);
    }
  };
  const manualBackup = async () => {
    setCloudLoading(true);
    updateStatus("");
    try {
      const result = await processSyncQueue(data.auth.session.user.id, {
        force: true,
      });
      if (result.success)
        updateStatus(
          `Cloud backup completed. ${result.processed} queued change(s) uploaded.`,
          "success",
        );
      else if (result.localOnly && !result.error)
        updateStatus(
          "You are offline. Changes remain saved locally and will be backed up when the connection returns.",
        );
      else if (result.deferred)
        updateStatus(
          "A previous backup failed. Automatic retry is scheduled; use Retry Failed Backup to retry now.",
        );
      else
        updateStatus(
          `${result.processed ? `${result.processed} change(s) uploaded before the failure. ` : ""}${result.error?.message || "Cloud backup failed."} Local data and remaining pending changes were preserved.`,
          "error",
        );
      await data.refresh();
    } catch (error) {
      updateStatus(error.message || "Cloud backup failed.", "error");
    } finally {
      setCloudLoading(false);
    }
  };
  return (
    <>
      <PageHeader
        title="Backup & Restore"
        subtitle="Protect and move your Accountify data"
      />
      {data.auth.isOwner && (
        <section className="panel cloud-backup-panel">
          <div>
            <div className="backup-icon">
              <DatabaseBackup size={22} />
            </div>
            <h2>Supabase cloud backup</h2>
            <p>
              Local IndexedDB remains primary. Cloud writes use your
              authenticated owner session and retry automatically.
            </p>
            <div className="cloud-backup-status">
              <strong>{data.backupStatus}</strong>
              <span>Connection: {navigator.onLine ? "Online" : "Offline"}</span>
              <span>Pending backup: {data.queueCount}</span>
              {data.lastSync && (
                <span>
                  Last backup {new Date(data.lastSync).toLocaleString()}
                </span>
              )}
            </div>
            {data.backupError && (
              <p className="backup-failed-text">
                Last backup error: {data.backupError}
              </p>
            )}
          </div>
          <div className="header-actions">
            <button
              className="secondary-button"
              onClick={inspectCloud}
              disabled={cloudLoading}
            >
              <Eye size={16} /> Restore from Cloud
            </button>
            <button
              className="secondary-button"
              onClick={manualBackup}
              disabled={cloudLoading || (!data.queueCount && !data.backupError)}
            >
              <RefreshCw size={16} /> Retry Failed Backup
            </button>
            <button
              className="primary-button"
              onClick={manualBackup}
              disabled={cloudLoading}
            >
              <DatabaseBackup size={16} /> Back Up Now
            </button>
          </div>
        </section>
      )}
      {cloudCounts && (
        <section className="panel import-preview">
          <div className="panel-header">
            <div>
              <h2>Cloud backup preview</h2>
              <p>
                Restore only adds missing records; it never replaces local data.
              </p>
            </div>
          </div>
          <div className="preview-counts">
            <div>
              <span>Users in cloud</span>
              <strong>{cloudCounts.users}</strong>
            </div>
            <div>
              <span>Countries in cloud</span>
              <strong>{cloudCounts.countries}</strong>
            </div>
            <div>
              <span>Daily records in cloud</span>
              <strong>{cloudCounts.dailyRecords}</strong>
            </div>
          </div>
          <div className="modal-actions">
            <button
              className="secondary-button"
              onClick={() => setCloudCounts(null)}
            >
              Cancel
            </button>
            <button
              className="primary-button"
              onClick={restoreCloud}
              disabled={cloudLoading}
            >
              <Download size={16} /> Restore Missing Records
            </button>
          </div>
        </section>
      )}
      <div className="backup-grid">
        <section className="panel backup-card">
          <div className="backup-icon">
            <Download size={24} />
          </div>
          <h2>Export JSON Backup</h2>
          <p>Download users, countries, records, settings, and metadata.</p>
          <button className="primary-button" onClick={() => exportJsonBackup()}>
            <Download size={16} /> Download Backup
          </button>
        </section>
        <section className="panel backup-card">
          <div className="backup-icon cyan">
            <Upload size={24} />
          </div>
          <h2>Import JSON Backup</h2>
          <p>Validate and preview data before restoring.</p>
          <label className="file-button">
            <Upload size={16} /> Choose Backup File
            <input
              type="file"
              accept=".json,application/json"
              onChange={readFile}
            />
          </label>
        </section>
        <section className="panel backup-card">
          <div className="backup-icon">
            <DatabaseBackup size={24} />
          </div>
          <h2>Export Daily Records</h2>
          <p>Download a spreadsheet-compatible CSV report.</p>
          <button
            className="secondary-button"
            onClick={() => recordsToCsv(data.records, data.users)}
          >
            <Download size={16} /> Export CSV
          </button>
        </section>
      </div>
      {preview && (
        <section className="panel import-preview">
          <div className="panel-header">
            <div>
              <h2>Import Preview</h2>
              <p>Exported {new Date(preview.exportedAt).toLocaleString()}</p>
            </div>
          </div>
          <div className="preview-counts">
            <div>
              <span>Users</span>
              <strong>{preview.users.length}</strong>
            </div>
            <div>
              <span>Countries</span>
              <strong>{preview.countries.length}</strong>
            </div>
            <div>
              <span>Daily records</span>
              <strong>{preview.dailyRecords.length}</strong>
            </div>
          </div>
          <div className="import-options">
            <label>
              <input
                type="radio"
                name="mode"
                checked={mode === "merge"}
                onChange={() => setMode("merge")}
              />{" "}
              Merge — keep existing records and add missing IDs
            </label>
            <label>
              <input
                type="radio"
                name="mode"
                checked={mode === "full"}
                onChange={() => setMode("full")}
              />{" "}
              Full restore — replace matching IDs explicitly
            </label>
          </div>
          <div className="modal-actions">
            <button
              className="secondary-button"
              onClick={() => setPreview(null)}
            >
              Cancel
            </button>
            <button
              className="primary-button"
              onClick={restore}
              disabled={importLoading}
            >
              {importLoading ? "Importing…" : "Import Data"}
            </button>
          </div>
        </section>
      )}
      {status && (
        <div
          className={`status-message ${statusType}`}
          role={statusType === "error" ? "alert" : "status"}
          aria-live={statusType === "error" ? "assertive" : "polite"}
        >
          {statusType === "success" ? (
            <CheckCircle2 size={16} />
          ) : statusType === "error" ? (
            <AlertTriangle size={16} />
          ) : (
            <Info size={16} />
          )}
          {status}
        </div>
      )}
    </>
  );
}

function SettingsPage({ data }) {
  const [applicationName, setApplicationName] = useState("Accountify");
  const [dateFormat, setDateFormat] = useState("YYYY-MM-DD");
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [resettingLocalData, setResettingLocalData] = useState(false);
  const [localResetMessage, setLocalResetMessage] = useState("");
  const [localResetError, setLocalResetError] = useState("");
  useEffect(() => {
    db.settings
      .get("applicationName")
      .then((setting) => setting && setApplicationName(setting.value));
    db.settings
      .get("dateFormat")
      .then((setting) => setting && setDateFormat(setting.value));
  }, []);
  const save = async () => {
    setSavingSettings(true);
    setSettingsSaved(false);
    setSettingsError("");
    try {
      await db.settings.bulkPut([
        { key: "applicationName", value: applicationName },
        { key: "dateFormat", value: dateFormat },
      ]);
      setSettingsSaved(true);
    } catch (error) {
      setSettingsError(error.message || "Unable to save settings.");
    } finally {
      setSavingSettings(false);
    }
  };
  const clearCache = async () => {
    if (
      "caches" in window &&
      window.confirm(
        "Clear application cache? User records and local data will remain untouched.",
      )
    ) {
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
      alert("Application cache cleared.");
    }
  };
  const resetLocalTestData = async () => {
    const confirmed = window.confirm(
      "Reset local Accountify test data on this PC?\n\n" +
        "This permanently removes all application users and daily records, including soft-deleted rows, plus custom countries and their pending backup queue entries. " +
        "It clears backup retry/error/last-success status.\n\n" +
        "Predefined countries, unrelated settings, the Dexie database structure, and your Supabase login are preserved. " +
        "This action does not call Supabase. Export a JSON backup first if you may need this local data.",
    );
    if (!confirmed) return;
    setResettingLocalData(true);
    setLocalResetMessage("");
    setLocalResetError("");
    try {
      const result = await resetLocalApplicationData();
      try {
        await data.refresh();
      } catch (refreshError) {
        setLocalResetError(
          `Local data was reset, but the page could not refresh: ${refreshError.message}`,
        );
        return;
      }
      setLocalResetMessage(
        `Local reset complete: removed ${result.usersDeleted} users, ${result.dailyRecordsDeleted} daily records, ` +
          `${result.customCountriesDeleted} custom countries, and ${result.queueEntriesDeleted} related queued changes. ` +
          `Preserved ${result.defaultCountriesPreserved} default countries.`,
      );
    } catch (error) {
      setLocalResetError(
        error.message ||
          "Local reset failed. No data was intentionally cleared.",
      );
    } finally {
      setResettingLocalData(false);
    }
  };
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="Application preferences and cloud authorization"
      />
      <div className="settings-grid">
        <section className="panel settings-section cloud-auth-section">
          <div className="panel-header">
            <h2>Cloud backup authorization</h2>
          </div>
          <OwnerAuthPanel auth={data.auth} />
        </section>
        <section className="panel settings-section">
          <div className="panel-header">
            <h2>General</h2>
          </div>
          <div className="form-grid">
            <label>
              Application Name
              <input
                value={applicationName}
                onChange={(event) => setApplicationName(event.target.value)}
              />
            </label>
            <label>
              Date Format
              <select
                value={dateFormat}
                onChange={(event) => setDateFormat(event.target.value)}
              >
                <option>YYYY-MM-DD</option>
                <option>DD/MM/YYYY</option>
                <option>MM/DD/YYYY</option>
              </select>
            </label>
            <label>
              Default Currency
              <input value="USD ($)" disabled />
            </label>
            <button
              className="primary-button"
              onClick={save}
              disabled={savingSettings}
            >
              <Save size={16} /> {savingSettings ? "Saving…" : "Save Settings"}
            </button>
            {settingsSaved && (
              <p className="auth-success settings-feedback" role="status">
                Settings saved on this device.
              </p>
            )}
            {settingsError && (
              <p className="backup-failed-text settings-feedback" role="alert">
                {settingsError}
              </p>
            )}
          </div>
        </section>
        <section className="panel settings-section">
          <div className="panel-header">
            <h2>Cloud backup status</h2>
          </div>
          <dl className="details">
            <div>
              <dt>Status</dt>
              <dd className={data.backupError ? "backup-failed-text" : ""}>
                {data.backupStatus}
              </dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>{navigator.onLine ? "Online" : "Offline"}</dd>
            </div>
            <div>
              <dt>Queued changes</dt>
              <dd>{data.queueCount}</dd>
            </div>
            <div>
              <dt>Last successful backup</dt>
              <dd>
                {data.lastSync
                  ? new Date(data.lastSync).toLocaleString()
                  : "Never"}
              </dd>
            </div>
            {data.backupError && (
              <div>
                <dt>Last error</dt>
                <dd className="backup-failed-text">{data.backupError}</dd>
              </div>
            )}
          </dl>
          {data.auth.isOwner && (
            <button
              className="secondary-button ml-4 mb-4"
              onClick={() =>
                processSyncQueue(data.auth.session.user.id, {
                  force: true,
                }).finally(() => data.refresh())
              }
            >
              <RefreshCw size={16} /> Retry Backup Now
            </button>
          )}
        </section>
        <section className="panel settings-section">
          <div className="panel-header">
            <h2>Maintenance</h2>
          </div>
          <p class="pl-4 pt-4">
            Reset local users, daily records, and custom countries.
          </p>
          {localResetMessage && (
            <p className="auth-success" role="status">
              {localResetMessage}
            </p>
          )}
          {localResetError && (
            <p className="backup-failed-text" role="alert">
              {localResetError}
            </p>
          )}
          <div className="maintenance-actions">
            <button className="secondary-button" onClick={clearCache}>
              <DatabaseBackup size={16} /> Clear Local Cache
            </button>
            <button
              className="danger-button"
              onClick={resetLocalTestData}
              disabled={resettingLocalData}
            >
              <Trash2 size={16} />
              {resettingLocalData ? " Resetting..." : " Reset Local Data"}
            </button>
          </div>
        </section>
      </div>
    </>
  );
}

function OwnerAuthPanel({ auth }) {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  const requestMagicLink = async (event) => {
    event.preventDefault();
    setSending(true);
    setError("");
    setMessage("");
    try {
      await sendOwnerMagicLink(email);
      setMessage(
        "Magic link sent. Open it on this PC. Only the configured owner email can complete sign-in.",
      );
    } catch (sendError) {
      setError(sendError.message);
    } finally {
      setSending(false);
    }
  };

  const signOut = async () => {
    try {
      await signOutOwner();
    } catch (signOutError) {
      setError(signOutError.message);
    }
  };

  if (!isCloudConfigured)
    return (
      <div className="auth-panel-body">
        <p className="backup-failed-text" role="alert">
          {supabaseConfigurationError}
        </p>
      </div>
    );
  if (auth.status === "loading")
    return (
      <div className="auth-panel-body">
        <p>Checking saved owner session…</p>
      </div>
    );
  if (auth.status === "authenticated")
    return (
      <div className="auth-panel-body">
        <p className="auth-success">
          Authorized owner: <strong>{auth.session.user.email}</strong>
        </p>
        <p>
          Your session is saved on this PC. You should only need to authorize
          once unless you sign out or clear browser data.
        </p>
        {auth.offline && (
          <p className="auth-setup-note">
            Using cached offline owner verification. Reconnect within seven days
            of the last successful online check to renew it.
          </p>
        )}
        {error && (
          <p className="backup-failed-text" role="alert">
            {error}
          </p>
        )}
        <button className="secondary-button" onClick={signOut}>
          Sign Out
        </button>
      </div>
    );
  return (
    <div className="auth-panel-body">
      <p>
        Sign in using the email configured as the Accountify owner. Only that
        verified email can access this application.
      </p>
      {auth.session && !navigator.onLine && auth.error ? (
        <p className="auth-setup-note">
          The saved owner session could not be verified offline. Reconnect to
          verify it; offline authorization is limited to seven days after a
          successful online check.
        </p>
      ) : (
        auth.session && (
          <p className="auth-setup-note">
            This account is not authorized as the Accountify owner:{" "}
            <strong>{auth.session.user.email}</strong>. Sign out and use the
            configured owner email.
          </p>
        )
      )}
      <p className="auth-setup-note">
        One-time setup: run the SQL in <code>README.md</code> to allowlist your
        email before requesting a link.
      </p>
      {auth.error && (
        <div className="form-error inline-error" role="alert">
          {auth.error.message}
        </div>
      )}
      <form className="auth-form" onSubmit={requestMagicLink}>
        <label>
          Owner email
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            placeholder="you@example.com"
          />
        </label>
        <button className="primary-button" disabled={sending}>
          {sending ? "Sending…" : "Send Magic Link"}
        </button>
      </form>
      {message && <p className="auth-success">{message}</p>}
      {error && (
        <p className="backup-failed-text" role="alert">
          {error}
        </p>
      )}
      {auth.session && (
        <button className="secondary-button" onClick={signOut}>
          Sign Out
        </button>
      )}
    </div>
  );
}

function AuthenticationPage({ auth }) {
  return (
    <main className="authentication-page">
      <section className="authentication-card panel">
        <div className="authentication-brand">
          <div className="brand-mark">
            <img src="/accountify-logo.png" alt="Accountify" />
          </div>
          <div>
            <strong>Accountify</strong>
            <span>Owner sign-in</span>
          </div>
        </div>
        <h1>Sign in to Accountify</h1>
        <p className="authentication-intro">
          Access is limited to the single owner email configured for this
          application.
        </p>
        <OwnerAuthPanel auth={auth} />
      </section>
    </main>
  );
}

function Modal({ title, onClose, children }) {
  const titleId = useId();
  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button
            className="icon-button"
            type="button"
            aria-label={`Close ${title}`}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

function UserModal({ user, onClose, onSaved }) {
  const [form, setForm] = useState(user || { name: "", notes: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (!form.name.trim()) {
      setError("User name is required.");
      return;
    }
    setSaving(true);
    try {
      await repository.users.save({
        ...form,
        name: form.name.trim(),
        notes: form.notes?.trim() || "",
      });
      await onSaved();
    } catch (saveError) {
      setError(saveError.message || "Unable to save user. Please try again.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={form.id ? "Edit User" : "Add User"} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <label>
          User Name
          <input
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            required
          />
        </label>
        <label>
          Notes
          <textarea
            value={form.notes || ""}
            onChange={(event) =>
              setForm({ ...form, notes: event.target.value })
            }
            rows={4}
          />
        </label>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={saving}>
            <Save size={16} /> {saving ? "Saving…" : "Save User"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RecordModal({
  countries,
  users,
  existing,
  initialUserId,
  onClose,
  onSaved,
}) {
  const blank = {
    userId: initialUserId || "",
    recordDate: localDate(),
    otpEntries: [],
    whatsappCreated: "0",
    whatsappSold: "0",
    whatsappPrice: "0.00",
    telegramCreated: "0",
    telegramSold: "0",
    telegramPrice: "0.00",
  };
  const [form, setForm] = useState(
    existing
      ? {
          ...existing,
          whatsappCreated: String(existing.whatsappCreated || 0),
          whatsappSold: String(existing.whatsappSold || 0),
          whatsappPrice: ((existing.whatsappPriceCents || 0) / 100).toFixed(2),
          telegramCreated: String(existing.telegramCreated || 0),
          telegramSold: String(existing.telegramSold || 0),
          telegramPrice: ((existing.telegramPriceCents || 0) / 100).toFixed(2),
        }
      : blank,
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const addOtp = () => {
    const country = countries[0];
    setForm({
      ...form,
      otpEntries: [
        ...(form.otpEntries || []),
        {
          id: crypto.randomUUID(),
          countryId: country?.id || null,
          countryName: country?.countryName || "",
          callingCode: country?.callingCode || "",
          otpCount: "0",
          botFee: "0.00",
          adminFee: "0.00",
        },
      ],
    });
  };

  const updateOtp = (index, patch) => {
    const otpEntries = [...form.otpEntries];
    if (patch.countryId) {
      const country = countries.find((item) => item.id === patch.countryId);
      patch = {
        ...patch,
        countryName: country?.countryName || "",
        callingCode: country?.callingCode || "",
      };
    }
    otpEntries[index] = { ...otpEntries[index], ...patch };
    setForm({ ...form, otpEntries });
  };

  const summary = calculateRecord({
    ...form,
    whatsappCreated: Number(form.whatsappCreated || 0),
    whatsappSold: Number(form.whatsappSold || 0),
    telegramCreated: Number(form.telegramCreated || 0),
    telegramSold: Number(form.telegramSold || 0),
  });

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (!form.userId) {
      setError("Select a user.");
      return;
    }
    if (!form.recordDate) {
      setError("Select a record date.");
      return;
    }
    const quantities = [
      form.whatsappCreated,
      form.whatsappSold,
      form.telegramCreated,
      form.telegramSold,
    ];
    if (quantities.some((value) => !/^\d+$/.test(String(value).trim()))) {
      setError("All quantities must be whole numbers of zero or more.");
      return;
    }
    if (
      toCents(form.whatsappPrice) === null ||
      toCents(form.telegramPrice) === null
    ) {
      setError("Selling prices must be valid USD amounts.");
      return;
    }
    if (summary.otpEntries.some((entry) => !entry.valid)) {
      setError("OTP entries contain invalid counts or fees.");
      return;
    }
    const duplicate = await repository.records.findByUserAndDate(
      form.userId,
      form.recordDate,
    );
    if (duplicate && duplicate.id !== existing?.id) {
      setError(
        "A record already exists for this user and date. Open that record to edit it.",
      );
      return;
    }

    const whatsappPriceCents = toCents(form.whatsappPrice) || 0;
    const telegramPriceCents = toCents(form.telegramPrice) || 0;
    const payload = {
      ...form,
      whatsappCreated: Number(form.whatsappCreated),
      whatsappSold: Number(form.whatsappSold),
      whatsappPriceCents,
      telegramCreated: Number(form.telegramCreated),
      telegramSold: Number(form.telegramSold),
      telegramPriceCents,
      otpEntries: summary.otpEntries.map((entry) => ({
        ...entry,
        botFeeCents: toCents(entry.botFee),
        adminFeeCents: toCents(entry.adminFee),
      })),
      totalOtpCount: summary.totalOtpCount,
      totalOtpCostCents: summary.totalOtpCostCents,
      whatsappRevenueCents: summary.whatsappRevenueCents,
      telegramRevenueCents: summary.telegramRevenueCents,
      totalRevenueCents: summary.totalRevenueCents,
      totalCostCents: summary.totalCostCents,
      totalProfitCents: summary.totalProfitCents,
    };
    setSaving(true);
    try {
      await repository.records.save(payload);
      await onSaved();
    } catch (saveError) {
      setError(saveError.message || "Unable to save daily record.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={existing ? "Edit Daily Record" : "Add Daily Record"}
      onClose={onClose}
    >
      <form onSubmit={submit} className="record-form">
        <div className="form-grid record-meta">
          <label>
            User
            <select
              value={form.userId}
              onChange={(event) =>
                setForm({ ...form, userId: event.target.value })
              }
              disabled={Boolean(existing)}
              required
            >
              <option value="">Select user</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Date
            <input
              type="date"
              value={form.recordDate}
              onChange={(event) =>
                setForm({ ...form, recordDate: event.target.value })
              }
              disabled={Boolean(existing)}
              required
            />
          </label>
        </div>
        <section className="record-section">
          <div className="section-heading">
            <div>
              <h3>OTP Information</h3>
              <p>
                {summary.totalOtpCount} OTPs ·{" "}
                {formatMoney(summary.totalOtpCostCents)} cost
              </p>
            </div>
            <button
              type="button"
              className="secondary-button compact"
              onClick={addOtp}
            >
              <Plus size={15} /> Add Country
            </button>
          </div>
          {form.otpEntries?.length ? (
            <div className="otp-editor">
              {form.otpEntries.map((entry, index) => (
                <div className="otp-editor-row" key={entry.id || index}>
                  <label>
                    Country
                    <select
                      value={entry.countryId || ""}
                      onChange={(event) =>
                        updateOtp(index, { countryId: event.target.value })
                      }
                    >
                      {countries.map((country) => (
                        <option key={country.id} value={country.id}>
                          {country.countryName} ({country.callingCode})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    OTP Count
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={entry.otpCount}
                      onChange={(event) =>
                        updateOtp(index, { otpCount: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Bot Fee
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={entry.botFee}
                      onChange={(event) =>
                        updateOtp(index, { botFee: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Admin Fee
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={entry.adminFee}
                      onChange={(event) =>
                        updateOtp(index, { adminFee: event.target.value })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="icon-button danger"
                    onClick={() =>
                      setForm({
                        ...form,
                        otpEntries: form.otpEntries.filter(
                          (_, itemIndex) => itemIndex !== index,
                        ),
                      })
                    }
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="section-empty">No OTP country entries</div>
          )}
        </section>
        <div className="record-product-grid">
          <section className="record-section">
            <h3>WhatsApp</h3>
            <div className="form-grid">
              <label>
                Accounts Created
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={form.whatsappCreated}
                  onChange={(event) =>
                    setForm({ ...form, whatsappCreated: event.target.value })
                  }
                />
              </label>
              <label>
                Accounts Sold
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={form.whatsappSold}
                  onChange={(event) =>
                    setForm({ ...form, whatsappSold: event.target.value })
                  }
                />
              </label>
              <label>
                Selling Price
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.whatsappPrice}
                  onChange={(event) =>
                    setForm({ ...form, whatsappPrice: event.target.value })
                  }
                />
              </label>
              <div className="calculated-field">
                <span>Revenue</span>
                <strong>{formatMoney(summary.whatsappRevenueCents)}</strong>
              </div>
            </div>
          </section>
          <section className="record-section">
            <h3>Telegram</h3>
            <div className="form-grid">
              <label>
                Accounts Created
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={form.telegramCreated}
                  onChange={(event) =>
                    setForm({ ...form, telegramCreated: event.target.value })
                  }
                />
              </label>
              <label>
                Accounts Sold
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={form.telegramSold}
                  onChange={(event) =>
                    setForm({ ...form, telegramSold: event.target.value })
                  }
                />
              </label>
              <label>
                Selling Price
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.telegramPrice}
                  onChange={(event) =>
                    setForm({ ...form, telegramPrice: event.target.value })
                  }
                />
              </label>
              <div className="calculated-field">
                <span>Revenue</span>
                <strong>{formatMoney(summary.telegramRevenueCents)}</strong>
              </div>
            </div>
          </section>
        </div>
        <div className="record-summary">
          <div>
            <span>Total Revenue</span>
            <strong>{formatMoney(summary.totalRevenueCents)}</strong>
          </div>
          <div>
            <span>Total Cost</span>
            <strong>{formatMoney(summary.totalCostCents)}</strong>
          </div>
          <div className="net-profit">
            <span>Net Profit</span>
            <strong
              className={
                summary.totalProfitCents >= 0 ? "positive" : "negative"
              }
            >
              {formatMoney(summary.totalProfitCents)}
            </strong>
          </div>
        </div>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={saving}>
            <Save size={16} /> {saving ? "Saving…" : "Save Record"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function App() {
  const data = useAppData();
  const [userModal, setUserModal] = useState(null);
  const [recordModal, setRecordModal] = useState(null);
  const addUser = (user) => setUserModal(user || { name: "", notes: "" });
  const addRecord = (initialUserId, existing) =>
    setRecordModal({ initialUserId, existing });
  return (
    <BrowserRouter>
      {data.auth.status === "loading" ? (
        <main className="authentication-page">
          <p className="authentication-loading">
            Checking saved owner session…
          </p>
        </main>
      ) : data.auth.status !== "authenticated" ? (
        <AuthenticationPage auth={data.auth} />
      ) : (
        <>
          <AppShell data={data} addUser={addUser} addRecord={addRecord} />
          {userModal && (
            <UserModal
              user={userModal}
              onClose={() => setUserModal(null)}
              onSaved={async () => {
                await data.refresh();
                setUserModal(null);
              }}
            />
          )}
          {recordModal && (
            <RecordModal
              users={data.users}
              countries={data.countries}
              initialUserId={recordModal.initialUserId}
              existing={recordModal.existing}
              onClose={() => setRecordModal(null)}
              onSaved={async () => {
                await data.refresh();
                setRecordModal(null);
              }}
            />
          )}
        </>
      )}
    </BrowserRouter>
  );
}

export default App;

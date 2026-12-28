import React, { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useUser } from '@clerk/clerk-react';
import LayoutV2 from './components/LayoutV2';
import Login from './pages/Login';
import SignUpPage from './pages/SignUp';
import AuthCallback from './pages/AuthCallback';
import Community from './pages/Community';
import StockDetail from './pages/StockDetail';
import Recommendations from './pages/Recommendations';
import Watchlist from './pages/Watchlist';
import CommandCenter from './pages/CommandCenter';
import CommandCenterStock from './pages/CommandCenterStock';
import History from './pages/History';
import Performance from './pages/Performance';
import Portfolio from './pages/Portfolio';
import Leaderboard from './pages/Leaderboard';
import PublicLeaderboard from './pages/PublicLeaderboard';
import PublicForecast from './pages/PublicForecast';
import AnalystPerformance from './pages/AnalystPerformance';
import CreateOrganization from './components/organization/CreateOrganization';
import JoinOrganization from './components/organization/JoinOrganization';
import AdminDashboard from './components/organization/AdminDashboard';
import TeamDashboard from './components/organization/TeamDashboard';
import OrganizationSettings from './components/organization/OrganizationSettings';
import PrivacySettings from './components/settings/PrivacySettings';
import ResearchWorkspace from './pages/ResearchWorkspace';
import LegacyResearchRedirect from './components/research/workspace/LegacyResearchRedirect';
import Profile from './pages/Profile';
import NotFound from './pages/NotFound';
import InlineLogin from './components/InlineLogin';
import { ensureVoterSession } from './lib/auth/ensureVoterSession';
import { Toaster } from 'react-hot-toast';
import { PaperPortfolioProvider, usePaperPortfolio } from './contexts/PaperPortfolioContext';
import { useOrganization, type OrgRole } from './hooks/useOrganization';

// Lazy: Learn's isometric kit only downloads when a map is opened.
const PublicLearn = lazy(() => import('./pages/PublicLearn'));

/**
 * Keeps the paper-trading pages (/portfolio and /history) unreachable for
 * organizations that have opted out. Hiding the sidebar entries is not enough
 * on its own -- a bookmarked URL would still mount the page and fire its
 * portfolio, positions, trades and snapshot reads.
 */
function PaperPortfolioRoute({ children }: { children: React.ReactNode }) {
  const { paperPortfolioEnabled, ready } = usePaperPortfolio();

  if (!ready) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#F1EEE0]">
        <div className="text-[#6F6A60] font-mono">Loading...</div>
      </div>
    );
  }

  if (!paperPortfolioEnabled) {
    return <Navigate to="/recommendations" replace />;
  }

  return <>{children}</>;
}

/**
 * Restricts a route to a set of organization roles.
 *
 * Guarding here rather than inside the page is the point. /organization/admin used
 * to be reachable by anyone signed in -- AdminDashboard mounted, ran its whole fetch
 * chain, then rendered an error string. A bookmarked URL should not get that far.
 *
 * The `ready` check matters as much as the role check: answering "not permitted"
 * while the membership row is still in flight would bounce an admin off their own
 * dashboard on every hard refresh. Same discipline as PaperPortfolioRoute above.
 */
function OrgRoleRoute({ allow, children }: { allow: OrgRole[]; children: React.ReactNode }) {
  const { organization, loading } = useOrganization();

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#F1EEE0]">
        <div className="text-[#6F6A60] font-mono">Loading...</div>
      </div>
    );
  }

  if (!organization || !allow.includes(organization.role)) {
    return <Navigate to="/recommendations" replace />;
  }

  return <>{children}</>;
}

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const { user, isLoaded } = useUser();

  if (!isLoaded) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#F1EEE0]">
        <div className="text-[#6F6A60] font-mono">Loading...</div>
      </div>
    );
  }

  if (!user) {
    return <InlineLogin />;
  }

  return <>{children}</>;
}

function App() {
  // Initialize anonymous session on app load (optional, for better UX)
  // This ensures anonymous users have a session ready before they interact
  useEffect(() => {
    // Silently ensure anonymous session exists for voting
    // This is non-blocking and doesn't show errors to users
    ensureVoterSession().catch((_error) => {
      // Silently handle errors - voting will work when user tries to vote
    });
  }, []);

  return (
    <BrowserRouter>
      <PaperPortfolioProvider>
      {/* Mounted once at the root. Previously the only <Toaster /> lived in
          Dashboard.tsx, so every toast raised from another page -- notably the
          upload errors on /recommendations -- silently went nowhere. */}
      <Toaster
        position="bottom-right"
        toastOptions={{
          className: 'font-mono text-sm',
          style: { background: '#FBF7ED', color: '#1C1B17', border: '1px solid #D7D0C2' },
        }}
      />
      <Routes>
        <Route path="/login/*" element={<Login />} />
        <Route path="/sign-up/*" element={<SignUpPage />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route element={<LayoutV2 />}>
          {/* Community routes - accessible to all */}
          <Route path="/community" element={<Community />} />
          <Route path="/stock/:ticker" element={<StockDetail />} />
          <Route path="/stock/:ticker/community" element={<StockDetail />} />
          <Route path="/stock/:ticker/community/:postId" element={<StockDetail />} />
          <Route path="/stock/:ticker/financials" element={<StockDetail />} />

          {/* User-specific routes */}
          <Route path="/recommendations" element={
            <PrivateRoute>
              <Recommendations />
            </PrivateRoute>
          } />
          <Route path="/watchlist" element={
            <PrivateRoute>
              <Watchlist />
            </PrivateRoute>
          } />
          <Route path="/history" element={
            <PrivateRoute>
              <PaperPortfolioRoute>
                <History />
              </PaperPortfolioRoute>
            </PrivateRoute>
          } />
          <Route path="/performance" element={
            <PrivateRoute>
              <Performance />
            </PrivateRoute>
          } />
          <Route path="/portfolio" element={
            <PrivateRoute>
              <PaperPortfolioRoute>
                <Portfolio />
              </PaperPortfolioRoute>
            </PrivateRoute>
          } />

          {/* Command Center -- the desk's research log. No role guard: analysts are
              the primary users, and everything is org-scoped by RLS. */}
          <Route path="/command-center" element={
            <PrivateRoute>
              <CommandCenter />
            </PrivateRoute>
          } />
          <Route path="/command-center/stock/:ticker" element={
            <PrivateRoute>
              <CommandCenterStock />
            </PrivateRoute>
          } />

          {/* Organization routes */}
          {/* Institutional Memory: library, search and the Brain on one screen */}
          <Route path="/research" element={
            <PrivateRoute>
              <ResearchWorkspace />
            </PrivateRoute>
          } />
          <Route path="/research/chat" element={<LegacyResearchRedirect kind="chat" />} />
          <Route path="/research/chat/:conversationId" element={<LegacyResearchRedirect kind="chat" />} />
          <Route path="/research/:id" element={<LegacyResearchRedirect kind="report" />} />
          <Route path="/leaderboard" element={<Leaderboard />} />
          <Route path="/forecast/:symbol" element={<PublicForecast />} />
          <Route path="/learn/:symbol?" element={<Suspense fallback={null}><PublicLearn /></Suspense>} />
          <Route path="/leaderboard/public" element={<PublicLeaderboard />} />
          <Route path="/analyst/:id/performance" element={
            <PrivateRoute>
              <AnalystPerformance />
            </PrivateRoute>
          } />
          <Route path="/organization/create" element={
            <PrivateRoute>
              <CreateOrganization />
            </PrivateRoute>
          } />
          <Route path="/organization/join" element={
            <PrivateRoute>
              <JoinOrganization />
            </PrivateRoute>
          } />
          <Route path="/organization/admin" element={
            <PrivateRoute>
              <OrgRoleRoute allow={['admin']}>
                <AdminDashboard />
              </OrgRoleRoute>
            </PrivateRoute>
          } />
          <Route path="/organization/team" element={
            <PrivateRoute>
              <OrgRoleRoute allow={['portfolio_manager', 'admin']}>
                <TeamDashboard />
              </OrgRoleRoute>
            </PrivateRoute>
          } />
          <Route path="/organization/settings" element={
            <PrivateRoute>
              <OrganizationSettings />
            </PrivateRoute>
          } />

          {/* Settings */}
          <Route path="/settings/privacy" element={
            <PrivateRoute>
              <PrivacySettings />
            </PrivateRoute>
          } />
          <Route path="/profile" element={
            <PrivateRoute>
              <Profile />
            </PrivateRoute>
          } />

          {/* The Command Center is the home screen */}
          <Route path="/" element={<Navigate to="/command-center" replace />} />
          <Route path="/index.html" element={<Navigate to="/command-center" replace />} />
        </Route>
        {/* Catch-all route for 404 errors */}
        <Route path="*" element={<NotFound />} />
      </Routes>
      </PaperPortfolioProvider>
    </BrowserRouter>
  );
}

export default App;

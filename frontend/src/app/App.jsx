import { Link, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import AccountPage from '../pages/AccountPage.jsx';
import EnglishPage from '../pages/EnglishPage.jsx';
import MeetingPage from '../pages/MeetingPage.jsx';
import SessionReviewPage from '../pages/SessionReviewPage.jsx';

function AppLayout() {
  return <div className="min-h-screen text-slate-800">
    <nav className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <Link className="font-bold text-slate-950" to="/meeting">Meet Notes</Link>
        <div className="flex flex-wrap gap-2 text-sm font-medium">
          <NavLink className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`} to="/meeting">Meeting</NavLink>
          <NavLink className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`} to="/english">English</NavLink>
          <NavLink className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`} to="/account">Account</NavLink>
        </div>
      </div>
    </nav>
    <Routes>
      <Route path="/" element={<Navigate to="/meeting" replace />} />
      <Route path="/meeting" element={<MeetingPage />} />
      <Route path="/meeting/sessions/:id" element={<SessionReviewPage />} />
      <Route path="/english" element={<EnglishPage />} />
      <Route path="/english/sessions/:id" element={<SessionReviewPage />} />
      <Route path="/account" element={<AccountPage />} />
      <Route path="*" element={<Navigate to="/meeting" replace />} />
    </Routes>
  </div>;
}

export default function App() { return <AppLayout />; }

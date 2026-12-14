import Sidebar from './Sidebar';
import React, { useState, useEffect } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import Topbar from './Topbar';
import MotionLayer from './MotionLayer';
import CommandPalette from './CommandPalette';
import UsageTracker from './UsageTracker';
import FeedbackPanel from './FeedbackPanel';
import SmartChat from '../SmartChat';
import GuidedTour from '../GuidedTour';
import GeoPermissionModal from '../GeoPermissionModal';
import PageErrorBoundary from './PageErrorBoundary';
import ConsentGate from '../ConsentGate';
import { Moon, Sun, Volume2, VolumeX, HelpCircle, MapPin, MessageSquare } from 'lucide-react';

export default function Layout() {
  const navigate = useNavigate();
  // Fade the page in when switching modules (keyed on the first path
  // segment, so tab changes inside a module don't remount the page).
  const { pathname } = useLocation();
  const moduleKey = pathname.split('/')[1] || 'home';
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('nxt-dark') === '1');
  const [muted, setMuted] = useState(false);
  const [smartChatOpen, setSmartChatOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);

  /* Apply dark class on mount and whenever darkMode changes */
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('nxt-dark', '1');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('nxt-dark', '0');
    }
  }, [darkMode]);

  /* Global Ctrl+Space (and Cmd+Space on Mac) toggles the Smart Chat palette. */
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.code === 'Space' && (e.ctrlKey || e.metaKey)) {
        // Don't hijack the shortcut while the user is typing in an input/textarea.
        const tag = (e.target?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
        e.preventDefault();
        setSmartChatOpen(o => !o);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="flex min-h-screen bg-[#f7f7f8]">
      <Sidebar />
      {/* min-w-0 is load-bearing: a flex item defaults to min-width:auto, so
          without it this column refuses to shrink below its widest child. A
          wide report grid then stretched the whole page, the document scrolled
          sideways, and the frozen employee column and header scrolled away
          with it — main's overflow-x-hidden couldn't help, because the column
          around it had already been widened. */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Module nav (formerly the left sidebar) + the workspace bar stick
            together at the top as one header. */}
        <div className="sticky top-0 z-40">
          <Topbar />
        </div>
        {/* Bottom padding matches the fixed bar below exactly. It was 40px for
            a 30px bar, and that extra 10 was pure dead space no page could
            reclaim — enough to leave a report's footer scrollable by a sliver. */}
        <main className="flex-1 overflow-x-clip pb-[30px]">
          <MotionLayer />
          <CommandPalette />
          <UsageTracker />
          <FeedbackPanel />
          <ConsentGate />
          <div key={moduleKey} className="nx-page h-full">
            {/* A crash inside one page stays inside that page. Keyed by path so
                navigating away clears it. */}
            <PageErrorBoundary key={pathname}>
              <Outlet />
            </PageErrorBoundary>
          </div>
        </main>

        {/* ── Persistent bottom bar (Zoho-style) ─────────────────── */}
        <div className="h-[30px] bg-white border-t border-slate-200 fixed bottom-0 left-0 lg:left-[96px] right-0 z-40 flex items-center px-4 justify-between text-[13px] text-slate-500 shadow-sm">
          <div className="flex items-center gap-4" data-tour="help-bar">
            <button
              onClick={() => navigate('/help')}
              className="flex items-center gap-1.5 hover:text-slate-800 transition-colors font-medium"
            >
              <HelpCircle size={13} /> Help
            </button>
            <button
              onClick={() => setTourOpen(true)}
              className="flex items-center gap-1.5 hover:text-slate-800 transition-colors font-medium"
            >
              <MapPin size={13} /> Take a Tour
            </button>
            <button
              onClick={() => window.dispatchEvent(new Event('nx-feedback'))}
              className="flex items-center gap-1.5 font-semibold text-[#2a2260] hover:text-[#17113d] transition-colors"
            >
              <MessageSquare size={13} /> Give feedback
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setDarkMode(v => !v)}
              title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="hover:text-slate-800 transition-colors p-1 rounded hover:bg-slate-100"
            >
              {darkMode ? <Sun size={13} /> : <Moon size={13} />}
            </button>
            <button
              onClick={() => setMuted(v => !v)}
              title={muted ? 'Unmute Sounds' : 'Mute Sounds'}
              className="hover:text-slate-800 transition-colors p-1 rounded hover:bg-slate-100"
            >
              {muted ? <VolumeX size={13} className="text-red-400" /> : <Volume2 size={13} />}
            </button>
          </div>
        </div>
      </div>

      <SmartChat open={smartChatOpen} onClose={() => setSmartChatOpen(false)} />
      {tourOpen && <GuidedTour onClose={() => setTourOpen(false)} />}

      {/* App-level location consent prompt (used by the attendance check-in/out flow) */}
      <GeoPermissionModal />
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { useMainNavItems } from './MainNav';
import { useChat } from '../../context/ChatContext';

/* ─────────────────────────────────────────────────────────────────────────
 *  Icon rail — the module menu down the left: an icon with a small label
 *  under it. The page you are on is a tab cut out of the rail that runs
 *  straight into the page, so it reads as "you are here".
 *  Same items and role rules as before (useMainNavItems). A module's own
 *  sub-pages show in the top bar once you are in it.
 *  On small screens the rail hides and slides in from the header's menu
 *  button (the `nx-sidebar` event).
 * ──────────────────────────────────────────────────────────────────────── */
export default function Sidebar() {
  const items = useMainNavItems();
  const { pathname } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { unreadTotal } = useChat();

  useEffect(() => {
    const toggle = () => setMobileOpen(o => !o);
    window.addEventListener('nx-sidebar', toggle);
    return () => window.removeEventListener('nx-sidebar', toggle);
  }, []);
  useEffect(() => { setMobileOpen(false); }, [pathname]);

  const rail = (mobile) => (
    <nav className="nx-rail" aria-label="Main menu">
      <NavLink to="/" className="nx-rail-logo" aria-label="AltiusNxt home">
        <img src="/altius-logo.png" alt="" />
      </NavLink>
      {mobile && (
        <button onClick={() => setMobileOpen(false)} className="nx-rail-close" aria-label="Close menu"><X size={16} /></button>
      )}
      <div className="nx-rail-list scrollbar-none">
        {items.map(item => {
          const on = item.matches(pathname);
          return (
            <NavLink key={item.to} to={item.to} end={item.end} data-tour={item.tour}
              className={`nx-rail-item ${on ? 'nx-rail-on' : ''}`} aria-current={on ? 'page' : undefined}>
              <span className="relative inline-flex">
                <item.icon size={20} strokeWidth={on ? 2.2 : 1.8} />
                {item.badge === 'chat' && unreadTotal > 0 && <i className="nx-rail-badge">{unreadTotal > 9 ? '9+' : unreadTotal}</i>}
              </span>
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </div>
    </nav>
  );

  return (
    <>
      <aside className="hidden lg:block sticky top-0 h-screen w-[96px] flex-shrink-0 z-50">{rail(false)}</aside>
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-[120]">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute left-0 top-0 bottom-0 w-[96px] nx-rail-slide">{rail(true)}</aside>
        </div>
      )}
    </>
  );
}

/* Left of the header: a menu button on small screens and the module you
 * are in, so the page always says where it is. */
export function HeaderModule() {
  const items = useMainNavItems();
  const { pathname } = useLocation();
  const cur = items.find(i => i.matches(pathname));
  return (
    <div className="flex items-center gap-2.5 min-w-0 flex-shrink-0">
      <button onClick={() => window.dispatchEvent(new Event('nx-sidebar'))}
        className="lg:hidden w-8 h-8 rounded-full flex items-center justify-center hover:bg-[#f4f4f8] text-[#4a4a5a]" aria-label="Open menu">
        <Menu size={18} />
      </button>
      {cur && (
        <h1 key={cur.to} className="text-[18px] font-semibold text-[#17113d] tracking-[-0.01em] truncate nx-fade-in">{cur.label}</h1>
      )}
    </div>
  );
}

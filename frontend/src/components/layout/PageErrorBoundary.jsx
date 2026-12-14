import React from 'react';

/* Catches a crash inside one page so it can't blank the whole app.
 *
 * Without this, any render error anywhere unmounted everything — rail, top
 * bar, the lot — and left a white screen. Layout keys it by pathname, so
 * moving to another page clears the error. A failed lazy-chunk load (a tab
 * left open across a redeploy) lands here too; Reload fetches the new build. */
export default class PageErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('[PageErrorBoundary]', error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const stale = /dynamically imported module|Importing a module script failed|ChunkLoadError|Failed to fetch/i.test(String(error?.message || error));
    return (
      <div className="min-h-full bg-[#f6f7fa] px-6 py-16 flex items-start justify-center">
        <div className="w-full max-w-[440px] bg-white rounded-2xl border border-[#ececf2] p-8 text-center shadow-[0_10px_30px_-20px_rgba(23,17,61,.35)]">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#fdf1d8] text-[#a06a0a] flex items-center justify-center text-[26px]">!</div>
          <h2 className="text-[18px] font-semibold text-[#17113d] mt-5">{stale ? 'A new version is available' : 'This page ran into a problem'}</h2>
          <p className="text-[13px] text-[#6b6b7b] mt-1.5">
            {stale ? 'The app was updated while this tab was open. Reload to get the latest version.' : 'The rest of the app still works. Reload to try again, or head back home.'}
          </p>
          <div className="flex justify-center gap-2 mt-6">
            <button onClick={() => { window.location.href = '/'; }} className="h-10 px-4 rounded-xl border border-[#e2e2ea] text-[13px] font-semibold text-[#2a2260] hover:bg-[#f6f6fa]">Go home</button>
            <button onClick={() => window.location.reload()} className="h-10 px-4 rounded-xl bg-[#2a2260] text-white text-[13px] font-semibold hover:bg-[#1f184d]">Reload</button>
          </div>
        </div>
      </div>
    );
  }
}

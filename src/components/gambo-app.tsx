'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { ArrowDown, ArrowRight, ArrowUpRight, Bookmark, Check, CircleHelp, Copy, ExternalLink, Grid2X2, LoaderCircle, MessageCircle, Plus, Radio, RefreshCw, Search, Share2, ShieldCheck, Ticket, Users, X, Zap } from 'lucide-react';
import { encodeTake, formatUsd, parseStake, referenceOf, searchGames, togglePick } from '@/lib/takes';
import { saveTakes, useSavedTakes } from '@/lib/client/saved-takes';
import { LEAGUES, type Estimate, type Game, type LeagueId, type MarketFeed, type Pick, type SharedTake } from '@/lib/types';

const accents = Object.fromEntries(LEAGUES.map((league) => [league.id, league.color]));

function gameTime(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}
function initials(label: string): string {
  const words = label.replace(/\b(FC|AFC|CF)\b/g, '').trim().split(/\s+/);
  return words.length === 1 ? label.slice(0, 3).toUpperCase() : words.map((word) => word[0]).join('').slice(0, 3).toUpperCase();
}
function chance(price: number): string { return `${Number((price * 100).toFixed(1))}%`; }

function Dialog({ title, onClose, children, className = '' }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { dialog?.close(); document.body.style.overflow = before; };
  }, []);
  return <dialog ref={ref} className={`dialog ${className}`} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog-top"><h2 id={id}>{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={20} /></button></div>
    {children}
  </dialog>;
}

function GameCard({ game, selected, onPick, onRules, disabled, index }: { game: Game; selected: Pick[]; onPick: (pick: Pick) => void; onRules: (pick: Pick) => void; disabled: boolean; index: number }) {
  const league = LEAGUES.find((league) => league.id === game.league)!;
  return <motion.article className="game-card" style={{ '--sport-color': league.color } as React.CSSProperties} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: Math.min(index, 6) * 0.035 }}>
    <div className="game-meta"><span className="league-label"><i />{league.label}</span><span>{gameTime(game.startsAt)}</span></div>
    <div className="matchup">
      {game.title.split(/\s+vs\.?\s+/i).map((team, i) => <div className="team" key={`${team}-${i}`}><span className={`team-mark team-mark-${i}`} aria-hidden="true">{initials(team)}</span><h3>{team}</h3></div>)}
      <div className="field-decoration" aria-hidden="true"><span /><span /><span /></div>
    </div>
    <div className="pick-caption"><span>Who takes it?</span><span>Market-implied chance</span></div>
    <div className="pick-options">
      {game.picks.map((pick) => {
        const active = selected.some((item) => item.key === pick.key);
        return <button key={pick.key} className={`pick-option ${active ? 'selected' : ''}`} disabled={disabled} aria-pressed={active} aria-label={`${pick.label}, market-implied chance ${chance(pick.marketPrice)}`} onClick={() => onPick(pick)}>
          <span>{active ? <Check size={13} /> : <Plus size={13} />}{pick.label}</span><strong>{chance(pick.marketPrice)}</strong>
        </button>;
      })}
    </div>
    <div className="game-foot"><span>Match winner</span><button onClick={() => onRules(game.picks[0]!)}>Market rules <ArrowUpRight size={12} /></button></div>
  </motion.article>;
}

function EmptySlipArt() {
  return <svg className="empty-slip-art" viewBox="0 0 180 108" fill="none" aria-hidden="true"><rect x="31" y="18" width="118" height="72" rx="5" stroke="currentColor" /><path d="M90 18v72M31 36h17v36H31m118-36h-17v36h17" stroke="currentColor" /><circle cx="90" cy="54" r="17" stroke="currentColor" /><path d="m70 72 32-31m-13 0h13v13" stroke="var(--lime)" strokeWidth="2" /><circle cx="70" cy="72" r="4" fill="var(--lime)" /></svg>;
}

export function GamboApp({ shared }: { shared?: SharedTake }) {
  const [feed, setFeed] = useState<MarketFeed | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedError, setFeedError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [view, setView] = useState<'board' | 'saved'>('board');
  const [league, setLeague] = useState<LeagueId | 'all'>('all');
  const [text, setText] = useState(shared?.text || '');
  const [query, setQuery] = useState('');
  const [picks, setPicks] = useState<Pick[]>([]);
  const [stake, setStake] = useState(shared ? String(shared.stakeCents / 100) : '25');
  const saved = useSavedTakes();
  const [slipOpen, setSlipOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [rulesPick, setRulesPick] = useState<Pick | null>(null);
  const [sharedState, setSharedState] = useState<'loading' | 'ready' | 'unavailable'>(shared ? 'loading' : 'ready');
  const [remixed, setRemixed] = useState(false);
  const [shareResult, setShareResult] = useState<{ url: string; saved: boolean } | null>(null);
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null);
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  const [quoteState, setQuoteState] = useState<{ key: string; result: Estimate } | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const boardRef = useRef<HTMLElement>(null);
  const stakeCents = parseStake(stake);
  const references = useMemo(() => picks.map(referenceOf), [picks]);
  const quoteKey = JSON.stringify([references, stakeCents, quoteRefresh]);
  const stale = !!feed && now - Date.parse(feed.fetchedAt) > 90_000;
  const received = !!shared && !remixed;
  const notify = useCallback((message: string) => setToast({ text: message, id: Date.now() }), []);

  useEffect(() => {
    let active = true;
    let controller: AbortController | undefined;
    async function load() {
      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetch('/api/markets', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('The live board is taking a breather. Try again in a moment.');
        const data = await response.json() as MarketFeed;
        if (active) { setFeed(data); setFeedError(''); }
      } catch (error) {
        if (active && !(error instanceof Error && error.name === 'AbortError')) setFeedError('The live board is taking a breather. Try again in a moment.');
      } finally { if (active) setLoading(false); }
    }
    void load();
    const timer = window.setInterval(() => void load(), 45_000);
    return () => { active = false; controller?.abort(); window.clearInterval(timer); };
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!shared) return;
    const controller = new AbortController();
    fetch('/api/takes/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picks: shared.picks }), signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not refresh this take');
        return response.json() as Promise<{ picks: Pick[]; unavailable: number }>;
      }).then((result) => {
        // Never silently turn a three-pick take into a different, two-pick take.
        if (result.unavailable) { setSharedState('unavailable'); return; }
        setPicks(result.picks); setSharedState('ready');
      }).catch((error: unknown) => { if (!(error instanceof Error && error.name === 'AbortError')) setSharedState('unavailable'); });
    return () => controller.abort();
  }, [shared]);

  useEffect(() => {
    if (!picks.length || !stakeCents || sharedState !== 'ready') return;
    if (picks.length > 1) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch('/api/estimate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picks: references, stakeCents }), signal: controller.signal })
        .then(async (response) => { if (!response.ok) throw new Error('No price'); return response.json() as Promise<Estimate>; })
        .then((result) => setQuoteState({ key: quoteKey, result }))
        .catch((error: unknown) => {
          if (!(error instanceof Error && error.name === 'AbortError')) setQuoteState({ key: quoteKey, result: { kind: 'unavailable', reason: 'A fresh return estimate is unavailable. You can still share your opinion.' } });
        });
    }, 400);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [picks.length, stakeCents, references, quoteKey, sharedState]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4_000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const estimate = quoteState?.key === quoteKey ? quoteState.result : null;
  const estimateExpired = estimate?.kind === 'estimate' && now - Date.parse(estimate.fetchedAt) > 30_000;
  const visibleGames = useMemo(() => searchGames((feed?.games || []).filter((game) => league === 'all' || game.league === league), query), [feed, league, query]);

  const focusComposer = () => { setView('board'); window.setTimeout(() => { composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); composerRef.current?.focus({ preventScroll: true }); }, 50); };
  const choosePick = (pick: Pick) => {
    if (sharedState !== 'ready') { notify('Start a new take to choose different picks.'); return; }
    if (received) setRemixed(true);
    const next = togglePick(picks, pick);
    if (next === picks) { notify('Keep this take to three picks. Remove one to make room.'); return; }
    setPicks(next);
  };
  const findPicks = () => {
    setQuery(text); setLeague('all');
    boardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const startFresh = () => { setRemixed(true); setSharedState('ready'); setText(''); setPicks([]); setQuery(''); focusComposer(); };

  const shareTake = () => {
    if (!stakeCents || !text.trim() || !picks.length || sharedState !== 'ready') return;
    const take: SharedTake = { v: 1, text: text.trim(), picks: references, stakeCents };
    const code = encodeTake(take);
    const next = [{ ...take, code, savedAt: new Date().toISOString(), labels: picks.map((pick) => pick.label) }, ...saved.filter((take) => take.code !== code)].slice(0, 20);
    const stored = saveTakes(next);
    setSlipOpen(false);
    setShareResult({ url: `${window.location.origin}/take/${code}`, saved: stored });
  };
  const copyLink = async (url: string) => {
    try { await navigator.clipboard.writeText(url); notify('Link copied. The group chat is waiting.'); }
    catch { notify('Automatic copying is unavailable. Select and copy the link.'); }
  };

  const slip = <>
    <div className="slip-heading"><div><span className="eyebrow">THE TAKE</span><h2>Your read. On record.</h2></div><span className="ticket-icon"><Ticket size={21} /></span></div>
    <div className="slip-quote">{text.trim() ? <p>“{text.trim()}”</p> : <p className="muted">Your words go here.<br />Your picks go below.</p>}</div>
    {sharedState === 'loading' && <div className="slip-notice"><LoaderCircle className="spin" size={16} />Refreshing the original picks…</div>}
    {sharedState === 'unavailable' && <div className="slip-notice warning"><p>Some original picks have closed or could not be refreshed. We won’t substitute different ones.</p><button className="text-button" onClick={startFresh}>Start a new take <ArrowRight size={14} /></button></div>}
    {picks.length ? <>
      <ol className="slip-picks"><AnimatePresence initial={false}>{picks.map((pick, index) => <motion.li key={pick.key} layout initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }}>
        <span className="pick-number">0{index + 1}</span><div><strong>{pick.label === 'Draw' ? 'Match to end in a draw' : `${pick.label} to win`}</strong><button className="pick-detail" onClick={() => setRulesPick(pick)}>{pick.eventTitle}<ArrowUpRight size={11} /></button></div><button className="remove-pick" aria-label={`Remove ${pick.label}`} onClick={() => { setRemixed(true); setPicks((current) => current.filter((item) => item.key !== pick.key)); }}><X size={15} /></button>
      </motion.li>)}</AnimatePresence></ol>
      <div className="stake-section"><label>Amount to preview<span>Not a deposit</span><span className="stake-input"><span>$</span><input aria-label="Preview amount in dollars" inputMode="decimal" value={stake} maxLength={6} onChange={(event) => { setStake(event.target.value); setRemixed(true); }} /></span></label><div className="stake-presets">{[10, 25, 50].map((amount) => <button key={amount} className={stakeCents === amount * 100 ? 'active' : ''} onClick={() => { setStake(String(amount)); setRemixed(true); }}>${amount}</button>)}</div>{!stakeCents && <p className="field-error">Choose an amount from $1 to $500, with up to two decimal places.</p>}</div>
      {picks.length > 1 ? <div className="combo-note"><Zap size={17} /><div><strong>All {picks.length} picks must win.</strong><p>That’s a combination bet. It needs its own price—not multiplied individual odds. Combo trading isn’t connected yet.</p></div></div> : <div className="return-preview">
        {estimate?.kind === 'estimate' && !estimateExpired ? <><div><span>Return if your pick wins</span><strong>${estimate.grossReturn}</strong></div><p>Indicative order-book estimate. Includes your stake; excludes all fees. Not an executable quote.</p></> : <><div><span>Return estimate</span><span className="quote-unavailable">{estimateExpired ? 'Snapshot expired' : estimate ? 'Not available' : 'Checking price…'}</span></div><p>{estimateExpired ? 'Refresh for a newer snapshot. A shared take never locks in a price.' : estimate && estimate.kind !== 'estimate' ? estimate.reason : 'We only show a return when a fresh order-book snapshot is available.'}</p></>}
        <button className="text-button subtle" onClick={() => setQuoteRefresh((value) => value + 1)}><RefreshCw size={12} />Refresh estimate</button>
      </div>}
      <div className="not-wagered"><ShieldCheck size={14} />An opinion. Not a placed bet.</div>
    </> : sharedState === 'ready' ? <div className="empty-slip"><EmptySlipArt /><h3>Pick a side.</h3><p>A specific game.<br />A little conviction. Your own words.</p><button className="text-button" onClick={() => { setSlipOpen(false); boardRef.current?.scrollIntoView({ behavior: 'smooth' }); }}>Find your game <ArrowDown size={14} /></button></div> : null}
    <div className="slip-action"><button className="button button-lime" disabled={!picks.length || !text.trim() || !stakeCents || sharedState !== 'ready'} onClick={shareTake}>Share this take <Share2 size={17} /></button><p>{!text.trim() && picks.length ? 'Add your opinion above to make it yours.' : 'Sharing doesn’t move money or place an order.'}</p></div>
    <div className="slip-tear" aria-hidden="true" />
  </>;

  return <MotionConfig reducedMotion="user"><div className="app-shell">
    <a className="skip-link" href="#main-content">Skip to content</a>
    <header className="site-header"><a className="wordmark" href="/" aria-label="Gambo home">gambo<span>✳</span></a><span className="brand-tagline">GOOD TAKES.<br />GREAT COMPANY.</span><div className="header-actions"><span className={`feed-indicator ${!feed || stale || feedError ? 'offline' : ''}`}><Radio size={14} /><span>{feed && !stale && !feedError ? 'Live market data' : 'Market board'}</span></span><span className="preview-badge">BUILD PREVIEW</span><button className="icon-button help-button" aria-label="How Gambo works" onClick={() => setInfoOpen(true)}><CircleHelp size={20} /></button></div></header>
    <nav className="main-nav" aria-label="Main navigation"><button aria-current={view === 'board' ? 'page' : undefined} className={view === 'board' ? 'active' : ''} onClick={() => setView('board')}><Grid2X2 size={16} />The board</button><button aria-current={view === 'saved' ? 'page' : undefined} className={view === 'saved' ? 'active' : ''} onClick={() => setView('saved')}><Bookmark size={16} />Your takes{saved.length > 0 && <span className="count">{saved.length}</span>}</button><span className="nav-note">FOR THE LOVE OF THE GAME.</span></nav>
    <div className="workspace"><main id="main-content" tabIndex={-1}>
      {view === 'board' ? <>
        <section className={`hero ${received ? 'shared-hero' : ''}`}>
          <div className="hero-top"><span className="eyebrow"><span className="live-dot" />{received ? 'STRAIGHT FROM THE GROUP CHAT' : 'THE PREGAME STARTS HERE'}</span><span className="edition">VOL. 001</span></div>
          <div className="hero-headline"><h1>{received ? <>SOMEONE’S<br /><em>GOT A TAKE.</em></> : <>GOT A FEELING?<br /><em>MAKE IT A TAKE.</em></>}</h1><div className="hero-orbit" aria-hidden="true"><span className="orbit-ring" /><ArrowUpRight strokeWidth={1.4} /><span className="orbit-star">✳</span></div></div>
          <p className="hero-description">Pick your side. Say why. Send it to the group chat.</p>
          {received ? <div className="received-take"><MessageCircle size={19} /><p>“{shared?.text}”</p><button className="button button-ink" disabled={sharedState !== 'ready'} onClick={() => { setRemixed(true); setSlipOpen(true); }}>Make it my take <ArrowUpRight size={17} /></button><small>Shared opinion · No bet has been placed</small></div> : <div className="composer"><div className="composer-label"><span><MessageCircle size={15} />YOUR TAKE</span><span>YOUR WORDS. YOUR CALL.</span></div><label className="sr-only" htmlFor="take-composer">What’s your take?</label><textarea id="take-composer" ref={composerRef} value={text} maxLength={240} rows={2} placeholder={feed?.games[0] ? `${feed.games[0].picks[0]?.label} are taking this one. Here’s why…` : 'The underdogs have this one. Hear me out…'} onChange={(event) => setText(event.target.value)} /><div className="composer-bottom"><span>{text.length}/240 <i>·</i> Start with a team. Choose the exact pick below.</span><button onClick={findPicks} disabled={!text.trim() || !feed?.games.length}>Find my pick <ArrowUpRight size={16} /></button></div></div>}
          <div className="hero-steps"><span><b>01</b> SAY IT</span><span><b>02</b> PICK IT</span><span><b>03</b> SHARE IT</span><span className="steps-end">BETTER WITH YOUR PEOPLE <Users size={13} /></span></div>
        </section>
        <section className="board" ref={boardRef} aria-labelledby="board-title">
          <div className="section-title"><div><span className="eyebrow">SOMETHING TO HAVE AN OPINION ON</span><h2 id="board-title">The game plan.</h2></div><span className="board-data-label"><span className="live-dot" />Pregame only</span></div>
          <div className="board-toolbar"><div className="league-filters" role="group" aria-label="Filter by league"><button className={league === 'all' ? 'active' : ''} aria-pressed={league === 'all'} onClick={() => setLeague('all')}>All games</button>{LEAGUES.map((item) => <button key={item.id} aria-pressed={league === item.id} className={league === item.id ? 'active' : ''} onClick={() => setLeague(item.id)}><i style={{ backgroundColor: item.color }} />{item.label}</button>)}</div><div className="board-search"><Search size={15} /><input aria-label="Search teams or games" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find your team" />{query && <button aria-label="Clear search" onClick={() => setQuery('')}><X size={13} /></button>}</div></div>
          {feedError && <div className="feed-error" role="alert"><p>{feedError}{feed && ' Previously fetched data is shown below.'}</p><button className="text-button" onClick={() => setRefresh((value) => value + 1)}>Try again <RefreshCw size={13} /></button></div>}
          {stale && <p className="data-warning" role="status">This board is out of date. New selections are paused until it refreshes.</p>}
          {!!feed?.unavailableLeagues.length && <p className="data-warning">Some leagues couldn’t refresh: {feed.unavailableLeagues.map((id) => LEAGUES.find((league) => league.id === id)?.label).join(', ')}.</p>}
          {loading ? <div className="game-grid" aria-label="Loading live games" aria-busy="true">{Array.from({ length: 4 }, (_, i) => <div className="game-skeleton" key={i}><span /><span /><span /></div>)}</div> : visibleGames.length ? <div className="game-grid">{visibleGames.map((game, index) => <GameCard key={game.id} game={game} index={index} selected={picks} onPick={choosePick} onRules={setRulesPick} disabled={stale || sharedState !== 'ready'} />)}</div> : !feedError ? <div className="empty-board"><Search size={24} /><h3>{query ? 'That take needs a different match.' : 'A quiet moment on the board.'}</h3><p>{query ? 'No exact game here yet. Try a team name or clear your search. We won’t invent a market.' : 'No supported pregame markets are available for this league right now.'}</p>{query && <button className="text-button" onClick={() => setQuery('')}>Show all games <ArrowRight size={14} /></button>}</div> : null}
          {feed && <p className="data-footnote">Public Polymarket data · Updated {new Date(feed.fetchedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} · Percentages are market-implied chances, not guarantees or executable quotes.</p>}
        </section>
      </> : <section className="saved-view"><span className="eyebrow">YOUR CORNER OF THE GROUP CHAT</span><h1>Takes you’ve made.</h1><p>Saved on this device. These are opinions, not bet receipts.</p>{saved.length ? <div className="saved-takes">{saved.map((take) => <article key={take.code} className="saved-card"><span className="eyebrow"><Bookmark size={13} />UNBACKED TAKE</span><h2>“{take.text}”</h2><div className="saved-labels">{take.labels.map((label, i) => <span key={`${label}-${i}`}>{label}</span>)}</div><div className="saved-card-foot"><a href={`/take/${take.code}`}>Open take <ArrowUpRight size={14} /></a><button onClick={() => void copyLink(`${window.location.origin}/take/${take.code}`)} aria-label={`Copy link to ${take.text}`}><Copy size={15} />Copy link</button></div></article>)}</div> : <div className="empty-saved"><Bookmark size={32} /><h2>Nothing on the record. Yet.</h2><p>The next group-chat debate starts with you.</p><button className="button button-lime" onClick={focusComposer}>Make your first take <ArrowUpRight size={17} /></button></div>}</section>}
      <section className="club-note"><span className="club-asterisk">✳</span><div><h3>The take is yours. The company makes it.</h3><p>No AI tipster. No made-up picks. Just your read and your people.</p></div><ArrowUpRight size={24} /></section>
    </main><aside className="desktop-slip" aria-label="Your take slip">{slip}</aside></div>
    <footer className="site-footer"><a className="wordmark small" href="/">gambo<span>✳</span></a><p>Live market data. Opinion sharing. Real-money trading is not connected.<br />Future trading will be limited to eligible adults in supported jurisdictions.</p><button onClick={() => setInfoOpen(true)}>The ground rules <ArrowUpRight size={13} /></button></footer>
    <div className="mobile-slip-dock"><button onClick={() => setSlipOpen(true)}><span className="dock-icon"><Ticket size={21} />{picks.length > 0 && <i>{picks.length}</i>}</span><span><small>YOUR TAKE</small><strong>{picks.length ? `${picks.length} ${picks.length === 1 ? 'pick' : 'picks'} · ${stakeCents ? formatUsd(stakeCents) : 'Set amount'} preview` : 'Pick your side'}</strong></span><span className="dock-cta">Review <ArrowUpRight size={17} /></span></button></div>
    {slipOpen && <Dialog title="Your take" className="slip-dialog" onClose={() => setSlipOpen(false)}>{slip}</Dialog>}
    {infoOpen && <Dialog title="The ground rules." onClose={() => setInfoOpen(false)}><div className="how-it-works"><span className="dialog-eyebrow">SAY SOMETHING. MAKE IT YOURS.</span><p className="dialog-intro">Gambo starts with your opinion—not an odds spreadsheet.</p><ol><li><MessageCircle size={21} /><div><h3>Say what you think.</h3><p>Your own words. Our search finds related games; you choose the exact outcome.</p></div></li><li><Ticket size={21} /><div><h3>Know what you’re picking.</h3><p>One pick: that outcome must win. Multiple picks: all must win together. We never disguise separate bets as a parlay.</p></div></li><li><Users size={21} /><div><h3>Bring the group chat.</h3><p>Share a public link. Your friends can open and remix it. Prices are refreshed, not copied from someone else’s slip.</p></div></li></ol><div className="honesty-note"><ShieldCheck size={20} /><p><strong>This is an opinion-sharing build.</strong> No wallet, Apple Pay deposit, or real-money order is connected. Combination prices require a separate approved integration. Future trading requires age, jurisdiction, and provider eligibility checks—no geoblock workarounds.</p></div><p className="small-print">Shared links are public and editable by anyone who creates a different link; they are not verified trade receipts. Don’t put private information in a take. Your saved takes stay in this browser.</p></div></Dialog>}
    {rulesPick && <Dialog title="Know the pick." onClose={() => setRulesPick(null)}><div className="rules-content"><span className="league-label" style={{ '--sport-color': accents[rulesPick.league] } as React.CSSProperties}><i />{LEAGUES.find((league) => league.id === rulesPick.league)?.label}</span><h3>{rulesPick.question}</h3><p className="rules-selection">Selected outcome: <strong>{rulesPick.label}</strong></p><div className="market-rules">{rulesPick.rules}</div><a className="button button-lime" href={`https://polymarket.com/event/${encodeURIComponent(rulesPick.eventSlug)}`} target="_blank" rel="noopener noreferrer">Read the original market <ExternalLink size={15} /></a><small>Always check settlement rules. This build cannot place an order.</small></div></Dialog>}
    {shareResult && <Dialog title="Good take. Pass it on." onClose={() => setShareResult(null)}><div className="share-content"><div className="share-card"><span className="wordmark small">gambo<span>✳</span></span><span className="unbacked-badge">UNBACKED TAKE</span><p>“{text.trim()}”</p><div>{picks.map((pick) => <span key={pick.key}><Check size={13} />{pick.label}</span>)}</div><small>{picks.length > 1 ? 'All picks would need to win. Combo price not connected.' : 'Your opinion, attached to an exact market.'}</small></div><p className="share-caption">{shareResult.saved ? 'Saved in Your takes on this device.' : 'Browser storage is unavailable. Keep this link.'} Sharing places no bet.</p><label className="share-link-label">YOUR PUBLIC LINK<input readOnly aria-label="Public take link" value={shareResult.url} onFocus={(event) => event.target.select()} /></label><button className="button button-lime" onClick={() => void copyLink(shareResult.url)}><Copy size={16} />Copy link for the group chat</button>{typeof navigator !== 'undefined' && typeof navigator.share === 'function' && <button className="button button-ghost" onClick={async () => { try { await navigator.share({ title: 'I’ve got a take. — Gambo', text: text.trim(), url: shareResult.url }); } catch { /* Canceling the native sheet is not a failed share. */ } }}><Share2 size={16} />Send to a friend</button>}{toast && <p className="copy-feedback" role="status">{toast.text}</p>}<small className="public-link-note">Anyone with the link can read it. It’s an opinion, not a placed bet.</small></div></Dialog>}
    <AnimatePresence>{toast && !shareResult && <motion.div key={toast.id} className="toast" role="status" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}><Check size={16} />{toast.text}</motion.div>}</AnimatePresence>
    {received && sharedState === 'unavailable' && <div className="shared-unavailable-banner"><span>This take can’t be fully refreshed.</span><button onClick={startFresh}>Make a new one <ArrowRight size={14} /></button></div>}
  </div></MotionConfig>;
}

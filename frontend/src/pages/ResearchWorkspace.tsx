import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, FolderTree } from 'lucide-react';
import LibraryPanel from '../components/research/workspace/LibraryPanel';
import DocumentView from '../components/research/workspace/DocumentView';
import SearchResults from '../components/research/workspace/SearchResults';
import LibraryOverview from '../components/research/workspace/LibraryOverview';
import BrainComposer, { type ComposerMode } from '../components/research/workspace/BrainComposer';
import ChatView from '../components/research/workspace/ChatView';
import RecentChats from '../components/research/workspace/RecentChats';
import ChatHistoryList from '../components/research/workspace/ChatHistoryList';
import UploadReportModal from '../components/research/UploadReportModal';
import { Sheet, SheetContent, SheetTitle } from '../components/ui/sheet';
import { useResearchReports, useInvalidateReports } from '../hooks/useResearchReports';
import { useReportSearch } from '../hooks/useReportSearch';
import { useBrainChat } from '../hooks/useBrainChat';
import { useOrganization } from '../hooks/useOrganization';
import { brokerOf, fuzzyMatchReport, suggestQuestions } from '../lib/researchFolders';
import type { FolderMode } from '../types/researchLibrary';
import type { ChatReport } from '../types/researchChat';

const FOLDER_MODE_KEY = 'research.folderMode';
const readFolderMode = (): FolderMode => {
  try {
    const v = localStorage.getItem(FOLDER_MODE_KEY);
    return v === 'broker' || v === 'month' ? v : 'sector';
  } catch { return 'sector'; }
};

/**
 * Institutional Memory: the library, keyword search and the Brain (RAG chat) on one screen.
 * What is open lives in the URL — `?doc=<id>&page=<n>&find=<words>` for the report and
 * `?chat=<id>` for the conversation — so links, Back and refresh all land in the same place.
 */
export default function ResearchWorkspace() {
  const [params, setParams] = useSearchParams();
  const docId = params.get('doc');
  const page = Number(params.get('page')) || null;
  const findText = params.get('find') ?? '';
  const chatId = params.get('chat') ?? undefined;

  const patch = (next: Record<string, string | null>) =>
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(next)) if (v === null) p.delete(k); else p.set(k, v);
      return p;
    }, { replace: true });

  const { organization } = useOrganization();
  const orgName = organization?.name ?? 'Team';
  const reportsQuery = useResearchReports();
  const reports = useMemo(() => reportsQuery.data ?? [], [reportsQuery.data]);
  const invalidateReports = useInvalidateReports();

  const [query, setQuery] = useState('');
  const [folderMode, setFolderMode] = useState<FolderMode>(readFolderMode);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [uploadOpen, setUploadOpen] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false); // the phone's folder sheet
  const [showResults, setShowResults] = useState(false);
  const [mode, setMode] = useState<ComposerMode>('ask');
  const [focusSignal, setFocusSignal] = useState(0);
  const reduce = useReducedMotion();

  useEffect(() => { try { localStorage.setItem(FOLDER_MODE_KEY, folderMode); } catch { /* private mode */ } }, [folderMode]);

  // "/" jumps to search from anywhere on the screen, as in most document tools.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== '/' || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable) return;
      e.preventDefault();
      setMode('search');
      setFocusSignal((n) => n + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const textSearch = useReportSearch(query);
  const trimmed = query.trim();
  const titleMatches = useMemo(() => (trimmed ? reports.filter((r) => fuzzyMatchReport(r, trimmed)) : reports), [reports, trimmed]);

  const scope: ChatReport[] = useMemo(
    () => reports.filter((r) => selected.has(r.id)).map((r) => ({ id: r.id, title: r.title, sector: r.sector ?? undefined })),
    [reports, selected],
  );
  const brokers = useMemo(() => [...new Set(reports.map(brokerOf))].filter((b) => b !== 'Unfiled').sort(), [reports]);
  const sectors = useMemo(() => [...new Set(reports.map((r) => r.sector).filter((s): s is string => !!s))].sort(), [reports]);
  const openTitle = reports.find((r) => r.id === docId)?.title;
  const suggestions = useMemo(
    () => suggestQuestions(reports, { openTitle: scope.length === 0 ? openTitle : undefined, scopeCount: scope.length }),
    [reports, openTitle, scope.length],
  );

  const chat = useBrainChat(chatId, (id) => patch({ chat: id ?? null }));

  const onQuery = (q: string) => { setQuery(q); setShowResults(q.trim().length > 0); };
  const select = (ids: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });
  const openReport = (id: string, p?: number) => {
    // Opening from a search hit carries the words, so a PDF viewer that can find text highlights them.
    patch({ doc: id, page: p ? String(p) : null, find: p && trimmed ? trimmed : null });
    setShowResults(false);
    setTreeOpen(false);
  };
  // Asking always brings the conversation to the main board, in place of a report or results.
  const ask = (q: string) => {
    if (mode === 'search') { setMode('ask'); setQuery(''); setShowResults(false); }
    if (docId) patch({ doc: null, page: null, find: null });
    chat.ask(q, scope);
  };
  // A voice command arrives as ?ask=<question> or ?search=<words> (lib/voice): run it once,
  // then drop it from the URL so a reload doesn't ask again.
  const voiceAsk = params.get('ask');
  const voiceSearch = params.get('search');
  const handledVoice = useRef<string | null>(null);
  useEffect(() => {
    const key = voiceAsk ? `ask:${voiceAsk}` : voiceSearch ? `search:${voiceSearch}` : null;
    if (!key || handledVoice.current === key) return;
    handledVoice.current = key;
    if (voiceAsk) ask(voiceAsk);
    else if (voiceSearch) { setMode('search'); onQuery(voiceSearch); }
    patch({ ask: null, search: null });
    // ask/onQuery/patch are recreated each render; the URL value is what matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceAsk, voiceSearch]);
  const askAbout = (r: ChatReport) => { select([r.id], true); setFocusSignal((n) => n + 1); };
  const goHome = () => { chat.reset(); patch({ chat: null, doc: null, page: null, find: null }); setShowResults(false); };
  const openChat = (id: string) => { chat.reset(); patch({ chat: id, doc: null, page: null, find: null }); setShowResults(false); setTreeOpen(false); };
  const chatInView = !docId && (!!chatId || chat.pending !== null);

  const composer = (
    <BrainComposer
      orgName={orgName}
      totalReports={reports.length}
      scope={scope}
      onRemoveScope={(id) => select([id], false)}
      onClearScope={() => setSelected(new Set())}
      onSend={ask}
      busy={chat.busy}
      suggestions={suggestions}
      mode={mode}
      onMode={(m) => { setMode(m); setShowResults(m === 'search' && trimmed.length > 0); }}
      query={query}
      onQuery={onQuery}
      searching={textSearch.pending || textSearch.isFetching}
      focusSignal={focusSignal}
    />
  );

  const library = (
    <LibraryPanel
      orgName={orgName}
      reports={reports}
      loading={reportsQuery.isLoading}
      folderMode={folderMode}
      onFolderMode={setFolderMode}
      activeId={docId}
      onOpen={(id) => openReport(id)}
      selected={selected}
      onSelect={select}
      onUpload={() => setUploadOpen(true)}
      chats={
        <ChatHistoryList
          conversations={chat.conversations.data ?? []}
          loading={chat.conversations.isLoading}
          activeId={chatId}
          onOpen={openChat}
          onNew={() => { goHome(); setTreeOpen(false); setFocusSignal((n) => n + 1); }}
          onDelete={chat.remove}
        />
      }
    />
  );

  let center: React.ReactNode;
  if (mode === 'search' && showResults && trimmed) {
    center = (
      <SearchResults
        query={trimmed}
        titleMatches={titleMatches}
        hits={textSearch.enabled ? textSearch.data : undefined}
        loading={textSearch.pending || textSearch.isFetching}
        error={textSearch.error}
        onOpen={openReport}
        onAsk={ask}
      />
    );
  } else if (chatInView) {
    center = (
      <ChatView
        orgName={orgName}
        chat={chat}
        conversationId={chatId}
        totalReports={reports.length}
        examples={suggestions}
        onAsk={ask}
        onAskAboutReport={askAbout}
        onOpenReport={openReport}
        onHome={goHome}
      />
    );
  } else if (docId) {
    center = (
      <DocumentView
        reportId={docId}
        page={page}
        findText={findText}
        onPage={(p) => patch({ page: String(p) })}
        onClose={() => patch({ doc: null, page: null, find: null })}
        inScope={selected.has(docId)}
        onToggleScope={() => select([docId], !selected.has(docId))}
        brokers={brokers}
        sectors={sectors}
      />
    );
  } else {
    center = (
      <LibraryOverview
        orgName={orgName}
        reports={reports}
        loading={reportsQuery.isLoading}
        onOpen={openReport}
        onUpload={() => setUploadOpen(true)}
        onAsk={ask}
        suggestions={suggestions}
        footer={
          <RecentChats
            conversations={chat.conversations.data ?? []}
            loading={chat.conversations.isLoading}
            onOpen={openChat}
            onDelete={chat.remove}
          />
        }
      />
    );
  }

  return (
    <div className="flex h-[calc(100dvh-4rem)] min-h-[480px] overflow-hidden bg-[#F1EEE0] md:h-[calc(100dvh-5rem)]">
      <aside className="hidden w-[288px] shrink-0 md:block">{library}</aside>

      <Sheet open={treeOpen} onOpenChange={setTreeOpen}>
        <SheetContent side="left" className="w-[88vw] max-w-[340px] p-0">
          <SheetTitle className="sr-only">Reports</SheetTitle>
          {library}
        </SheetContent>
      </Sheet>

      <main className="relative flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-[#E4DDCC] px-3 py-2 md:hidden">
          <button onClick={() => setTreeOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-[#1C1B17] hover:bg-[#1C1B17]/[0.05]">
            <FolderTree className="h-4 w-4" /> Reports
            <span className="text-xs text-[#6F6A60]">{reports.length}</span>
          </button>
        </div>

        <div className="min-h-0 flex-1">{center}</div>

        <motion.div
          initial={reduce ? false : { opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 32 }}
          className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-3 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-6"
        >
          <div className="pointer-events-auto w-full max-w-3xl">
            {/* A report opened from the conversation leaves the conversation one click away. */}
            {docId && chatId && (
              <button onClick={() => patch({ doc: null, page: null, find: null })} className="mb-2 ml-3 inline-flex items-center gap-1 rounded-full bg-[#FBF7ED] px-2.5 py-1 text-xs text-[#1C1B17] shadow-[0_2px_8px_-2px_rgba(28,27,23,0.2)] hover:text-[#1D4ED8]">
                <ArrowLeft className="h-3 w-3" /> Back to “{chat.title}”
              </button>
            )}
            {composer}
          </div>
        </motion.div>
      </main>

      <UploadReportModal isOpen={uploadOpen} onClose={() => setUploadOpen(false)} onSuccess={invalidateReports} />
    </div>
  );
}

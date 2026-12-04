import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
} from 'react-native';
import { getApiBaseUrl } from '@/config/appConfig';
import type { Article, PipelineRunLog } from '@/types/article';
import {
  V3Badge,
  V3Button,
  V3Card,
  V3Input,
  V3Rule,
  V3Tabs,
  V3Text,
} from './primitives';
import { V3_COLORS, V3_RADII, V3_SPACE } from './tokens';

interface NewsCollectorDrawerV3Props {
  visible: boolean;
  getIdToken: () => Promise<string>;
  initialArticles?: Article[];
  latestRunLog?: PipelineRunLog | null;
  onClose: () => void;
  onOpenArticle: (id: string) => void;
}

type CollectorMode = 'single-url' | 'edition';

type StoryStatus =
  | 'queued'
  | 'writing'
  | 'verifying'
  | 'retrying'
  | 'done'
  | 'error';

interface ClaimEvent {
  claim: string;
  evidence: string;
  supported: boolean;
  isRetry?: boolean;
}

interface StoryScores {
  pass: boolean;
  accuracy: number;
  neutrality: number;
  safety: number;
  readability: number;
}

interface DroppedCandidate {
  title: string;
  source: string;
  source_count: number;
  drop_reason: string;
}

interface FunnelStats {
  rawHeadlinesCount: number;
  mergedEventsCount: number;
  newCandidatesCount: number;
  alreadySeenCount: number;
}

interface SelectionMeta {
  pickRank: number;
  llmRank: number;
  totalCandidates: number;
  topicSlot: number;
  maxPerTopic: number;
  regionSlot: number;
  maxPerRegion: number;
  isMarket: boolean;
  marketSlot?: number;
  maxMarketStories?: number;
}

interface CollectedStoryItem {
  index: number;
  title: string;
  source: string;
  sourceCount: number;
  sourceNames: string[];
  topic: string;
  region: string;
  sensitive: boolean;
  reason: string;
  usedFallbackSnippet: boolean;
  extractedChars: number;
  url: string;
  selectionMeta?: SelectionMeta;
  status: StoryStatus;
  statusNote: string;
  headline?: string;
  summary?: string;
  explanation?: string;
  retryInfo?: {
    reason: string;
    flags: string[];
  };
  claims: ClaimEvent[];
  scores?: StoryScores;
  flags: string[];
  reasoning?: string;
  savedId?: string;
  errorMsg?: string;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

function ReasoningBulletList({
  text,
  tone = 'ink',
}: {
  text: string;
  tone?: 'ink' | 'muted';
}) {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 1) {
    return (
      <V3Text role="body" tone={tone}>
        {text}
      </V3Text>
    );
  }

  return (
    <View style={{ gap: 4 }}>
      {sentences.map((sentence, idx) => (
        <View
          key={idx}
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: V3_SPACE.xs,
          }}
        >
          <V3Text role="body" tone={tone}>
            •
          </V3Text>
          <V3Text role="body" tone={tone} style={{ flex: 1 }}>
            {sentence}
          </V3Text>
        </View>
      ))}
    </View>
  );
}

function ScoreTile({ label, value }: { label: string; value: number }) {
  const rounded = Math.round(value);
  const color =
    rounded >= 85
      ? V3_COLORS.accent
      : rounded >= 70
        ? V3_COLORS.warningInk
        : V3_COLORS.danger;

  return (
    <View
      style={{
        flex: 1,
        minWidth: 72,
        backgroundColor: V3_COLORS.surfaceWell,
        borderWidth: 1,
        borderColor: V3_COLORS.border,
        paddingVertical: V3_SPACE.sm,
        paddingHorizontal: V3_SPACE.sm,
        gap: 2,
      }}
    >
      <V3Text role="kicker" tone="muted">
        {label}
      </V3Text>
      <V3Text role="section" style={{ color }}>
        {rounded}
      </V3Text>
    </View>
  );
}

export function NewsCollectorDrawerV3({
  visible,
  getIdToken,
  initialArticles,
  latestRunLog,
  onClose,
  onOpenArticle,
}: NewsCollectorDrawerV3Props) {
  const { width } = useWindowDimensions();
  const isWide = width >= 980;

  const [mode, setMode] = useState<CollectorMode>('edition');
  const [urlInput, setUrlInput] = useState('');
  const [activeInstruction, setActiveInstruction] = useState<string | null>(
    null
  );
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scanStatus, setScanStatus] = useState<string>(
    'Ready to scan RSS feeds or collect a single URL.'
  );
  const [funnel, setFunnel] = useState<FunnelStats | null>(null);
  const [droppedCandidates, setDroppedCandidates] = useState<
    DroppedCandidate[]
  >([]);
  const [showDropped, setShowDropped] = useState(false);

  const [stories, setStories] = useState<CollectedStoryItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const pinnedSelectionRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  // Collector Assistant Chat state
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      text: 'Ask me why any story was picked or filtered out, what happened during verification, or tell me to re-collect (e.g. "Re-collect focusing on science and climate").',
    },
  ]);

  useEffect(() => {
    if (!visible) {
      abortRef.current?.abort();
      abortRef.current = null;
      return;
    }

    if (!running && stories.length === 0 && initialArticles && initialArticles.length > 0) {
      const hydrated: CollectedStoryItem[] = initialArticles.map((a, idx) => ({
        index: idx,
        title: a.ai_headline || 'Untitled story',
        source: a.source_names?.[0] || a.topic || 'News',
        sourceCount: a.source_count ?? a.source_names?.length ?? 1,
        sourceNames: a.source_names ?? [a.topic || 'News'],
        topic: a.topic || 'World',
        region: a.region || 'Global',
        sensitive: Boolean(a.sensitive),
        reason: a.selection_reason || 'Selected for global impact.',
        usedFallbackSnippet: Boolean(a.used_fallback_snippet),
        extractedChars: a.source_text?.length ?? 0,
        url: a.original_url || '',
        status: 'done',
        statusNote: a.auto_retried_complexity
          ? 'Writer drafted Grade-6 summary, then auto-retried once.'
          : 'Writer completed Grade-6 draft.',
        headline: a.ai_headline,
        summary: a.ai_summary,
        explanation: a.ai_explanation,
        retryInfo: a.retry_history?.[0]
          ? {
              reason:
                a.retry_history[0].before.confidence_reasoning ||
                a.retry_history[0].trigger,
              flags: (a.retry_history[0].before.flags ?? []).map(String),
            }
          : undefined,
        claims: (a.claims ?? []).map((c) => ({
          claim: c.claim,
          evidence: c.evidence,
          supported: c.evidence.trim().toLowerCase() !== 'unsupported',
        })),
        scores: a.scores
          ? {
              pass: Boolean(a.judge_pass),
              accuracy: a.scores.accuracy,
              neutrality: a.scores.neutrality,
              safety: a.scores.safety,
              readability: a.scores.readability,
            }
          : undefined,
        flags: (a.flags ?? []).map(String),
        reasoning: a.confidence_reasoning,
        savedId: a.id,
      }));
      setStories(hydrated);
      setSelectedIndex(0);
      setScanStatus(
        `Showing ${hydrated.length} saved ${hydrated.length === 1 ? 'story' : 'stories'} from ${initialArticles[0]?.date || 'latest edition'}.`
      );
      if (latestRunLog) {
        setFunnel({
          rawHeadlinesCount: latestRunLog.raw_headlines_count,
          mergedEventsCount: latestRunLog.merged_events_count,
          newCandidatesCount: latestRunLog.new_candidates_count ?? latestRunLog.picked_count,
          alreadySeenCount: latestRunLog.already_seen_count ?? 0,
        });
        setDroppedCandidates(latestRunLog.dropped_candidates ?? []);
      }
    }
  }, [visible, running, stories.length, initialArticles, latestRunLog]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const selectedStory = useMemo(
    () => stories.find((s) => s.index === selectedIndex) ?? stories[0] ?? null,
    [stories, selectedIndex]
  );

  if (!visible) return null;

  const handleClose = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    onClose();
  };

  const resetState = () => {
    setErrorMsg(null);
    setScanStatus('Scanning enabled RSS feeds & clustering duplicate coverage...');
    setFunnel(null);
    setDroppedCandidates([]);
    setShowDropped(false);
    setStories([]);
    setSelectedIndex(0);
    pinnedSelectionRef.current = false;
  };

  const updateStory = (
    idx: number,
    updater: (prev: CollectedStoryItem) => CollectedStoryItem
  ) => {
    setStories((prev) =>
      prev.map((item) => (item.index === idx ? updater(item) : item))
    );
  };

  const handleRun = async (override?: {
    mode?: CollectorMode;
    url?: string;
    customInstruction?: string;
  }) => {
    const runMode = override?.mode ?? mode;
    const runUrl = (override?.url ?? urlInput).trim();
    const runInstruction = override?.customInstruction?.trim() || undefined;

    if (override?.mode) setMode(override.mode);
    if (override?.url !== undefined) setUrlInput(override.url);
    setActiveInstruction(runInstruction ?? null);

    if (runMode === 'single-url' && !runUrl) {
      setErrorMsg('Please enter an article URL to collect.');
      return;
    }

    abortRef.current?.abort();
    resetState();
    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const token = await getIdToken();
      const response = await fetch(`${getApiBaseUrl()}/api/pipeline-stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          mode: runMode,
          url: runMode === 'single-url' ? runUrl : undefined,
          customInstruction: runInstruction,
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const text = await response.text();
        throw new Error(text || `Collection failed (${response.status})`);
      }

      if (typeof response.body.getReader !== 'function') {
        throw new Error('Streaming is not supported in this runtime.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n\n');
        buffer = lines.pop() ?? '';

        for (const chunk of lines) {
          const dataLine = chunk
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (!dataLine) continue;
          let evt: Record<string, unknown>;
          try {
            evt = JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (evt.type === 'agent1_start' || evt.type === 'agent1_progress') {
            setScanStatus(String(evt.message || 'Scanning...'));
            if (typeof evt.rawHeadlinesCount === 'number') {
              setFunnel({
                rawHeadlinesCount: evt.rawHeadlinesCount,
                mergedEventsCount: Number(evt.mergedEventsCount ?? 0),
                newCandidatesCount: Number(evt.newCandidatesCount ?? 0),
                alreadySeenCount: Number(evt.alreadySeenCount ?? 0),
              });
            }
          } else if (evt.type === 'agent1_done') {
            if (typeof evt.rawHeadlinesCount === 'number') {
              setFunnel({
                rawHeadlinesCount: evt.rawHeadlinesCount,
                mergedEventsCount: Number(evt.mergedEventsCount ?? 0),
                newCandidatesCount: Number(evt.newCandidatesCount ?? 0),
                alreadySeenCount: Number(evt.alreadySeenCount ?? 0),
              });
            }
            if (Array.isArray(evt.droppedCandidates)) {
              setDroppedCandidates(
                evt.droppedCandidates as DroppedCandidate[]
              );
            }
            const rawStories = Array.isArray(evt.stories)
              ? (evt.stories as Record<string, unknown>[])
              : [];
            const initialized: CollectedStoryItem[] = rawStories.map(
              (s, fallbackIdx) => ({
                index:
                  typeof s.index === 'number' ? s.index : fallbackIdx,
                title: String(s.title || 'Untitled story'),
                source: String(s.source || 'News'),
                sourceCount: Number(s.sourceCount ?? 1),
                sourceNames: Array.isArray(s.sourceNames)
                  ? s.sourceNames.map((n) => String(n))
                  : [String(s.source || 'News')],
                topic: String(s.topic || 'World'),
                region: String(s.region || 'Global'),
                sensitive: Boolean(s.sensitive),
                reason: String(s.reason || 'Selected for global impact.'),
                usedFallbackSnippet: Boolean(s.usedFallbackSnippet),
                extractedChars: Number(s.extractedChars ?? 0),
                url: String(s.url || ''),
                selectionMeta: s.selectionMeta as SelectionMeta | undefined,
                status: 'queued',
                statusNote: 'Waiting in Writer queue...',
                claims: [],
                flags: [],
              })
            );
            setStories(initialized);
            if (initialized.length > 0) {
              setSelectedIndex(initialized[0].index);
              setScanStatus(
                `Picked ${initialized.length} ${initialized.length === 1 ? 'story' : 'stories'} for writing & verification.`
              );
            } else {
              setScanStatus('No new stories remained after deduplication.');
            }
          } else if (evt.type === 'agent2_start') {
            const idx = Number(evt.index ?? 0);
            if (!pinnedSelectionRef.current) {
              setSelectedIndex(idx);
            }
            updateStory(idx, (prev) => ({
              ...prev,
              status: 'writing',
              statusNote: String(evt.message || 'Drafting summary...'),
            }));
          } else if (evt.type === 'agent2_done') {
            const idx = Number(evt.index ?? 0);
            updateStory(idx, (prev) => ({
              ...prev,
              status: 'writing',
              statusNote: evt.isRetry
                ? 'Writer self-corrected draft from Verifier critique.'
                : 'Writer completed initial Grade-6 draft.',
              headline: String(evt.headline || prev.headline || prev.title),
              summary: String(evt.summary || ''),
              explanation: evt.explanation
                ? String(evt.explanation)
                : prev.explanation,
            }));
          } else if (evt.type === 'agent3_start') {
            const idx = Number(evt.index ?? 0);
            updateStory(idx, (prev) => ({
              ...prev,
              status: 'verifying',
              statusNote: String(evt.message || 'Auditing claims...'),
              claims: [],
            }));
          } else if (evt.type === 'agent3_claim') {
            const idx = Number(evt.index ?? 0);
            updateStory(idx, (prev) => ({
              ...prev,
              claims: [
                ...prev.claims,
                {
                  claim: String(evt.claim || ''),
                  evidence: String(evt.evidence || ''),
                  supported: Boolean(evt.supported),
                  isRetry: Boolean(evt.isRetry),
                },
              ],
            }));
          } else if (evt.type === 'agent3_retry') {
            const idx = Number(evt.index ?? 0);
            updateStory(idx, (prev) => ({
              ...prev,
              status: 'retrying',
              statusNote: String(
                evt.message || 'Verifier flagged issues; Writer is self-correcting...'
              ),
              retryInfo: {
                reason: String(evt.reason || ''),
                flags: Array.isArray(evt.flags)
                  ? evt.flags.map((f) => String(f))
                  : [],
              },
            }));
          } else if (evt.type === 'agent3_done') {
            const idx = Number(evt.index ?? 0);
            const scores = evt.scores as {
              accuracy: number;
              neutrality: number;
              safety: number;
              readability: number;
            };
            const flags = Array.isArray(evt.flags)
              ? evt.flags.map((f) => String(f))
              : [];
            updateStory(idx, (prev) => ({
              ...prev,
              status: 'done',
              statusNote: 'Verification complete.',
              scores: {
                pass: Boolean(evt.pass),
                ...scores,
              },
              flags,
              reasoning: String(evt.reasoning || ''),
            }));
          } else if (evt.type === 'complete') {
            const savedList = Array.isArray(evt.stories)
              ? (evt.stories as {
                  id: string;
                  originalUrl?: string;
                  headline?: string;
                }[])
              : [];
            setStories((prev) =>
              prev.map((item) => {
                const match =
                  savedList.find((s) => s.originalUrl && s.originalUrl === item.url) ??
                  savedList.find((s) => s.headline && s.headline === item.headline);
                return match ? { ...item, savedId: match.id } : item;
              })
            );
            setScanStatus(
              `Collection complete — ${savedList.length} ${savedList.length === 1 ? 'story' : 'stories'} saved to Workbench.`
            );
          } else if (evt.type === 'error') {
            if (typeof evt.index === 'number') {
              const idx = evt.index;
              updateStory(idx, (prev) => ({
                ...prev,
                status: 'error',
                errorMsg: String(evt.message || 'Processing error'),
                statusNote: String(evt.message || 'Processing error'),
              }));
            } else {
              setErrorMsg(String(evt.message || 'Collection error'));
            }
          }
        }
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setErrorMsg(
          err instanceof Error ? err.message : 'Unable to stream collection'
        );
      }
    } finally {
      setRunning(false);
    }
  };

  const handleSendChat = async (presetText?: string) => {
    const text = (presetText ?? chatInput).trim();
    if (!text || chatSending) return;

    setChatOpen(true);
    if (!presetText) setChatInput('');
    const nextHistory: ChatMessage[] = [
      ...chatMessages,
      { role: 'user', text },
    ];
    setChatMessages(nextHistory);
    setChatSending(true);

    try {
      const token = await getIdToken();
      const contextPayload = {
        running,
        funnel,
        droppedCandidates,
        selectedStory: selectedStory
          ? {
              index: selectedStory.index,
              title: selectedStory.title,
              headline: selectedStory.headline,
              source: selectedStory.source,
              sourceCount: selectedStory.sourceCount,
              sourceNames: selectedStory.sourceNames,
              topic: selectedStory.topic,
              region: selectedStory.region,
              reason: selectedStory.reason,
              usedFallbackSnippet: selectedStory.usedFallbackSnippet,
              extractedChars: selectedStory.extractedChars,
              status: selectedStory.status,
              retryInfo: selectedStory.retryInfo,
              scores: selectedStory.scores,
              flags: selectedStory.flags,
              reasoning: selectedStory.reasoning,
            }
          : null,
        stories: stories.map((s) => ({
          index: s.index,
          title: s.headline || s.title,
          source: s.source,
          sourceCount: s.sourceCount,
          topic: s.topic,
          region: s.region,
          reason: s.reason,
          status: s.status,
          scores: s.scores,
          flags: s.flags,
        })),
      };

      const res = await fetch(`${getApiBaseUrl()}/api/agent-chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          agentId: 'fetcher',
          message: text,
          history: nextHistory.slice(-8),
          context: contextPayload,
        }),
      });

      const data = (await res.json()) as {
        reply?: string;
        error?: string;
        action?: {
          type?: string;
          mode?: CollectorMode;
          url?: string;
          customInstruction?: string;
        } | null;
      };

      if (!res.ok) {
        throw new Error(data.error || `Chat failed (${res.status})`);
      }

      setChatMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.reply || 'Done.',
        },
      ]);

      if (data.action?.type === 'recollect') {
        void handleRun({
          mode: data.action.mode || 'edition',
          url: data.action.url,
          customInstruction: data.action.customInstruction,
        });
      }
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text:
            err instanceof Error
              ? `Could not reach assistant: ${err.message}`
              : 'Could not reach assistant.',
        },
      ]);
    } finally {
      setChatSending(false);
    }
  };

  const getInboxStatusBadge = (item: CollectedStoryItem) => {
    if (item.status === 'error') {
      return { label: 'ERROR', tone: 'rejected' as const };
    }
    if (item.status === 'retrying') {
      return { label: 'RETRYING', tone: 'pending' as const };
    }
    if (item.status === 'writing' || item.status === 'verifying') {
      return {
        label: item.status === 'writing' ? 'WRITING' : 'VERIFYING',
        tone: 'pending' as const,
      };
    }
    if (item.status === 'done' && item.scores) {
      const isReady =
        item.scores.pass &&
        item.scores.accuracy >= 80 &&
        !item.usedFallbackSnippet &&
        item.flags.length === 0;
      return {
        label: isReady
          ? `READY · ${Math.round(item.scores.accuracy)}`
          : `CHECK · ${Math.round(item.scores.accuracy)}`,
        tone: isReady ? ('approved' as const) : ('pending' as const),
      };
    }
    return { label: 'QUEUED', tone: 'neutral' as const };
  };

  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 60,
        backgroundColor: V3_COLORS.canvas,
        flexDirection: 'column',
      }}
    >
      {/* Top Bar */}
      <View
        style={{
          backgroundColor: V3_COLORS.surface,
          borderBottomWidth: 1,
          borderBottomColor: V3_COLORS.border,
          paddingHorizontal: V3_SPACE.xl,
          paddingVertical: V3_SPACE.md,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: V3_SPACE.md,
          flexWrap: 'wrap',
        }}
      >
        <View style={{ gap: 2 }}>
          <V3Text role="kicker" tone="accent">
            NEWS COLLECTION
          </V3Text>
          <V3Text role="section">Live Multi-Agent Collection</V3Text>
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: V3_SPACE.sm,
            flexWrap: 'wrap',
          }}
        >
          <V3Tabs
            options={[
              { id: 'edition', label: "Today's Edition" },
              { id: 'single-url', label: 'Single URL' },
            ]}
            value={mode}
            onChange={setMode}
          />
          <V3Button
            label={
              running
                ? 'Collecting...'
                : stories.length > 0
                  ? 'Re-collect'
                  : 'Start Collecting'
            }
            variant="primary"
            size="sm"
            disabled={running}
            onPress={() => void handleRun()}
          />
          <V3Button
            label={chatOpen ? 'Hide Assistant' : 'Ask Assistant'}
            variant="outline"
            size="sm"
            onPress={() => setChatOpen((v) => !v)}
          />
          <V3Button
            label="Close"
            variant="outline"
            size="sm"
            onPress={handleClose}
          />
        </View>
      </View>

      {/* Optional Single URL input & Funnel Strip */}
      {(mode === 'single-url' || funnel || activeInstruction || errorMsg) && (
        <View
          style={{
            backgroundColor: V3_COLORS.surfaceWell,
            borderBottomWidth: 1,
            borderBottomColor: V3_COLORS.border,
            paddingHorizontal: V3_SPACE.xl,
            paddingVertical: V3_SPACE.sm,
            gap: V3_SPACE.sm,
          }}
        >
          {mode === 'single-url' ? (
            <V3Input
              value={urlInput}
              onChangeText={setUrlInput}
              placeholder="https://www.reuters.com/world/..."
              autoCapitalize="none"
            />
          ) : null}

          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: V3_SPACE.sm,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: V3_SPACE.sm,
              }}
            >
              <V3Text role="mono" tone="muted">
                {scanStatus}
              </V3Text>
              {funnel ? (
                <V3Badge
                  label={`${funnel.rawHeadlinesCount} RAW → ${funnel.mergedEventsCount} UNIQUE → ${funnel.newCandidatesCount} NEW → ${stories.length} PICKED`}
                  tone="neutral"
                />
              ) : null}
              {activeInstruction ? (
                <V3Badge
                  label={`FOCUS: ${activeInstruction}`}
                  tone="pending"
                />
              ) : null}
            </View>

            {droppedCandidates.length > 0 ? (
              <V3Button
                label={
                  showDropped
                    ? 'Hide Filtered Out'
                    : `Why Others Were Skipped (${droppedCandidates.length})`
                }
                variant="outline"
                size="sm"
                onPress={() => setShowDropped((v) => !v)}
              />
            ) : null}
          </View>

          {errorMsg ? (
            <V3Text role="body" tone="danger">
              {errorMsg}
            </V3Text>
          ) : null}

          {showDropped && droppedCandidates.length > 0 ? (
            <View
              style={{
                backgroundColor: V3_COLORS.surface,
                borderWidth: 1,
                borderColor: V3_COLORS.border,
                padding: V3_SPACE.md,
                gap: V3_SPACE.xs,
              }}
            >
              <V3Text role="kicker" tone="muted">
                SAMPLE OF FILTERED / CAPPED CANDIDATES
              </V3Text>
              {droppedCandidates.map((d, i) => (
                <View
                  key={`${i}-${d.title.slice(0, 12)}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: V3_SPACE.sm,
                  }}
                >
                  <V3Text role="body" style={{ flex: 1 }} numberOfLines={1}>
                    {d.title}{' '}
                    <V3Text role="mono" tone="muted">
                      ({d.source} · {d.source_count})
                    </V3Text>
                  </V3Text>
                  <V3Badge label={d.drop_reason} tone="neutral" />
                </View>
              ))}
            </View>
          ) : null}
        </View>
      )}

      {/* Main 3-Column Workspace */}
      <View
        style={{
          flex: 1,
          flexDirection: isWide ? 'row' : 'column',
          minHeight: 0,
        }}
      >
        {/* COLUMN 1: Curator's Inbox */}
        <View
          style={{
            flex: isWide ? 1.05 : undefined,
            height: isWide ? '100%' : 240,
            borderRightWidth: isWide ? 1 : 0,
            borderBottomWidth: isWide ? 0 : 1,
            borderColor: V3_COLORS.border,
            backgroundColor: V3_COLORS.surface,
          }}
        >
          <View
            style={{
              paddingHorizontal: V3_SPACE.lg,
              paddingVertical: V3_SPACE.md,
              borderBottomWidth: 1,
              borderBottomColor: V3_COLORS.border,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <V3Text role="kicker" tone="accent">
              1 · CURATOR INBOX
            </V3Text>
            <V3Badge
              label={`${stories.length} ${stories.length === 1 ? 'ITEM' : 'ITEMS'}`}
              tone={stories.length > 0 ? 'approved' : 'neutral'}
            />
          </View>

          <ScrollView style={{ flex: 1 }}>
            {stories.length === 0 ? (
              <View style={{ padding: V3_SPACE.lg, gap: V3_SPACE.xs }}>
                <V3Text role="body" tone="muted">
                  {running
                    ? 'Scanning RSS feeds and ranking top global impact stories...'
                    : 'Click "Start Collecting" above to populate the Curator inbox.'}
                </V3Text>
              </View>
            ) : (
              stories.map((item) => {
                const isSelected = selectedStory?.index === item.index;
                const badge = getInboxStatusBadge(item);
                return (
                  <Pressable
                    key={item.index}
                    onPress={() => {
                      pinnedSelectionRef.current = true;
                      setSelectedIndex(item.index);
                    }}
                    style={{
                      paddingHorizontal: V3_SPACE.lg,
                      paddingVertical: V3_SPACE.md,
                      borderBottomWidth: 1,
                      borderBottomColor: V3_COLORS.border,
                      borderLeftWidth: 3,
                      borderLeftColor: isSelected
                        ? V3_COLORS.accent
                        : 'transparent',
                      backgroundColor: isSelected
                        ? V3_COLORS.surfaceWell
                        : V3_COLORS.surface,
                      gap: 4,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: V3_SPACE.xs,
                      }}
                    >
                      <V3Text
                        role="mono"
                        tone="muted"
                        numberOfLines={1}
                        style={{ flex: 1 }}
                      >
                        {item.source.toUpperCase()} · {item.sourceCount}{' '}
                        {item.sourceCount === 1 ? 'OUTLET' : 'OUTLETS'} ·{' '}
                        {item.topic.toUpperCase()}
                      </V3Text>
                      <V3Badge {...badge} />
                    </View>

                    <V3Text
                      role="headline"
                      numberOfLines={2}
                      style={{ fontSize: 14, lineHeight: 19 }}
                    >
                      {item.headline || item.title}
                    </V3Text>

                    <V3Text
                      role="body"
                      tone="muted"
                      numberOfLines={1}
                      style={{ fontSize: 12, lineHeight: 16 }}
                    >
                      {item.reason}
                    </V3Text>
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>

        {/* COLUMN 2: Why Chosen & Processing */}
        <View
          style={{
            flex: isWide ? 1.25 : 1,
            borderRightWidth: isWide ? 1 : 0,
            borderBottomWidth: isWide ? 0 : 1,
            borderColor: V3_COLORS.border,
            backgroundColor: V3_COLORS.canvas,
            minHeight: 0,
          }}
        >
          <View
            style={{
              paddingHorizontal: V3_SPACE.lg,
              paddingVertical: V3_SPACE.md,
              borderBottomWidth: 1,
              borderBottomColor: V3_COLORS.border,
              backgroundColor: V3_COLORS.surface,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <V3Text role="kicker" tone="accent">
              2 · WHY CHOSEN & PROCESSING
            </V3Text>
            {selectedStory ? (
              <V3Text role="mono" tone="muted">
                #{selectedStory.index + 1} · {selectedStory.region.toUpperCase()}
              </V3Text>
            ) : null}
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{
              padding: V3_SPACE.lg,
              gap: V3_SPACE.md,
            }}
          >
            {!selectedStory ? (
              <V3Text role="body" tone="muted">
                Select a picked story from the Curator inbox to see why it was chosen out of the feed pool and what each agent did.
              </V3Text>
            ) : (
              <>
                {/* Why Picked */}
                <V3Card variant="outlined" style={{ gap: V3_SPACE.sm }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: V3_SPACE.sm,
                    }}
                  >
                    <V3Text role="kicker" tone="accent">
                      SELECTION EVIDENCE
                    </V3Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: V3_SPACE.xs }}>
                      {selectedStory.selectionMeta ? (
                        <V3Badge
                          label={`RANK #${selectedStory.selectionMeta.pickRank} OF ${selectedStory.selectionMeta.totalCandidates} NEW`}
                          tone="approved"
                        />
                      ) : null}
                      <V3Badge label={selectedStory.topic} tone="neutral" />
                      {selectedStory.sensitive ? (
                        <V3Badge label="SENSITIVE" tone="pending" />
                      ) : null}
                    </View>
                  </View>

                  <V3Text role="headline">{selectedStory.title}</V3Text>
                  <V3Text role="body">{selectedStory.reason}</V3Text>

                  <V3Rule />

                  <View style={{ gap: 6 }}>
                    <V3Text role="kicker" tone="muted">
                      HOW IT PASSED CURATOR FILTERS
                    </V3Text>
                    {selectedStory.selectionMeta ? (
                      <>
                        <V3Text role="mono" tone="muted">
                          • POOL RANK: LLM impact rank #{selectedStory.selectionMeta.llmRank} out of {selectedStory.selectionMeta.totalCandidates} new events
                          {funnel ? ` (from ${funnel.rawHeadlinesCount} raw headlines)` : ''}
                        </V3Text>
                        <V3Text role="mono" tone="muted">
                          • DIVERSITY QUOTA: {selectedStory.topic} slot {selectedStory.selectionMeta.topicSlot}/{selectedStory.selectionMeta.maxPerTopic} · {selectedStory.region} slot {selectedStory.selectionMeta.regionSlot}/{selectedStory.selectionMeta.maxPerRegion}
                          {selectedStory.selectionMeta.isMarket && selectedStory.selectionMeta.maxMarketStories
                            ? ` · Markets ${selectedStory.selectionMeta.marketSlot}/${selectedStory.selectionMeta.maxMarketStories}`
                            : ''}
                        </V3Text>
                      </>
                    ) : null}
                    <V3Text role="mono" tone="muted">
                      • COVERAGE ({selectedStory.sourceCount}{' '}
                      {selectedStory.sourceCount === 1 ? 'OUTLET' : 'OUTLETS'}):{' '}
                      {selectedStory.sourceNames.join(', ')}
                    </V3Text>
                    <V3Text role="mono" tone="muted">
                      • FILTERS PASSED: Child-safety, non-clickbait & 7-day deduplication
                    </V3Text>
                    <V3Text
                      role="mono"
                      tone={
                        selectedStory.usedFallbackSnippet ? 'danger' : 'muted'
                      }
                    >
                      • SOURCE TEXT:{' '}
                      {selectedStory.usedFallbackSnippet
                        ? `Fell back to RSS snippet (${selectedStory.extractedChars} chars)`
                        : `Full article extracted (${selectedStory.extractedChars.toLocaleString()} chars)`}
                    </V3Text>
                  </View>
                </V3Card>

                {/* Writer & Auto-Correction */}
                <V3Card variant="outlined" style={{ gap: V3_SPACE.sm }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <V3Text role="kicker" tone="accent">
                      WRITER PROCESSING
                    </V3Text>
                    <V3Badge
                      label={
                        selectedStory.status === 'queued'
                          ? 'QUEUED'
                          : selectedStory.status === 'writing'
                            ? 'DRAFTING'
                            : 'DONE'
                      }
                      tone={
                        selectedStory.status === 'queued'
                          ? 'neutral'
                          : selectedStory.status === 'writing'
                            ? 'pending'
                            : 'approved'
                      }
                    />
                  </View>
                  <V3Text role="body" tone="muted">
                    {selectedStory.statusNote}
                  </V3Text>
                </V3Card>

                {selectedStory.retryInfo ? (
                  <V3Card
                    variant="filled"
                    style={{
                      backgroundColor: V3_COLORS.warningSoft,
                      gap: V3_SPACE.xs,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: V3_SPACE.xs,
                      }}
                    >
                      <V3Badge label="AUTO-CORRECTION" tone="pending" />
                      {selectedStory.retryInfo.flags.map((flag) => (
                        <V3Badge key={flag} label={flag} tone="pending" />
                      ))}
                    </View>
                    <ReasoningBulletList
                      text={selectedStory.retryInfo.reason}
                      tone="ink"
                    />
                  </V3Card>
                ) : null}

                {/* Verifier Claims & Reasoning */}
                <V3Card variant="outlined" style={{ gap: V3_SPACE.sm }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <V3Text role="kicker" tone="accent">
                      VERIFIER AUDIT
                    </V3Text>
                    <V3Badge
                      label={
                        selectedStory.scores
                          ? selectedStory.scores.pass
                            ? 'PASSED'
                            : 'FLAGGED'
                          : selectedStory.status === 'verifying' ||
                              selectedStory.status === 'retrying'
                            ? 'AUDITING'
                            : 'WAITING'
                      }
                      tone={
                        selectedStory.scores
                          ? selectedStory.scores.pass
                            ? 'approved'
                            : 'pending'
                          : 'neutral'
                      }
                    />
                  </View>

                  {selectedStory.reasoning ? (
                    <ReasoningBulletList
                      text={selectedStory.reasoning}
                      tone="muted"
                    />
                  ) : (
                    <V3Text role="body" tone="muted">
                      {selectedStory.claims.length > 0
                        ? 'Checking each claim against the source text...'
                        : 'Waiting for Writer draft before auditing claims.'}
                    </V3Text>
                  )}

                  {selectedStory.claims.length > 0 ? (
                    <View style={{ gap: V3_SPACE.xs, paddingTop: V3_SPACE.xs }}>
                      <V3Rule />
                      {selectedStory.claims.map((c, idx) => (
                        <View
                          key={`${idx}-${c.claim.slice(0, 12)}`}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: V3_SPACE.sm,
                            paddingVertical: V3_SPACE.xs,
                          }}
                        >
                          <V3Text role="body" style={{ flex: 1 }}>
                            {c.isRetry ? '[Retry] ' : ''}
                            {c.claim}
                          </V3Text>
                          <V3Badge
                            label={c.supported ? 'GROUNDED' : 'UNSUPPORTED'}
                            tone={c.supported ? 'approved' : 'rejected'}
                          />
                        </View>
                      ))}
                    </View>
                  ) : null}
                </V3Card>
              </>
            )}
          </ScrollView>
        </View>

        {/* COLUMN 3: Final Story Preview & Scores */}
        <View
          style={{
            flex: isWide ? 1.15 : 1,
            backgroundColor: V3_COLORS.canvas,
            minHeight: 0,
          }}
        >
          <View
            style={{
              paddingHorizontal: V3_SPACE.lg,
              paddingVertical: V3_SPACE.md,
              borderBottomWidth: 1,
              borderBottomColor: V3_COLORS.border,
              backgroundColor: V3_COLORS.surface,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <V3Text role="kicker" tone="accent">
              3 · FINAL STORY & SCORES
            </V3Text>
            {selectedStory?.savedId ? (
              <V3Button
                label="Review in Workbench"
                variant="primary"
                size="sm"
                onPress={() => {
                  const id = selectedStory.savedId!;
                  handleClose();
                  onOpenArticle(id);
                }}
              />
            ) : null}
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{
              padding: V3_SPACE.lg,
              gap: V3_SPACE.md,
            }}
          >
            {!selectedStory ? (
              <V3Text role="body" tone="muted">
                The final Grade-6 story preview and quality scores will appear here.
              </V3Text>
            ) : (
              <>
                {/* Scorecard */}
                <V3Card variant="outlined" style={{ gap: V3_SPACE.sm }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: V3_SPACE.xs,
                    }}
                  >
                    <V3Text role="kicker" tone="accent">
                      QUALITY SCORECARD
                    </V3Text>
                    {selectedStory.scores ? (
                      <V3Badge
                        label={
                          selectedStory.scores.pass
                            ? 'AUTO-PASS'
                            : 'NEEDS CHECK'
                        }
                        tone={selectedStory.scores.pass ? 'approved' : 'pending'}
                      />
                    ) : (
                      <V3Badge label="PENDING" tone="neutral" />
                    )}
                  </View>

                  {selectedStory.scores ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        gap: V3_SPACE.sm,
                      }}
                    >
                      <ScoreTile
                        label="ACC"
                        value={selectedStory.scores.accuracy}
                      />
                      <ScoreTile
                        label="NEU"
                        value={selectedStory.scores.neutrality}
                      />
                      <ScoreTile
                        label="SAF"
                        value={selectedStory.scores.safety}
                      />
                      <ScoreTile
                        label="READ"
                        value={selectedStory.scores.readability}
                      />
                    </View>
                  ) : (
                    <V3Text role="body" tone="muted">
                      Waiting for Verifier scores...
                    </V3Text>
                  )}

                  {selectedStory.flags.length > 0 ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        gap: V3_SPACE.xs,
                      }}
                    >
                      {selectedStory.flags.map((flag) => (
                        <V3Badge key={flag} label={flag} tone="pending" />
                      ))}
                    </View>
                  ) : null}
                </V3Card>

                {/* Story Preview */}
                <V3Card variant="outlined" style={{ gap: V3_SPACE.md }}>
                  <V3Text role="kicker" tone="accent">
                    READER PREVIEW
                  </V3Text>

                  {selectedStory.summary ? (
                    <>
                      <V3Text role="title" style={{ fontSize: 22, lineHeight: 28 }}>
                        {selectedStory.headline || selectedStory.title}
                      </V3Text>
                      <V3Text role="body" style={{ lineHeight: 22 }}>
                        {selectedStory.summary}
                      </V3Text>
                      {selectedStory.explanation ? (
                        <View
                          style={{
                            backgroundColor: V3_COLORS.surfaceWell,
                            borderLeftWidth: 3,
                            borderLeftColor: V3_COLORS.accent,
                            padding: V3_SPACE.md,
                            gap: 4,
                          }}
                        >
                          <V3Text role="kicker" tone="accent">
                            WHY IT MATTERS
                          </V3Text>
                          <V3Text role="body">
                            {selectedStory.explanation}
                          </V3Text>
                        </View>
                      ) : null}
                    </>
                  ) : (
                    <V3Text role="body" tone="muted">
                      {selectedStory.status === 'error'
                        ? selectedStory.errorMsg || 'Failed to generate preview.'
                        : 'Waiting for Writer to draft this story...'}
                    </V3Text>
                  )}
                </V3Card>
              </>
            )}
          </ScrollView>
        </View>
      </View>

      {/* Docked / Expandable Collector Assistant Chat */}
      <View
        style={{
          borderTopWidth: 1,
          borderTopColor: V3_COLORS.border,
          backgroundColor: V3_COLORS.surface,
        }}
      >
        {chatOpen ? (
          <View
            style={{
              maxHeight: 260,
              borderBottomWidth: 1,
              borderBottomColor: V3_COLORS.border,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: V3_SPACE.xl,
                paddingVertical: V3_SPACE.xs,
                backgroundColor: V3_COLORS.surfaceWell,
                borderBottomWidth: 1,
                borderBottomColor: V3_COLORS.border,
              }}
            >
              <V3Text role="kicker" tone="accent">
                COLLECTOR ASSISTANT
              </V3Text>
              <View style={{ flexDirection: 'row', gap: V3_SPACE.xs }}>
                <V3Button
                  label="Why these stories?"
                  variant="outline"
                  size="sm"
                  onPress={() =>
                    void handleSendChat(
                      'Why were these stories picked over the others?'
                    )
                  }
                />
                <V3Button
                  label="What was skipped?"
                  variant="outline"
                  size="sm"
                  onPress={() =>
                    void handleSendChat('What stories were filtered out and why?')
                  }
                />
                <V3Button
                  label="Re-collect"
                  variant="outline"
                  size="sm"
                  onPress={() =>
                    void handleSendChat('Re-collect today’s edition')
                  }
                />
              </View>
            </View>

            <ScrollView
              style={{ maxHeight: 190 }}
              contentContainerStyle={{
                paddingHorizontal: V3_SPACE.xl,
                paddingVertical: V3_SPACE.sm,
                gap: V3_SPACE.sm,
              }}
            >
              {chatMessages.map((msg, idx) => (
                <View
                  key={idx}
                  style={{
                    alignSelf:
                      msg.role === 'user' ? 'flex-end' : 'flex-start',
                    maxWidth: '85%',
                    backgroundColor:
                      msg.role === 'user'
                        ? V3_COLORS.accent
                        : V3_COLORS.surfaceWell,
                    borderRadius: V3_RADII.control,
                    paddingHorizontal: V3_SPACE.md,
                    paddingVertical: V3_SPACE.sm,
                  }}
                >
                  <V3Text
                    role="body"
                    style={{
                      color:
                        msg.role === 'user'
                          ? V3_COLORS.inkInverse
                          : V3_COLORS.ink,
                    }}
                  >
                    {msg.text}
                  </V3Text>
                </View>
              ))}
            </ScrollView>
          </View>
        ) : null}

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: V3_SPACE.sm,
            paddingHorizontal: V3_SPACE.xl,
            paddingVertical: V3_SPACE.sm,
          }}
        >
          <View style={{ flex: 1 }}>
            <V3Input
              value={chatInput}
              onChangeText={setChatInput}
              onFocus={() => setChatOpen(true)}
              onSubmitEditing={() => void handleSendChat()}
              placeholder="Ask about picked stories, scores, skipped items, or say 're-collect focusing on...'"
            />
          </View>
          <V3Button
            label={chatSending ? 'Thinking...' : 'Ask'}
            variant="dark"
            size="sm"
            disabled={chatSending || !chatInput.trim()}
            onPress={() => void handleSendChat()}
          />
        </View>
      </View>
    </View>
  );
}

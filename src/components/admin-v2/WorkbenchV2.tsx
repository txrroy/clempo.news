import { Image } from 'expo-image';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
} from 'react-native';
import { TopicPatternBanner } from '@/components/consumer/TopicPatternBanner';
import {
  V3Badge,
  V3Button,
  V3Card,
  V3Input,
  V3Rule,
  V3Text,
  type V3BadgeTone,
} from '@/components/admin-v3/primitives';
import { V3_COLORS, V3_RADII, V3_SPACE } from '@/components/admin-v3/tokens';
import {
  acceptRegeneratedDraft,
  regenerateDraftRequest,
  type RegenerateProgressEvent,
  type RegenerateResponse,
} from '@/hooks/useGovernance';
import {
  formatEditionDate,
  getSourceLabel,
  splitSummaryIntoPoints,
} from '@/lib/consumerUtils';
import {
  getEditorialState,
  getFlagShortLabel,
  getWhyThisNeedsYouMessage,
} from '@/lib/editorialLabels';
import {
  searchWikimediaCommonsPhotos,
  type WikimediaPhotoResult,
} from '@/lib/wikimediaCommons';
import type { ActivePolicyDoc, Article, ReadingLevel } from '@/types/article';

interface WorkbenchV2Props {
  articles: Article[];
  selectedDate: string;
  availableDates: string[];
  onSelectDate: (date: string) => void;
  activePolicy: ActivePolicyDoc;
  adminUid: string;
  getIdToken: () => Promise<string>;
  onStartCollecting: () => void;
  onSaveChanges: (
    id: string,
    headline: string,
    summary: string,
    imageUrl: string | null
  ) => Promise<void>;
  onApproveArticle: (
    id: string,
    headline: string,
    summary: string,
    uid: string
  ) => Promise<void>;
  onRejectArticle: (id: string) => Promise<void>;
  onUnpublishArticle: (id: string) => Promise<void>;
  onConfirmSourceChecked: (id: string, confirmed: boolean) => Promise<void>;
}

type StatusFilter = 'all' | 'review' | 'published' | 'rejected';
type QualityFilter = 'all' | 'ready' | 'check' | 'unverified';

function ScoreBox({ label, value }: { label: string; value: number }) {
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
        minWidth: 68,
        backgroundColor: V3_COLORS.surfaceWell,
        borderWidth: 1,
        borderColor: V3_COLORS.border,
        paddingVertical: V3_SPACE.xs,
        paddingHorizontal: V3_SPACE.sm,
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

export function WorkbenchV2({
  articles,
  selectedDate,
  availableDates,
  onSelectDate,
  activePolicy,
  adminUid,
  getIdToken,
  onStartCollecting,
  onSaveChanges,
  onApproveArticle,
  onRejectArticle,
  onUnpublishArticle,
  onConfirmSourceChecked,
}: WorkbenchV2Props) {
  const { width } = useWindowDimensions();
  const isWide = width >= 1024;

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [qualityFilter, setQualityFilter] = useState<QualityFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Action & editor state for selected article
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [editingText, setEditingText] = useState(false);
  const [draftHeadline, setDraftHeadline] = useState('');
  const [draftSummary, setDraftSummary] = useState('');

  // Photo editor & Wikimedia search state
  const [editingPhoto, setEditingPhoto] = useState(false);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [wikiQuery, setWikiQuery] = useState('');
  const [wikiLoading, setWikiLoading] = useState(false);
  const [wikiResults, setWikiResults] = useState<WikimediaPhotoResult[]>([]);

  // Resizable 3-column percentages [col1, col2, col3] summing to 100
  const [colWidths, setColWidths] = useState<[number, number, number]>([
    29, 37, 34,
  ]);
  const containerWidthRef = useRef(width);
  const dragStateRef = useRef<{
    divider: 1 | 2;
    startX: number;
    startWidths: [number, number, number];
  } | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const handleMouseMove = (e: MouseEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const totalW = Math.max(600, containerWidthRef.current);
      const deltaPct = ((e.clientX - drag.startX) / totalW) * 100;
      const [w1, w2, w3] = drag.startWidths;
      const MIN_PCT = 18;

      if (drag.divider === 1) {
        const clamped = Math.max(
          MIN_PCT - w1,
          Math.min(w2 - MIN_PCT, deltaPct)
        );
        setColWidths([w1 + clamped, w2 - clamped, w3]);
      } else {
        const clamped = Math.max(
          MIN_PCT - w2,
          Math.min(w3 - MIN_PCT, deltaPct)
        );
        setColWidths([w1, w2 + clamped, w3 - clamped]);
      }
    };
    const handleMouseUp = () => {
      dragStateRef.current = null;
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  // Rewrite / Alternate source panel state
  const [showRewritePanel, setShowRewritePanel] = useState(false);
  const [showAltSourcePanel, setShowAltSourcePanel] = useState(false);
  const [rewritePrompt, setRewritePrompt] = useState('');
  const [customSourceUrl, setCustomSourceUrl] = useState('');
  const [liveSteps, setLiveSteps] = useState<RegenerateProgressEvent[]>([]);
  const [regenPreview, setRegenPreview] = useState<RegenerateResponse | null>(
    null
  );

  const dateArticles = useMemo(
    () => articles.filter((a) => a.date === selectedDate),
    [articles, selectedDate]
  );

  const counts = useMemo(() => {
    const drafts = dateArticles.filter((a) => a.status === 'draft');
    const published = dateArticles.filter((a) => a.status === 'published');
    const rejected = dateArticles.filter((a) => a.status === 'rejected');
    let ready = 0;
    let check = 0;
    let unverified = 0;
    for (const d of drafts) {
      const state = getEditorialState(d);
      if (state === 'Ready to approve') ready += 1;
      else if (state === 'Needs a check') check += 1;
      else unverified += 1;
    }
    return {
      all: dateArticles.length,
      review: drafts.length,
      published: published.length,
      rejected: rejected.length,
      ready,
      check,
      unverified,
    };
  }, [dateArticles]);

  const filteredArticles = useMemo(() => {
    const byStatus =
      statusFilter === 'review'
        ? dateArticles.filter((a) => a.status === 'draft')
        : statusFilter === 'published'
          ? dateArticles.filter((a) => a.status === 'published')
          : statusFilter === 'rejected'
            ? dateArticles.filter((a) => a.status === 'rejected')
            : dateArticles;

    if (qualityFilter === 'all') return byStatus;

    const targetState =
      qualityFilter === 'ready'
        ? 'Ready to approve'
        : qualityFilter === 'check'
          ? 'Needs a check'
          : 'Could not verify';

    return byStatus.filter((a) => getEditorialState(a) === targetState);
  }, [dateArticles, statusFilter, qualityFilter]);

  const selectedIndex = useMemo(() => {
    if (filteredArticles.length === 0) return -1;
    const idx = filteredArticles.findIndex((a) => a.id === selectedId);
    return idx >= 0 ? idx : 0;
  }, [filteredArticles, selectedId]);

  const selectedArticle =
    selectedIndex >= 0 ? filteredArticles[selectedIndex] : null;

  const selectArticle = (id: string | null) => {
    setSelectedId(id);
    setEditingText(false);
    setEditingPhoto(false);
    setWikiResults([]);
    setShowRewritePanel(false);
    setShowAltSourcePanel(false);
    setRewritePrompt('');
    setCustomSourceUrl('');
    setLiveSteps([]);
    setRegenPreview(null);
    setFeedback(null);
  };

  const hasPrev = selectedIndex > 0;
  const hasNext =
    selectedIndex >= 0 && selectedIndex < filteredArticles.length - 1;

  const goPrev = () => {
    if (hasPrev) {
      selectArticle(filteredArticles[selectedIndex - 1].id);
    }
  };

  const goNext = () => {
    if (hasNext) {
      selectArticle(filteredArticles[selectedIndex + 1].id);
    }
  };

  const runRegenerate = async (opts: {
    redirectInstructions: string;
    tryAlternateSource?: boolean;
    customSourceUrl?: string;
    addOtherSide?: boolean;
    readingLevel?: ReadingLevel;
  }) => {
    if (!selectedArticle) return;
    setBusyAction('regen');
    setFeedback(null);
    setLiveSteps([]);
    setRegenPreview(null);
    try {
      const token = await getIdToken();
      const result = await regenerateDraftRequest({
        articleId: selectedArticle.id,
        readingLevel:
          opts.readingLevel ??
          (activePolicy.settings.reading_level as ReadingLevel),
        targetSummaryWords: activePolicy.settings.target_summary_words,
        redirectInstructions: opts.redirectInstructions,
        tryAlternateSource: opts.tryAlternateSource,
        customSourceUrl: opts.customSourceUrl,
        addOtherSide: opts.addOtherSide,
        idToken: token,
        onProgress: (ev) => setLiveSteps((prev) => [...prev, ev]),
      });
      setRegenPreview(result);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Failed to run agent rewrite.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleAcceptRegen = async () => {
    if (!selectedArticle || !regenPreview) return;
    setBusyAction('accept-regen');
    setFeedback(null);
    try {
      await acceptRegeneratedDraft(
        selectedArticle.id,
        regenPreview,
        selectedArticle
      );
      setDraftHeadline(regenPreview.after.ai_headline);
      setDraftSummary(regenPreview.after.ai_summary);
      setRegenPreview(null);
      setLiveSteps([]);
      setShowRewritePanel(false);
      setShowAltSourcePanel(false);
      setFeedback('Updated draft & verification applied.');
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Failed to apply draft.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveText = async () => {
    if (!selectedArticle) return;
    setBusyAction('save');
    setFeedback(null);
    try {
      await onSaveChanges(
        selectedArticle.id,
        draftHeadline.trim(),
        draftSummary.trim(),
        selectedArticle.image_url ?? null
      );
      setEditingText(false);
      setFeedback('Changes saved.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to save.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyPhoto = async (nextImageUrl: string | null) => {
    if (!selectedArticle) return;
    setBusyAction('photo');
    setFeedback(null);
    try {
      await onSaveChanges(
        selectedArticle.id,
        selectedArticle.ai_headline,
        selectedArticle.ai_summary,
        nextImageUrl
      );
      setImageUrlInput(nextImageUrl ?? '');
      setEditingPhoto(false);
      setFeedback(nextImageUrl ? 'Photo updated.' : 'Photo removed.');
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Failed to update photo.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSearchWiki = async () => {
    const q = wikiQuery.trim();
    if (!q || wikiLoading) return;
    setWikiLoading(true);
    try {
      const results = await searchWikimediaCommonsPhotos(q, 9);
      setWikiResults(results);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Wikimedia search failed.'
      );
    } finally {
      setWikiLoading(false);
    }
  };

  const handleApprove = async () => {
    if (!selectedArticle) return;
    setBusyAction('approve');
    setFeedback(null);
    try {
      await onApproveArticle(
        selectedArticle.id,
        draftHeadline.trim() || selectedArticle.ai_headline,
        draftSummary.trim() || selectedArticle.ai_summary,
        adminUid
      );
      setFeedback(
        selectedArticle.status === 'published'
          ? 'Published story updated.'
          : 'Story approved & published.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to approve.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReject = async () => {
    if (!selectedArticle) return;
    setBusyAction('reject');
    setFeedback(null);
    try {
      await onRejectArticle(selectedArticle.id);
      setFeedback('Story rejected.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to reject.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnpublish = async () => {
    if (!selectedArticle) return;
    setBusyAction('unpublish');
    setFeedback(null);
    try {
      await onUnpublishArticle(selectedArticle.id);
      setFeedback('Moved back to draft.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to unpublish.');
    } finally {
      setBusyAction(null);
    }
  };

  const getInboxBadge = (
    item: Article
  ): { label: string; tone: V3BadgeTone } => {
    if (item.status === 'published') {
      return { label: 'PUBLISHED', tone: 'approved' };
    }
    if (item.status === 'rejected') {
      return { label: 'REJECTED', tone: 'rejected' };
    }
    const state = getEditorialState(item);
    if (state === 'Ready to approve') {
      return { label: 'READY', tone: 'approved' };
    }
    if (state === 'Needs a check') {
      return { label: 'NEEDS CHECK', tone: 'pending' };
    }
    return { label: 'UNVERIFIED', tone: 'rejected' };
  };

  const unsupportedClaims = useMemo(() => {
    if (!selectedArticle?.claims) return new Set<string>();
    return new Set(
      selectedArticle.claims
        .filter((c) => c.evidence.trim().toLowerCase() === 'unsupported')
        .map((c) => c.claim.trim().toLowerCase())
    );
  }, [selectedArticle]);

  const summarySentences = useMemo(() => {
    const text = editingText
      ? draftSummary
      : selectedArticle?.ai_summary || '';
    return splitSummaryIntoPoints(text);
  }, [editingText, draftSummary, selectedArticle?.ai_summary]);

  return (
    <View style={{ flex: 1, backgroundColor: V3_COLORS.canvas }}>
      {/* TOP BAR: Date Selection & Quick Collect */}
      <View
        style={{
          backgroundColor: V3_COLORS.surface,
          borderBottomWidth: 1,
          borderBottomColor: V3_COLORS.border,
          paddingHorizontal: V3_SPACE.xl,
          paddingVertical: V3_SPACE.sm,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: V3_SPACE.md,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: V3_SPACE.sm,
            flex: 1,
          }}
        >
          <V3Text role="kicker" tone="accent">
            EDITION DATE
          </V3Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: V3_SPACE.xs }}
          >
            {availableDates.map((d) => {
              const active = d === selectedDate;
              return (
                <Pressable
                  key={d}
                  onPress={() => {
                    onSelectDate(d);
                    selectArticle(null);
                  }}
                  style={{
                    paddingHorizontal: V3_SPACE.md,
                    paddingVertical: 6,
                    borderRadius: V3_RADII.control,
                    borderWidth: 1,
                    borderColor: active ? V3_COLORS.accent : V3_COLORS.border,
                    backgroundColor: active
                      ? V3_COLORS.accent
                      : V3_COLORS.surface,
                  }}
                >
                  <V3Text
                    role="mono"
                    style={{
                      color: active ? V3_COLORS.inkInverse : V3_COLORS.ink,
                    }}
                  >
                    {d}
                  </V3Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: V3_SPACE.sm }}>
          <V3Text role="mono" tone="muted">
            {counts.published} published · {counts.review} to review
          </V3Text>
          <V3Button
            label="Collect News"
            variant="primary"
            size="sm"
            onPress={onStartCollecting}
          />
        </View>
      </View>

      {/* THREE-COLUMN INBOX WORKBENCH */}
      <View
        onLayout={(e) => {
          containerWidthRef.current = e.nativeEvent.layout.width;
        }}
        style={{
          flex: 1,
          flexDirection: isWide ? 'row' : 'column',
          minHeight: 0,
        }}
      >
        {/* COLUMN 1: Inbox List & Filters */}
        <View
          style={{
            ...(isWide
              ? { width: `${colWidths[0]}%`, height: '100%' }
              : { height: 280 }),
            borderBottomWidth: isWide ? 0 : 1,
            borderColor: V3_COLORS.border,
            backgroundColor: V3_COLORS.surface,
          }}
        >
          {/* Status + Quality Filters */}
          <View
            style={{
              padding: V3_SPACE.md,
              borderBottomWidth: 1,
              borderBottomColor: V3_COLORS.border,
              gap: V3_SPACE.xs,
            }}
          >
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {(
                [
                  { id: 'all', label: `All (${counts.all})` },
                  { id: 'review', label: `To Review (${counts.review})` },
                  { id: 'published', label: `Published (${counts.published})` },
                  { id: 'rejected', label: `Rejected (${counts.rejected})` },
                ] as const
              ).map((tab) => {
                const active = statusFilter === tab.id;
                return (
                  <Pressable
                    key={tab.id}
                    onPress={() => setStatusFilter(tab.id)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: V3_RADII.control,
                      backgroundColor: active
                        ? V3_COLORS.ink
                        : V3_COLORS.surfaceWell,
                    }}
                  >
                    <V3Text
                      role="mono"
                      style={{
                        fontSize: 11,
                        color: active ? V3_COLORS.inkInverse : V3_COLORS.ink,
                      }}
                    >
                      {tab.label}
                    </V3Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {(
                [
                  { id: 'all', label: 'All states' },
                  { id: 'ready', label: `Ready (${counts.ready})` },
                  { id: 'check', label: `Needs check (${counts.check})` },
                  { id: 'unverified', label: `Unverified (${counts.unverified})` },
                ] as const
              ).map((q) => {
                const active = qualityFilter === q.id;
                return (
                  <Pressable
                    key={q.id}
                    onPress={() => setQualityFilter(q.id)}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: V3_RADII.control,
                      borderWidth: 1,
                      borderColor: active
                        ? V3_COLORS.accent
                        : V3_COLORS.border,
                      backgroundColor: active
                        ? V3_COLORS.surfaceWell
                        : V3_COLORS.surface,
                    }}
                  >
                    <V3Text
                      role="mono"
                      style={{
                        fontSize: 11,
                        color: active ? V3_COLORS.accent : V3_COLORS.inkMuted,
                      }}
                    >
                      {q.label}
                    </V3Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <ScrollView style={{ flex: 1 }}>
            {filteredArticles.length === 0 ? (
              <View style={{ padding: V3_SPACE.lg }}>
                <V3Text role="body" tone="muted">
                  No stories match this filter for {selectedDate}.
                </V3Text>
              </View>
            ) : (
              filteredArticles.map((item) => {
                const isSelected = selectedArticle?.id === item.id;
                const badge = getInboxBadge(item);
                const outlets = item.source_count ?? item.source_names?.length ?? 1;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => selectArticle(item.id)}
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
                        style={{ flex: 1, fontSize: 11 }}
                      >
                        {(item.topic || 'WORLD').toUpperCase()} · {outlets}{' '}
                        {outlets === 1 ? 'OUTLET' : 'OUTLETS'} · ACC{' '}
                        {Math.round(
                          item.scores?.accuracy ?? item.confidence_score ?? 0
                        )}
                      </V3Text>
                      <V3Badge {...badge} />
                    </View>
                    <V3Text
                      role="headline"
                      numberOfLines={2}
                      style={{ fontSize: 14, lineHeight: 19 }}
                    >
                      {item.ai_headline}
                    </V3Text>
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>

        {/* RESIZE HANDLE 1 */}
        {isWide ? (
          <View
            {...(Platform.OS === 'web'
              ? ({
                  onMouseDown: (e: {
                    clientX: number;
                    preventDefault: () => void;
                  }) => {
                    e.preventDefault();
                    dragStateRef.current = {
                      divider: 1,
                      startX: e.clientX,
                      startWidths: colWidths,
                    };
                  },
                } as Record<string, unknown>)
              : {})}
            style={{
              width: 6,
              backgroundColor: V3_COLORS.border,
              alignItems: 'center',
              justifyContent: 'center',
              ...(Platform.OS === 'web'
                ? ({ cursor: 'col-resize', userSelect: 'none' } as Record<
                    string,
                    unknown
                  >)
                : {}),
            }}
          />
        ) : null}

        {/* COLUMN 2: Top News Evidence, Verifier Audit & Source Text */}
        <View
          style={{
            ...(isWide ? { width: `${colWidths[1]}%` } : { flex: 1 }),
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
              EVIDENCE · AUDIT · SOURCE TEXT
            </V3Text>
            {selectedArticle ? (
              <V3Text role="mono" tone="muted">
                {(selectedArticle.region || 'GLOBAL').toUpperCase()} · POLICY{' '}
                {selectedArticle.prompt_version || 'v1'}
              </V3Text>
            ) : null}
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: V3_SPACE.lg, gap: V3_SPACE.md }}
          >
            {!selectedArticle ? (
              <V3Text role="body" tone="muted">
                Select a story from the inbox to inspect its selection evidence, audit, and source text.
              </V3Text>
            ) : (
              <>
                {/* 1. Top News Evidence */}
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
                      WHY THIS IS TOP NEWS (IMPACT & SCALE)
                    </V3Text>
                    <View style={{ flexDirection: 'row', gap: V3_SPACE.xs }}>
                      {selectedArticle.topic ? (
                        <V3Badge label={selectedArticle.topic} tone="neutral" />
                      ) : null}
                      {selectedArticle.sensitive ? (
                        <V3Badge label="SENSITIVE" tone="pending" />
                      ) : null}
                    </View>
                  </View>

                  <V3Text role="body">
                    {selectedArticle.selection_reason ||
                      'Selected by Curator for global impact and multi-outlet relevance.'}
                  </V3Text>

                  <V3Rule />

                  <View style={{ gap: 4 }}>
                    <V3Text role="mono" tone="muted">
                      COVERAGE SCALE:{' '}
                      {selectedArticle.source_count ??
                        selectedArticle.source_names?.length ??
                        1}{' '}
                      {(selectedArticle.source_count ??
                        selectedArticle.source_names?.length ??
                        1) === 1
                        ? 'outlet'
                        : 'outlets'}{' '}
                      ({(selectedArticle.source_names ?? []).join(', ') || 'Unknown'})
                    </V3Text>
                    <V3Text role="mono" tone="muted">
                      REGION: {selectedArticle.region || 'Global'} · TAGS:{' '}
                      {(selectedArticle.tags ?? []).join(', ') || 'None'}
                    </V3Text>
                  </View>
                </V3Card>

                {/* 2. Writer Processing & Verifier Audit */}
                <V3Card variant="outlined" style={{ gap: V3_SPACE.sm }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <V3Text role="kicker" tone="accent">
                      WRITER PROCESSING & VERIFIER AUDIT
                    </V3Text>
                    <V3Badge
                      label={getEditorialState(selectedArticle).toUpperCase()}
                      tone={
                        getEditorialState(selectedArticle) ===
                        'Ready to approve'
                          ? 'approved'
                          : getEditorialState(selectedArticle) ===
                              'Needs a check'
                            ? 'pending'
                            : 'rejected'
                      }
                    />
                  </View>

                  {selectedArticle.scores ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        gap: V3_SPACE.xs,
                      }}
                    >
                      <ScoreBox
                        label="ACC"
                        value={selectedArticle.scores.accuracy}
                      />
                      <ScoreBox
                        label="NEU"
                        value={selectedArticle.scores.neutrality}
                      />
                      <ScoreBox
                        label="SAF"
                        value={selectedArticle.scores.safety}
                      />
                      <ScoreBox
                        label="READ"
                        value={selectedArticle.scores.readability}
                      />
                    </View>
                  ) : null}

                  {(selectedArticle.flags ?? []).length > 0 ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        gap: V3_SPACE.xs,
                      }}
                    >
                      {selectedArticle.flags!.map((flag) => (
                        <V3Badge
                          key={flag}
                          label={getFlagShortLabel(flag)}
                          tone="pending"
                        />
                      ))}
                    </View>
                  ) : null}

                  <V3Text role="body" tone="muted">
                    {getWhyThisNeedsYouMessage(selectedArticle).sentence}
                  </V3Text>

                  {selectedArticle.auto_retried_complexity ? (
                    <V3Badge
                      label="WRITER AUTO-RETRIED FOR READABILITY"
                      tone="neutral"
                    />
                  ) : null}

                  {(selectedArticle.claims ?? []).length > 0 ? (
                    <View style={{ gap: V3_SPACE.xs, paddingTop: V3_SPACE.xs }}>
                      <V3Rule />
                      <V3Text role="kicker" tone="muted">
                        CLAIM-BY-CLAIM AUDIT
                      </V3Text>
                      {selectedArticle.claims!.map((c, idx) => {
                        const supported =
                          c.evidence.trim().toLowerCase() !== 'unsupported';
                        return (
                          <View
                            key={idx}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'flex-start',
                              justifyContent: 'space-between',
                              gap: V3_SPACE.sm,
                              paddingVertical: 4,
                            }}
                          >
                            <V3Text role="body" style={{ flex: 1 }}>
                              {c.claim}
                            </V3Text>
                            <V3Badge
                              label={supported ? 'GROUNDED' : 'UNSUPPORTED'}
                              tone={supported ? 'approved' : 'rejected'}
                            />
                          </View>
                        );
                      })}
                    </View>
                  ) : null}
                </V3Card>

                {/* 3. Source Text */}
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
                      SOURCE TEXT
                    </V3Text>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: V3_SPACE.xs,
                      }}
                    >
                      <V3Badge
                        label={
                          selectedArticle.used_fallback_snippet
                            ? 'RSS SNIPPET FALLBACK'
                            : 'EXTRACTED PUBLISHER TEXT'
                        }
                        tone={
                          selectedArticle.used_fallback_snippet
                            ? 'rejected'
                            : 'neutral'
                        }
                      />
                      {selectedArticle.original_url ? (
                        <V3Button
                          label="Open source ↗"
                          variant="outline"
                          size="sm"
                          onPress={() =>
                            void Linking.openURL(selectedArticle.original_url)
                          }
                        />
                      ) : null}
                    </View>
                  </View>

                  <V3Text role="body" style={{ lineHeight: 22 }}>
                    {selectedArticle.source_text ||
                      'No extracted source text stored for this article.'}
                  </V3Text>

                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'flex-end',
                    }}
                  >
                    <V3Button
                      label={
                        selectedArticle.source_checked
                          ? 'Source Checked ✓'
                          : 'Mark Source Checked'
                      }
                      variant="outline"
                      size="sm"
                      onPress={() =>
                        void onConfirmSourceChecked(
                          selectedArticle.id,
                          !selectedArticle.source_checked
                        )
                      }
                    />
                  </View>
                </V3Card>
              </>
            )}
          </ScrollView>
        </View>

        {/* RESIZE HANDLE 2 */}
        {isWide ? (
          <View
            {...(Platform.OS === 'web'
              ? ({
                  onMouseDown: (e: {
                    clientX: number;
                    preventDefault: () => void;
                  }) => {
                    e.preventDefault();
                    dragStateRef.current = {
                      divider: 2,
                      startX: e.clientX,
                      startWidths: colWidths,
                    };
                  },
                } as Record<string, unknown>)
              : {})}
            style={{
              width: 6,
              backgroundColor: V3_COLORS.border,
              alignItems: 'center',
              justifyContent: 'center',
              ...(Platform.OS === 'web'
                ? ({ cursor: 'col-resize', userSelect: 'none' } as Record<
                    string,
                    unknown
                  >)
                : {}),
            }}
          />
        ) : null}

        {/* COLUMN 3: Actions Toolbar + Final Preview */}
        <View
          style={{
            flex: 1,
            backgroundColor: V3_COLORS.canvas,
            minHeight: 0,
          }}
        >
          {/* Action Bar ABOVE Preview */}
          <View
            style={{
              backgroundColor: V3_COLORS.surface,
              borderBottomWidth: 1,
              borderBottomColor: V3_COLORS.border,
              paddingHorizontal: V3_SPACE.lg,
              paddingVertical: V3_SPACE.sm,
              gap: V3_SPACE.sm,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: V3_SPACE.xs,
              }}
            >
              {/* Two Arrow Buttons to Traverse Inbox */}
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
              >
                <V3Button
                  label="‹ Prev"
                  variant="outline"
                  size="sm"
                  disabled={!hasPrev}
                  onPress={goPrev}
                />
                <V3Button
                  label="Next ›"
                  variant="outline"
                  size="sm"
                  disabled={!hasNext}
                  onPress={goNext}
                />
                {selectedIndex >= 0 ? (
                  <V3Text role="mono" tone="muted">
                    {selectedIndex + 1}/{filteredArticles.length}
                  </V3Text>
                ) : null}
              </View>

              {/* Editorial Actions */}
              {selectedArticle ? (
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <V3Button
                    label="Rewrite / Summarize"
                    variant="outline"
                    size="sm"
                    disabled={busyAction !== null}
                    onPress={() => {
                      setShowRewritePanel((v) => !v);
                      setShowAltSourcePanel(false);
                    }}
                  />
                  <V3Button
                    label="Try Another Source"
                    variant="outline"
                    size="sm"
                    disabled={busyAction !== null}
                    onPress={() => {
                      setShowAltSourcePanel((v) => !v);
                      setShowRewritePanel(false);
                    }}
                  />
                  {selectedArticle.status === 'published' ? (
                    <V3Button
                      label="Unpublish"
                      variant="outline"
                      size="sm"
                      disabled={busyAction !== null}
                      onPress={() => void handleUnpublish()}
                    />
                  ) : null}
                  {selectedArticle.status !== 'rejected' ? (
                    <V3Button
                      label="Reject"
                      variant="danger"
                      size="sm"
                      disabled={busyAction !== null}
                      onPress={() => void handleReject()}
                    />
                  ) : null}
                  <V3Button
                    label={
                      selectedArticle.status === 'published'
                        ? 'Update Published'
                        : 'Approve'
                    }
                    variant="primary"
                    size="sm"
                    disabled={busyAction !== null}
                    onPress={() => void handleApprove()}
                  />
                </View>
              ) : null}
            </View>

            {/* Rewrite / Summarize Panel */}
            {showRewritePanel && selectedArticle ? (
              <View
                style={{
                  backgroundColor: V3_COLORS.surfaceWell,
                  borderWidth: 1,
                  borderColor: V3_COLORS.border,
                  padding: V3_SPACE.md,
                  gap: V3_SPACE.sm,
                }}
              >
                <View
                  style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}
                >
                  <V3Button
                    label="Verify & Fix Unsupported"
                    variant="dark"
                    size="sm"
                    disabled={busyAction !== null}
                    onPress={() =>
                      void runRegenerate({
                        redirectInstructions:
                          'Remove or rewrite any claim not directly supported by the source text. Keep strictly grounded.',
                      })
                    }
                  />
                  <V3Button
                    label="Simplify to Grade 6"
                    variant="outline"
                    size="sm"
                    disabled={busyAction !== null}
                    onPress={() =>
                      void runRegenerate({
                        readingLevel: 'grade 6',
                        redirectInstructions:
                          'Simplify vocabulary and sentence length strictly to Grade 6 reading level.',
                      })
                    }
                  />
                  <V3Button
                    label="Add Other Side"
                    variant="outline"
                    size="sm"
                    disabled={busyAction !== null}
                    onPress={() =>
                      void runRegenerate({
                        addOtherSide: true,
                        redirectInstructions:
                          'Add the opposing or alternative perspective from other outlets and cite clearly.',
                      })
                    }
                  />
                </View>

                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: V3_SPACE.xs,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <V3Input
                      value={rewritePrompt}
                      onChangeText={setRewritePrompt}
                      placeholder="Custom rewrite instruction..."
                    />
                  </View>
                  <V3Button
                    label={busyAction === 'regen' ? 'Running...' : 'Summarize'}
                    variant="primary"
                    size="sm"
                    disabled={busyAction !== null || !rewritePrompt.trim()}
                    onPress={() =>
                      void runRegenerate({
                        redirectInstructions: rewritePrompt.trim(),
                      })
                    }
                  />
                </View>
              </View>
            ) : null}

            {/* Try Another Source Panel */}
            {showAltSourcePanel && selectedArticle ? (
              <View
                style={{
                  backgroundColor: V3_COLORS.surfaceWell,
                  borderWidth: 1,
                  borderColor: V3_COLORS.border,
                  padding: V3_SPACE.md,
                  gap: V3_SPACE.sm,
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
                  <V3Button
                    label={
                      busyAction === 'regen'
                        ? 'Searching...'
                        : 'Auto-Find Alternate Outlet'
                    }
                    variant="dark"
                    size="sm"
                    disabled={busyAction !== null}
                    onPress={() =>
                      void runRegenerate({
                        tryAlternateSource: true,
                        redirectInstructions:
                          'Find an alternate outlet URL covering the same story, extract full text, and re-summarize.',
                      })
                    }
                  />
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: V3_SPACE.xs,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <V3Input
                      value={customSourceUrl}
                      onChangeText={setCustomSourceUrl}
                      placeholder="Paste alternate source URL (https://...)"
                      autoCapitalize="none"
                    />
                  </View>
                  <V3Button
                    label="Re-summarize"
                    variant="primary"
                    size="sm"
                    disabled={
                      busyAction !== null ||
                      !customSourceUrl.trim().startsWith('http')
                    }
                    onPress={() =>
                      void runRegenerate({
                        customSourceUrl: customSourceUrl.trim(),
                        redirectInstructions:
                          'Extract full article from the editor-provided source URL and rewrite/verify strictly against it.',
                      })
                    }
                  />
                </View>
              </View>
            ) : null}

            {feedback ? (
              <V3Text role="mono" tone="accent">
                {feedback}
              </V3Text>
            ) : null}
          </View>

          {/* Preview Body */}
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: V3_SPACE.lg, gap: V3_SPACE.md }}
          >
            {!selectedArticle ? (
              <V3Text role="body" tone="muted">
                Select a story from the inbox to preview and review it.
              </V3Text>
            ) : (
              <>
                {/* Live Agent Regeneration Progress & Diff Preview */}
                {liveSteps.length > 0 || regenPreview ? (
                  <V3Card
                    variant="filled"
                    style={{
                      backgroundColor: V3_COLORS.surfaceWell,
                      gap: V3_SPACE.sm,
                    }}
                  >
                    <V3Text role="kicker" tone="accent">
                      AI REWRITE PREVIEW
                    </V3Text>
                    {liveSteps.map((s, i) => (
                      <V3Text key={i} role="mono" tone="muted">
                        • {s.message}
                      </V3Text>
                    ))}
                    {regenPreview ? (
                      <View style={{ gap: V3_SPACE.sm, paddingTop: 4 }}>
                        <V3Rule />
                        <V3Text role="headline">
                          {regenPreview.after.ai_headline}
                        </V3Text>
                        <V3Text role="body">
                          {regenPreview.after.ai_summary}
                        </V3Text>
                        <View
                          style={{
                            flexDirection: 'row',
                            gap: V3_SPACE.sm,
                            justifyContent: 'flex-end',
                          }}
                        >
                          <V3Button
                            label="Discard"
                            variant="outline"
                            size="sm"
                            onPress={() => {
                              setRegenPreview(null);
                              setLiveSteps([]);
                            }}
                          />
                          <V3Button
                            label="Accept & Apply"
                            variant="primary"
                            size="sm"
                            disabled={busyAction !== null}
                            onPress={() => void handleAcceptRegen()}
                          />
                        </View>
                      </View>
                    ) : null}
                  </V3Card>
                ) : null}

                {/* Story Card Preview */}
                <V3Card variant="outlined" style={{ padding: 0, overflow: 'hidden' }}>
                  <View style={{ position: 'relative' }}>
                    {selectedArticle.image_url ? (
                      <Image
                        source={{ uri: selectedArticle.image_url }}
                        style={{ width: '100%', height: 180 }}
                        contentFit="cover"
                      />
                    ) : (
                      <View style={{ height: 140, overflow: 'hidden' }}>
                        <TopicPatternBanner topic={selectedArticle.topic} />
                      </View>
                    )}
                    <View
                      style={{
                        position: 'absolute',
                        right: V3_SPACE.sm,
                        bottom: V3_SPACE.sm,
                      }}
                    >
                      <V3Button
                        label={editingPhoto ? 'Close Photo' : 'Edit Photo'}
                        variant="dark"
                        size="sm"
                        onPress={() => {
                          if (!editingPhoto) {
                            setImageUrlInput(selectedArticle.image_url ?? '');
                            setWikiQuery(
                              selectedArticle.ai_headline ||
                                selectedArticle.topic ||
                                ''
                            );
                          }
                          setEditingPhoto((v) => !v);
                        }}
                      />
                    </View>
                  </View>

                  {editingPhoto ? (
                    <View
                      style={{
                        backgroundColor: V3_COLORS.surfaceWell,
                        borderBottomWidth: 1,
                        borderBottomColor: V3_COLORS.border,
                        padding: V3_SPACE.md,
                        gap: V3_SPACE.sm,
                      }}
                    >
                      <V3Text role="kicker" tone="accent">
                        IMAGE URL OR WIKIMEDIA COMMONS
                      </V3Text>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: V3_SPACE.xs,
                        }}
                      >
                        <View style={{ flex: 1 }}>
                          <V3Input
                            value={imageUrlInput}
                            onChangeText={setImageUrlInput}
                            placeholder="https://... (paste image URL)"
                            autoCapitalize="none"
                          />
                        </View>
                        <V3Button
                          label="Apply URL"
                          variant="primary"
                          size="sm"
                          disabled={
                            busyAction !== null ||
                            !imageUrlInput.trim().startsWith('http')
                          }
                          onPress={() =>
                            void handleApplyPhoto(imageUrlInput.trim())
                          }
                        />
                        {selectedArticle.image_url ? (
                          <V3Button
                            label="Remove"
                            variant="danger"
                            size="sm"
                            disabled={busyAction !== null}
                            onPress={() => void handleApplyPhoto(null)}
                          />
                        ) : null}
                      </View>

                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: V3_SPACE.xs,
                        }}
                      >
                        <View style={{ flex: 1 }}>
                          <V3Input
                            value={wikiQuery}
                            onChangeText={setWikiQuery}
                            onSubmitEditing={() => void handleSearchWiki()}
                            placeholder="Search Wikimedia Commons photos..."
                          />
                        </View>
                        <V3Button
                          label={wikiLoading ? 'Searching...' : 'Search Wikimedia'}
                          variant="dark"
                          size="sm"
                          disabled={wikiLoading || !wikiQuery.trim()}
                          onPress={() => void handleSearchWiki()}
                        />
                      </View>

                      {wikiResults.length > 0 ? (
                        <View
                          style={{
                            flexDirection: 'row',
                            flexWrap: 'wrap',
                            gap: V3_SPACE.xs,
                          }}
                        >
                          {wikiResults.map((photo) => (
                            <Pressable
                              key={photo.pageId}
                              onPress={() =>
                                void handleApplyPhoto(photo.fullUrl)
                              }
                              style={{
                                width: 92,
                                borderWidth: 1,
                                borderColor: V3_COLORS.border,
                                backgroundColor: V3_COLORS.surface,
                                overflow: 'hidden',
                              }}
                            >
                              <Image
                                source={{ uri: photo.thumbUrl }}
                                style={{ width: 92, height: 64 }}
                                contentFit="cover"
                              />
                              <V3Text
                                role="mono"
                                numberOfLines={1}
                                style={{ fontSize: 10, padding: 4 }}
                              >
                                {photo.title}
                              </V3Text>
                            </Pressable>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  <View style={{ padding: V3_SPACE.lg, gap: V3_SPACE.md }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <V3Text role="kicker" tone="muted">
                        {(selectedArticle.topic || 'WORLD').toUpperCase()} ·{' '}
                        {formatEditionDate(selectedArticle.date).toUpperCase()}
                      </V3Text>
                      <V3Button
                        label={editingText ? 'Cancel Edit' : 'Edit Text'}
                        variant="outline"
                        size="sm"
                        onPress={() => {
                          if (!editingText) {
                            setDraftHeadline(selectedArticle.ai_headline || '');
                            setDraftSummary(selectedArticle.ai_summary || '');
                          }
                          setEditingText((v) => !v);
                        }}
                      />
                    </View>

                    {editingText ? (
                      <View style={{ gap: V3_SPACE.sm }}>
                        <V3Input
                          value={draftHeadline}
                          onChangeText={setDraftHeadline}
                          placeholder="Headline"
                        />
                        <V3Input
                          value={draftSummary}
                          onChangeText={setDraftSummary}
                          placeholder="Summary"
                          multiline
                          style={{ minHeight: 110, textAlignVertical: 'top' }}
                        />
                        <View style={{ alignItems: 'flex-end' }}>
                          <V3Button
                            label={busyAction === 'save' ? 'Saving...' : 'Save Text'}
                            variant="primary"
                            size="sm"
                            disabled={busyAction !== null}
                            onPress={() => void handleSaveText()}
                          />
                        </View>
                      </View>
                    ) : (
                      <>
                        <V3Text role="title" style={{ fontSize: 22, lineHeight: 28 }}>
                          {selectedArticle.ai_headline}
                        </V3Text>

                        <View style={{ gap: V3_SPACE.sm }}>
                          {summarySentences.map((sentence, idx) => {
                            const isUnsupported = unsupportedClaims.has(
                              sentence.trim().toLowerCase()
                            );
                            return (
                              <View
                                key={idx}
                                style={
                                  isUnsupported
                                    ? {
                                        backgroundColor: V3_COLORS.dangerSoft,
                                        padding: V3_SPACE.sm,
                                        borderLeftWidth: 3,
                                        borderLeftColor: V3_COLORS.danger,
                                        gap: 4,
                                      }
                                    : undefined
                                }
                              >
                                <V3Text role="body" style={{ lineHeight: 22 }}>
                                  {sentence}
                                </V3Text>
                                {isUnsupported ? (
                                  <V3Text role="kicker" tone="danger">
                                    UNSUPPORTED IN SOURCE
                                  </V3Text>
                                ) : null}
                              </View>
                            );
                          })}
                        </View>
                      </>
                    )}

                    {selectedArticle.ai_explanation ? (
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
                          {selectedArticle.ai_explanation}
                        </V3Text>
                      </View>
                    ) : null}

                    <V3Rule />

                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <V3Text role="mono" tone="muted">
                        SOURCE: {getSourceLabel(selectedArticle)}
                      </V3Text>
                      {selectedArticle.original_url ? (
                        <V3Button
                          label="Open source ↗"
                          variant="outline"
                          size="sm"
                          onPress={() =>
                            void Linking.openURL(selectedArticle.original_url)
                          }
                        />
                      ) : null}
                    </View>
                  </View>
                </V3Card>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </View>
  );
}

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
  acceptRegeneratedDraft,
  LOCKED_CORE_SUMMARY,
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
  getFlagPlainReason,
  getFlagShortLabel,
  getWhyThisNeedsYouMessage,
  isSnippetOnlyUnverified,
} from '@/lib/editorialLabels';
import {
  searchWikimediaCommonsPhotos,
  type WikimediaPhotoResult,
} from '@/lib/wikimediaCommons';
import type {
  Article,
  ArticleFlag,
  ArticleRevision,
  ReadingLevel,
} from '@/types/article';
import {
  V3Badge,
  V3Button,
  V3Card,
  V3Input,
  V3Rule,
  V3Text,
  type V3BadgeTone,
} from './primitives';
import { V3_COLORS, V3_RADII, V3_SPACE, V3_TYPE } from './tokens';

interface StoryDetailDrawerV3Props {
  article: Article | null;
  adminUid: string;
  hasPrev: boolean;
  hasNext: boolean;
  getIdToken: () => Promise<string>;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onSaveChanges: (
    id: string,
    headline: string,
    summary: string,
    imageUrl?: string | null
  ) => Promise<void>;
  onApprove: (
    id: string,
    headline: string,
    summary: string,
    adminUid: string,
    imageUrl?: string | null
  ) => Promise<void>;
  onReject: (id: string, reason?: string) => Promise<void>;
  onUnpublish?: (id: string) => Promise<void>;
  onConfirmSourceChecked?: (id: string, checked: boolean) => Promise<void>;
}

const READING_LEVELS: ReadingLevel[] = [
  'grade 4',
  'grade 5',
  'grade 6',
  'grade 7',
  'grade 8',
];

const WORD_TARGETS = [40, 50, 60, 75, 90] as const;

function getStatusBadgeProps(article: Article): {
  label: string;
  tone: V3BadgeTone;
} {
  if (article.status === 'published') {
    return { label: 'PUBLISHED', tone: 'approved' };
  }
  if (article.status === 'rejected') {
    return { label: 'REJECTED', tone: 'rejected' };
  }
  const state = getEditorialState(article);
  if (state === 'Ready to approve') return { label: 'READY TO APPROVE', tone: 'approved' };
  if (state === 'Needs a check') return { label: 'NEEDS A CHECK', tone: 'pending' };
  return { label: 'COULD NOT VERIFY', tone: 'rejected' };
}

function getScoreTone(score: number): 'accent' | 'warning' | 'danger' {
  if (score >= 85) return 'accent';
  if (score >= 65) return 'warning';
  return 'danger';
}

function ReasoningBulletList({
  text,
  tone = 'muted',
}: {
  text: string;
  tone?: 'ink' | 'muted';
}) {
  const items = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (items.length <= 1) {
    return (
      <V3Text role="body" tone={tone}>
        {text}
      </V3Text>
    );
  }

  return (
    <View style={{ gap: V3_SPACE.xs }}>
      {items.map((item, idx) => (
        <View
          key={`${idx}-${item.slice(0, 12)}`}
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: V3_SPACE.sm,
          }}
        >
          <V3Text role="body" tone={tone}>
            •
          </V3Text>
          <V3Text role="body" tone={tone} style={{ flex: 1 }}>
            {item}
          </V3Text>
        </View>
      ))}
    </View>
  );
}

export function StoryDetailDrawerV3(props: StoryDetailDrawerV3Props) {
  const { height: windowHeight } = useWindowDimensions();
  const minHeight = 280;
  const maxHeight = Math.max(minHeight, windowHeight - 40);
  const [drawerHeight, setDrawerHeight] = useState<number>(() =>
    Math.min(maxHeight, Math.max(minHeight, Math.round(windowHeight * 0.75)))
  );

  const clampedHeight = Math.min(maxHeight, Math.max(minHeight, drawerHeight));
  const dragStartRef = useRef<{ startY: number; startHeight: number } | null>(
    null
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragStartRef.current) return;
      const deltaY = dragStartRef.current.startY - e.clientY;
      setDrawerHeight(
        Math.min(
          maxHeight,
          Math.max(minHeight, dragStartRef.current.startHeight + deltaY)
        )
      );
    };

    const handleMouseUp = () => {
      dragStartRef.current = null;
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [maxHeight, minHeight]);

  if (!props.article) return null;

  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 50,
        justifyContent: 'flex-end',
      }}
    >
      {/* Backdrop above bottom drawer */}
      <Pressable
        onPress={props.onClose}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(18, 24, 20, 0.28)',
        }}
      />

      {/* Resizable Bottom Drawer */}
      <View
        style={{
          height: clampedHeight,
          width: '100%',
          backgroundColor: V3_COLORS.canvas,
          borderTopWidth: 2,
          borderTopColor: V3_COLORS.ruleStrong,
          overflow: 'hidden',
        }}
      >
        {/* Drag Handle for Height Adjustment */}
        <View
          onStartShouldSetResponder={() => Platform.OS !== 'web'}
          onMoveShouldSetResponder={() => Platform.OS !== 'web'}
          onResponderGrant={(e) => {
            dragStartRef.current = {
              startY: e.nativeEvent.pageY,
              startHeight: clampedHeight,
            };
          }}
          onResponderMove={(e) => {
            if (!dragStartRef.current) return;
            const deltaY = dragStartRef.current.startY - e.nativeEvent.pageY;
            setDrawerHeight(
              Math.min(
                maxHeight,
                Math.max(minHeight, dragStartRef.current.startHeight + deltaY)
              )
            );
          }}
          onResponderRelease={() => {
            dragStartRef.current = null;
          }}
          {...(Platform.OS === 'web'
            ? ({
                onMouseDown: (e: { clientY: number; preventDefault: () => void }) => {
                  e.preventDefault();
                  dragStartRef.current = {
                    startY: e.clientY,
                    startHeight: clampedHeight,
                  };
                },
              } as Record<string, unknown>)
            : {})}
          style={{
            height: 18,
            width: '100%',
            backgroundColor: V3_COLORS.surface,
            alignItems: 'center',
            justifyContent: 'center',
            borderBottomWidth: 1,
            borderBottomColor: V3_COLORS.border,
            ...(Platform.OS === 'web'
              ? ({ cursor: 'ns-resize', userSelect: 'none' } as Record<
                  string,
                  unknown
                >)
              : {}),
          }}
        >
          <View
            style={{
              width: 44,
              height: 4,
              borderRadius: V3_RADII.control,
              backgroundColor: V3_COLORS.border,
            }}
          />
        </View>

        <StoryDetailContent
          key={props.article.id}
          {...props}
          article={props.article}
        />
      </View>
    </View>
  );
}

interface StoryDetailContentProps
  extends Omit<StoryDetailDrawerV3Props, 'article'> {
  article: Article;
}

function StoryDetailContent({
  article,
  adminUid,
  hasPrev,
  hasNext,
  getIdToken,
  onPrev,
  onNext,
  onClose,
  onSaveChanges,
  onApprove,
  onReject,
  onUnpublish,
  onConfirmSourceChecked,
}: StoryDetailContentProps) {
  const [headline, setHeadline] = useState(article.ai_headline);
  const [summary, setSummary] = useState(article.ai_summary);
  const [imageUrl, setImageUrl] = useState(article.image_url ?? '');
  const [editingDraftText, setEditingDraftText] = useState(false);
  const [editingPhotoUrl, setEditingPhotoUrl] = useState(false);
  const [imagePreviewError, setImagePreviewError] = useState(false);
  const [wikiQuery, setWikiQuery] = useState('');
  const [wikiResults, setWikiResults] = useState<WikimediaPhotoResult[]>([]);
  const [wikiSearching, setWikiSearching] = useState(false);
  const [wikiError, setWikiError] = useState<string | null>(null);
  const [wikiSearchedOnce, setWikiSearchedOnce] = useState(false);
  const [busyAction, setBusyAction] = useState<
    | 'save'
    | 'approve'
    | 'reject'
    | 'unpublish'
    | 'regen'
    | 'accept-regen'
    | null
  >(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [showCustomSteer, setShowCustomSteer] = useState(false);
  const [customSourceUrl, setCustomSourceUrl] = useState('');
  const [regenLevel, setRegenLevel] = useState<ReadingLevel>(
    (article.instructions_snapshot?.reading_level as ReadingLevel) || 'grade 6'
  );
  const [regenWords, setRegenWords] = useState<number>(
    article.instructions_snapshot?.target_summary_words || 60
  );
  const [regenRedirect, setRegenRedirect] = useState('');
  const [regenPreview, setRegenPreview] = useState<RegenerateResponse | null>(
    null
  );
  const [liveSteps, setLiveSteps] = useState<RegenerateProgressEvent[]>([]);
  const [activeGoal, setActiveGoal] = useState<string | null>(null);

  const { width: windowWidth } = useWindowDimensions();
  const isThreeCol = windowWidth >= 1024;
  const centerColWidth = windowWidth >= 1240 ? 380 : 340;

  const [localSourceChecked, setLocalSourceChecked] = useState(
    Boolean(article.source_checked)
  );
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showRevisions, setShowRevisions] = useState(false);

  const unsupportedClaims = useMemo(
    () =>
      (article.claims ?? []).filter(
        (c) => c.evidence.trim().toLowerCase() === 'unsupported'
      ),
    [article.claims]
  );

  const sentenceMappings = useMemo(() => {
    const sentences = summary
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const claims = article.claims ?? [];
    const unverifiedSnippet = isSnippetOnlyUnverified(article);

    // Map each unsupported claim to its best-matching sentence so it is never hidden by another claim
    const unsupportedBySentence = new Map<number, string>();
    for (const c of unsupportedClaims) {
      const cWords = c.claim
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 3);
      let bestSentIdx = -1;
      let bestSentHits = 0;
      sentences.forEach((s, sIdx) => {
        const sLower = s.toLowerCase();
        const hits = cWords.filter((w) => sLower.includes(w)).length;
        if (hits > bestSentHits) {
          bestSentHits = hits;
          bestSentIdx = sIdx;
        }
      });
      if (bestSentIdx >= 0 && bestSentHits >= 2) {
        unsupportedBySentence.set(bestSentIdx, c.claim);
      }
    }

    return sentences.map((sentence, idx) => {
      const words = sentence
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 3);
      let bestClaim = claims[idx] ?? null;
      let bestHits = 0;

      for (const c of claims) {
        const cl = c.claim.toLowerCase();
        const hits = words.filter((w) => cl.includes(w)).length;
        if (hits > bestHits) {
          bestHits = hits;
          bestClaim = c;
        }
      }

      const mappedUnsupported = unsupportedBySentence.get(idx);
      const evidenceQuote = mappedUnsupported
        ? 'unsupported'
        : bestClaim?.evidence?.trim() || '';
      const isExplicitlyUnsupported =
        Boolean(mappedUnsupported) ||
        evidenceQuote.toLowerCase() === 'unsupported';
      const status: 'supported' | 'unsupported' | 'unverified' =
        isExplicitlyUnsupported
          ? 'unsupported'
          : unverifiedSnippet || !evidenceQuote
            ? 'unverified'
            : 'supported';

      return {
        idx,
        sentence,
        evidenceQuote,
        status,
      };
    });
  }, [article, summary, unsupportedClaims]);

  const [selectedSentenceIdx, setSelectedSentenceIdx] = useState<number | null>(
    () => {
      const firstUnsupported = sentenceMappings.findIndex(
        (m) => m.status === 'unsupported'
      );
      return firstUnsupported >= 0 ? firstUnsupported : 0;
    }
  );

  const sourceSegments = useMemo(() => {
    const rawSource = (article.source_text || '').trim();
    if (!rawSource) return [];

    const activeMap =
      selectedSentenceIdx !== null
        ? sentenceMappings[selectedSentenceIdx]
        : null;
    const quoteToMatch = activeMap?.evidenceQuote?.toLowerCase().trim() || '';
    const quoteTokens = quoteToMatch
      .split(/\W+/)
      .filter((w) => w.length > 4);

    const paragraphs = rawSource
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);

    const segments: { text: string; highlighted: boolean }[] = [];
    for (const para of paragraphs) {
      const sents = para
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const s of sents) {
        const sLower = s.toLowerCase();
        let highlighted = false;
        if (
          quoteToMatch &&
          quoteToMatch !== 'unsupported' &&
          quoteToMatch.length > 12
        ) {
          if (
            sLower.includes(quoteToMatch.slice(0, 32)) ||
            quoteToMatch.includes(sLower.slice(0, 32))
          ) {
            highlighted = true;
          } else if (quoteTokens.length >= 3) {
            const shared = quoteTokens.filter((t) => sLower.includes(t)).length;
            if (shared >= Math.ceil(quoteTokens.length * 0.6)) {
              highlighted = true;
            }
          }
        }
        segments.push({ text: s, highlighted });
      }
    }
    return segments;
  }, [article, selectedSentenceIdx, sentenceMappings]);

  const trimmedImageUrl = imageUrl.trim();
  const isValidImageUrl =
    trimmedImageUrl === '' ||
    trimmedImageUrl.startsWith('http://') ||
    trimmedImageUrl.startsWith('https://');
  const normalizedImageUrl = trimmedImageUrl || null;
  const imageChanged = normalizedImageUrl !== (article.image_url ?? null);
  const previewImageUri =
    trimmedImageUrl && isValidImageUrl && !imagePreviewError
      ? trimmedImageUrl
      : null;

  const isDirty =
    headline.trim() !== article.ai_headline.trim() ||
    summary.trim() !== article.ai_summary.trim() ||
    imageChanged;

  const editorialState = getEditorialState(article);
  const whyNeedsYou = getWhyThisNeedsYouMessage(article);
  const snippetUnverified = isSnippetOnlyUnverified(article);
  const requiresPreFlightCheck = editorialState === 'Could not verify';
  const canApproveNow = !requiresPreFlightCheck || localSourceChecked;

  const snapshot = article.instructions_snapshot;
  const traceSteps = article.pipeline_trace ?? [];
  const statusBadge = getStatusBadgeProps(article);
  const flags = article.flags ?? [];

  const fetcherStep = traceSteps.find(
    (s) => s.step === 'fetch' || s.step === 'select' || s.step === 'extract'
  );
  const summarizerStep = traceSteps.find((s) => s.step === 'summarize');
  const judgeStep = traceSteps.find((s) => s.step === 'judge');

  const activeMapping =
    selectedSentenceIdx !== null ? sentenceMappings[selectedSentenceIdx] : null;

  const accuracyScore = article.scores?.accuracy ?? article.confidence_score;
  const neutralityScore =
    article.scores?.neutrality ?? article.confidence_score;
  const safetyScore = article.scores?.safety ?? article.confidence_score;
  const readabilityScore =
    article.scores?.readability ?? article.confidence_score;

  const handleToggleSourceCheck = async () => {
    const next = !localSourceChecked;
    setLocalSourceChecked(next);
    if (onConfirmSourceChecked) {
      try {
        await onConfirmSourceChecked(article.id, next);
      } catch {
        // Ignore persistence error if offline
      }
    }
  };

  const handleWikiSearch = async () => {
    const q = wikiQuery.trim();
    if (!q || wikiSearching) return;
    setWikiSearching(true);
    setWikiError(null);
    setWikiSearchedOnce(true);
    try {
      const results = await searchWikimediaCommonsPhotos(q);
      setWikiResults(results);
    } catch (err) {
      setWikiError(
        err instanceof Error ? err.message : 'Wikimedia search failed.'
      );
    } finally {
      setWikiSearching(false);
    }
  };

  const handleSave = async () => {
    if (!isValidImageUrl) {
      setFeedback('Photo URL must start with http:// or https://');
      return;
    }
    setBusyAction('save');
    setFeedback(null);
    try {
      await onSaveChanges(
        article.id,
        headline,
        summary,
        imageChanged ? normalizedImageUrl : undefined
      );
      setFeedback('Changes saved.');
      setEditingDraftText(false);
      setEditingPhotoUrl(false);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Failed to save changes.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleApprove = async () => {
    if (!canApproveNow) return;
    if (!isValidImageUrl) {
      setFeedback('Photo URL must start with http:// or https://');
      return;
    }
    setBusyAction('approve');
    setFeedback(null);
    try {
      await onApprove(
        article.id,
        headline,
        summary,
        adminUid,
        imageChanged ? normalizedImageUrl : undefined
      );
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Failed to approve article.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleReject = async () => {
    setBusyAction('reject');
    setFeedback(null);
    try {
      await onReject(article.id);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Failed to reject article.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnpublish = async () => {
    if (!onUnpublish) return;
    setBusyAction('unpublish');
    setFeedback(null);
    try {
      await onUnpublish(article.id);
      setFeedback('Story unpublished and returned to review queue.');
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Failed to unpublish story.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunAgentAction = async (options: {
    goal?: string;
    redirectInstructions: string;
    readingLevel?: ReadingLevel;
    tryAlternateSource?: boolean;
    customSourceUrl?: string;
    addOtherSide?: boolean;
  }) => {
    const resolvedGoal =
      options.goal ||
      (options.customSourceUrl
        ? `Extract full article from ${options.customSourceUrl} and verify all claims.`
        : options.addOtherSide
          ? 'Search other outlets for opposing views, draft a balanced sentence, and cite the source.'
          : options.tryAlternateSource
            ? 'Find an alternate outlet URL and extract full article text.'
            : options.redirectInstructions.trim() ||
              'Rewrite and verify the draft against the source text.');

    setBusyAction('regen');
    setFeedback(null);
    setRegenPreview(null);
    setLiveSteps([]);
    setActiveGoal(resolvedGoal);
    if (options.readingLevel) {
      setRegenLevel(options.readingLevel);
    }
    setRegenRedirect(options.redirectInstructions);
    try {
      const token = await getIdToken();
      const result = await regenerateDraftRequest({
        articleId: article.id,
        readingLevel: options.readingLevel ?? regenLevel,
        targetSummaryWords: regenWords,
        redirectInstructions: options.redirectInstructions,
        tryAlternateSource: options.tryAlternateSource,
        customSourceUrl: options.customSourceUrl,
        addOtherSide: options.addOtherSide,
        idToken: token,
        onProgress: (ev) => setLiveSteps((prev) => [...prev, ev]),
      });
      setRegenPreview(result);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Failed to run agent action.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const trimmedCustomSourceUrl = customSourceUrl.trim();
  const isValidCustomSourceUrl =
    trimmedCustomSourceUrl.startsWith('http://') ||
    trimmedCustomSourceUrl.startsWith('https://');

  const handleSubmitCustomSource = () => {
    if (busyAction !== null || !isValidCustomSourceUrl) return;
    void handleRunAgentAction({
      customSourceUrl: trimmedCustomSourceUrl,
      redirectInstructions:
        'Extract the full article from the editor-provided source URL and rewrite/verify all claims strictly against it.',
    });
  };

  const handleAcceptRegenerated = async () => {
    if (!regenPreview) return;
    setBusyAction('accept-regen');
    setFeedback(null);
    const photoUpdated = Boolean(
      regenPreview.after.image_url &&
        regenPreview.after.image_url !== article.image_url
    );
    try {
      await acceptRegeneratedDraft(article.id, regenPreview, article);
      setHeadline(regenPreview.after.ai_headline);
      setSummary(regenPreview.after.ai_summary);
      if (regenPreview.after.image_url) {
        setImageUrl(regenPreview.after.image_url);
        setImagePreviewError(false);
      }
      setRegenPreview(null);
      setLiveSteps([]);
      setActiveGoal(null);
      setRegenRedirect('');
      setCustomSourceUrl('');
      setFeedback(
        photoUpdated
          ? 'Updated draft, photo & verification applied.'
          : 'Updated draft & verification applied.'
      );
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : 'Failed to apply regenerated draft.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      {/* Drawer Header with Navigation & All Decision Actions */}
      <View
        style={{
          backgroundColor: V3_COLORS.surface,
          borderBottomWidth: 1,
          borderBottomColor: V3_COLORS.border,
          paddingHorizontal: V3_SPACE.xxl,
          paddingVertical: V3_SPACE.md,
        }}
      >
        <View
          style={{
            maxWidth: 1520,
            width: '100%',
            alignSelf: 'center',
            gap: V3_SPACE.sm,
          }}
        >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: V3_SPACE.md,
            flexWrap: 'wrap',
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: V3_SPACE.sm,
              flexWrap: 'wrap',
            }}
          >
            <V3Button
              label="✕ Close"
              variant="outline"
              size="sm"
              onPress={onClose}
            />
            <V3Button
              label="‹ Prev"
              variant="outline"
              size="sm"
              disabled={!hasPrev}
              onPress={onPrev}
            />
            <V3Button
              label="Next ›"
              variant="outline"
              size="sm"
              disabled={!hasNext}
              onPress={onNext}
            />
            <V3Button
              label="Open source ↗"
              variant="outline"
              size="sm"
              onPress={() => Linking.openURL(article.original_url)}
            />
            <V3Badge label={statusBadge.label} tone={statusBadge.tone} />
            {article.sensitive ? (
              <V3Badge label="SENSITIVE" tone="neutral" />
            ) : null}
            {article.prompt_version ? (
              <V3Badge
                label={`POLICY ${article.prompt_version.toUpperCase()}`}
                tone="neutral"
              />
            ) : null}
          </View>

          {/* All Decision Action Items on the Header */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: V3_SPACE.sm,
              flexWrap: 'wrap',
            }}
          >
            <V3Button
              label={article.status === 'rejected' ? 'Rejected' : 'Reject'}
              variant="danger"
              size="sm"
              disabled={busyAction !== null || article.status === 'rejected'}
              onPress={() => void handleReject()}
            />

            {article.status === 'published' && onUnpublish ? (
              <V3Button
                label="Unpublish"
                variant="outline"
                size="sm"
                disabled={busyAction !== null}
                onPress={() => void handleUnpublish()}
              />
            ) : null}

            {isDirty || editingDraftText ? (
              <V3Button
                label="Save Changes"
                variant="outline"
                size="sm"
                disabled={busyAction !== null}
                onPress={() => void handleSave()}
              />
            ) : null}

            <V3Button
              label={
                article.status === 'published'
                  ? 'Update Published'
                  : 'Approve & Publish'
              }
              variant="primary"
              size="sm"
              disabled={busyAction !== null || !canApproveNow}
              onPress={() => void handleApprove()}
            />
          </View>
        </View>

        {requiresPreFlightCheck && article.status !== 'published' ? (
          <Pressable
            onPress={() => void handleToggleSourceCheck()}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: V3_SPACE.sm,
              paddingTop: V3_SPACE.xs,
            }}
          >
            <View
              style={{
                width: 18,
                height: 18,
                borderRadius: V3_RADII.sharp,
                borderWidth: 1.5,
                borderColor: localSourceChecked
                  ? V3_COLORS.accent
                  : V3_COLORS.danger,
                backgroundColor: localSourceChecked
                  ? V3_COLORS.accent
                  : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {localSourceChecked ? (
                <V3Text role="mono" weight="700" tone="inverse">
                  ✓
                </V3Text>
              ) : null}
            </View>
            <V3Text
              role="mono"
              weight="600"
              tone={localSourceChecked ? 'ink' : 'danger'}
            >
              I checked this against the source (required to approve &ldquo;Could
              not verify&rdquo; stories)
            </V3Text>
          </Pressable>
        ) : null}
        </View>
      </View>

      {/* Main Scrollable Workspace */}
      <ScrollView
        style={{ flex: 1, minHeight: 0 }}
        contentContainerStyle={{
          maxWidth: 1520,
          width: '100%',
          alignSelf: 'center',
          paddingHorizontal: V3_SPACE.xxl,
          paddingVertical: V3_SPACE.xl,
          paddingBottom: V3_SPACE.xxl * 2,
        }}
      >
        <View
          style={{
            flexDirection: isThreeCol ? 'row' : 'column',
            alignItems: 'flex-start',
            gap: V3_SPACE.xl,
          }}
        >
          {/* LEFT COLUMN: Source Text */}
          <View
            style={{
              flex: isThreeCol ? 1 : undefined,
              minWidth: 0,
              width: isThreeCol ? undefined : '100%',
              gap: V3_SPACE.md,
            }}
          >
            {/* Source Text Card */}
            <V3Card variant="outlined" padding="lg" style={{ gap: V3_SPACE.md }}>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: V3_SPACE.xs,
                }}
              >
                <V3Text role="kicker">SOURCE TEXT</V3Text>
                <V3Text role="mono" tone="subtle">
                  {snippetUnverified
                    ? 'FALLBACK RSS SNIPPET'
                    : 'EXTRACTED PUBLISHER TEXT'}
                </V3Text>
              </View>

              <V3Rule />

              {activeMapping?.status === 'unsupported' ? (
                <V3Text role="body" tone="danger" weight="600">
                  No direct quote found in the source text for the selected
                  sentence.
                </V3Text>
              ) : null}

              <ScrollView
                showsVerticalScrollIndicator
                nestedScrollEnabled
                style={{ maxHeight: isThreeCol ? 680 : 380 }}
                contentContainerStyle={{
                  gap: V3_SPACE.sm,
                  paddingRight: V3_SPACE.sm,
                }}
              >
                {sourceSegments.length === 0 ? (
                  <V3Text role="body" tone="muted">
                    No source text stored for this story. Click &ldquo;Open
                    source ↗&rdquo; above to read the original article.
                  </V3Text>
                ) : (
                  sourceSegments.map((seg, idx) => (
                    <View
                      key={idx}
                      style={{
                        paddingHorizontal: seg.highlighted ? V3_SPACE.md : 0,
                        paddingVertical: seg.highlighted ? V3_SPACE.xs : 0,
                        backgroundColor: seg.highlighted
                          ? V3_COLORS.accentSoft
                          : 'transparent',
                        borderLeftWidth: seg.highlighted ? 2 : 0,
                        borderLeftColor: seg.highlighted
                          ? V3_COLORS.accent
                          : 'transparent',
                      }}
                    >
                      <V3Text
                        role="body"
                        weight={seg.highlighted ? '600' : '400'}
                        tone={seg.highlighted ? 'ink' : 'muted'}
                      >
                        {seg.text}
                      </V3Text>
                    </View>
                  ))
                )}
              </ScrollView>
            </V3Card>
          </View>

          {/* CENTER COLUMN: Mobile News Card Preview (Front + HR + Back, no flipping) */}
          <View
            style={{
              width: isThreeCol ? centerColWidth : '100%',
              maxWidth: isThreeCol ? centerColWidth : 480,
              alignSelf: isThreeCol ? 'flex-start' : 'center',
              backgroundColor: V3_COLORS.surface,
              borderRadius: 20,
              borderWidth: 1,
              borderColor: V3_COLORS.border,
              overflow: 'hidden',
            }}
          >
            {/* Card Hero Image / Topic Banner */}
            <View
              style={{
                height: 180,
                width: '100%',
                backgroundColor: V3_COLORS.surfaceWell,
                position: 'relative',
              }}
            >
              {previewImageUri ? (
                <Image
                  source={{ uri: previewImageUri }}
                  style={{ width: '100%', height: '100%' }}
                  contentFit="cover"
                  onError={() => setImagePreviewError(true)}
                />
              ) : (
                <TopicPatternBanner topic={article.topic} />
              )}
              <View
                style={{
                  position: 'absolute',
                  right: V3_SPACE.sm,
                  bottom: V3_SPACE.sm,
                  backgroundColor: V3_COLORS.surface,
                  borderRadius: V3_RADII.control,
                }}
              >
                <V3Button
                  label={
                    editingPhotoUrl
                      ? 'Done'
                      : trimmedImageUrl
                        ? 'Edit photo'
                        : 'Add photo URL'
                  }
                  variant="outline"
                  size="sm"
                  onPress={() => setEditingPhotoUrl((v) => !v)}
                />
              </View>
            </View>

            {editingPhotoUrl ? (
              <View
                style={{
                  paddingHorizontal: V3_SPACE.xl,
                  paddingTop: V3_SPACE.md,
                  paddingBottom: V3_SPACE.sm,
                  gap: V3_SPACE.xs,
                  borderBottomWidth: 1,
                  borderBottomColor: V3_COLORS.border,
                  backgroundColor: V3_COLORS.surfaceWell,
                }}
              >
                <V3Text role="kicker" tone="muted">
                  PHOTO URL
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
                      value={imageUrl}
                      onChangeText={(text) => {
                        setImageUrl(text);
                        setImagePreviewError(false);
                      }}
                      placeholder="Paste direct image URL (https://...)"
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      editable={busyAction === null}
                      style={{ paddingVertical: V3_SPACE.xs + 2 }}
                    />
                  </View>
                  {trimmedImageUrl ? (
                    <V3Button
                      label="Clear"
                      variant="outline"
                      size="sm"
                      disabled={busyAction !== null}
                      onPress={() => {
                        setImageUrl('');
                        setImagePreviewError(false);
                      }}
                    />
                  ) : null}
                </View>
                {!isValidImageUrl ? (
                  <V3Text role="mono" tone="danger">
                    URL must start with https:// or http://
                  </V3Text>
                ) : imagePreviewError ? (
                  <V3Text role="mono" tone="danger">
                    Could not load image from this URL — check that it is a direct image link.
                  </V3Text>
                ) : null}

                <V3Rule />

                <V3Text role="kicker" tone="muted">
                  SEARCH WIKIMEDIA COMMONS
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
                      value={wikiQuery}
                      onChangeText={setWikiQuery}
                      placeholder="Search keywords (e.g. Ford car)"
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="search"
                      editable={busyAction === null && !wikiSearching}
                      onSubmitEditing={() => void handleWikiSearch()}
                      style={{ paddingVertical: V3_SPACE.xs + 2 }}
                    />
                  </View>
                  <V3Button
                    label={wikiSearching ? 'Searching...' : 'Search'}
                    variant="dark"
                    size="sm"
                    disabled={
                      busyAction !== null || wikiSearching || !wikiQuery.trim()
                    }
                    onPress={() => void handleWikiSearch()}
                  />
                </View>

                {wikiError ? (
                  <V3Text role="mono" tone="danger">
                    {wikiError}
                  </V3Text>
                ) : null}

                {wikiResults.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{
                      gap: V3_SPACE.sm,
                      paddingTop: V3_SPACE.xs,
                      paddingBottom: V3_SPACE.xs,
                    }}
                  >
                    {wikiResults.map((item) => {
                      const isSelected = trimmedImageUrl === item.thumbUrl;
                      return (
                        <Pressable
                          key={item.pageId}
                          onPress={() => {
                            setImageUrl(item.thumbUrl);
                            setImagePreviewError(false);
                          }}
                          style={{
                            width: 112,
                            gap: 4,
                            ...(Platform.OS === 'web'
                              ? ({ cursor: 'pointer' } as Record<
                                  string,
                                  unknown
                                >)
                              : {}),
                          }}
                        >
                          <View
                            style={{
                              width: 112,
                              height: 76,
                              borderRadius: V3_RADII.control,
                              overflow: 'hidden',
                              borderWidth: isSelected ? 2 : 1,
                              borderColor: isSelected
                                ? V3_COLORS.accent
                                : V3_COLORS.border,
                              backgroundColor: V3_COLORS.surface,
                            }}
                          >
                            <Image
                              source={{ uri: item.thumbUrl }}
                              style={{ width: '100%', height: '100%' }}
                              contentFit="cover"
                            />
                          </View>
                          <V3Text
                            role="mono"
                            tone={isSelected ? 'accent' : 'muted'}
                            numberOfLines={1}
                          >
                            {item.title}
                          </V3Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : wikiSearchedOnce && !wikiSearching && !wikiError ? (
                  <V3Text role="mono" tone="subtle">
                    No photos found. Try broader keywords.
                  </V3Text>
                ) : null}
              </View>
            ) : null}

            {/* Card Front Contents */}
            <View style={{ padding: V3_SPACE.xl, gap: V3_SPACE.md }}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: V3_SPACE.sm,
                }}
              >
                <V3Text role="kicker" tone="accent" style={{ flex: 1 }}>
                  {article.topic ? article.topic.toUpperCase() : 'NEWS'} ·{' '}
                  {formatEditionDate(article.date, 'short').toUpperCase()}
                </V3Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: V3_SPACE.xs }}>
                  {isDirty ? (
                    <V3Badge label="UNSAVED" tone="pending" />
                  ) : null}
                  <V3Button
                    label={editingDraftText ? 'Done' : 'Edit text'}
                    variant="outline"
                    size="sm"
                    onPress={() => setEditingDraftText((v) => !v)}
                  />
                </View>
              </View>

              {editingDraftText ? (
                <V3Input
                  value={headline}
                  onChangeText={setHeadline}
                  multiline
                  style={[V3_TYPE.section, { minHeight: 54 }]}
                />
              ) : (
                <V3Text role="section">{headline}</V3Text>
              )}

              {editingDraftText ? (
                <V3Input
                  value={summary}
                  onChangeText={setSummary}
                  multiline
                  textAlignVertical="top"
                  style={{ minHeight: 200 }}
                />
              ) : (
                <View style={{ gap: V3_SPACE.xs }}>
                  {sentenceMappings.map((item) => {
                    const isSelected = selectedSentenceIdx === item.idx;
                    const isFlagged = item.status !== 'supported';
                    return (
                      <Pressable
                        key={item.idx}
                        onPress={() => setSelectedSentenceIdx(item.idx)}
                        style={{
                          paddingHorizontal: V3_SPACE.sm,
                          paddingVertical: V3_SPACE.xs + 2,
                          borderLeftWidth: 2,
                          borderLeftColor: isSelected
                            ? item.status === 'unsupported'
                              ? V3_COLORS.danger
                              : V3_COLORS.accent
                            : item.status === 'unsupported'
                              ? V3_COLORS.danger
                              : 'transparent',
                          backgroundColor:
                            item.status === 'unsupported'
                              ? V3_COLORS.dangerSoft
                              : isSelected
                                ? V3_COLORS.accentSoft
                                : 'transparent',
                          ...(Platform.OS === 'web'
                            ? ({ cursor: 'pointer' } as Record<string, unknown>)
                            : {}),
                        }}
                      >
                        <V3Text
                          role="body"
                          weight={isSelected ? '500' : '400'}
                        >
                          {item.sentence}
                        </V3Text>
                        {isFlagged ? (
                          <View style={{ marginTop: V3_SPACE.xs }}>
                            <V3Badge
                              label={
                                item.status === 'unsupported'
                                  ? 'UNSUPPORTED IN SOURCE'
                                  : 'SNIPPET ONLY'
                              }
                              tone={
                                item.status === 'unsupported'
                                  ? 'rejected'
                                  : 'pending'
                              }
                            />
                          </View>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>

            {/* Horizontal Rule dividing Front and Back */}
            <V3Rule strong />

            {/* Card Back Contents (Why It Matters + Source) */}
            <View style={{ padding: V3_SPACE.xl, gap: V3_SPACE.md }}>
              <V3Text role="kicker" tone="muted">
                WHY IT MATTERS
              </V3Text>

              {article.ai_explanation ? (
                <View style={{ gap: V3_SPACE.xs }}>
                  {splitSummaryIntoPoints(article.ai_explanation).map(
                    (point, idx) => (
                      <View
                        key={idx}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'flex-start',
                          gap: V3_SPACE.sm,
                        }}
                      >
                        <V3Text role="body" tone="accent" weight="700">
                          •
                        </V3Text>
                        <V3Text role="body" tone="muted" style={{ flex: 1 }}>
                          {point}
                        </V3Text>
                      </View>
                    )
                  )}
                </View>
              ) : (
                <V3Text role="body" tone="subtle">
                  No background context generated for this story.
                </V3Text>
              )}

              <V3Rule />

              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: V3_SPACE.sm,
                }}
              >
                <V3Text role="mono" tone="muted">
                  SOURCE: {getSourceLabel(article) || 'Original source'}
                </V3Text>
                <V3Button
                  label="Open source ↗"
                  variant="outline"
                  size="sm"
                  onPress={() => Linking.openURL(article.original_url)}
                />
              </View>
            </View>
          </View>

          {/* RIGHT COLUMN: Triage, Verifier Checks, and Revision History */}
          <View
            style={{
              flex: isThreeCol ? 1 : undefined,
              minWidth: 0,
              width: isThreeCol ? undefined : '100%',
              gap: V3_SPACE.md,
            }}
          >

        {/* 2. Triage Strip & Live Agent Actions (Filled well, never nested cards) */}
        <V3Card
          variant="filled"
          padding="lg"
          style={{
            backgroundColor: V3_COLORS.surfaceWell,
            gap: V3_SPACE.md,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: V3_SPACE.md,
            }}
          >
            <View style={{ flex: 1, minWidth: 200, gap: V3_SPACE.xs }}>
              <V3Text
                role="kicker"
                tone={
                  whyNeedsYou.state === 'Ready to approve'
                    ? 'accent'
                    : whyNeedsYou.state === 'Needs a check'
                      ? 'warning'
                      : 'danger'
                }
              >
                {whyNeedsYou.headline}
              </V3Text>
              <ReasoningBulletList text={whyNeedsYou.sentence} tone="ink" />
              {requiresPreFlightCheck && unsupportedClaims.length > 0 ? (
                <View style={{ gap: 2, marginTop: V3_SPACE.xs }}>
                  {unsupportedClaims.map((c, idx) => (
                    <V3Text key={idx} role="mono" tone="danger">
                      • Unmatched claim: &ldquo;{c.claim}&rdquo;
                    </V3Text>
                  ))}
                </View>
              ) : null}
            </View>

            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: V3_SPACE.sm,
              }}
            >
              {requiresPreFlightCheck ? (
                <>
                  {snippetUnverified ? (
                    <V3Button
                      label="Try another source"
                      variant="dark"
                      size="sm"
                      disabled={busyAction !== null}
                      onPress={() =>
                        void handleRunAgentAction({
                          tryAlternateSource: true,
                          redirectInstructions:
                            'Re-extract from alternate outlet URL and verify all claims against full text.',
                        })
                      }
                    />
                  ) : (
                    <V3Button
                      label={
                        busyAction === 'regen'
                          ? 'Verifying...'
                          : 'Verify against source'
                      }
                      variant="dark"
                      size="sm"
                      disabled={busyAction !== null}
                      onPress={() =>
                        void handleRunAgentAction({
                          goal: 'Rewrite any unsupported sentence or headline claim so every claim matches a direct quote in the source text.',
                          redirectInstructions:
                            'Check both the headline and every sentence strictly against the source text. Remove or rewrite any unsupported claim (including numbers or dates not backed by the source) so every claim is directly supported by a quote in the source text.',
                        })
                      }
                    />
                  )}
                </>
              ) : (
                <>
                  {flags.includes('TOO_COMPLEX') ? (
                    <V3Button
                      label="Simplify"
                      variant="dark"
                      size="sm"
                      disabled={busyAction !== null}
                      onPress={() =>
                        void handleRunAgentAction({
                          goal: 'Simplify reading level to Grade 5–6 with everyday words.',
                          readingLevel: 'grade 5',
                          redirectInstructions:
                            'Simplify reading level to Grade 5–6. Replace complex or technical terms with everyday words and shorten long sentences.',
                        })
                      }
                    />
                  ) : null}

                  {flags.includes('ONE_SIDED') ? (
                    <V3Button
                      label="Add other side"
                      variant="dark"
                      size="sm"
                      disabled={busyAction !== null}
                      onPress={() =>
                        void handleRunAgentAction({
                          addOtherSide: true,
                          redirectInstructions:
                            'Present each side’s position in one calm, neutral attributed sentence so the summary is balanced.',
                        })
                      }
                    />
                  ) : null}

                  {flags.includes('LOADED_LANGUAGE') ? (
                    <V3Button
                      label="Neutralize tone"
                      variant="dark"
                      size="sm"
                      disabled={busyAction !== null}
                      onPress={() =>
                        void handleRunAgentAction({
                          goal: 'Replace loaded wording with calm, neutral reporting.',
                          redirectInstructions:
                            'Replace any loaded or emotional adjectives with plain, neutral verbs and attributed statements.',
                        })
                      }
                    />
                  ) : null}

                  {flags.includes('GRAPHIC_DETAIL') ? (
                    <V3Button
                      label="Soften for G-rating"
                      variant="dark"
                      size="sm"
                      disabled={busyAction !== null}
                      onPress={() =>
                        void handleRunAgentAction({
                          goal: 'Remove graphic details to meet G-rated safety.',
                          redirectInstructions:
                            'Remove all graphic or injury details and state what happened in one plain factual G-rated sentence.',
                        })
                      }
                    />
                  ) : null}
                </>
              )}

              <V3Button
                label={showCustomSteer ? 'Hide rewrite ▲' : 'Rewrite with AI ▼'}
                variant="outline"
                size="sm"
                onPress={() => setShowCustomSteer((v) => !v)}
              />
            </View>
          </View>

          {feedback ? (
            <View
              style={{
                paddingHorizontal: V3_SPACE.md,
                paddingVertical: V3_SPACE.sm,
                borderLeftWidth: 3,
                borderLeftColor: /unavailable|failed|error|econnrefused/i.test(
                  feedback
                )
                  ? V3_COLORS.danger
                  : V3_COLORS.accent,
                backgroundColor: /unavailable|failed|error|econnrefused/i.test(
                  feedback
                )
                  ? V3_COLORS.dangerSoft
                  : V3_COLORS.surface,
              }}
            >
              <V3Text
                role="mono"
                tone={
                  /unavailable|failed|error|econnrefused/i.test(feedback)
                    ? 'danger'
                    : 'ink'
                }
              >
                {feedback}
              </V3Text>
            </View>
          ) : null}

          <View style={{ gap: V3_SPACE.xs }}>
            <V3Rule />
            <V3Text role="kicker" tone="muted">
              ALTERNATE SOURCE · RE-SUMMARIZE &amp; UPDATE PHOTO
            </V3Text>
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: V3_SPACE.sm,
              }}
            >
              <View style={{ flex: 1, minWidth: 180 }}>
                <V3Input
                  value={customSourceUrl}
                  onChangeText={setCustomSourceUrl}
                  placeholder="Paste alternate source URL (https://...) and press Enter"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  returnKeyType="go"
                  editable={busyAction === null}
                  onSubmitEditing={handleSubmitCustomSource}
                  style={{ paddingVertical: V3_SPACE.xs + 2 }}
                />
              </View>
              <V3Button
                label={busyAction === 'regen' ? 'Updating...' : 'Re-summarize'}
                variant="dark"
                size="sm"
                disabled={busyAction !== null || !isValidCustomSourceUrl}
                onPress={handleSubmitCustomSource}
              />
            </View>
          </View>

          {showCustomSteer ? (
            <View style={{ gap: V3_SPACE.md }}>
              <V3Rule />
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: V3_SPACE.xl,
                }}
              >
                <View style={{ gap: V3_SPACE.xs }}>
                  <V3Text role="kicker">READING LEVEL</V3Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      gap: V3_SPACE.xs,
                    }}
                  >
                    {READING_LEVELS.map((lvl) => (
                      <Pressable
                        key={lvl}
                        onPress={() => setRegenLevel(lvl)}
                        style={{
                          paddingHorizontal: V3_SPACE.md,
                          paddingVertical: V3_SPACE.xs,
                          borderRadius: V3_RADII.control,
                          backgroundColor:
                            regenLevel === lvl
                              ? V3_COLORS.ink
                              : V3_COLORS.surface,
                        }}
                      >
                        <V3Text
                          role="mono"
                          tone={regenLevel === lvl ? 'inverse' : 'muted'}
                        >
                          {lvl}
                        </V3Text>
                      </Pressable>
                    ))}
                  </View>
                </View>

                <View style={{ gap: V3_SPACE.xs }}>
                  <V3Text role="kicker">TARGET LENGTH ({regenWords}W)</V3Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      gap: V3_SPACE.xs,
                    }}
                  >
                    {WORD_TARGETS.map((w) => (
                      <Pressable
                        key={w}
                        onPress={() => setRegenWords(w)}
                        style={{
                          paddingHorizontal: V3_SPACE.md,
                          paddingVertical: V3_SPACE.xs,
                          borderRadius: V3_RADII.control,
                          backgroundColor:
                            regenWords === w
                              ? V3_COLORS.ink
                              : V3_COLORS.surface,
                        }}
                      >
                        <V3Text
                          role="mono"
                          tone={regenWords === w ? 'inverse' : 'muted'}
                        >
                          ~{w}w
                        </V3Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </View>

              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: V3_SPACE.sm,
                  alignItems: 'center',
                }}
              >
                <V3Input
                  value={regenRedirect}
                  onChangeText={setRegenRedirect}
                  placeholder="Instruction for AI rewrite..."
                  style={{ flex: 1, minWidth: 240 }}
                />
                <V3Button
                  label="Rewrite & Verify"
                  variant="primary"
                  size="sm"
                  disabled={busyAction !== null}
                  onPress={() =>
                    void handleRunAgentAction({
                      redirectInstructions: regenRedirect.trim(),
                    })
                  }
                />
              </View>
            </View>
          ) : null}

          {(liveSteps.length > 0 || busyAction === 'regen') &&
          (busyAction === 'regen' || regenPreview) ? (
            <View style={{ gap: V3_SPACE.xs }}>
              <V3Rule />
              <V3Text role="headline">
                Goal: {activeGoal || 'Updating and verifying draft'}
              </V3Text>
              {liveSteps.map((step, i) => {
                const icon =
                  step.status === 'done'
                    ? '✓'
                    : step.status === 'warn'
                      ? '!'
                      : '•';
                const tone =
                  step.status === 'done'
                    ? 'accent'
                    : step.status === 'warn'
                      ? 'warning'
                      : 'ink';
                return (
                  <View
                    key={`${step.at}-${i}`}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: V3_SPACE.sm,
                    }}
                  >
                    <V3Text role="mono" weight="700" tone={tone}>
                      {icon}
                    </V3Text>
                    <V3Text role="mono" weight="700" tone="ink">
                      {step.agent}:
                    </V3Text>
                    <V3Text role="body" tone="muted" style={{ flex: 1 }}>
                      {step.message}
                    </V3Text>
                  </View>
                );
              })}
            </View>
          ) : null}

          {regenPreview ? (
            <View style={{ gap: V3_SPACE.sm }}>
              <V3Rule />
              <V3Text role="kicker" tone="accent">
                CANDIDATE REWRITE
              </V3Text>
              {regenPreview.after.image_url &&
              regenPreview.after.image_url !== article.image_url ? (
                <View style={{ gap: V3_SPACE.xs }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: V3_SPACE.xs,
                    }}
                  >
                    <V3Badge label="NEW PHOTO" tone="approved" />
                    <V3Text role="mono" tone="muted">
                      Photo extracted from alternate source
                    </V3Text>
                  </View>
                  <Image
                    source={{ uri: regenPreview.after.image_url }}
                    style={{
                      width: '100%',
                      maxWidth: 320,
                      height: 150,
                      borderRadius: V3_RADII.control,
                      backgroundColor: V3_COLORS.surface,
                    }}
                    contentFit="cover"
                  />
                </View>
              ) : null}
              <V3Text role="section">{regenPreview.after.ai_headline}</V3Text>
              <V3Text role="body">{regenPreview.after.ai_summary}</V3Text>
              <V3Text role="mono" tone="muted">
                Judge: {regenPreview.after.confidence_reasoning}
              </V3Text>
              {regenPreview.after.addedSources &&
              regenPreview.after.addedSources.length > 0 ? (
                <V3Text role="mono" tone="accent" weight="600">
                  Consulted &amp; cited outlets:{' '}
                  {regenPreview.after.addedSources
                    .map((s) => s.name)
                    .join(', ')}
                </V3Text>
              ) : null}
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'flex-end',
                  gap: V3_SPACE.sm,
                }}
              >
                <V3Button
                  label="Discard"
                  variant="outline"
                  size="sm"
                  onPress={() => {
                    setRegenPreview(null);
                    setLiveSteps([]);
                    setActiveGoal(null);
                  }}
                />
                <V3Button
                  label="Accept Rewrite"
                  variant="primary"
                  size="sm"
                  disabled={busyAction !== null}
                  onPress={() => void handleAcceptRegenerated()}
                />
              </View>
            </View>
          ) : null}
        </V3Card>

        {/* 4. Compact Judge Checks & Trace Strip (Outlined Card Only) */}
        <V3Card variant="outlined" padding="lg" style={{ gap: V3_SPACE.md }}>
          <Pressable
            onPress={() => setShowDiagnostics((v) => !v)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: V3_SPACE.md,
              ...(Platform.OS === 'web'
                ? ({ cursor: 'pointer' } as Record<string, unknown>)
                : {}),
            }}
          >
            <V3Text role="kicker">VERIFIER CHECKS</V3Text>
            <V3Text role="kicker" tone="subtle">
              {showDiagnostics ? 'HIDE TRACE ▲' : 'AGENT TRACE ▼'}
            </V3Text>
          </Pressable>

          <V3Rule />

          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: V3_SPACE.md,
            }}
          >
            <View style={{ flex: 1, minWidth: 72, gap: 2 }}>
              <V3Text role="mono" tone="subtle">
                ACCURACY
              </V3Text>
              <V3Text
                role="headline"
                tabularNums
                tone={snippetUnverified ? 'danger' : getScoreTone(accuracyScore)}
              >
                {snippetUnverified ? 'N/A' : accuracyScore}
              </V3Text>
            </View>

            <View style={{ flex: 1, minWidth: 72, gap: 2 }}>
              <V3Text role="mono" tone="subtle">
                NEUTRALITY
              </V3Text>
              <V3Text
                role="headline"
                tabularNums
                tone={getScoreTone(neutralityScore)}
              >
                {neutralityScore}
              </V3Text>
            </View>

            <View style={{ flex: 1, minWidth: 72, gap: 2 }}>
              <V3Text role="mono" tone="subtle">
                SAFETY
              </V3Text>
              <V3Text
                role="headline"
                tabularNums
                tone={getScoreTone(safetyScore)}
              >
                {safetyScore}
              </V3Text>
            </View>

            <View style={{ flex: 1, minWidth: 72, gap: 2 }}>
              <V3Text role="mono" tone="subtle">
                READABILITY
              </V3Text>
              <V3Text
                role="headline"
                tabularNums
                tone={getScoreTone(readabilityScore)}
              >
                {readabilityScore}
              </V3Text>
            </View>
          </View>

          {showDiagnostics ? (
            <View style={{ gap: V3_SPACE.md }}>
              <V3Rule />
              <View style={{ gap: 2 }}>
                <V3Text role="headline">
                  1. Curator · {article.source_count ?? 1} outlet(s)
                  {fetcherStep?.duration_ms
                    ? ` · ${fetcherStep.duration_ms}ms`
                    : ''}
                </V3Text>
                <V3Text role="body" tone="muted">
                  {article.selection_reason ||
                    'Selected for high global impact and multi-outlet coverage.'}{' '}
                  ({(article.source_names ?? []).join(', ') || 'Primary feed'})
                </V3Text>
              </View>

              <V3Rule />

              <View style={{ gap: 2 }}>
                <V3Text role="headline">
                  2. Writer · Policy{' '}
                  {snapshot?.prompt_version || article.prompt_version || 'v1'} ·{' '}
                  {snapshot?.reading_level || 'grade 6'} · ~
                  {snapshot?.target_summary_words || 60}w
                </V3Text>
                <V3Text role="body" tone="muted">
                  {summarizerStep?.summary ||
                    `Rewrote story at ${snapshot?.reading_level || 'grade 6'} level.`}
                </V3Text>
                <V3Text role="mono" tone="subtle">
                  {snapshot?.locked_core_summary || LOCKED_CORE_SUMMARY}
                </V3Text>
              </View>

              <V3Rule />

              <View style={{ gap: V3_SPACE.xs }}>
                <V3Text role="headline">
                  3. Verifier · {editorialState} ·{' '}
                  {flags.length > 0
                    ? flags.map(getFlagShortLabel).join(', ')
                    : 'No flags'}
                </V3Text>
                <ReasoningBulletList
                  text={
                    article.confidence_reasoning ||
                    judgeStep?.summary ||
                    'Verified claims and rubric scores.'
                  }
                  tone="muted"
                />
                {flags.map((f: ArticleFlag) => (
                  <V3Text key={f} role="mono" tone="danger">
                    • {getFlagShortLabel(f)}: {getFlagPlainReason(f)}
                  </V3Text>
                ))}
              </View>
            </View>
          ) : null}
        </V3Card>

        {/* 5. Revision History */}
        <V3Card variant="outlined" padding="lg" style={{ gap: V3_SPACE.md }}>
          <Pressable
            onPress={() => setShowRevisions((v) => !v)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: V3_SPACE.md,
              ...(Platform.OS === 'web'
                ? ({ cursor: 'pointer' } as Record<string, unknown>)
                : {}),
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: V3_SPACE.md,
              }}
            >
              <V3Text role="kicker">
                REVISION HISTORY ({article.revisions?.length ?? 1})
              </V3Text>
              <V3Text role="mono" tone="muted">
                {article.used_fallback_snippet
                  ? 'STARTED FROM RSS SNIPPET'
                  : 'FULL SOURCE'}
              </V3Text>
            </View>
            <V3Text role="kicker" tone="subtle">
              {showRevisions ? 'HIDE REVISIONS ▲' : 'SHOW REVISIONS ▼'}
            </V3Text>
          </Pressable>

          {showRevisions ? (
            <View style={{ gap: V3_SPACE.md }}>
              <V3Rule />
              {(article.revisions && article.revisions.length > 0
                ? article.revisions
                : ([
                    {
                      at: article.edited_at || article.date,
                      kind: 'initial',
                      headline: article.ai_headline,
                      summary: article.ai_summary,
                      original_url: article.original_url,
                      source_name: article.source_names?.[0],
                      used_fallback_snippet: Boolean(
                        article.used_fallback_snippet
                      ),
                      confidence_score: article.confidence_score,
                      note: article.used_fallback_snippet
                        ? 'Started from short RSS snippet'
                        : 'Initial collected draft',
                    },
                  ] as ArticleRevision[])
              ).map((rev, idx) => {
                const kindLabel =
                  rev.kind === 'initial'
                    ? rev.used_fallback_snippet
                      ? 'INITIAL RSS SNIPPET'
                      : 'INITIAL DRAFT'
                    : rev.kind === 'source_change'
                      ? 'NEW SOURCE'
                      : rev.kind === 'ai_rewrite'
                        ? 'AI REWRITE'
                        : rev.kind === 'manual_edit'
                          ? 'MANUAL EDIT'
                          : 'PUBLISHED';
                const kindTone =
                  rev.kind === 'published' || rev.kind === 'source_change'
                    ? 'approved'
                    : rev.used_fallback_snippet
                      ? 'pending'
                      : 'neutral';
                return (
                  <View key={`${rev.at}-${idx}`} style={{ gap: V3_SPACE.xs }}>
                    {idx > 0 ? <V3Rule /> : null}
                    <View
                      style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: V3_SPACE.sm,
                      }}
                    >
                      <V3Badge label={kindLabel} tone={kindTone} />
                      <V3Text role="mono" tone="muted">
                        {rev.at}
                      </V3Text>
                      {rev.source_name ? (
                        <V3Text role="mono" tone="ink">
                          {rev.source_name}
                        </V3Text>
                      ) : null}
                      {typeof rev.confidence_score === 'number' ? (
                        <V3Text role="mono" tone="muted">
                          SCORE {rev.confidence_score}
                        </V3Text>
                      ) : null}
                    </View>
                    <V3Text role="headline">{rev.headline}</V3Text>
                    <V3Text role="body" tone="muted">
                      {rev.summary}
                    </V3Text>
                    {rev.original_url ? (
                      <V3Text role="mono" tone="subtle">
                        {rev.original_url}
                      </V3Text>
                    ) : null}
                    {rev.note ? (
                      <V3Text role="mono" tone="muted">
                        {rev.note}
                      </V3Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : null}
        </V3Card>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}


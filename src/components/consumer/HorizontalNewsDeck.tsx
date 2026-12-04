import { getTopicVisual } from '@/config/topicConfig';
import {
  Fonts,
  getHandwritingFontStyle,
  getNewsFontStyle,
} from '@/constants/theme';
import {
  formatEditionDate,
  openArticleUrl,
  parseAnchorSegments,
  splitSummaryIntoPoints,
} from '@/lib/consumerUtils';
import { db } from '@/lib/firebase';
import { formatStreakLine } from '@/lib/readingStreak';
import { type ArticlePreferenceVote } from '@/lib/topicPreferences';
import type { Article } from '@/types/article';
import { Image } from 'expo-image';
import { addDoc, collection, doc, updateDoc } from 'firebase/firestore';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, G, LinearGradient, Path, Polygon, Rect, Stop } from 'react-native-svg';
import { BookmarkIcon } from './BookmarkIcon';
import { ThumbIcon } from './ThumbIcon';
import { CoverPatternArt, TopicPatternBanner } from './TopicPatternBanner';

export interface HorizontalNewsDeckProps {
  articles: Article[];
  onIndexChange?: (index: number) => void;
  onRequestOlderNews?: () => void;
  activeTopic?: string | null;
  onSelectTopic?: (topic: string) => void;
  onClearTopic?: () => void;
  showOnboardingTips?: boolean;
  showImages?: boolean;
  fontScale?: number;
  savedArticleIds?: Record<string, boolean>;
  savedCount?: number;
  onOpenSavedForLater?: () => void;
  onToggleSaveArticle?: (article: Article) => void;
  articleVotes?: Record<string, ArticlePreferenceVote>;
  onVoteArticle?: (article: Article, vote: ArticlePreferenceVote) => void;
  streakDays?: number;
  nextEditionText?: string;
  resetToken?: number;
}

const FEEDBACK_EMOJIS = [
  { emoji: '😕', label: 'Not great' },
  { emoji: '🙂', label: 'Good' },
  { emoji: '😍', label: 'Loved it' },
] as const;

const SPRING_CONFIG = {
  damping: 24,
  stiffness: 340,
  mass: 0.78,
};

const EXIT_EASING = Easing.out(Easing.cubic);

function CardFlipIcon({
  size = 17,
  color = '#0F766E',
}: {
  size?: number;
  color?: string;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect
        x="3.5"
        y="6.5"
        width="11"
        height="14"
        rx="2.2"
        stroke={color}
        strokeWidth={1.9}
      />
      <Path
        d="M14.5 5.5H17.5C18.88 5.5 20 6.62 20 8V15.5"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
      />
      <Path
        d="M17.5 13.5L20 16L22.5 13.5"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function scaleFont(baseSize: number, fontScale: number): number {
  return Math.round(baseSize * fontScale * 10) / 10;
}

function getCoarseLocation(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) return tz;
  } catch {
    // ignore
  }
  if (typeof navigator !== 'undefined' && navigator.language) {
    return navigator.language;
  }
  return 'Unknown';
}

function formatMetaLabel(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

interface EditionCoverMeta {
  storyCount: number;
  readMinutes: number;
  topics: string[];
  editedAgoText: string | null;
}

function splitExplanationPoints(explanation?: string): string[] {
  if (!explanation) return [];
  return splitSummaryIntoPoints(explanation);
}

interface HorizontalPanSharedState {
  activeIdxSV: SharedValue<number>;
  articlesLenSV: SharedValue<number>;
  translateX: SharedValue<number>;
  prevTranslateX: SharedValue<number>;
  isPullingPrev: SharedValue<boolean>;
  isAnimating: SharedValue<boolean>;
  cardWidthSV: SharedValue<number>;
  swipeThresholdSV: SharedValue<number>;
  syncCurrentIndexFromWorklet: (nextIdx: number) => void;
}

function useHorizontalCardPanGesture(
  cardIndex: number,
  panShared: HorizontalPanSharedState
) {
  const cardIndexSV = useSharedValue(cardIndex);
  useEffect(() => {
    cardIndexSV.set(cardIndex);
  }, [cardIndex, cardIndexSV]);

  return useMemo(() => {
    const {
      activeIdxSV,
      articlesLenSV,
      translateX,
      prevTranslateX,
      isPullingPrev,
      isAnimating,
      cardWidthSV,
      swipeThresholdSV,
      syncCurrentIndexFromWorklet,
    } = panShared;

    return Gesture.Pan()
      .activeOffsetX([-14, 14])
      .failOffsetY([-10, 10])
      .onStart(() => {
        if (isAnimating.value || cardIndexSV.value !== activeIdxSV.value) {
          return;
        }
        isPullingPrev.set(false);
      })
      .onUpdate((event) => {
        if (isAnimating.value || cardIndexSV.value !== activeIdxSV.value) {
          return;
        }
        const activeIdx = activeIdxSV.value;
        const maxIdx = articlesLenSV.value; // caught-up card is at index articlesLenSV
        const offscreenLeft = -(cardWidthSV.value + 48);

        if (event.translationX > 0 && activeIdx > 0) {
          // Swiping right -> pull previous card in from the left
          isPullingPrev.set(true);
          translateX.set(0);
          const nextPrevX = Math.min(28, offscreenLeft + event.translationX);
          prevTranslateX.set(nextPrevX);
        } else if (event.translationX > 0 && activeIdx === 0) {
          // At start of deck -> rubber-band resistance
          isPullingPrev.set(false);
          translateX.set(event.translationX * 0.22);
        } else if (event.translationX < 0 && activeIdx >= maxIdx) {
          // At end of finite deck -> rubber-band resistance
          isPullingPrev.set(false);
          translateX.set(event.translationX * 0.22);
        } else {
          // Swiping left -> slide current card off to the left to reveal next
          isPullingPrev.set(false);
          prevTranslateX.set(offscreenLeft);
          translateX.set(event.translationX);
        }
      })
      .onEnd((event) => {
        if (isAnimating.value || cardIndexSV.value !== activeIdxSV.value) {
          return;
        }
        const activeIdx = activeIdxSV.value;
        const maxIdx = articlesLenSV.value;
        const threshold = swipeThresholdSV.value;
        const offscreenLeft = -(cardWidthSV.value + 64);

        if (isPullingPrev.value && activeIdx > 0) {
          const shouldRevealPrev =
            event.translationX > threshold || event.velocityX > 420;
          if (shouldRevealPrev) {
            isAnimating.set(true);
            prevTranslateX.set(
              withTiming(0, { duration: 220, easing: EXIT_EASING }, () => {
                const nextIdx = activeIdx - 1;
                activeIdxSV.set(nextIdx);
                translateX.set(0);
                prevTranslateX.set(offscreenLeft);
                isPullingPrev.set(false);
                isAnimating.set(false);
                runOnJS(syncCurrentIndexFromWorklet)(nextIdx);
              })
            );
          } else {
            prevTranslateX.set(
              withTiming(offscreenLeft, { duration: 190, easing: EXIT_EASING }, () => {
                isPullingPrev.set(false);
              })
            );
          }
          return;
        }

        if (event.translationX < 0 && activeIdx < maxIdx) {
          const shouldAdvance =
            event.translationX < -threshold || event.velocityX < -420;
          if (shouldAdvance) {
            isAnimating.set(true);
            translateX.set(
              withTiming(offscreenLeft, { duration: 210, easing: EXIT_EASING }, () => {
                const nextIdx = activeIdx + 1;
                activeIdxSV.set(nextIdx);
                translateX.set(0);
                prevTranslateX.set(offscreenLeft);
                isAnimating.set(false);
                runOnJS(syncCurrentIndexFromWorklet)(nextIdx);
              })
            );
            return;
          }
        }

        translateX.set(withSpring(0, SPRING_CONFIG));
      })
      .onFinalize(() => {
        if (isAnimating.value) return;
        const offscreenLeft = -(cardWidthSV.value + 64);
        if (isPullingPrev.value) {
          prevTranslateX.set(
            withTiming(offscreenLeft, { duration: 180, easing: EXIT_EASING }, () => {
              isPullingPrev.set(false);
            })
          );
        }
        if (translateX.value !== 0) {
          translateX.set(withSpring(0, SPRING_CONFIG));
        }
      });
  }, [cardIndexSV, panShared]);
}

function HorizontalDeckSlot({
  cardIndex,
  activeIdxSV,
  translateX,
  prevTranslateX,
  cardWidthSV,
  isInteractive,
  children,
}: {
  cardIndex: number;
  activeIdxSV: SharedValue<number>;
  translateX: SharedValue<number>;
  prevTranslateX: SharedValue<number>;
  cardWidthSV: SharedValue<number>;
  isInteractive: boolean;
  children: ReactNode;
}) {
  const slotStyle = useAnimatedStyle(() => {
    const activeIdx = activeIdxSV.value;
    const cardW = Math.max(260, cardWidthSV.value);
    const offscreenLeft = -(cardW + 48);

    // Pull progress when dragging right to bring previous card in (0 -> 1)
    const pullProgress = interpolate(
      prevTranslateX.value,
      [offscreenLeft, 0],
      [0, 1],
      Extrapolation.CLAMP
    );

    // Advance progress when dragging left on active card (0 -> 1)
    const advanceProgress = interpolate(
      translateX.value,
      [0, -cardW * 0.72],
      [0, 1],
      Extrapolation.CLAMP
    );

    if (cardIndex === activeIdx) {
      const rotateDeg = interpolate(
        translateX.value,
        [-cardW * 0.8, 0, cardW * 0.8],
        [-4.5, 0, 2.5],
        Extrapolation.CLAMP
      );
      const recedingScale = interpolate(
        pullProgress,
        [0, 1],
        [1, 0.96],
        Extrapolation.CLAMP
      );
      const recedingX = interpolate(
        pullProgress,
        [0, 1],
        [0, 11],
        Extrapolation.CLAMP
      );
      return {
        opacity: 1,
        zIndex: 8,
        elevation: 8,
        transform: [
          { translateX: translateX.value + recedingX },
          { rotate: `${rotateDeg}deg` },
          { scale: recedingScale },
        ],
      };
    }

    if (cardIndex === activeIdx - 1) {
      const isVisible = prevTranslateX.value > offscreenLeft + 6;
      return {
        opacity: isVisible ? 1 : 0,
        zIndex: isVisible ? 12 : -1,
        elevation: isVisible ? 12 : 0,
        transform: [
          { translateX: prevTranslateX.value },
          { rotate: '0deg' },
          { scale: 1 },
        ],
      };
    }

    if (cardIndex === activeIdx + 1) {
      const x = interpolate(
        advanceProgress,
        [0, 1],
        [11 - pullProgress * 11, 0],
        Extrapolation.CLAMP
      );
      const scale = interpolate(
        advanceProgress,
        [0, 1],
        [0.96, 1],
        Extrapolation.CLAMP
      );
      const opacity = interpolate(
        pullProgress,
        [0, 1],
        [0.97, 0.9],
        Extrapolation.CLAMP
      );
      return {
        opacity,
        zIndex: 5,
        elevation: 5,
        transform: [{ translateX: x }, { scale }],
      };
    }

    if (cardIndex === activeIdx + 2) {
      const x = interpolate(
        advanceProgress,
        [0, 1],
        [20, 11],
        Extrapolation.CLAMP
      );
      const scale = interpolate(
        advanceProgress,
        [0, 1],
        [0.92, 0.96],
        Extrapolation.CLAMP
      );
      return {
        opacity: 0.9,
        zIndex: 3,
        elevation: 3,
        transform: [{ translateX: x }, { scale }],
      };
    }

    return {
      opacity: 0,
      zIndex: -1,
      elevation: 0,
      transform: [{ translateX: 28 }, { scale: 0.9 }],
    };
  });

  return (
    <Animated.View
      pointerEvents={isInteractive ? 'auto' : 'none'}
      style={[
        {
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
        },
        slotStyle,
      ]}
    >
      {children}
    </Animated.View>
  );
}

function EditionCoverCard({
  article,
  editionMeta,
  fontScale,
  compact,
  onStart,
}: {
  article: Article;
  editionMeta: EditionCoverMeta;
  fontScale: number;
  compact: boolean;
  onStart: () => void;
}) {
  const sansStyle = Fonts?.sans
    ? ({ fontFamily: Fonts.sans } as Record<string, unknown>)
    : {};
  const sansBoldStyle =
    Platform.OS === 'web'
      ? ({ ...sansStyle, fontWeight: '700' } as Record<string, unknown>)
      : ({ fontFamily: 'BricolageGrotesque_700Bold' } as Record<
          string,
          unknown
        >);
  const sansMediumStyle =
    Platform.OS === 'web'
      ? ({ ...sansStyle, fontWeight: '500' } as Record<string, unknown>)
      : ({ fontFamily: 'BricolageGrotesque_500Medium' } as Record<
          string,
          unknown
        >);

  const fullDate = formatEditionDate(article.date, 'full');
  const { storyCount, readMinutes, editedAgoText } = editionMeta;
  const estimateLine = `${storyCount} ${storyCount === 1 ? 'story' : 'stories'} · ${readMinutes} ${readMinutes === 1 ? 'min' : 'mins'} read`;
  const editorCredit = editedAgoText
    ? `Written by AI. Reviewed by Tushar, ${editedAgoText}`
    : 'Written by AI. Reviewed by Tushar';

  return (
    <View style={{ flex: 1, backgroundColor: '#FAF9F6', overflow: 'hidden', position: 'relative' }}>
      <CoverPatternArt />

      {/* Scrollable Upper Content: Title/Date + Center Bird + Story Estimate */}
      <ScrollView
        style={{ flex: 1, zIndex: 1 }}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: compact ? 22 : 28,
          paddingTop: compact ? 36 : 48,
          paddingBottom: compact ? 140 : 164,
        }}
        showsVerticalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
      >
        <View style={{ alignItems: 'center', marginTop: compact ? 12 : 20, flexShrink: 0 }}>
          <Text
            style={{
              ...getNewsFontStyle('700'),
              ...(Platform.OS === 'web'
                ? ({
                    fontSize: 'clamp(2rem, 8vw, 3.25rem)',
                    lineHeight: '1.12',
                  } as unknown as Record<string, unknown>)
                : {
                    fontSize: Math.min(44, Math.max(28, scaleFont(compact ? 34 : 40, fontScale))),
                    lineHeight: Math.min(50, Math.max(34, scaleFont(compact ? 40 : 46, fontScale))),
                  }),
              color: '#1C1917',
              textAlign: 'center',
              marginBottom: 10,
            }}
          >
            Today&apos;s Briefing
          </Text>
          <Text
            style={{
              ...sansMediumStyle,
              fontSize: scaleFont(12, fontScale),
              letterSpacing: 1.8,
              textTransform: 'uppercase',
              color: '#0F766E',
              textAlign: 'center',
            }}
          >
            {fullDate}
          </Text>
        </View>

        {/* Flexible Middle Section (Bird): shrinks or clips cleanly if text overflows */}
        <View
          style={{
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: 12,
          }}
        >
          <View
            style={{
              width: compact ? 104 : 124,
              height: compact ? 104 : 124,
              maxWidth: '100%',
              maxHeight: '100%',
              opacity: 0.78,
            }}
          >
            <Svg
              width="100%"
              height="100%"
              viewBox="0 0 845 1000"
              preserveAspectRatio="xMidYMid meet"
              accessibilityLabel="Clempo logo"
            >
              {/* Orange back wings and beak */}
              <G fill="#E39223">
                <Polygon points="72,8 508,358 132,148" />
                <Polygon points="410,736 236,846 234,992" />
                <Polygon points="688,282 836,387 678,388" />
              </G>
              {/* Teal front wings and head */}
              <G fill="#14505C" stroke="#14505C" strokeWidth={1.5} strokeLinejoin="round">
                <Polygon points="5,80 508,360 305,580" />
                <Polygon points="530,388 688,282 678,388 648,584" />
                <Polygon points="305,580 648,584 95,928" />
              </G>
              {/* Dark teal body fold */}
              <Polygon
                points="508,360 530,388 648,584 305,580"
                fill="#0F3D47"
                stroke="#0F3D47"
                strokeWidth={1.5}
                strokeLinejoin="round"
              />
            </Svg>
          </View>
        </View>

        {/* Lower Metadata Block: Story count, read time & review credit */}
        <View style={{ alignItems: 'center', flexShrink: 0, marginBottom: compact ? 12 : 18 }}>
          <Text
            style={{
              ...sansStyle,
              fontSize: scaleFont(compact ? 17 : 19, fontScale),
              lineHeight: scaleFont(compact ? 23 : 26, fontScale),
              color: '#44403C',
              textAlign: 'center',
            }}
          >
            {estimateLine}
          </Text>
          <Text
            style={{
              ...sansStyle,
              fontSize: scaleFont(13, fontScale),
              color: '#78716C',
              textAlign: 'center',
              marginTop: 6,
            }}
          >
            {editorCredit}
          </Text>
        </View>
      </ScrollView>

      {/* Sticky Footer: Primary CTA pill above subtle Swipe left hint */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 2,
          paddingTop: 18,
          paddingBottom: compact ? 34 : 46,
          paddingHorizontal: compact ? 22 : 28,
          alignItems: 'center',
          backgroundColor: 'rgba(250, 249, 246, 0.92)',
        }}
      >
        <Pressable
          onPress={onStart}
          accessibilityRole="button"
          accessibilityLabel="Swipe left or tap to start reading"
          style={{
            alignItems: 'center',
            gap: 14,
            paddingVertical: 4,
            paddingHorizontal: 18,
            ...(Platform.OS === 'web'
              ? ({ cursor: 'pointer' } as Record<string, unknown>)
              : {}),
          }}
        >
          <View
            style={{
              backgroundColor: '#1C1917',
              paddingHorizontal: 24,
              paddingVertical: 12,
              borderRadius: 999,
            }}
          >
            <Text
              style={{
                ...sansBoldStyle,
                fontSize: scaleFont(14, fontScale),
                color: '#FAF9F6',
              }}
            >
              Open first story
            </Text>
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Svg width={26} height={18} viewBox="0 0 40 24" fill="none">
              <Path
                d="M36 12 C 26 11, 16 12, 5 12"
                stroke="#0F766E"
                strokeWidth={2.5}
                strokeLinecap="round"
              />
              <Path
                d="M12 5 C 9 8.5, 6.5 10.5, 4 12 C 6.5 13.5, 9 15.5, 12 19"
                stroke="#0F766E"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
            <Text
              style={{
                ...getHandwritingFontStyle('700'),
                fontSize: scaleFont(compact ? 19 : 21, fontScale),
                lineHeight: scaleFont(compact ? 23 : 25, fontScale),
                color: '#1C1917',
              }}
            >
              Swipe left
            </Text>
          </View>
        </Pressable>
      </View>
    </View>
  );
}

const HorizontalArticleCard = memo(function HorizontalArticleCard({
  article,
  cardIndex,
  storyPosition,
  totalStories,
  cardHeight,
  compact,
  panShared,
  editionMeta,
  showOnboardingTips,
  showImages,
  fontScale,
  activeTopic,
  onSelectTopic,
  onClearTopic,
  onStartEdition,
  currentVote,
  isSaved,
  onVote,
  onToggleSave,
  contextFeedback,
  contextNoteText,
  onChangeContextNoteText,
  contextNoteInputRef,
  sendingContextNote,
  onCancelContextNote,
  onSendContextNote,
  onContextFeedback,
}: {
  article: Article;
  cardIndex: number;
  storyPosition: number;
  totalStories: number;
  cardHeight: number;
  compact: boolean;
  panShared: HorizontalPanSharedState;
  editionMeta: EditionCoverMeta;
  showOnboardingTips?: boolean;
  showImages: boolean;
  fontScale: number;
  activeTopic?: string | null;
  onSelectTopic?: (topic: string) => void;
  onClearTopic?: () => void;
  onStartEdition: () => void;
  currentVote?: ArticlePreferenceVote;
  isSaved: boolean;
  onVote: (article: Article, vote: ArticlePreferenceVote) => Promise<void>;
  onToggleSave: (article: Article) => void;
  contextFeedback?: {
    sentiment: 'helpful' | 'not_helpful';
    step: 'note' | 'sent';
    docId?: string;
  };
  contextNoteText: string;
  onChangeContextNoteText: (text: string) => void;
  contextNoteInputRef: React.RefObject<ComponentRef<typeof TextInput> | null>;
  sendingContextNote: boolean;
  onCancelContextNote: (articleId: string) => void;
  onSendContextNote: (articleId: string) => Promise<void>;
  onContextFeedback: (
    article: Article,
    sentiment: 'helpful' | 'not_helpful'
  ) => Promise<void>;
}) {
  const [showWhyItMatters, setShowWhyItMatters] = useState(false);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [scrollViewportH, setScrollViewportH] = useState(0);
  const [scrollContentH, setScrollContentH] = useState(0);
  const [scrollOffsetY, setScrollOffsetY] = useState(0);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const flipProgress = useSharedValue(0);

  const toggleWhyItMatters = useCallback(
    (next: boolean) => {
      setShowWhyItMatters(next);
      flipProgress.set(
        withTiming(next ? 1 : 0, {
          duration: 420,
          easing: Easing.out(Easing.cubic),
        })
      );
    },
    [flipProgress]
  );

  const frontFlipStyle = useAnimatedStyle(() => {
    const rotateY = interpolate(flipProgress.value, [0, 1], [0, 180]);
    return {
      opacity: flipProgress.value < 0.5 ? 1 : 0,
      transform: [{ perspective: 1200 }, { rotateY: `${rotateY}deg` }],
      backfaceVisibility: 'hidden',
    };
  });

  const backFlipStyle = useAnimatedStyle(() => {
    const rotateY = interpolate(flipProgress.value, [0, 1], [180, 360]);
    return {
      opacity: flipProgress.value >= 0.5 ? 1 : 0,
      transform: [{ perspective: 1200 }, { rotateY: `${rotateY}deg` }],
      backfaceVisibility: 'hidden',
    };
  });

  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [article.id]);

  const showBottomFade =
    !showWhyItMatters &&
    scrollContentH > scrollViewportH + 6 &&
    scrollOffsetY < scrollContentH - scrollViewportH - 8;

  const cardPanGesture = useHorizontalCardPanGesture(cardIndex, panShared);

  const isCover = article.id === '__ftue_welcome__';
  const sansStyle = Fonts?.sans
    ? ({ fontFamily: Fonts.sans } as Record<string, unknown>)
    : {};
  const sansSemiBold =
    Platform.OS === 'web'
      ? ({ ...sansStyle, fontWeight: '600' } as Record<string, unknown>)
      : ({ fontFamily: 'BricolageGrotesque_600SemiBold' } as Record<
          string,
          unknown
        >);

  const points = useMemo(
    () => splitSummaryIntoPoints(article.ai_summary),
    [article.ai_summary]
  );
  const whatHappenedText = (points[0] ?? article.ai_summary ?? '').trim();
  const keyDevelopments = points.slice(1);
  const explanationPoints = useMemo(
    () => splitExplanationPoints(article.ai_explanation),
    [article.ai_explanation]
  );

  const showingPhoto = Boolean(
    showImages && article.image_url && !imageLoadFailed
  );
  // Top ~48% of card height for photos; compact header band when showing pattern art
  const heroHeight = showingPhoto
    ? Math.max(190, Math.round(cardHeight * 0.48))
    : compact
      ? 100
      : 112;
  const topicLabel = article.topic ? formatMetaLabel(article.topic) : null;
  const topicVisual = getTopicVisual(article.topic);

  const cardShellStyle = {
    flex: 1,
    borderRadius: 26,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden' as const,
    borderWidth: Platform.OS === 'web' ? 0 : 1,
    borderColor: 'rgba(28, 25, 23, 0.08)',
    boxShadow:
      Platform.OS === 'web'
        ? '0 10px 28px -6px rgba(28, 25, 23, 0.2), 0 0 0 1px rgba(28, 25, 23, 0.08)'
        : '0 10px 26px -4px rgba(28, 25, 23, 0.18), 0 2px 6px rgba(28, 25, 23, 0.08)',
    shadowColor: '#1C1917',
    shadowOpacity: 0.12,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
  };

  if (isCover) {
    return (
      <GestureDetector gesture={cardPanGesture}>
        <View style={cardShellStyle}>
          <EditionCoverCard
            article={article}
            editionMeta={editionMeta}
            fontScale={fontScale}
            compact={compact}
            onStart={onStartEdition}
          />
        </View>
      </GestureDetector>
    );
  }

  return (
    <GestureDetector gesture={cardPanGesture}>
      <View style={{ flex: 1, position: 'relative' }}>
        {/* Back Face: Dark Glass / Bokeh "Why it matters" */}
        <Animated.View
          pointerEvents={showWhyItMatters ? 'auto' : 'none'}
          style={[
            cardShellStyle,
            {
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: '#0B1120',
              borderWidth: 1,
              borderColor: 'rgba(255, 255, 255, 0.14)',
            },
            backFlipStyle,
          ]}
        >
          {/* Unified Full-Card Bokeh / Blurred Image Background */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              overflow: 'hidden',
            }}
          >
            {showingPhoto && article.image_url ? (
              <Image
                source={{ uri: article.image_url }}
                recyclingKey={`${article.id}-bokeh`}
                contentFit="cover"
                blurRadius={Platform.OS === 'web' ? 0 : 32}
                style={{
                  position: 'absolute',
                  top: -32,
                  left: -32,
                  right: -32,
                  bottom: -32,
                  ...(Platform.OS === 'web'
                    ? ({
                        filter: 'blur(40px) saturate(1.5) brightness(0.42)',
                        transform: 'scale(1.22)',
                      } as Record<string, unknown>)
                    : {}),
                }}
              />
            ) : (
              <>
                <View
                  style={{
                    position: 'absolute',
                    top: -40,
                    right: -30,
                    width: 240,
                    height: 240,
                    borderRadius: 999,
                    backgroundColor: topicVisual?.color ?? '#0D9488',
                    opacity: 0.3,
                  }}
                />
                <View
                  style={{
                    position: 'absolute',
                    bottom: -60,
                    left: -40,
                    width: 280,
                    height: 280,
                    borderRadius: 999,
                    backgroundColor: '#14B8A6',
                    opacity: 0.2,
                  }}
                />
              </>
            )}
            {/* Frosted Dark Glass Scrim */}
            <View
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(11, 17, 32, 0.62)',
                ...(Platform.OS === 'web'
                  ? ({ backdropFilter: 'blur(24px)' } as Record<string, unknown>)
                  : {}),
              }}
            />
          </View>

          <View style={{ flex: 1 }}>
            {/* Top Header: Seamless Top-Right Image dissolving Left & Down into Unified Glass */}
            <Pressable
              onPress={() => toggleWhyItMatters(false)}
              accessibilityRole="button"
              accessibilityLabel="Tap to return to story"
              style={{
                height: compact ? 96 : 112,
                width: '100%',
                position: 'relative',
                flexDirection: 'row',
                alignItems: 'center',
                overflow: 'hidden',
                ...(Platform.OS === 'web'
                  ? ({ cursor: 'pointer' } as Record<string, unknown>)
                  : {}),
              }}
            >
              {/* Crisp Image on Top-Right feathered left AND down */}
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  top: 0,
                  right: 0,
                  bottom: 0,
                  width: '58%',
                  overflow: 'hidden',
                  ...(Platform.OS === 'web'
                    ? ({
                        maskImage:
                          'linear-gradient(to right, transparent 0%, rgba(0, 0, 0, 0.35) 28%, rgba(0, 0, 0, 0.9) 62%, black 85%), linear-gradient(to bottom, black 50%, rgba(0, 0, 0, 0.5) 78%, transparent 100%)',
                        WebkitMaskImage:
                          'linear-gradient(to right, transparent 0%, rgba(0, 0, 0, 0.35) 28%, rgba(0, 0, 0, 0.9) 62%, black 85%), linear-gradient(to bottom, black 50%, rgba(0, 0, 0, 0.5) 78%, transparent 100%)',
                        maskComposite: 'intersect',
                        WebkitMaskComposite: 'source-in',
                      } as Record<string, unknown>)
                    : {}),
                }}
              >
                {showingPhoto && article.image_url ? (
                  <Image
                    source={{ uri: article.image_url }}
                    recyclingKey={`${article.id}-header-thumb`}
                    contentFit="cover"
                    style={{ width: '100%', height: '100%' }}
                  />
                ) : (
                  <TopicPatternBanner topic={article.topic} />
                )}
              </View>

              {/* Native fallback fade for top-right image */}
              {Platform.OS !== 'web' ? (
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                  }}
                >
                  <Svg width="100%" height="100%" preserveAspectRatio="none">
                    <Defs>
                      <LinearGradient id={`header-bleed-${article.id}`} x1="0" y1="0" x2="1" y2="0">
                        <Stop offset="0" stopColor="#0B1120" stopOpacity="0.85" />
                        <Stop offset="0.45" stopColor="#0B1120" stopOpacity="0.65" />
                        <Stop offset="0.72" stopColor="#0B1120" stopOpacity="0.18" />
                        <Stop offset="1" stopColor="#0B1120" stopOpacity="0" />
                      </LinearGradient>
                    </Defs>
                    <Rect
                      x="0"
                      y="0"
                      width="100%"
                      height="100%"
                      fill={`url(#header-bleed-${article.id})`}
                    />
                  </Svg>
                </View>
              ) : null}

              {/* Left-aligned Topic Eyebrow + 'WHY IT MATTERS' Section Heading */}
              <View
                style={{
                  width: '62%',
                  paddingLeft: 22,
                  paddingRight: 12,
                  zIndex: 2,
                  gap: 6,
                }}
              >
                {topicLabel ? (
                  <Text
                    style={{
                      ...sansSemiBold,
                      fontSize: scaleFont(11.5, fontScale),
                      color: 'rgba(255, 255, 255, 0.68)',
                    }}
                    numberOfLines={1}
                  >
                    {topicLabel}
                  </Text>
                ) : null}
                <Text
                  style={{
                    ...sansSemiBold,
                    fontSize: scaleFont(12, fontScale),
                    letterSpacing: 0.4,
                    textTransform: 'uppercase',
                    color: '#5EEAD4',
                  }}
                >
                  Why it matters
                </Text>
              </View>
            </Pressable>

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{
                flexGrow: 1,
                paddingHorizontal: 22,
                paddingTop: 4,
                paddingBottom: 18,
                gap: 16,
              }}
              showsVerticalScrollIndicator={false}
            >
              <Pressable
                onPress={() => toggleWhyItMatters(false)}
                accessibilityRole="button"
                accessibilityLabel="Tap to return to story"
                style={{
                  gap: 16,
                  ...(Platform.OS === 'web'
                    ? ({ cursor: 'pointer' } as Record<string, unknown>)
                    : {}),
                }}
              >
                {/* Story Headline */}
                <Text
                  style={{
                    ...getNewsFontStyle('700'),
                    fontSize: scaleFont(compact ? 20 : 22.5, fontScale),
                    lineHeight: scaleFont(compact ? 25.5 : 28.5, fontScale),
                    color: '#FFFFFF',
                    paddingBottom: 6,
                  }}
                >
                  {article.ai_headline}
                </Text>

                {explanationPoints.length > 0 ? (
                  <View style={{ gap: 14 }}>
                    {explanationPoints.map((pt, idx) => (
                      <View
                        key={idx}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'stretch',
                          gap: 12,
                        }}
                      >
                        <View
                          style={{
                            width: 2.5,
                            borderRadius: 999,
                            backgroundColor: 'rgba(45, 212, 191, 0.55)',
                            marginVertical: 3,
                          }}
                        />
                        <Text
                          style={{
                            ...sansStyle,
                            flex: 1,
                            fontSize: scaleFont(15.5, fontScale),
                            lineHeight: scaleFont(24, fontScale),
                            color: 'rgba(255, 255, 255, 0.92)',
                          }}
                        >
                          {parseAnchorSegments(pt).map((seg, sIdx) => (
                            <Text
                              key={sIdx}
                              style={
                                seg.isAnchor
                                  ? { fontWeight: '700', color: '#FFFFFF' }
                                  : undefined
                              }
                            >
                              {seg.text}
                            </Text>
                          ))}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text
                    style={{
                      ...sansStyle,
                      fontSize: scaleFont(15, fontScale),
                      lineHeight: scaleFont(22, fontScale),
                      color: 'rgba(255, 255, 255, 0.72)',
                    }}
                  >
                    Additional context is not available for this story yet.
                  </Text>
                )}
              </Pressable>

            {/* Context helpfulness feedback */}
            <View
              style={{
                marginTop: 14,
                paddingTop: 12,
                gap: 10,
              }}
            >
              {contextFeedback?.step === 'sent' ? (
                <Text
                  style={{
                    ...sansSemiBold,
                    fontSize: scaleFont(13.5, fontScale),
                    color: '#5EEAD4',
                  }}
                >
                  Thanks for the feedback!
                </Text>
              ) : contextFeedback?.step === 'note' ? (
                <View style={{ gap: 10 }}>
                  <Text
                    style={{
                      ...sansSemiBold,
                      fontSize: scaleFont(13.5, fontScale),
                      color: 'rgba(255, 255, 255, 0.9)',
                    }}
                  >
                    Anything we can improve? (optional)
                  </Text>
                  <TextInput
                    ref={contextNoteInputRef}
                    value={contextNoteText}
                    onChangeText={onChangeContextNoteText}
                    placeholder="Add a quick note..."
                    placeholderTextColor="rgba(255, 255, 255, 0.45)"
                    multiline
                    style={{
                      ...sansStyle,
                      fontSize: scaleFont(14, fontScale),
                      color: '#FFFFFF',
                      backgroundColor: 'rgba(255, 255, 255, 0.1)',
                      borderWidth: 1,
                      borderColor: 'rgba(255, 255, 255, 0.2)',
                      borderRadius: 12,
                      padding: 12,
                      minHeight: 72,
                      textAlignVertical: 'top',
                    }}
                  />
                  <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
                    <Pressable
                      onPress={() => onCancelContextNote(article.id)}
                      style={{
                        paddingHorizontal: 14,
                        paddingVertical: 8,
                        borderRadius: 999,
                        backgroundColor: 'rgba(255, 255, 255, 0.14)',
                      }}
                    >
                      <Text style={{ ...sansSemiBold, fontSize: 13, color: '#FFFFFF' }}>
                        Skip
                      </Text>
                    </Pressable>
                    <Pressable
                      disabled={sendingContextNote}
                      onPress={() => void onSendContextNote(article.id)}
                      style={{
                        paddingHorizontal: 16,
                        paddingVertical: 8,
                        borderRadius: 999,
                        backgroundColor: '#0D9488',
                        opacity: sendingContextNote ? 0.6 : 1,
                      }}
                    >
                      <Text style={{ ...sansSemiBold, fontSize: 13, color: '#FFFFFF' }}>
                        {sendingContextNote ? 'Sending...' : 'Send'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <Text
                    style={{
                      ...sansStyle,
                      fontSize: scaleFont(13.5, fontScale),
                      color: 'rgba(255, 255, 255, 0.78)',
                    }}
                  >
                    Was this context helpful?
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation?.();
                          void onContextFeedback(article, 'helpful');
                        }}
                        accessibilityLabel="Helpful"
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                          paddingHorizontal: 12,
                          paddingVertical: 7,
                          borderRadius: 999,
                          backgroundColor: 'rgba(255, 255, 255, 0.14)',
                          borderWidth: 1,
                          borderColor: 'rgba(255, 255, 255, 0.2)',
                        }}
                      >
                        <ThumbIcon direction="up" size={14} color="#5EEAD4" />
                        <Text style={{ ...sansSemiBold, fontSize: 12.5, color: '#FFFFFF' }}>
                          Yes
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation?.();
                          void onContextFeedback(article, 'not_helpful');
                        }}
                        accessibilityLabel="Not helpful"
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                          paddingHorizontal: 12,
                          paddingVertical: 7,
                          borderRadius: 999,
                          backgroundColor: 'rgba(255, 255, 255, 0.14)',
                          borderWidth: 1,
                          borderColor: 'rgba(255, 255, 255, 0.2)',
                        }}
                      >
                        <ThumbIcon direction="down" size={14} color="rgba(255, 255, 255, 0.85)" />
                        <Text style={{ ...sansSemiBold, fontSize: 12.5, color: '#FFFFFF' }}>
                          No
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>

              <Pressable
                onPress={() => toggleWhyItMatters(false)}
                accessibilityRole="button"
                accessibilityLabel="Tap to return to story"
                style={{
                  flexGrow: 1,
                  minHeight: 24,
                  ...(Platform.OS === 'web'
                    ? ({ cursor: 'pointer' } as Record<string, unknown>)
                    : {}),
                }}
              />

              {/* Back Footer: Source (bottom left) + Flip '↺' (bottom right) */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingTop: 12,
                }}
              >
                {article.original_url ? (
                  <Pressable
                    onPress={() => void openArticleUrl(article.original_url)}
                    accessibilityRole="link"
                    accessibilityLabel="Open original source"
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      borderRadius: 999,
                      backgroundColor: 'rgba(255, 255, 255, 0.14)',
                      borderWidth: 1,
                      borderColor: 'rgba(255, 255, 255, 0.2)',
                      ...(Platform.OS === 'web'
                        ? ({ cursor: 'pointer' } as Record<string, unknown>)
                        : {}),
                    }}
                  >
                    <Text
                      style={{
                        ...sansSemiBold,
                        fontSize: scaleFont(12.5, fontScale),
                        color: '#FFFFFF',
                      }}
                    >
                      Source
                    </Text>
                  </Pressable>
                ) : (
                  <View />
                )}

                <Pressable
                  onPress={() => toggleWhyItMatters(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Flip card back to story"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: 'rgba(255, 255, 255, 0.14)',
                    borderWidth: 1,
                    borderColor: 'rgba(255, 255, 255, 0.2)',
                    ...(Platform.OS === 'web'
                      ? ({ cursor: 'pointer' } as Record<string, unknown>)
                      : {}),
                  }}
                >
                  <CardFlipIcon size={17} color="#FFFFFF" />
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </Animated.View>

        {/* Front Face: 50% Hero Image + 50% Heading & Accordion Sections */}
        <Animated.View
          pointerEvents={showWhyItMatters ? 'none' : 'auto'}
          style={[
            cardShellStyle,
            {
              position: 'relative',
            },
            frontFlipStyle,
          ]}
        >
          <ScrollView
            ref={scrollRef}
            style={{
              flex: 1,
              ...(Platform.OS === 'web'
                ? ({ overscrollBehavior: 'none' } as Record<string, unknown>)
                : {}),
            }}
            contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
            showsVerticalScrollIndicator={false}
            onLayout={(e) => setScrollViewportH(e.nativeEvent.layout.height)}
            onContentSizeChange={(_w, h) => setScrollContentH(h)}
            onScroll={(e) => setScrollOffsetY(e.nativeEvent.contentOffset.y)}
            scrollEventThrottle={16}
            bounces={false}
            overScrollMode="never"
          >
            {/* Top ~50% Hero Image */}
            <View
              style={{
                height: heroHeight,
                width: '100%',
                position: 'relative',
                backgroundColor: '#FFFFFF',
                overflow: 'hidden',
              }}
            >
              <Pressable
                onPress={() => toggleWhyItMatters(true)}
                accessibilityRole="button"
                accessibilityLabel="Tap to flip card and see why this story matters"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  overflow: 'hidden',
                  ...(Platform.OS === 'web'
                    ? ({
                        maskImage:
                          'linear-gradient(to bottom, black 0%, black 48%, rgba(0, 0, 0, 0.72) 62%, rgba(0, 0, 0, 0.32) 74%, rgba(0, 0, 0, 0.08) 84%, transparent 91%)',
                        WebkitMaskImage:
                          'linear-gradient(to bottom, black 0%, black 48%, rgba(0, 0, 0, 0.72) 62%, rgba(0, 0, 0, 0.32) 74%, rgba(0, 0, 0, 0.08) 84%, transparent 91%)',
                      } as Record<string, unknown>)
                    : {}),
                }}
              >
                {showingPhoto ? (
                  <Image
                    source={{ uri: article.image_url! }}
                    recyclingKey={article.id}
                    contentFit="cover"
                    transition={200}
                    onError={() => setImageLoadFailed(true)}
                    style={{
                      width: '100%',
                      height: '110%',
                    }}
                  />
                ) : (
                  <TopicPatternBanner topic={article.topic} />
                )}

                {/* Smooth top scrim for overlay legibility */}
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    height: 76,
                  }}
                >
                  <Svg width="100%" height="100%" preserveAspectRatio="none">
                    <Defs>
                      <LinearGradient id={`hero-top-${article.id}`} x1="0" y1="0" x2="0" y2="1">
                        <Stop offset="0" stopColor="#0F172A" stopOpacity="0.45" />
                        <Stop offset="1" stopColor="#0F172A" stopOpacity="0" />
                      </LinearGradient>
                    </Defs>
                    <Rect
                      x="0"
                      y="0"
                      width="100%"
                      height="100%"
                      fill={`url(#hero-top-${article.id})`}
                    />
                  </Svg>
                </View>

                {/* Smooth bottom fade into white card body (native; web uses maskImage above) */}
                {Platform.OS !== 'web' ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      bottom: -1,
                      left: 0,
                      right: 0,
                      height: showingPhoto ? 140 : 44,
                    }}
                  >
                    <Svg width="100%" height="100%" preserveAspectRatio="none">
                      <Defs>
                        <LinearGradient id={`hero-fade-${article.id}`} x1="0" y1="0" x2="0" y2="1">
                          <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
                          <Stop offset="0.28" stopColor="#FFFFFF" stopOpacity="0.28" />
                          <Stop offset="0.54" stopColor="#FFFFFF" stopOpacity="0.68" />
                          <Stop offset="0.74" stopColor="#FFFFFF" stopOpacity="0.92" />
                          <Stop offset="0.86" stopColor="#FFFFFF" stopOpacity="1" />
                          <Stop offset="1" stopColor="#FFFFFF" stopOpacity="1" />
                        </LinearGradient>
                      </Defs>
                      <Rect
                        x="0"
                        y="0"
                        width="100%"
                        height="100%"
                        fill={`url(#hero-fade-${article.id})`}
                      />
                    </Svg>
                  </View>
                ) : null}
              </Pressable>

              {/* Top Overlay Row: Topic Pill + Position & Bookmark */}
              <View
                pointerEvents="box-none"
                style={{
                  position: 'absolute',
                  top: 14,
                  left: 14,
                  right: 14,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                  {activeTopic ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        backgroundColor: 'rgba(20, 24, 33, 0.72)',
                        paddingHorizontal: 11,
                        paddingVertical: 5,
                        borderRadius: 999,
                      }}
                    >
                      <Text
                        style={{
                          ...sansSemiBold,
                          fontSize: 12,
                          color: '#FAF9F6',
                        }}
                        numberOfLines={1}
                      >
                        {formatMetaLabel(activeTopic)}
                      </Text>
                      {onClearTopic ? (
                        <Pressable
                          onPress={(e) => {
                            e.stopPropagation?.();
                            onClearTopic();
                          }}
                          hitSlop={8}
                          accessibilityLabel="Clear topic filter"
                        >
                          <Text style={{ ...sansSemiBold, fontSize: 12, color: '#2DD4BF' }}>
                            ✕
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : topicLabel ? (
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation?.();
                        if (article.topic && onSelectTopic) {
                          onSelectTopic(article.topic);
                        }
                      }}
                      hitSlop={6}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        backgroundColor: 'rgba(20, 24, 33, 0.72)',
                        paddingHorizontal: 11,
                        paddingVertical: 5,
                        borderRadius: 999,
                      }}
                    >
                      <Text
                        style={{
                          ...sansSemiBold,
                          fontSize: 12,
                          color: '#FAF9F6',
                        }}
                        numberOfLines={1}
                      >
                        {topicLabel}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {/* Top-right slot intentionally empty (counter moved above cards, bookmark moved to footer) */}
                <View />
              </View>

              {/* Onboarding-only hint */}
              {showOnboardingTips ? (
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    bottom: showingPhoto ? 58 : 12,
                    right: compact ? 18 : 22,
                    backgroundColor: 'rgba(15, 118, 110, 0.1)',
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    borderRadius: 999,
                  }}
                >
                  <Text
                    style={{
                      ...sansSemiBold,
                      fontSize: 11,
                      color: '#0F766E',
                    }}
                  >
                    Tap to see why it matters
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Bottom Content: Overlap into photo fade when showingPhoto; tight below pattern when not */}
            <View
              style={{
                paddingHorizontal: compact ? 18 : 22,
                marginTop: showingPhoto ? -50 : -8,
                zIndex: 2,
                gap: 12,
              }}
            >
              <Pressable
                onPress={() => toggleWhyItMatters(true)}
                accessibilityRole="button"
                accessibilityLabel="Tap to flip card and see why this story matters"
                style={{
                  gap: 12,
                  ...(Platform.OS === 'web'
                    ? ({ cursor: 'pointer' } as Record<string, unknown>)
                    : {}),
                }}
              >
                <Text
                  style={{
                    ...getNewsFontStyle('700'),
                    fontSize: scaleFont(compact ? 20 : 22.5, fontScale),
                    lineHeight: scaleFont(compact ? 25.5 : 28.5, fontScale),
                    color: '#1C1917',
                  }}
                >
                  {article.ai_headline}
                </Text>

                {/* What happened */}
                {whatHappenedText ? (
                  <View
                    style={{
                      paddingTop: 12,
                    }}
                  >
                    <Text
                      style={{
                        ...sansSemiBold,
                        fontSize: scaleFont(12, fontScale),
                        letterSpacing: 0.4,
                        textTransform: 'uppercase',
                        color: '#0F766E',
                      }}
                    >
                      What happened
                    </Text>
                    <Text
                      style={{
                        ...sansStyle,
                        fontSize: scaleFont(compact ? 15 : 15.5, fontScale),
                        lineHeight: scaleFont(compact ? 21.5 : 22.5, fontScale),
                        color: '#292524',
                        marginTop: 6,
                      }}
                    >
                      {whatHappenedText}
                    </Text>
                  </View>
                ) : null}

                {/* Key developments */}
                {keyDevelopments.length > 0 ? (
                  <View
                    style={{
                      paddingTop: 14,
                    }}
                  >
                    <Text
                      style={{
                        ...sansSemiBold,
                        fontSize: scaleFont(12, fontScale),
                        letterSpacing: 0.4,
                        textTransform: 'uppercase',
                        color: '#57534E',
                      }}
                    >
                      Key developments
                    </Text>
                    <View style={{ gap: 10, marginTop: 8 }}>
                      {keyDevelopments.map((point, index) => (
                        <View
                          key={index}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'flex-start',
                            gap: 9,
                          }}
                        >
                          <View
                            style={{
                              width: 5,
                              height: 5,
                              borderRadius: 999,
                              backgroundColor: '#0F766E',
                              marginTop: scaleFont(8, fontScale),
                            }}
                          />
                          <Text
                            style={{
                              ...sansStyle,
                              flex: 1,
                              fontSize: scaleFont(14.5, fontScale),
                              lineHeight: scaleFont(21.5, fontScale),
                              color: '#44403C',
                            }}
                          >
                            {parseAnchorSegments(point).map((seg, segIdx) => (
                              <Text
                                key={segIdx}
                                style={
                                  seg.isAnchor
                                    ? { fontWeight: '700', color: '#1C1917' }
                                    : undefined
                                }
                              >
                                {seg.text}
                              </Text>
                            ))}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}
              </Pressable>

              {/* Footer: Topic Vote + Bookmark + Flip ('↺') */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingTop: 14,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Pressable
                    onPress={() => void onVote(article, 'like')}
                    accessibilityLabel="More like this"
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 999,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: currentVote === 'like' ? '#CCFBF1' : '#F5F5F4',
                    }}
                  >
                    <ThumbIcon
                      direction="up"
                      size={16}
                      color={currentVote === 'like' ? '#0F766E' : '#57534E'}
                    />
                  </Pressable>
                  <Pressable
                    onPress={() => void onVote(article, 'dislike')}
                    accessibilityLabel="Less like this"
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 999,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: currentVote === 'dislike' ? '#FEE2E2' : '#F5F5F4',
                    }}
                  >
                    <ThumbIcon
                      direction="down"
                      size={16}
                      color={currentVote === 'dislike' ? '#B91C1C' : '#57534E'}
                    />
                  </Pressable>
                  <Pressable
                    onPress={() => onToggleSave(article)}
                    accessibilityRole="button"
                    accessibilityLabel={isSaved ? 'Remove bookmark' : 'Save for later'}
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 999,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: isSaved ? '#CCFBF1' : '#F5F5F4',
                    }}
                  >
                    <BookmarkIcon
                      filled={isSaved}
                      size={16}
                      color={isSaved ? '#0F766E' : '#57534E'}
                    />
                  </Pressable>
                </View>

                <Pressable
                  onPress={() => toggleWhyItMatters(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Flip card to see why it matters"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: '#F0FDFA',
                    borderWidth: 1,
                    borderColor: '#CCFBF1',
                    ...(Platform.OS === 'web'
                      ? ({ cursor: 'pointer' } as Record<string, unknown>)
                      : {}),
                  }}
                >
                  <CardFlipIcon size={17} color="#0F766E" />
                </Pressable>
              </View>
            </View>
            </ScrollView>

            {/* Subtle bottom fade when card text overflows */}
            {showBottomFade ? (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: 44,
                }}
              >
                <Svg width="100%" height="100%" preserveAspectRatio="none">
                  <Defs>
                    <LinearGradient id={`fade-${article.id}`} x1="0" y1="0" x2="0" y2="1">
                      <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
                      <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0.96" />
                    </LinearGradient>
                  </Defs>
                  <Rect x="0" y="0" width="100%" height="100%" fill={`url(#fade-${article.id})`} />
                </Svg>
              </View>
            ) : null}
        </Animated.View>
      </View>
    </GestureDetector>
  );
});

export function HorizontalNewsDeck({
  articles,
  onIndexChange,
  onRequestOlderNews,
  activeTopic,
  onSelectTopic,
  onClearTopic,
  showOnboardingTips = false,
  showImages = true,
  fontScale = 1,
  savedArticleIds: controlledSavedIds,
  savedCount,
  onOpenSavedForLater,
  onToggleSaveArticle,
  articleVotes: controlledArticleVotes,
  onVoteArticle,
  streakDays,
  nextEditionText,
  resetToken = 0,
}: HorizontalNewsDeckProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [feedbackStep, setFeedbackStep] = useState<'idle' | 'note' | 'sent'>('idle');
  const [feedbackDocId, setFeedbackDocId] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [sendingNote, setSendingNote] = useState(false);
  const [localArticleVotes, setLocalArticleVotes] = useState<
    Record<string, ArticlePreferenceVote>
  >({});
  const effectiveArticleVotes = controlledArticleVotes ?? localArticleVotes;
  const [contextFeedbackByArticle, setContextFeedbackByArticle] = useState<
    Record<
      string,
      {
        sentiment: 'helpful' | 'not_helpful';
        step: 'note' | 'sent';
        docId?: string;
      }
    >
  >({});
  const [contextNoteText, setContextNoteText] = useState('');
  const [sendingContextNote, setSendingContextNote] = useState(false);
  const [localSavedIds, setLocalSavedIds] = useState<Record<string, boolean>>({});
  const effectiveSavedIds = controlledSavedIds ?? localSavedIds;

  const noteInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const contextNoteInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const contextFeedbackDocPromisesRef = useRef<
    Record<string, Promise<string | null>>
  >({});
  const onIndexChangeRef = useRef(onIndexChange);
  useEffect(() => {
    onIndexChangeRef.current = onIndexChange;
  }, [onIndexChange]);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current) {
        clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  const { width, height } = useWindowDimensions();
  const [cardAreaHeight, setCardAreaHeight] = useState(() =>
    Math.round(height * 0.74)
  );
  const isCompactHeight = cardAreaHeight < 540;
  const cardWidth = Math.max(260, Math.min(width - 42, 460));

  const activeIdxSV = useSharedValue(0);
  const articlesLenSV = useSharedValue(articles.length);
  const translateX = useSharedValue(0);
  const cardWidthSV = useSharedValue(cardWidth);
  const swipeThresholdSV = useSharedValue(Math.min(cardWidth * 0.2, 74));
  const prevTranslateX = useSharedValue(-(cardWidth + 48));
  const isPullingPrev = useSharedValue(false);
  const isAnimating = useSharedValue(false);

  useEffect(() => {
    cardWidthSV.set(cardWidth);
    swipeThresholdSV.set(Math.min(cardWidth * 0.2, 74));
  }, [cardWidth, cardWidthSV, swipeThresholdSV]);

  useEffect(() => {
    articlesLenSV.set(articles.length);
  }, [articles.length, articlesLenSV]);

  const handleToggleSave = useCallback(
    (article: Article) => {
      if (onToggleSaveArticle) {
        onToggleSaveArticle(article);
        return;
      }
      setLocalSavedIds((prev) => {
        const next = { ...prev };
        if (next[article.id]) {
          delete next[article.id];
        } else {
          next[article.id] = true;
        }
        return next;
      });
    },
    [onToggleSaveArticle]
  );

  const savedArticlesList = useMemo(
    () =>
      articles.filter(
        (a) => a.id !== '__ftue_welcome__' && Boolean(effectiveSavedIds[a.id])
      ),
    [articles, effectiveSavedIds]
  );

  const [mountNowMs] = useState(() => Date.now());
  const editionMeta = useMemo<EditionCoverMeta>(() => {
    const storyArticles = articles.filter((a) => a.id !== '__ftue_welcome__');
    const seenTopics = new Set<string>();
    const topics: string[] = [];
    let totalWords = 0;
    let latestTimestampMs = 0;

    for (const item of storyArticles) {
      const topicName = item.topic?.trim();
      if (topicName) {
        const key = topicName.toLowerCase();
        if (!seenTopics.has(key)) {
          seenTopics.add(key);
          topics.push(topicName);
        }
      }
      const chunk = `${item.ai_headline ?? ''} ${item.ai_summary ?? ''}`.trim();
      if (chunk) totalWords += chunk.split(/\s+/).length;
      const ts = item.edited_at ?? item.approved_at;
      if (ts) {
        const parsed = Date.parse(ts);
        if (!Number.isNaN(parsed) && parsed > latestTimestampMs) {
          latestTimestampMs = parsed;
        }
      }
    }

    const readMinutes =
      storyArticles.length > 0
        ? Math.max(1, Math.round(Math.max(totalWords / 160, storyArticles.length * 0.42)))
        : 0;

    let editedAgoText: string | null = null;
    if (latestTimestampMs > 0) {
      const diffMins = Math.round(Math.max(0, mountNowMs - latestTimestampMs) / 60000);
      if (diffMins < 2) editedAgoText = 'just now';
      else if (diffMins < 60) editedAgoText = `${diffMins}m ago`;
      else if (diffMins < 1440) editedAgoText = `${Math.max(1, Math.round(diffMins / 60))}h ago`;
      else editedAgoText = `${Math.max(1, Math.round(diffMins / 1440))}d ago`;
    }

    return { storyCount: storyArticles.length, readMinutes, topics, editedAgoText };
  }, [articles, mountNowMs]);

  const storyCount = editionMeta.storyCount;
  const hasCoverCard = articles[0]?.id === '__ftue_welcome__';

  const syncCurrentIndexFromWorklet = useCallback((nextIdx: number) => {
    setCurrentIndex(nextIdx);
    onIndexChangeRef.current?.(nextIdx);
  }, []);

  const panShared = useMemo<HorizontalPanSharedState>(
    () => ({
      activeIdxSV,
      articlesLenSV,
      translateX,
      prevTranslateX,
      isPullingPrev,
      isAnimating,
      cardWidthSV,
      swipeThresholdSV,
      syncCurrentIndexFromWorklet,
    }),
    [
      activeIdxSV,
      articlesLenSV,
      translateX,
      prevTranslateX,
      isPullingPrev,
      isAnimating,
      cardWidthSV,
      swipeThresholdSV,
      syncCurrentIndexFromWorklet,
    ]
  );

  const [prevResetToken, setPrevResetToken] = useState(resetToken);
  if (resetToken !== prevResetToken) {
    setPrevResetToken(resetToken);
    setCurrentIndex(0);
  }

  const resetDeck = useCallback(() => {
    isAnimating.set(false);
    isPullingPrev.set(false);
    activeIdxSV.set(0);
    translateX.set(0);
    prevTranslateX.set(-(cardWidthSV.value + 48));
    setCurrentIndex(0);
    onIndexChangeRef.current?.(0);
  }, [activeIdxSV, cardWidthSV, isAnimating, isPullingPrev, prevTranslateX, translateX]);

  useEffect(() => {
    if (resetToken > 0) {
      isAnimating.set(false);
      isPullingPrev.set(false);
      activeIdxSV.set(0);
      translateX.set(0);
      prevTranslateX.set(-(cardWidthSV.value + 48));
      onIndexChangeRef.current?.(0);
    }
  }, [resetToken, activeIdxSV, cardWidthSV, isAnimating, isPullingPrev, prevTranslateX, translateX]);

  const advanceToNext = useCallback(() => {
    if (isAnimating.value) return;
    const activeIdx = activeIdxSV.value;
    if (activeIdx >= articlesLenSV.value) return;
    const offscreenLeft = -(cardWidthSV.value + 64);
    isAnimating.set(true);
    translateX.set(
      withTiming(offscreenLeft, { duration: 210, easing: EXIT_EASING }, () => {
        const nextIdx = activeIdx + 1;
        activeIdxSV.set(nextIdx);
        translateX.set(0);
        prevTranslateX.set(offscreenLeft);
        isAnimating.set(false);
        runOnJS(syncCurrentIndexFromWorklet)(nextIdx);
      })
    );
  }, [
    activeIdxSV,
    articlesLenSV,
    cardWidthSV,
    isAnimating,
    prevTranslateX,
    syncCurrentIndexFromWorklet,
    translateX,
  ]);

  const goToPrevious = useCallback(() => {
    if (isAnimating.value) return;
    const activeIdx = activeIdxSV.value;
    if (activeIdx <= 0) return;
    const offscreenLeft = -(cardWidthSV.value + 64);
    isAnimating.set(true);
    prevTranslateX.set(offscreenLeft);
    prevTranslateX.set(
      withTiming(0, { duration: 220, easing: EXIT_EASING }, () => {
        const nextIdx = activeIdx - 1;
        activeIdxSV.set(nextIdx);
        translateX.set(0);
        prevTranslateX.set(offscreenLeft);
        isAnimating.set(false);
        runOnJS(syncCurrentIndexFromWorklet)(nextIdx);
      })
    );
  }, [
    activeIdxSV,
    cardWidthSV,
    isAnimating,
    prevTranslateX,
    syncCurrentIndexFromWorklet,
    translateX,
  ]);

  // Keyboard navigation on web (Left = previous, Right = next)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.key === 'ArrowRight') {
        advanceToNext();
      } else if (e.key === 'ArrowLeft') {
        goToPrevious();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [advanceToNext, goToPrevious]);

  const handleVote = useCallback(
    async (article: Article, vote: ArticlePreferenceVote) => {
      if (onVoteArticle) {
        onVoteArticle(article, vote);
        return;
      }
      setLocalArticleVotes((prev) => ({ ...prev, [article.id]: vote }));
    },
    [onVoteArticle]
  );

  const handleContextFeedback = useCallback(
    async (article: Article, sentiment: 'helpful' | 'not_helpful') => {
      setContextFeedbackByArticle((prev) => ({
        ...prev,
        [article.id]: { sentiment, step: 'note' },
      }));
      setContextNoteText('');
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      focusTimerRef.current = setTimeout(() => {
        contextNoteInputRef.current?.focus();
      }, 220);

      const writePromise = addDoc(collection(db, 'feedback'), {
        type: 'context_feedback',
        article_id: article.id,
        headline: article.ai_headline,
        sentiment,
        note: null,
        location: getCoarseLocation(),
        created_at: new Date().toISOString(),
      })
        .then((ref) => {
          setContextFeedbackByArticle((prev) =>
            prev[article.id]
              ? { ...prev, [article.id]: { ...prev[article.id], docId: ref.id } }
              : prev
          );
          return ref.id;
        })
        .catch(() => null);

      contextFeedbackDocPromisesRef.current[article.id] = writePromise;
    },
    []
  );

  const handleSendContextNote = useCallback(
    async (articleId: string) => {
      const trimmed = contextNoteText.trim();
      if (!trimmed) {
        setContextFeedbackByArticle((prev) => ({
          ...prev,
          [articleId]: { ...prev[articleId], step: 'sent' },
        }));
        return;
      }
      setSendingContextNote(true);
      try {
        let docId = contextFeedbackByArticle[articleId]?.docId;
        const pendingDocPromise = contextFeedbackDocPromisesRef.current[articleId] as
          | Promise<string | null>
          | undefined;
        if (!docId && pendingDocPromise) {
          docId = (await pendingDocPromise) ?? undefined;
        }
        if (docId) {
          await updateDoc(doc(db, 'feedback', docId), {
            note: trimmed,
            updated_at: new Date().toISOString(),
          });
        }
      } finally {
        setSendingContextNote(false);
        setContextFeedbackByArticle((prev) => ({
          ...prev,
          [articleId]: { ...prev[articleId], step: 'sent' },
        }));
      }
    },
    [contextFeedbackByArticle, contextNoteText]
  );

  const handleCancelContextNote = useCallback((articleId: string) => {
    setContextFeedbackByArticle((prev) => ({
      ...prev,
      [articleId]: { ...prev[articleId], step: 'sent' },
    }));
  }, []);

  const handleEmojiSelect = useCallback(async (emoji: string, label: string) => {
    setFeedbackStep('note');
    setNoteText('');
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    focusTimerRef.current = setTimeout(() => {
      noteInputRef.current?.focus();
    }, 220);

    try {
      const docRef = await addDoc(collection(db, 'feedback'), {
        type: 'edition_feedback',
        emoji,
        label,
        note: null,
        location: getCoarseLocation(),
        created_at: new Date().toISOString(),
      });
      setFeedbackDocId(docRef.id);
    } catch {
      // ignore feedback write errors
    }
  }, []);

  const handleSendNote = useCallback(async () => {
    const trimmed = noteText.trim();
    if (!trimmed) {
      setFeedbackStep('sent');
      return;
    }
    setSendingNote(true);
    try {
      if (feedbackDocId) {
        await updateDoc(doc(db, 'feedback', feedbackDocId), {
          note: trimmed,
          updated_at: new Date().toISOString(),
        });
      }
    } finally {
      setSendingNote(false);
      setFeedbackStep('sent');
    }
  }, [feedbackDocId, noteText]);

  const caughtUpPanGesture = useHorizontalCardPanGesture(articles.length, panShared);
  const isCaughtUpActive = currentIndex >= articles.length;
  const sansStyle = Fonts?.sans
    ? ({ fontFamily: Fonts.sans } as Record<string, unknown>)
    : {};
  const sansSemiBold =
    Platform.OS === 'web'
      ? ({ ...sansStyle, fontWeight: '600' } as Record<string, unknown>)
      : ({ fontFamily: 'BricolageGrotesque_600SemiBold' } as Record<
          string,
          unknown
        >);

  const effectiveSavedCount = savedCount ?? savedArticlesList.length;
  const streakLine =
    typeof streakDays === 'number' && streakDays > 0
      ? formatStreakLine(streakDays)
      : null;

  const visibleIndices = useMemo(() => {
    const indices: number[] = [];
    for (
      let i = Math.max(0, currentIndex - 1);
      i <= Math.min(articles.length - 1, currentIndex + 2);
      i++
    ) {
      indices.push(i);
    }
    return indices;
  }, [articles.length, currentIndex]);

  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 14,
        paddingTop: 4,
        paddingBottom: 14,
      }}
    >
      <View
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          if (h > 200 && Math.abs(h - cardAreaHeight) > 4) {
            setCardAreaHeight(h);
          }
        }}
        style={{
          flex: 1,
          width: cardWidth,
          alignSelf: 'center',
          position: 'relative',
        }}
      >
        {/* Finite-deck Caught-Up End Card */}
        {currentIndex >= Math.max(0, articles.length - 2) ? (
          <HorizontalDeckSlot
            cardIndex={articles.length}
            activeIdxSV={activeIdxSV}
            translateX={translateX}
            prevTranslateX={prevTranslateX}
            cardWidthSV={cardWidthSV}
            isInteractive={isCaughtUpActive}
          >
            <GestureDetector gesture={caughtUpPanGesture}>
              <View
                style={{
                  flex: 1,
                  borderRadius: 26,
                  backgroundColor: '#FFFFFF',
                  borderWidth: Platform.OS === 'web' ? 0 : 1,
                  borderColor: 'rgba(28, 25, 23, 0.08)',
                  boxShadow:
                    Platform.OS === 'web'
                      ? '0 10px 28px -6px rgba(28, 25, 23, 0.2), 0 0 0 1px rgba(28, 25, 23, 0.08)'
                      : '0 10px 26px -4px rgba(28, 25, 23, 0.18)',
                  padding: 26,
                  justifyContent: 'space-between',
                }}
              >
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                  <View
                    style={{
                      width: 64,
                      height: 64,
                      borderRadius: 999,
                      backgroundColor: '#CCFBF1',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: 4,
                    }}
                  >
                    <Text style={{ fontSize: 28, color: '#0F766E' }}>✓</Text>
                  </View>
                  <Text
                    style={{
                      ...getNewsFontStyle('700'),
                      fontSize: scaleFont(26, fontScale),
                      lineHeight: scaleFont(32, fontScale),
                      color: '#1C1917',
                      textAlign: 'center',
                    }}
                  >
                    You&apos;re all caught up
                  </Text>
                  <Text
                    style={{
                      ...sansStyle,
                      fontSize: scaleFont(14.5, fontScale),
                      lineHeight: scaleFont(21, fontScale),
                      color: '#57534E',
                      textAlign: 'center',
                    }}
                  >
                    You finished all {storyCount} {storyCount === 1 ? 'story' : 'stories'} in this deck.
                    {nextEditionText ? ` Next edition ${nextEditionText}.` : ''}
                  </Text>
                  {streakLine ? (
                    <View
                      style={{
                        marginTop: 4,
                        backgroundColor: '#FFFBEB',
                        borderWidth: 1,
                        borderColor: '#FDE68A',
                        paddingHorizontal: 14,
                        paddingVertical: 6,
                        borderRadius: 999,
                      }}
                    >
                      <Text
                        style={{
                          ...sansSemiBold,
                          fontSize: scaleFont(13, fontScale),
                          color: '#B45309',
                        }}
                      >
                        {streakLine}
                      </Text>
                    </View>
                  ) : null}

                  {/* Edition Feedback */}
                  <View style={{ width: '100%', marginTop: 14, alignItems: 'center', gap: 8 }}>
                    {feedbackStep === 'sent' ? (
                      <Text style={{ ...sansSemiBold, fontSize: 13.5, color: '#0F766E' }}>
                        Thanks for sharing your feedback!
                      </Text>
                    ) : feedbackStep === 'note' ? (
                      <View style={{ width: '100%', gap: 8 }}>
                        <TextInput
                          ref={noteInputRef}
                          value={noteText}
                          onChangeText={setNoteText}
                          placeholder="Anything else on your mind? (optional)"
                          placeholderTextColor="#A8A29E"
                          multiline
                          style={{
                            ...sansStyle,
                            fontSize: 14,
                            color: '#1C1917',
                            backgroundColor: '#FAF9F6',
                            borderWidth: 1,
                            borderColor: '#E7E5E4',
                            borderRadius: 12,
                            padding: 12,
                            minHeight: 68,
                            textAlignVertical: 'top',
                          }}
                        />
                        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                          <Pressable
                            onPress={() => setFeedbackStep('sent')}
                            style={{
                              paddingHorizontal: 14,
                              paddingVertical: 8,
                              borderRadius: 999,
                              backgroundColor: '#F5F5F4',
                            }}
                          >
                            <Text style={{ ...sansSemiBold, fontSize: 13, color: '#57534E' }}>
                              Skip
                            </Text>
                          </Pressable>
                          <Pressable
                            disabled={sendingNote}
                            onPress={() => void handleSendNote()}
                            style={{
                              paddingHorizontal: 16,
                              paddingVertical: 8,
                              borderRadius: 999,
                              backgroundColor: '#0F766E',
                            }}
                          >
                            <Text style={{ ...sansSemiBold, fontSize: 13, color: '#FFFFFF' }}>
                              {sendingNote ? 'Sending...' : 'Send'}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <>
                        <Text style={{ ...sansStyle, fontSize: 13, color: '#78716C' }}>
                          How was today&apos;s briefing?
                        </Text>
                        <View style={{ flexDirection: 'row', gap: 12 }}>
                          {FEEDBACK_EMOJIS.map((item) => (
                            <Pressable
                              key={item.label}
                              onPress={() => void handleEmojiSelect(item.emoji, item.label)}
                              accessibilityLabel={item.label}
                              style={{
                                width: 46,
                                height: 46,
                                borderRadius: 999,
                                backgroundColor: '#FAF9F6',
                                borderWidth: 1,
                                borderColor: '#E7E5E4',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Text style={{ fontSize: 22 }}>{item.emoji}</Text>
                            </Pressable>
                          ))}
                        </View>
                      </>
                    )}
                  </View>
                </View>

                <View style={{ gap: 10 }}>
                  {effectiveSavedCount > 0 && onOpenSavedForLater ? (
                    <Pressable
                      onPress={onOpenSavedForLater}
                      style={{
                        backgroundColor: '#F0FDFA',
                        borderWidth: 1,
                        borderColor: '#99F6E4',
                        borderRadius: 999,
                        paddingVertical: 12,
                        alignItems: 'center',
                      }}
                    >
                      <Text style={{ ...sansSemiBold, fontSize: 14, color: '#0F766E' }}>
                        Read {effectiveSavedCount} saved{' '}
                        {effectiveSavedCount === 1 ? 'story' : 'stories'}
                      </Text>
                    </Pressable>
                  ) : null}

                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Pressable
                      onPress={resetDeck}
                      style={{
                        flex: 1,
                        backgroundColor: '#1C1917',
                        borderRadius: 999,
                        paddingVertical: 12,
                        alignItems: 'center',
                      }}
                    >
                      <Text style={{ ...sansSemiBold, fontSize: 14, color: '#FAF9F6' }}>
                        Back to start
                      </Text>
                    </Pressable>
                    {onRequestOlderNews ? (
                      <Pressable
                        onPress={onRequestOlderNews}
                        style={{
                          flex: 1,
                          backgroundColor: '#F5F5F4',
                          borderRadius: 999,
                          paddingVertical: 12,
                          alignItems: 'center',
                        }}
                      >
                        <Text style={{ ...sansSemiBold, fontSize: 14, color: '#1C1917' }}>
                          Older news
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </View>
            </GestureDetector>
          </HorizontalDeckSlot>
        ) : null}

        {/* Stacked Story Cards */}
        {visibleIndices.map((idx) => {
          const item = articles[idx];
          const isCover = item.id === '__ftue_welcome__';
          const storyPosition = isCover ? 0 : hasCoverCard ? idx : idx + 1;
          return (
            <HorizontalDeckSlot
              key={item.id}
              cardIndex={idx}
              activeIdxSV={activeIdxSV}
              translateX={translateX}
              prevTranslateX={prevTranslateX}
              cardWidthSV={cardWidthSV}
              isInteractive={idx === currentIndex}
            >
              <HorizontalArticleCard
                article={item}
                cardIndex={idx}
                storyPosition={storyPosition}
                totalStories={storyCount}
                cardHeight={cardAreaHeight}
                compact={isCompactHeight}
                panShared={panShared}
                editionMeta={editionMeta}
                showOnboardingTips={showOnboardingTips}
                showImages={showImages}
                fontScale={fontScale}
                activeTopic={activeTopic}
                onSelectTopic={onSelectTopic}
                onClearTopic={onClearTopic}
                onStartEdition={advanceToNext}
                currentVote={effectiveArticleVotes[item.id]}
                isSaved={Boolean(effectiveSavedIds[item.id])}
                onVote={handleVote}
                onToggleSave={handleToggleSave}
                contextFeedback={contextFeedbackByArticle[item.id]}
                contextNoteText={contextNoteText}
                onChangeContextNoteText={setContextNoteText}
                contextNoteInputRef={contextNoteInputRef}
                sendingContextNote={sendingContextNote}
                onCancelContextNote={handleCancelContextNote}
                onSendContextNote={handleSendContextNote}
                onContextFeedback={handleContextFeedback}
              />
            </HorizontalDeckSlot>
          );
        })}
      </View>
    </View>
  );
}

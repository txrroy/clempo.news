export interface SummaryPointSegment {
  text: string;
  isAnchor: boolean;
}

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'if',
  'while',
  'of',
  'at',
  'by',
  'for',
  'with',
  'about',
  'against',
  'between',
  'into',
  'through',
  'during',
  'before',
  'after',
  'above',
  'below',
  'to',
  'from',
  'up',
  'down',
  'in',
  'out',
  'on',
  'off',
  'over',
  'under',
  'again',
  'further',
  'then',
  'once',
  'here',
  'there',
  'when',
  'where',
  'why',
  'how',
  'all',
  'any',
  'both',
  'each',
  'few',
  'more',
  'most',
  'other',
  'some',
  'such',
  'no',
  'nor',
  'not',
  'only',
  'own',
  'same',
  'so',
  'than',
  'too',
  'very',
  'can',
  'will',
  'just',
  'should',
  'now',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'have',
  'has',
  'had',
  'having',
  'do',
  'does',
  'did',
  'doing',
  'that',
  'this',
  'these',
  'those',
  'it',
  'its',
  'they',
  'them',
  'their',
  'he',
  'him',
  'his',
  'she',
  'her',
  'hers',
  'we',
  'us',
  'our',
  'you',
  'your',
  'who',
  'whom',
  'which',
  'what',
  'says',
  'said',
  'also',
  'could',
  'would',
  'may',
  'might',
  // Days, months, and generic sentence-starters that are not named entities
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'january',
  'february',
  'march',
  'april',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'today',
  'yesterday',
  'tomorrow',
  'however',
  'meanwhile',
  'moreover',
  'additionally',
  'earlier',
  'later',
  'according',
  'officials',
  'researchers',
  'scientists',
  'analysts',
  'critics',
  'supporters',
]);

const SENTENCE_ABBREVIATIONS = new Set([
  'mr.',
  'mrs.',
  'ms.',
  'dr.',
  'prof.',
  'sr.',
  'jr.',
  'st.',
  'vs.',
  'etc.',
  'u.s.',
  'u.k.',
  'e.u.',
]);

/**
 * Parses a single sentence/point into segments with anchor words highlighted
 * (explicit `**...**` spans if present, otherwise punctuated lead-in phrases,
 * numbers/metrics, and mid-sentence named entities/acronyms) for scannability.
 */
export function parseAnchorSegments(point: string): SummaryPointSegment[] {
  const trimmed = point.trim();
  if (!trimmed) return [];

  // If explicit **bold** markers are present, honor them directly.
  if (/\*\*[^*]+\*\*/.test(trimmed)) {
    const segments: SummaryPointSegment[] = [];
    const regex = /\*\*([^*]+)\*\*/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(trimmed)) !== null) {
      if (match.index > lastIndex) {
        segments.push({ text: trimmed.slice(lastIndex, match.index), isAnchor: false });
      }
      segments.push({ text: match[1], isAnchor: true });
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < trimmed.length) {
      segments.push({ text: trimmed.slice(lastIndex), isAnchor: false });
    }
    return segments;
  }

  const words = trimmed.split(/\s+/);
  if (words.length === 0) return [];

  // Lead-in anchor: only highlight an introductory phrase if punctuated (e.g., "According to Reuters," or "In Paris:")
  let leadCount = 0;
  for (let i = 0; i < Math.min(4, words.length); i++) {
    if (/[,:;—–-]$/.test(words[i])) {
      leadCount = i + 1;
      break;
    }
  }

  const isWordAnchor = (word: string, index: number, isSentenceStart: boolean): boolean => {
    if (index < leadCount) return true;
    const clean = word.replace(/^[^a-zA-Z0-9$%]+|[^a-zA-Z0-9$%]+$/g, '');
    if (!clean) return false;
    const lower = clean.toLowerCase();
    if (STOP_WORDS.has(lower)) return false;

    // Numbers, percentages, currencies, years, measurements
    if (/\d/.test(clean)) return true;

    // All-caps acronyms (2+ letters, e.g. AI, NASA, US) anywhere in the sentence
    if (/^[A-Z]{2,}$/.test(clean)) return true;

    // Capitalized proper nouns mid-sentence (skip sentence-initial words)
    if (!isSentenceStart && /^[A-Z][a-zA-Z0-9-]{1,}$/.test(clean)) {
      return true;
    }

    return false;
  };

  // First pass: determine per-word anchor flags
  const anchorFlags: boolean[] = [];
  let isSentenceStart = true;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    anchorFlags.push(isWordAnchor(word, i, isSentenceStart));

    const lower = word.toLowerCase();
    const endsSentence = /[.!?]["'”’)]*$/.test(word);
    const isInitial = /^[A-Z]\.$/.test(word);
    isSentenceStart = endsSentence && !SENTENCE_ABBREVIATIONS.has(lower) && !isInitial;
  }

  // Cap non-lead-in anchor spans to at most 3 so dense sentences stay scannable
  let inlineSpans = 0;
  let inSpan = false;
  for (let i = leadCount; i < anchorFlags.length; i++) {
    if (anchorFlags[i]) {
      if (!inSpan) {
        inlineSpans++;
        inSpan = true;
      }
      if (inlineSpans > 3) {
        anchorFlags[i] = false;
      }
    } else {
      inSpan = false;
    }
  }

  const segments: SummaryPointSegment[] = [];
  for (let i = 0; i < words.length; i++) {
    const anchor = anchorFlags[i];
    const tokenWithSpace = i < words.length - 1 ? `${words[i]} ` : words[i];
    const prev = segments[segments.length - 1];
    if (prev && prev.isAnchor === anchor) {
      prev.text += tokenWithSpace;
    } else {
      segments.push({ text: tokenWithSpace, isAnchor: anchor });
    }
  }

  return segments;
}

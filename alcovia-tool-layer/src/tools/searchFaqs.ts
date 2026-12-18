import { searchFaqsArgsSchema } from "../schemas.js";
import { toPublicFaq, type DataStore } from "../store/datastore.js";
import {
  ToolError,
  type AuthenticatedCaller,
  type FaqRecord,
  type PublicFaq
} from "../types.js";
import { sanitizeUserText } from "../utils/sanitize.js";

/**
 * Response payload shape for `search_faqs`.
 */
export interface SearchFaqsData {
  readonly results: readonly PublicFaq[];
}

const STOPWORDS = new Set([
  "a",
  "about",
  "after",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "before",
  "between",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "during",
  "for",
  "from",
  "get",
  "gets",
  "have",
  "has",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "may",
  "me",
  "my",
  "of",
  "on",
  "or",
  "our",
  "please",
  "should",
  "tell",
  "that",
  "the",
  "their",
  "there",
  "they",
  "this",
  "to",
  "us",
  "was",
  "we",
  "what",
  "which",
  "who",
  "will",
  "with",
  "would",
  "you",
  "your"
]);

const SPELLING_NORMALIZATIONS: Readonly<Record<string, string>> = {
  programme: "program",
  programmes: "program",
  programs: "program",
  instalment: "installment",
  instalments: "installment",
  installments: "installment",
  cancelled: "cancel",
  canceled: "cancel",
  cancelling: "cancel",
  canceling: "cancel",
  cancellation: "cancel",
  aged: "age",
  ages: "age"
};

/**
 * Domain synonym expansions written as standard English words; all values are passed
 * through `stemToken` so they match indexed FAQ tokens deterministically.
 */
const SYNONYM_MAP: Readonly<Record<string, readonly string[]>> = {
  old: ["age", "teens", "program"],
  class: ["sessions"],
  classes: ["sessions"],
  age: ["teens", "program"],
  join: ["age", "teens", "year", "ambition"],
  enroll: ["age", "teens", "year", "ambition"],
  enrol: ["age", "teens", "year", "ambition"],
  eligibility: ["age", "teens", "program"],
  move: ["reschedule"],
  postpone: ["reschedule"],
  shift: ["reschedule"],
  delay: ["reschedule"],
  notice: ["reschedule", "hours"],
  duration: ["long", "minutes"],
  length: ["long", "minutes"],
  switch: ["change"],
  replace: ["change"],
  different: ["change"],
  absent: ["misses", "missed"],
  noshow: ["misses", "missed"],
  skip: ["misses", "missed"],
  forgot: ["misses", "missed"],
  forgets: ["misses", "missed"],
  forget: ["misses", "missed"],
  freeze: ["paused", "weeks"],
  hold: ["paused"],
  exams: ["paused", "weeks"],
  travel: ["paused", "weeks"],
  break: ["winter", "paused", "december", "january"],
  holiday: ["winter", "break", "december", "january"],
  holidays: ["winter", "break", "december", "january"],
  christmas: ["winter", "break", "december"],
  newyear: ["winter", "break", "january"],
  december: ["winter", "break"],
  january: ["winter", "break"],
  dec: ["winter", "break", "december"],
  jan: ["winter", "break", "january"],
  cancel: ["refund"],
  money: ["refund", "payment"],
  fee: ["payment", "discount", "refund"],
  fees: ["payment", "discount", "refund"],
  emi: ["payment", "installments", "quarterly"],
  card: ["payment", "cards"],
  upi: ["payment"],
  bank: ["payment", "banking"],
  brother: ["sibling", "second", "child", "discount"],
  sister: ["sibling", "second", "child", "discount"],
  kid: ["student", "child", "teens"],
  kids: ["sibling", "second", "child"],
  childs: ["student", "child"],
  children: ["sibling", "second", "child"],
  family: ["sibling", "parents"],
  college: ["university", "applications"],
  admission: ["university", "applications"],
  admissions: ["university", "applications"],
  essay: ["university", "applications"],
  essays: ["university", "applications"],
  privacy: ["data", "protected", "visible"],
  confidential: ["data", "protected"],
  security: ["data", "protected"],
  secure: ["data", "protected"],
  see: ["visible", "protected"],
  install: ["download", "app", "whatsapp"],
  mobile: ["download", "app"],
  ios: ["download", "app"],
  android: ["download", "app"],
  link: ["download", "app", "whatsapp"],
  reach: ["contact", "message", "whatsapp"],
  talk: ["contact", "message"],
  fast: ["reply", "working", "hours", "days"],
  quickly: ["sla", "working", "hours", "days"],
  sunday: ["support", "whatsapp", "monday", "saturday"],
  open: ["available", "support", "hours"],
  timing: ["when", "hours"],
  timings: ["when", "hours"],
  schedule: ["when", "workshops", "reschedule"],
  frequency: ["often", "month"],
  frequently: ["often", "month"],
  monthly: ["month", "often", "report"],
  goal: ["roadmap", "milestones"],
  goals: ["roadmap", "milestones"],
  milestone: ["roadmap", "progress"],
  diploma: ["certificate", "portfolio"],
  credential: ["certificate", "portfolio"],
  renewal: ["retention", "discount"],
  retain: ["retention", "discount"],
  max: ["10%", "offer", "up"],
  approval: ["sign", "founder"],
  turnaround: ["sla", "escalations", "hours"],
  response: ["sla", "reply", "day"]
};

/**
 * Light deterministic English stemmer unifying base words, plurals, `-ed`, `-ing`, and silent-`e` forms.
 */
function stemToken(raw: string): string {
  let word = SPELLING_NORMALIZATIONS[raw] ?? raw;
  if (word.length <= 3) {
    return word;
  }
  if (word.endsWith("ies") && word.length > 4) {
    word = `${word.slice(0, -3)}i`;
  } else if (word.endsWith("ing") && word.length > 5) {
    word = word.slice(0, -3);
  } else if (word.endsWith("tion") && word.length > 5) {
    word = word.slice(0, -4);
  } else if (word.endsWith("ed") && word.length > 4) {
    word = word.slice(0, -2);
  } else if (
    (word.endsWith("sses") ||
      word.endsWith("xes") ||
      word.endsWith("zes") ||
      word.endsWith("ches") ||
      word.endsWith("shes")) &&
    word.length > 4
  ) {
    word = word.slice(0, -2);
  } else if (word.endsWith("s") && !word.endsWith("ss")) {
    word = word.slice(0, -1);
  }

  if (word.endsWith("e") && word.length > 3) {
    word = word.slice(0, -1);
  }
  return word;
}

function extractRawContentWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^a-z0-9%]+/)
    .filter((t) => t.length > 0 && !STOPWORDS.has(t));
}

function tokenizeContent(text: string): string[] {
  return extractRawContentWords(text).map((w) => stemToken(w));
}

interface QueryConcept {
  readonly primary: string;
  readonly synonyms: ReadonlySet<string>;
}

function buildQueryConcepts(rawQuery: string): readonly QueryConcept[] {
  const rawWords = extractRawContentWords(rawQuery);
  const byPrimary = new Map<string, Set<string>>();

  for (const word of rawWords) {
    const primary = stemToken(word);
    const synSet = byPrimary.get(primary) ?? new Set<string>();
    const normalized = SPELLING_NORMALIZATIONS[word] ?? word;
    const directSyns = SYNONYM_MAP[word] ?? SYNONYM_MAP[normalized];
    if (directSyns !== undefined) {
      for (const syn of directSyns) {
        const s = stemToken(syn);
        if (s !== primary) {
          synSet.add(s);
        }
      }
    }
    const stemmedSyns = SYNONYM_MAP[primary];
    if (stemmedSyns !== undefined) {
      for (const syn of stemmedSyns) {
        const s = stemToken(syn);
        if (s !== primary) {
          synSet.add(s);
        }
      }
    }
    byPrimary.set(primary, synSet);
  }

  return [...byPrimary.entries()].map(([primary, synonyms]) => ({
    primary,
    synonyms
  }));
}

function computeInterrogativeBonus(queryNorm: string, qNorm: string): number {
  const prefixes = [
    "what is ",
    "what are ",
    "how often ",
    "when ",
    "where "
  ] as const;
  for (const prefix of prefixes) {
    if (queryNorm.startsWith(prefix) && qNorm.startsWith(prefix)) {
      return 1.6;
    }
  }
  if (
    queryNorm.startsWith("how long is ") &&
    qNorm.startsWith("how long is ")
  ) {
    return 1.8;
  }
  return 0;
}

interface ScoredFaq {
  readonly faq: FaqRecord;
  readonly score: number;
}

/**
 * Searches active programme FAQs using BM25-normalized question density and
 * per-concept IDF coverage while strictly enforcing audience visibility
 * (`audience: "internal"` is restricted to `role === "coach"`) and avoiding
 * low-confidence guesses when the dataset does not answer the query.
 *
 * @param store - Active dataset store.
 * @param caller - Verified caller context.
 * @param rawArgs - Unvalidated tool arguments object.
 * @returns Ranked list of relevant {@link PublicFaq} entries, or empty `results: []`.
 */
export function executeSearchFaqs(
  store: DataStore,
  caller: AuthenticatedCaller,
  rawArgs: Readonly<Record<string, unknown>>
): SearchFaqsData {
  const parsed = searchFaqsArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const issue =
      parsed.error.issues[0]?.message ?? "Invalid arguments for search_faqs.";
    throw new ToolError("invalid_request", issue);
  }

  const sanitizedQuery = sanitizeUserText(parsed.data.query);
  if (sanitizedQuery.length === 0) {
    throw new ToolError(
      "invalid_request",
      "Parameter 'query' must be a non-empty search string."
    );
  }

  // Enforce audience isolation before indexing or scoring
  const visibleFaqs = store.getActiveFaqs().filter((faq) => {
    if (faq.audience === "internal") {
      return caller.role === "coach";
    }
    return true;
  });

  const concepts = buildQueryConcepts(sanitizedQuery);
  if (concepts.length === 0) {
    return { results: [] };
  }

  const docFreq = new Map<string, number>();
  const indexedDocs = visibleFaqs.map((faq) => {
    const qTokens = tokenizeContent(faq.question);
    const aTokens = tokenizeContent(faq.answer);
    const cTokens = tokenizeContent(faq.category);
    const allUnique = new Set([...qTokens, ...aTokens, ...cTokens]);
    for (const tok of allUnique) {
      docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
    }
    return {
      faq,
      qSet: new Set(qTokens),
      aSet: new Set(aTokens),
      cSet: new Set(cTokens),
      qNorm: faq.question
        .toLowerCase()
        .replace(/[^a-z0-9 ]+/g, "")
        .replace(/\s+/g, " ")
        .trim(),
      aNorm: faq.answer
        .toLowerCase()
        .replace(/[^a-z0-9 ]+/g, "")
        .replace(/\s+/g, " ")
        .trim()
    };
  });

  const totalDocs = Math.max(1, visibleFaqs.length);
  const idf = (token: string): number => {
    const df = docFreq.get(token) ?? 0;
    return Math.log(1 + totalDocs / (1 + df));
  };

  const queryNorm = sanitizedQuery
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

  let totalConceptIdf = 0;
  for (const c of concepts) {
    totalConceptIdf += idf(c.primary);
  }

  const scored: ScoredFaq[] = [];
  for (const doc of indexedDocs) {
    let rawScore = 0;
    let matchedConceptIdf = 0;
    let matchedConcepts = 0;
    let directHits = 0;
    const qLenNorm = 1 + 0.14 * doc.qSet.size;

    for (const concept of concepts) {
      const p = concept.primary;
      const pWeight = idf(p);

      const inQ = doc.qSet.has(p);
      const inA = doc.aSet.has(p);
      const inC = doc.cSet.has(p);

      if (inQ || inA || inC) {
        directHits += 1;
        matchedConcepts += 1;
        matchedConceptIdf += pWeight;
        if (inQ) {
          rawScore += (4.5 / qLenNorm) * pWeight + (inA ? 0.35 * pWeight : 0);
        } else if (inA) {
          rawScore += 2.6 * pWeight;
        } else {
          rawScore += 1.5 * pWeight;
        }
        continue;
      }

      // Check synonym fallback for this concept (capped to best single synonym hit)
      let bestSynScore = 0;
      for (const syn of concept.synonyms) {
        const sWeight = idf(syn);
        if (doc.qSet.has(syn)) {
          bestSynScore = Math.max(bestSynScore, (2.9 / qLenNorm) * sWeight);
        } else if (doc.aSet.has(syn)) {
          bestSynScore = Math.max(bestSynScore, 1.6 * sWeight);
        } else if (doc.cSet.has(syn)) {
          bestSynScore = Math.max(bestSynScore, 1.1 * sWeight);
        }
      }

      if (bestSynScore > 0) {
        rawScore += bestSynScore;
        matchedConcepts += 1;
        matchedConceptIdf += 0.85 * pWeight;
      }
    }

    if (rawScore === 0) {
      continue;
    }

    // Phrase & interrogative bonuses (only applied when at least one concept matched)
    if (queryNorm.length >= 4) {
      if (doc.qNorm === queryNorm) {
        rawScore += 10.0;
      } else if (
        doc.qNorm.includes(queryNorm) ||
        queryNorm.includes(doc.qNorm)
      ) {
        rawScore += 5.0;
      } else if (doc.aNorm.includes(queryNorm)) {
        rawScore += 2.5;
      }
    }
    rawScore += computeInterrogativeBonus(queryNorm, doc.qNorm);

    const coverage =
      totalConceptIdf > 0 ? matchedConceptIdf / totalConceptIdf : 0;
    let finalScore = rawScore * (0.55 + 0.75 * coverage);

    // Prevent returning a "nearest guess" when a multi-concept query only hits a single incidental word
    if (concepts.length >= 3 && matchedConcepts <= 1 && coverage < 0.4) {
      finalScore = 0;
    } else if (
      concepts.length >= 3 &&
      matchedConcepts <= 1 &&
      directHits === 0
    ) {
      finalScore = 0;
    }

    if (finalScore >= 1.75) {
      scored.push({ faq: doc.faq, score: finalScore });
    }
  }

  if (scored.length === 0) {
    return { results: [] };
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return b.faq.updatedAt.localeCompare(a.faq.updatedAt);
  });

  const topScore = scored[0]?.score ?? 0;
  const cutoff = Math.max(1.75, topScore * 0.52);
  const filtered = scored
    .filter((item) => item.score >= cutoff)
    .slice(0, 5)
    .map((item) => toPublicFaq(item.faq));

  return { results: filtered };
}

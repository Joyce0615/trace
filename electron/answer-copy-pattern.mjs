function words(text) {
  return typeof text === "string" ? (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}_$]+/gu) ?? []) : [];
}

function trigrams(tokens) {
  return tokens.slice(2).map((word, index) => `${tokens[index]} ${tokens[index + 1]} ${word}`);
}

/** Compare a submission with one known answer and flag it for human review. */
export function flagAnswerCopyPattern(submission, reference, { requiredTerms = [] } = {}) {
  const exempt = new Set(requiredTerms.flatMap(words));
  const learnerWords = words(submission).filter((word) => !exempt.has(word));
  const answerWords = words(reference).filter((word) => !exempt.has(word));
  if (Math.min(learnerWords.length, answerWords.length) < 8) return { flagged: false, overlap: null };

  const available = new Map();
  for (const phrase of trigrams(answerWords)) available.set(phrase, (available.get(phrase) ?? 0) + 1);
  const submitted = trigrams(learnerWords);
  let matched = 0;
  for (const phrase of submitted) {
    const count = available.get(phrase);
    if (count > 0) {
      matched++;
      available.set(phrase, count - 1);
    }
  }
  const overlap = matched / submitted.length;
  return { flagged: overlap >= 0.8, overlap };
}

const WORD = /[\p{L}\p{N}']+/u;

function pieces(text) {
  return String(text || '').match(/[\p{L}\p{N}']+|[^\p{L}\p{N}']+/gu) || [];
}

function wordsOf(text) {
  return pieces(text).filter(part => WORD.test(part)).map(part => part.toLocaleLowerCase());
}

function alignWords(expected, actual) {
  const rows = expected.length;
  const cols = actual.length;
  const dp = Array.from({ length: rows + 1 }, () => Array(cols + 1).fill(0));
  for (let i = 0; i <= rows; i++) dp[i][0] = i;
  for (let j = 0; j <= cols; j++) dp[0][j] = j;
  for (let i = 1; i <= rows; i++) {
    for (let j = 1; j <= cols; j++) {
      const cost = expected[i - 1] === actual[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }

  const expectedStatus = Array(rows).fill('bad');
  const actualStatus = Array(cols).fill('bad');
  let i = rows;
  let j = cols;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && expected[i - 1] === actual[j - 1] && dp[i][j] === dp[i - 1][j - 1]) {
      expectedStatus[i - 1] = 'ok';
      actualStatus[j - 1] = 'ok';
      i -= 1;
      j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      i -= 1;
      j -= 1;
    } else if (i > 0 && (j === 0 || dp[i][j] === dp[i - 1][j] + 1)) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return { expectedStatus, actualStatus };
}

function paint(text, statuses) {
  let wordIndex = 0;
  return pieces(text).map(part => {
    if (!WORD.test(part)) return { text: part, status: null };
    return { text: part, status: statuses[wordIndex++] || 'bad' };
  });
}

export function highlightReading(reference, spoken) {
  const { expectedStatus, actualStatus } = alignWords(wordsOf(reference), wordsOf(spoken));
  return {
    reference: paint(reference, expectedStatus),
    spoken: paint(spoken, actualStatus),
  };
}

export function highlightCorrections(spoken, corrections = []) {
  const spokenWords = wordsOf(spoken);
  const statuses = Array(spokenWords.length).fill('ok');
  for (const correction of corrections) {
    const phrase = wordsOf(correction?.original || '');
    if (!phrase.length) continue;
    for (let start = 0; start <= spokenWords.length - phrase.length; start++) {
      if (phrase.every((word, index) => spokenWords[start + index] === word)) {
        for (let index = 0; index < phrase.length; index++) statuses[start + index] = 'bad';
      }
    }
  }
  return paint(spoken, statuses);
}

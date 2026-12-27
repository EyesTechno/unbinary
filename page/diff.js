// Finds what changed between two lists of texts, such as the lines of two files or the words of two lines.

// The search takes the square of this in the worst case. With more changes, it first looks for texts that are only once
// on each side, and what is between them is a smaller problem.
const MOST_CHANGES = 2000;

// Returns the parts that are different, in order, each one as { from, to, newFrom, newTo }.
export function findChanges(before, after, mostChanges = MOST_CHANGES) {
  const ids = new Map();
  const number = (text) => {
    if (!ids.has(text)) ids.set(text, ids.size);
    return ids.get(text);
  };
  // The two lists as numbers, which are equal for texts that are.
  const old = Int32Array.from(before, number);
  const now = Int32Array.from(after, number);
  // For each text, its partner on the other side, or -1.
  const partners = new Int32Array(old.length).fill(-1);
  const pending = [{ from: 0, to: old.length, newFrom: 0, newTo: now.length }];
  while (pending.length > 0) {
    const part = withoutEqualEnds(pending.pop(), old, now, partners);
    if (part.from === part.to || part.newFrom === part.newTo) continue;
    const { pairs, isComplete } = findPairs(part, old, now, mostChanges);
    for (const [index, other] of pairs) partners[index] = other;
    // Without any, all of it counts as changed.
    if (isComplete || pairs.length === 0) continue;
    let { from, newFrom } = part;
    for (const [index, other] of [...pairs, [part.to, part.newTo]]) {
      pending.push({ from, to: index, newFrom, newTo: other });
      from = index + 1;
      newFrom = other + 1;
    }
  }
  return group(partners, before, after);
}

// What is left of a part without what is the same at its start and at its end, which are partners.
function withoutEqualEnds(part, old, now, partners) {
  let { from, to, newFrom, newTo } = part;
  while (from < to && newFrom < newTo && old[from] === now[newFrom]) {
    partners[from] = newFrom;
    from++;
    newFrom++;
  }
  while (from < to && newFrom < newTo && old[to - 1] === now[newTo - 1]) {
    to--;
    newTo--;
    partners[to] = newTo;
  }
  return { from, to, newFrom, newTo };
}

// The pairs of texts that are the same. If there are too many changes, only the ones that are once on each side, and
// then it is not complete.
function findPairs({ from, to, newFrom, newTo }, old, now, mostChanges) {
  // What is only on one side cannot have a partner, so the search can go without it.
  const counts = countAll(old, from, to);
  const newCounts = countAll(now, newFrom, newTo);
  const mine = indexesOf(old, from, to, newCounts);
  const theirs = indexesOf(now, newFrom, newTo, counts);
  const pairs = shortest(mine, theirs, old, now, mostChanges);
  if (pairs) return { pairs, isComplete: true };
  const unique = mine.filter((index) => counts.get(old[index]) === 1 && newCounts.get(old[index]) === 1);
  return { pairs: inOrder(unique, theirs, old, now), isComplete: false };
}

function countAll(numbers, from, to) {
  const counts = new Map();
  for (let index = from; index < to; index++) counts.set(numbers[index], (counts.get(numbers[index]) ?? 0) + 1);
  return counts;
}

function indexesOf(numbers, from, to, wanted) {
  const found = [];
  for (let index = from; index < to; index++) {
    if (wanted.has(numbers[index])) found.push(index);
  }
  return found;
}

// The algorithm of Myers: the pairs of the shortest list of changes, or undefined if there are too many changes.
function shortest(mine, theirs, old, now, mostChanges) {
  const width = mine.length;
  const height = theirs.length;
  const most = Math.min(width + height, mostChanges);
  const middle = most + 1;
  const furthest = new Int32Array(2 * most + 3);
  const history = [];
  const isDown = (get, step, line) => line === -step || (line !== step && get(line - 1) < get(line + 1));
  for (let step = 0; step <= most; step++) {
    history.push(furthest.slice(middle - step - 1, middle + step + 2));
    for (let line = -step; line <= step; line += 2) {
      const down = isDown((at) => furthest[middle + at], step, line);
      let x = down ? furthest[middle + line + 1] : furthest[middle + line - 1] + 1;
      while (x < width && x - line < height && old[mine[x]] === now[theirs[x - line]]) x++;
      furthest[middle + line] = x;
      if (x >= width && x - line >= height) return goBack(step);
    }
  }
  return undefined;

  function goBack(last) {
    const pairs = [];
    let x = width;
    let y = height;
    for (let step = last; step >= 0; step--) {
      const get = (line) => history[step][line + step + 1];
      const line = x - y;
      const from = isDown(get, step, line) ? line + 1 : line - 1;
      const [startX, startY] = step === 0 ? [0, 0] : [get(from), get(from) - from];
      while (x > startX && y > startY) {
        x--;
        y--;
        pairs.push([mine[x], theirs[y]]);
      }
      x = startX;
      y = startY;
    }
    return pairs;
  }
}

// The longest list of pairs that are in the same order on both sides.
function inOrder(unique, theirs, old, now) {
  const places = new Map(theirs.map((index) => [now[index], index]));
  const ends = [];
  for (const index of unique) {
    const other = places.get(old[index]);
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ends[middle].other < other) low = middle + 1;
      else high = middle;
    }
    ends[low] = { index, other, previous: ends[low - 1] };
  }
  const found = [];
  for (let end = ends.at(-1); end; end = end.previous) found.push([end.index, end.other]);
  return found.reverse();
}

function group(partners, before, after) {
  const changes = [];
  let from = 0;
  let newFrom = 0;
  const add = (to, newTo) => {
    if (from < to || newFrom < newTo) changes.push({ from, to, newFrom, newTo });
    from = to + 1;
    newFrom = newTo + 1;
  };
  partners.forEach((other, index) => {
    if (other !== -1) add(index, other);
  });
  add(before.length, after.length);
  changes.forEach((change, index) => slide(change, changes[index - 1], changes[index + 1], before, after));
  return changes;
}

// If the text before a new part is also the last one of it, the new part could start there too. Starting at an empty
// line or at a title is easier to read. If there is none, it starts as late as possible, like in git.
function slide(change, last, next, before, after) {
  const isNew = change.from === change.to;
  if (!isNew && change.newFrom !== change.newTo) return;
  const [list, from, to] = isNew ? [after, "newFrom", "newTo"] : [before, "from", "to"];
  const start = change[from];
  const end = change[to];
  // Without touching the other changes.
  const above = last ? start - last[to] - 1 : start;
  const below = next ? next[from] - end - 1 : list.length - end;
  let up = 0;
  let down = 0;
  while (up < above && list[start - up - 1] === list[end - up - 1]) up++;
  while (down < below && list[start + down] === list[end + down]) down++;
  let move = down;
  const isGoodStart = (line) => line === "" || isTitle(line);
  while (move >= -up && !isGoodStart(list[start + move])) move--;
  if (move < -up) move = down;
  for (const key of Object.keys(change)) change[key] += move;
}

// The words of a text, with the spaces and signs between them. Numbers and dates stay in one piece, and languages that
// do not put spaces between words go letter by letter.
const WORDS = new RegExp(
  [
    String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]`,
    String.raw`\p{N}+(?:[.,:/-]\p{N}+)*`, // 1,250.00 or 2026-01-31
    String.raw`[\p{L}\p{M}\p{N}_]+`,
    String.raw`\s+`,
    ".",
  ].join("|"),
  "gsu",
);
const isWord = (piece) => /[\p{L}\p{N}]/u.test(piece);
const LONGEST_LINE = 50_000;
const MOST_PAIRS = 10_000;
const LEAST_ALIKE = 0.5;
// Below this, the marks inside a line would only be noise.
const LEAST_IN_COMMON = 0.25;
const MOST_WORD_CHANGES = 500;

// Puts each old line next to the new one that it became. Returns [index, new index] in order, with undefined for a line
// that has no partner.
export function pairLines(before, after) {
  const height = before.length;
  const width = after.length;
  const alone = [...before.map((_, index) => [index, undefined]), ...after.map((_, index) => [undefined, index])];
  if (height === 0 || width === 0 || height * width > MOST_PAIRS) return alone;
  if (height === 1 && width === 1) return [[0, 0]];
  const mine = before.map(countWords);
  const theirs = after.map(countWords);
  // The best total from each place to the end.
  const best = Array.from({ length: height + 1 }, () => new Float64Array(width + 1));
  const scores = Array.from({ length: height }, () => new Float64Array(width));
  for (let row = height - 1; row >= 0; row--) {
    for (let column = width - 1; column >= 0; column--) {
      const alike = likeness(mine[row], theirs[column]);
      scores[row][column] = alike >= LEAST_ALIKE ? alike : -1;
      const together = scores[row][column] + best[row + 1][column + 1];
      best[row][column] = Math.max(best[row + 1][column], best[row][column + 1], together);
    }
  }
  return followBest(best, scores, height, width);
}

// The order that gives the best total.
function followBest(best, scores, height, width) {
  const order = [];
  let row = 0;
  let column = 0;
  while (row < height || column < width) {
    const total = best[row][column];
    const score = row < height && column < width ? scores[row][column] : -1;
    const isPair = score > 0 && total === score + best[row + 1][column + 1];
    const isOld = isPair || column === width || (row < height && total === best[row + 1][column]);
    const isNew = isPair || !isOld;
    order.push([isOld ? row : undefined, isNew ? column : undefined]);
    if (isOld) row++;
    if (isNew) column++;
  }
  return order;
}

export const alike = (line, other) => likeness(countWords(line), countWords(other));
export const wordsIn = (line) => countWords(line).total;

function countWords(line) {
  const counts = new Map();
  let total = 0;
  for (const [word] of line.slice(0, LONGEST_LINE).matchAll(WORDS)) {
    if (!isWord(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
    total++;
  }
  return { counts, total };
}

// From 0 to 1: how many of the words are on both sides.
function likeness(one, other) {
  if (one.total + other.total === 0) return 0;
  let common = 0;
  for (const [word, count] of one.counts) common += Math.min(count, other.counts.get(word) ?? 0);
  return (2 * common) / (one.total + other.total);
}

// Splits two lines in pieces of [text, if it changed]. If they have little in common, all of it changed. If other
// numbers in the old line also count as the same, it comes a second time with them.
export function markWords(before, after, compared = before) {
  const whole = [[[before, false]], [[after, false]]];
  if (before.length > LONGEST_LINE || after.length > LONGEST_LINE) return whole;
  const mine = before.match(WORDS) ?? [];
  const theirs = after.match(WORDS) ?? [];
  if (likeness(countWords(compared), countWords(after)) < LEAST_IN_COMMON) return whole;
  const changes = findChanges(compared.match(WORDS) ?? [], theirs, MOST_WORD_CHANGES);
  // Two words that changed with only a space between them are one change.
  const joined = [];
  for (const change of changes) {
    const last = joined.at(-1);
    const between = last && mine.slice(last.to, change.from).join("");
    if (last && /^\s*$/.test(between)) Object.assign(last, { to: change.to, newTo: change.newTo });
    else joined.push({ ...change });
  }
  return [cut(mine, joined, "from", "to"), cut(theirs, joined, "newFrom", "newTo")];
}

function cut(words, changes, from, to) {
  const pieces = [];
  const add = (start, end, isChanged) => {
    if (start < end) pieces.push([words.slice(start, end).join(""), isChanged]);
  };
  let at = 0;
  for (const change of changes) {
    add(at, change[from], false);
    add(change[from], change[to], true);
    at = change[to];
  }
  add(at, words.length, false);
  return pieces;
}

export const isTitle = (line) => line.startsWith("== ");

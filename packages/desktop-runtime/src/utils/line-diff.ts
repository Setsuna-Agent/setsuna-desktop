const MAX_DIFF_CELLS = 500000;

export type FileDiffLine =
  | { type: 'context'; lineNumber: number; oldLine: number; newLine: number; content: string }
  | { type: 'add'; lineNumber: number; newLine: number; content: string }
  | { type: 'del'; lineNumber: number; oldLine: number; content: string }
  | { type: 'gap'; content: string };

export function diffLineOperations(previousLines: string[], nextLines: string[], offset = 0): FileDiffLine[] {
  if (!previousLines.length && !nextLines.length) return [];
  let prefixLength = 0;
  while (
    prefixLength < previousLines.length
    && prefixLength < nextLines.length
    && previousLines[prefixLength] === nextLines[prefixLength]
  ) {
    prefixLength += 1;
  }

  let previousEnd = previousLines.length;
  let nextEnd = nextLines.length;
  while (
    previousEnd > prefixLength
    && nextEnd > prefixLength
    && previousLines[previousEnd - 1] === nextLines[nextEnd - 1]
  ) {
    previousEnd -= 1;
    nextEnd -= 1;
  }

  const prefix = previousLines
    .slice(0, prefixLength)
    .map((content, index) => contextDiffLine(content, offset + index + 1, offset + index + 1));
  const previousMiddle = previousLines.slice(prefixLength, previousEnd);
  const nextMiddle = nextLines.slice(prefixLength, nextEnd);
  const middle = previousMiddle.length * nextMiddle.length > MAX_DIFF_CELLS
    ? replacementDiff(previousMiddle, nextMiddle, offset + prefixLength, offset + prefixLength)
    : lcsDiffOperations(previousMiddle, nextMiddle, offset + prefixLength, offset + prefixLength);
  const suffix = previousLines
    .slice(previousEnd)
    .map((content, index) => contextDiffLine(content, offset + previousEnd + index + 1, offset + nextEnd + index + 1));

  return [...prefix, ...middle, ...suffix];
}

function contextDiffLine(content: string, oldLine: number, newLine: number): FileDiffLine {
  return {
    type: 'context',
    lineNumber: newLine,
    oldLine,
    newLine,
    content,
  };
}

function lcsDiffOperations(
  previousLines: string[],
  nextLines: string[],
  oldOffset = 0,
  newOffset = 0,
): FileDiffLine[] {
  if (!previousLines.length && !nextLines.length) return [];

  const rows = previousLines.length + 1;
  const columns = nextLines.length + 1;
  const table = Array.from({ length: rows }, () => new Uint32Array(columns));

  for (let oldIndex = previousLines.length - 1; oldIndex >= 0; oldIndex -= 1) {
    for (let newIndex = nextLines.length - 1; newIndex >= 0; newIndex -= 1) {
      table[oldIndex][newIndex] =
        previousLines[oldIndex] === nextLines[newIndex]
          ? table[oldIndex + 1][newIndex + 1] + 1
          : Math.max(table[oldIndex + 1][newIndex], table[oldIndex][newIndex + 1]);
    }
  }

  const operations: FileDiffLine[] = [];
  let oldIndex = 0;
  let newIndex = 0;
  while (oldIndex < previousLines.length && newIndex < nextLines.length) {
    if (previousLines[oldIndex] === nextLines[newIndex]) {
      operations.push(contextDiffLine(previousLines[oldIndex], oldOffset + oldIndex + 1, newOffset + newIndex + 1));
      oldIndex += 1;
      newIndex += 1;
    } else if (table[oldIndex + 1][newIndex] >= table[oldIndex][newIndex + 1]) {
      operations.push({
        type: 'del',
        lineNumber: oldOffset + oldIndex + 1,
        oldLine: oldOffset + oldIndex + 1,
        content: previousLines[oldIndex],
      });
      oldIndex += 1;
    } else {
      operations.push({
        type: 'add',
        lineNumber: newOffset + newIndex + 1,
        newLine: newOffset + newIndex + 1,
        content: nextLines[newIndex],
      });
      newIndex += 1;
    }
  }

  while (oldIndex < previousLines.length) {
    operations.push({
      type: 'del',
      lineNumber: oldOffset + oldIndex + 1,
      oldLine: oldOffset + oldIndex + 1,
      content: previousLines[oldIndex],
    });
    oldIndex += 1;
  }

  while (newIndex < nextLines.length) {
    operations.push({
      type: 'add',
      lineNumber: newOffset + newIndex + 1,
      newLine: newOffset + newIndex + 1,
      content: nextLines[newIndex],
    });
    newIndex += 1;
  }

  return operations;
}

export function replacementDiff(
  previousLines: string[],
  nextLines: string[],
  oldOffset = 0,
  newOffset = 0,
): FileDiffLine[] {
  return [
    ...previousLines.map((content, index) => ({
      type: 'del' as const,
      lineNumber: oldOffset + index + 1,
      oldLine: oldOffset + index + 1,
      content,
    })),
    ...nextLines.map((content, index) => ({
      type: 'add' as const,
      lineNumber: newOffset + index + 1,
      newLine: newOffset + index + 1,
      content,
    })),
  ];
}

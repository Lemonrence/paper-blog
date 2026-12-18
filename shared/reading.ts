const wordsPerMinute = 300

export function readingStats(text: string) {
  // 中英文混排时，汉字逐字计数，连续的英文和数字按词计数。
  const words = text.replace(/\p{Script=Han}/gu, ' $& ').match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}\p{M}]+)*/gu)
  const wordCount = words?.length ?? 0
  return { wordCount, readingMinutes: Math.max(1, Math.ceil(wordCount / wordsPerMinute)) }
}

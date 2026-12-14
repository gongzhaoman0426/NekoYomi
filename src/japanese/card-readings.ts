export type CardReadings = {
  exampleRomaji: string
  quoteRomaji: string
}

// Lookups and unsaved drafts can outlive a deleted card.
export function hasReadings(card: Partial<CardReadings>) {
  return !!(card.exampleRomaji?.trim() && card.quoteRomaji?.trim())
}

export const readingInstructions = `exampleRomaji 标注 example 整句，quoteRomaji 标注所引用的日文原句全文。两项都是按顺序排列的二维数组，按短语切分，每项为 ["原文片段","该片段的罗马字"]。例如「私は駅へ行った。」写成 [["私は","Watashi wa"],["駅へ","eki e"],["行った。","itta."]]。原文片段逐字拼回对应日文，不能漏掉助词、句尾或第二句话。罗马字用黑本式（Hepburn），按语境标出汉字、数字和活用后的实际读音，助词 は、へ、を 读 wa、e、o。词间空格，句首大写，长音按假名拼写（toukyou、koohii），使用西文标点，不夹杂日文或解释。`

type Reading = [string, string][]

// Ignore formatting differences, but require every spoken fragment in order.
function content(text: string) {
  return text.normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '')
}

function romanize(text: string, parts: Reading, label: string) {
  const error = label + '的罗马字注音不完整，请重新生成。'
  const source = parts.map(([part]) => part).join('')
  const expected = content(text)
  if (!expected || content(source) !== expected) throw new Error(error)
  const values = parts.map(([part, reading]) => {
    const value = reading.normalize('NFKC').replaceAll('。', '.').replaceAll('、', ',')
    if (!/^[\p{Script=Latin}\p{M}\p{P}0-9 ]+$/u.test(value)) throw new Error(error)
    // Punctuation may be paired separately, but can never stand in for a word.
    if (content(part) && !/\p{Script=Latin}/u.test(value)) throw new Error(error)
    return value
  })
  return values
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/ ([,.!?])/g, '$1')
}

export function cardReadings(
  card: { example: string; exampleRomaji: Reading; quoteRomaji: Reading },
  quote: string,
): CardReadings {
  return {
    exampleRomaji: romanize(card.example, card.exampleRomaji, '例句'),
    quoteRomaji: romanize(quote, card.quoteRomaji, '原句'),
  }
}

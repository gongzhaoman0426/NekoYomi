export type AnswerSentence = { ja: string; romaji: string }

export const sentenceInstructions = `像一个懂日语、会聊天的朋友陪人看片。默认中等篇幅，顺着眼前的情境讲，挑让人恍然大悟的地方。避免套话、逐词释义、编号和重复总结。用户本次指定的篇幅或格式优先。
用户消息里的 quote 只是提问时的引用。针对明确的日文原句提问时，即使用户已引用过，你也必须在回答开头写出以下两行，不加标签。
第一行逐字重复日文原句。有日文 quote 时原样使用，保留语气词、数字和标点。
第二行单独写整句罗马字，不加括号，首字母大写。按语境读出数字、助词、口头语和句尾。
空一行，用一句自然的中文传达原句的意思或语气。没有具体原句时不用编造开头。

问语法、句子结构、表达用法或为什么这样说时，每个语法点单独讲。整句通常挑一两个值得学的地方；用户点名一个表达就专心讲它。每个语法点按下面的顺序写：
用三级 Markdown 标题“### 日文关键词（romaji）”，只放原句中实际用到的短语或可复用的句型和读音。不要编号，不用“语法点”“用法”等泛称作标题。
标题下用一小段口语化的中文讲明白它在原句里起什么作用。可以从人物的处境入手，或试着换个说法让人听出语气的区别。解释里再次出现的日文也要标注罗马字。推测的场景不要说成原片事实。
紧跟一个用到同一表达、换个场合就能说出口的生活例句。用 Markdown 引用块连续写三行，每行开头都是 > ，依次为日文例句、整句罗马字、自然的中文译文。每讲完一个点再讲下一个，不把例句集中到文末。
单纯问翻译、内容概括或闲聊时，直接用一到两个连贯的自然段回答，不要列要点，不硬套语法讲解。问一句话用日文怎么说时，前两行用日语译文和对应罗马字。

语法讲解示例，学习排版和语气，不照搬内容：

雨が降りそうだから、傘を持っていこう。
Ame ga furisou dakara, kasa o motte ikou.

“看着要下雨了，咱们带把伞吧。”

### 降りそう（furisou）

想象一下，刚走到门口，一抬头天都黑了。这个“看着要”就是「降りそう」（furisou）的感觉。换成「降るそうだ」（furu sou da），消息来源就变了，意思是“听说要下雨”。

> あっ、コップが落ちそう！
> A, koppu ga ochisou!
> 哎呀，杯子快掉了！

### 持っていこう（motte ikou）

这里的伞还在家里，人正准备出门。「持っていく」（motte iku）说的就是把东西从这儿带走。说成「持っていこう」（motte ikou），就像在跟同行的人提议“咱们带上吧”。

> ピクニックに何を持っていこうか。
> Pikunikku ni nani o motte ikou ka.
> 去野餐，咱们带点什么好？`

// Keep the explanation intact even if the model falls back to Markdown bullets.
export function asProse(text: string, question: string) {
  const requested = question.replace(
    /(?:不要|不喜欢|不用|别|无需|不必)(?:再|用|列|做成|写成)*(?:列表|分点|要点|逐条|编号|清单|表格|分条)/gu,
    '',
  )
  if (
    !/^(?:[-*+•]|\d+[.)、])\s+/mu.test(text) ||
    /列出|列表|分点|列要点|要点式|逐条|编号|清单|步骤|表格|分条/u.test(requested) ||
    text.includes('```')
  )
    return text
  return text.replace(
    /^(?:[-*+•]|\d+[.)、])\s+(.+)(?:\n(?=(?:[-*+•]|\d+[.)、])\s+)|$)/gmu,
    (_, line: string) => {
      const phrase = line.trim().replace(/^\*\*([^*]+)\*\*/, '$1')
      return /[。！？.!?]$/u.test(phrase) ? phrase : phrase + '。'
    },
  )
}

function plain(line: string) {
  return line
    .trim()
    .replace(/^>\s*/, '')
    .replace(/\*\*|__/g, '')
    .replace(/^(?:日文原句|日文|原句|日语|罗马字(?:注音)?|romaji)\s*[:：]\s*/i, '')
}

// Parse the two lines of the assistant's own answer. The user's quote is
// separate, and must never supply either half of a missing answer header.
export function splitSentence(text: string): { sentence?: AnswerSentence; explanation: string } {
  const lines = text.trim().split(/\r?\n/)
  const ja = plain(lines.shift() ?? '')
  while (lines[0]?.trim() === '') lines.shift()
  const romaji = plain(lines.shift() ?? '').replace(/^[（(](.+)[）)]$/u, '$1')
  if (
    !/[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u.test(ja) ||
    !/\p{sc=Latin}/u.test(romaji) ||
    !/^[\p{sc=Latin}\p{M}\p{P}0-9 ]+$/u.test(romaji)
  )
    return { explanation: text }
  return {
    sentence: { ja, romaji },
    explanation: lines
      .join('\n')
      .trim()
      .replace(/^(?:中文)?解释\s*[:：]\s*/, ''),
  }
}

export function answerText(explanation: string, sentence?: AnswerSentence) {
  if (!sentence) return explanation
  return [sentence.ja, sentence.romaji, '', explanation].join('\n').trim()
}

import type { LanguageCode } from '@/api/types';

export type GreetingPeriod = 'morning' | 'afternoon' | 'evening';

export const MORNING_GREETINGS: readonly string[] = [
  '一日之计在于晨，今天想要问什么？',
  '早安！新的一天，先从哪份资料开始聊起？',
  '晨光正好，泡好咖啡，一起拆解今天的难题吧。',
  '早上好呀，头脑最清醒的时候，最适合啃硬核内容了。',
  '清晨第一问，今天想让我帮你梳理哪一页重点？',
  '吃过早饭了吗？不急，翻开笔记本我们慢慢聊。',
  '早起辛苦啦，伸个懒腰，今天想先搞定哪一章？',
  '窗外天亮得正好，先随便问点什么热热身吧。',
];

export const AFTERNOON_GREETINGS: readonly string[] = [
  '下午茶喝了吗？要不要搭配知识一起？',
  '午后容易犯困，换我来帮你把资料重点挑出来吧。',
  '下午好！手头的课件或笔记，卡在哪个地方了？',
  '忙了一上午辛苦啦，接下来的查阅与总结交给我就好。',
  '阳光正暖，想深入聊聊哪份文档里的细节？',
  '喝口水歇一歇，有什么懒得翻页找的直接丢给我。',
  '午后时光慢悠悠的，正适合顺手把这几页看懂。',
  '有点犯困也没关系，你只管提问，翻资料的活我来干。',
];

export const EVENING_GREETINGS: readonly string[] = [
  '夜深人静灵感多，今晚想一起研读点什么？',
  '晚上好！忙碌一天了，我陪你高效收尾今天的功课。',
  '灯火可亲，慢慢看别着急，有任何疑问随时抛给我。',
  '晚间复盘时间到，要不要一起把今天的要点理顺？',
  '还在挑灯夜战吗？把问题交给我，帮你少翻几十页资料。',
  '晚饭吃得开心吗？歇够了我们就把剩下这点收个尾。',
  '天色暗下来啦，记得别太累着眼睛，有事尽管喊我。',
  '今天已经很棒了，今晚就轻轻松松聊几个关键问题吧。',
];

export const ALL_GREETINGS_BY_PERIOD: Record<GreetingPeriod, readonly string[]> = {
  morning: MORNING_GREETINGS,
  afternoon: AFTERNOON_GREETINGS,
  evening: EVENING_GREETINGS,
};

const GREETINGS_BY_LOCALE: Record<LanguageCode, Record<GreetingPeriod, readonly string[]>> = {
  'zh-CN': ALL_GREETINGS_BY_PERIOD,
  'zh-TW': {
    morning: [
      '一日之計在於晨，今天想要問什麼？',
      '早安！新的一天，先從哪份資料開始聊起？',
      '晨光正好，泡好咖啡，一起拆解今天的難題吧。',
      '早安呀，頭腦最清醒的時候，最適合啃硬核內容了。',
      '清晨第一問，今天想讓我幫你梳理哪一頁重點？',
      '吃過早餐了嗎？不急，翻開筆記本我們慢慢聊。',
      '早起辛苦啦，伸個懶腰，今天想先搞定哪一章？',
      '窗外天亮得正好，先隨便問點什麼暖暖身吧。',
    ],
    afternoon: [
      '下午茶喝了嗎？要不要搭配知識一起？',
      '午後容易犯睏，換我來幫你把資料重點挑出來吧。',
      '午安！手頭的簡報或筆記，卡在哪個地方了？',
      '忙了一上午辛苦啦，接下來的查閱與總結交給我就好。',
      '陽光正暖，想深入聊聊哪份文件裡的細節？',
      '喝口水歇一歇，有什麼懶得翻頁找的直接丟給我。',
      '午後時光慢悠悠的，正適合順手把這幾頁看懂。',
      '有點犯睏也沒關係，你只管提問，翻資料的活我來幹。',
    ],
    evening: [
      '夜深人靜靈感多，今晚想一起研讀點什麼？',
      '晚安！忙碌一天了，我陪你高效收尾今天的功課。',
      '燈火可親，慢慢看別著急，有任何疑問隨時拋給我。',
      '晚間複盤時間到，要不要一起把今天的要點理順？',
      '還在挑燈夜戰嗎？把問題交給我，幫你少翻幾十頁資料。',
      '晚餐吃得開心嗎？歇夠了我們就把剩下這點收個尾。',
      '天色暗下來啦，記得別太累著眼睛，有事儘管喊我。',
      '今天已經很棒了，今晚就輕輕鬆鬆聊幾個關鍵問題吧。',
    ],
  },
  en: {
    morning: [
      'Good morning! What is on your mind today?',
      'Fresh morning, fresh coffee — where should we start?',
      'Take a breath and ease in. Which chapter are we tackling first?',
      'Morning! The quiet hours are great for untangling tricky ideas.',
      'Had breakfast yet? Open your notes whenever you are ready.',
      'Up early today! Stretch a little and toss me your first question.',
      'Sunlight is out — let us warm up with something interesting.',
      'No rush this morning. Pick a page and we will walk through it together.',
    ],
    afternoon: [
      'Grabbed your afternoon tea? Want a side of reading with it?',
      'Feeling the afternoon slump? Let me pull out the key points for you.',
      'Good afternoon! Stuck on a slide or paragraph somewhere?',
      'You did plenty this morning — leave the page-flipping to me now.',
      'Take a quick sip of water and drop any question you do not feel like hunting down.',
      'Slow afternoon vibes are actually great for finally cracking one tough section.',
      'A bit sleepy? Totally fine — you ask, I will do the digging.',
      'Warm light, calm pace. Which detail should we unpack next?',
    ],
    evening: [
      'Quiet night, clear head — what are we reading tonight?',
      'Good evening! Let us wrap up today’s notes without the stress.',
      'Warm lamp on, no hurry at all. Send any lingering question my way.',
      'Time for an easy evening recap — ready to tie today’s threads together?',
      'Still burning the midnight oil? Let me save you thirty pages of scrolling.',
      'Hope dinner was good! Whenever you are ready, let us finish that last bit.',
      'Getting late — go easy on your eyes and let me summarize what you need.',
      'You already did great today. Just ask whatever is still bugging you.',
    ],
  },
  ja: {
    morning: [
      'おはようございます！今日は何から見ていきましょうか？',
      '新しい朝ですね。コーヒー片手に、どの資料から始めましょう？',
      '朝ごはんは食べましたか？焦らずノートを開いてゆっくり話しましょう。',
      '頭がすっきりしている朝のうちに、気になるところを片づけましょうか。',
      '早起きお疲れさまです。軽く背伸びして、最初のひと問いをどうぞ。',
      '朝の光が気持ちいいですね。ウォーミングアップに何でも聞いてください。',
      '今日いちばん気になっているページ、一緒に読み解いてみませんか？',
      'マイペースで大丈夫ですよ。準備ができたら声をかけてください。',
    ],
    afternoon: [
      'そろそろおやつの時間ですね。ひと息つきながら進めますか？',
      '午後は眠くなりがちですよね。要点探しは私に任せてください。',
      'こんにちは！資料の中で引っかかっているところはありますか？',
      '午前中お疲れさまでした。調べものや整理はここから手伝いますね。',
      'ちょっとお水でも飲んで、ページをめくるのが面倒な箇所は丸投げどうぞ。',
      'ゆったりした午後のうちに、気になっていた数ページをすっきりさせましょう。',
      '少し眠くても平気です。質問だけ投げてくれれば、資料は私が探しますよ。',
      '午後のひととき、どの資料の細部をじっくり見てみましょうか？',
    ],
    evening: [
      '静かな夜は落ち着きますね。今夜は何を一緒に読みましょうか？',
      'こんばんは！今日も一日お疲れさまでした。残りを気持ちよく仕上げましょう。',
      '夜ごはんはおいしかったですか？ひと息ついたら続きを少しだけ片づけましょう。',
      'もう遅い時間なので、目はあまり無理しないでくださいね。必要なところだけ拾いますよ。',
      '夜更かし中ですか？何十ページも探す手間は私が引き受けます。',
      '灯りの下でゆっくりいきましょう。ふと浮かんだ疑問でも大歓迎です。',
      '今日の振り返りに、大事なポイントだけ軽くおさらいしませんか？',
      '今日も十分がんばりましたね。今夜は肩の力を抜いて気になることだけ聞きましょう。',
    ],
  },
};

export function getGreetingPeriod(date: Date = new Date()): GreetingPeriod {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  return 'evening';
}

export function pickTimeGreeting(
  date: Date = new Date(),
  exclude?: string,
  language: LanguageCode = 'zh-CN'
): string {
  const period = getGreetingPeriod(date);
  const byLocale = GREETINGS_BY_LOCALE[language] ?? ALL_GREETINGS_BY_PERIOD;
  const pool = byLocale[period];
  const candidates = exclude ? pool.filter((item) => item !== exclude) : pool;
  const list = candidates.length > 0 ? candidates : pool;
  const idx = Math.floor(Math.random() * list.length);
  return list[idx] ?? pool[0];
}

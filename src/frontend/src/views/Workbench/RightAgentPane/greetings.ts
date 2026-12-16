export type GreetingPeriod = 'morning' | 'afternoon' | 'evening';

export const MORNING_GREETINGS: readonly string[] = [
  '一日之计在于晨，今天想要问什么？',
  '早安！新的一天，先从哪份资料开始聊起？',
  '晨光正好，泡好咖啡，一起拆解今天的难题吧。',
  '早上好呀，头脑最清醒的时候，最适合啃硬核内容了。',
  '清晨第一问，今天想让我帮你梳理哪一页重点？',
];

export const AFTERNOON_GREETINGS: readonly string[] = [
  '下午茶喝了吗？要不要搭配知识一起？',
  '午后容易犯困，换我来帮你把资料重点挑出来吧。',
  '下午好！手头的课件或笔记，卡在哪个地方了？',
  '忙了一上午辛苦啦，接下来的查阅与总结交给我就好。',
  '阳光正暖，想深入聊聊哪份文档里的细节？',
];

export const EVENING_GREETINGS: readonly string[] = [
  '夜深人静灵感多，今晚想一起研读点什么？',
  '晚上好！忙碌一天了，我陪你高效收尾今天的功课。',
  '灯火可亲，慢慢看别着急，有任何疑问随时抛给我。',
  '晚间复盘时间到，要不要一起把今天的要点理顺？',
  '还在挑灯夜战吗？把问题交给我，帮你少翻几十页资料。',
];

export const ALL_GREETINGS_BY_PERIOD: Record<GreetingPeriod, readonly string[]> = {
  morning: MORNING_GREETINGS,
  afternoon: AFTERNOON_GREETINGS,
  evening: EVENING_GREETINGS,
};

export function getGreetingPeriod(date: Date = new Date()): GreetingPeriod {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  return 'evening';
}

export function pickTimeGreeting(date: Date = new Date(), exclude?: string): string {
  const period = getGreetingPeriod(date);
  const pool = ALL_GREETINGS_BY_PERIOD[period];
  const candidates = exclude ? pool.filter((item) => item !== exclude) : pool;
  const list = candidates.length > 0 ? candidates : pool;
  const idx = Math.floor(Math.random() * list.length);
  return list[idx] ?? pool[0];
}

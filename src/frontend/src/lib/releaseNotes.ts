import { APP_DISPLAY_VERSION } from '@/lib/appVersion';
import type { ReleaseUpdateInfo } from '@/api/endpoints/updater';

export const LAST_SEEN_VERSION_KEY = 'na_last_seen_version';
export const ONBOARDING_COMPLETED_KEY = 'na_onboarding_completed';

export interface ReleaseNoteSection {
  category: '新增' | '优化' | '修复';
  items: string[];
}

export interface ReleaseNoteEntry {
  version: string;
  date: string;
  headline: string;
  briefHighlights: string[];
  sections: ReleaseNoteSection[];
}

/**
 * Curated user-facing release history (plain language, zero paths, zero technical jargon).
 */
export const APP_RELEASE_NOTES: ReleaseNoteEntry[] = [
  {
    version: 'v1.1.2',
    date: '2026-12-26',
    headline: '修复思维导图无法点击生成、自由缩放零白屏双缓冲与静默文件同步',
    briefHighlights: [
      '紧急修复思维导图填完标题并选择来源后「开始生成思维导图」按钮仍不可点击的严重问题',
      'PDF / PPT「自由操作模式」升级为即时平滑缩放 + 离屏双缓冲高清重绘，滚轮缩放彻底告别白屏闪烁',
      'Studio 选择来源默认改为全不勾选并提供一键「全选来源」按钮；本地文件变动改为后台隐式静默同步，不再频繁弹窗打扰',
    ],
    sections: [
      {
        category: '修复',
        items: [
          '修复层级思维导图弹窗在填完标题与勾选来源后，提交按钮因误校验已隐藏的分支数量而始终灰置无法生成的问题',
          '修复 PDF / PPT 在自由操作模式下使用滚轮放大缩小时，画布会先闪烁白屏再重新绘制的问题',
        ],
      },
      {
        category: '优化',
        items: [
          'PDF / PPT 自由操作模式接入离屏双缓冲与防抖高清重绘，滚轮缩放全程丝滑跟手、停手即自动锐化清晰',
          'Studio 概念卡、问答自测与思维导图的参考来源改为默认全不勾选，并配有一键「全选来源 / 清空选择」按钮',
          '本地文件变动检测改为后台静默刷新同步，移除「检测到本地文件变动，已自动同步工程树」打扰弹窗',
        ],
      },
    ],
  },
  {
    version: 'v1.1.1',
    date: '2026-12-26',
    headline: '修复保存应用设置后笔记本不可见问题，全面升级用量动效与笔记本明细视图',
    briefHighlights: [
      '彻底修复打包版保存应用设置时误切工作区导致笔记本列表暂时清空的严重问题',
      'Token 用量柱形图新增向上生长动效与鼠标旁随动悬浮详情卡片，30/90 天支持全日期清晰展示与横向滚动条拖动浏览',
      '大厅用量弹窗新增「笔记本用量明细」页签；工作台将「用量」入口移至问答框底栏并专注展示当前笔记本用量',
    ],
    sections: [
      {
        category: '修复',
        items: [
          '彻底修复在安装版应用中点击「保存应用设置」后误切换工作区目录导致所有笔记本暂时从大厅消失的严重问题',
          '修复近 90 天柱形图列宽被压缩为零导致柱条不可见、日期标签重叠及悬停闪烁问题',
        ],
      },
      {
        category: '新增',
        items: [
          '大厅「Token 用量统计」弹窗新增「笔记本用量明细」页签，支持按时间维度与指定笔记本筛选，查看调用次数、按调用类型/按笔记本柱形图与各本消耗排行',
          '柱形图新增平滑向上生长动画与鼠标旁随动悬浮明细卡片，30/90 天视图支持全日期展示与顺滑的底部横向拖动滚动条',
        ],
      },
      {
        category: '优化',
        items: [
          '工作台内将「用量」按钮移至右侧 Ask 提问框底栏（模型选择与发送按钮之间），打开后仅展示当前笔记本的专属 Token 消耗',
          '统计明细表与图例全面中文化，统一显示「输入 Tokens」「输出 Tokens」「总计 Tokens」',
        ],
      },
    ],
  },
  {
    version: 'v1.1.0',
    date: '2026-12-26',
    headline: 'KaTeX 数学公式渲染、独立用量柱形图、自由浏览模式与国家风景封皮',
    briefHighlights: [
      '全站接入 KaTeX 数学公式渲染，溯源回答、Studio 与双链笔记均可呈现标准书面数学公式',
      '顶栏独立「用量」统计弹窗，去掉费用展示，新增每日 Chat 与 Studio 对比柱形图及动效刷新',
      '换新 5 款高清世界风光默认封皮；PDF/PPT 预览新增「自由操作模式」滚轮缩放与拖拽；思维导图切换标签完整保留展开与视角状态',
    ],
    sections: [
      {
        category: '新增',
        items: [
          '全站接入 KaTeX 数学公式引擎，自动渲染行内与块级公式，涵盖 Ask 问答、概念知识卡、问答自测、思维导图与笔记预览',
          '顶栏新增独立「用量」统计入口（大厅查看全局 Token，工作台支持切换当前本），支持近 7/30/90 天每日 Chat 与 Studio 分组柱形图对比及刷新旋转动效',
          'PDF 与 PPT 预览栏新增「自由操作模式」开关：开启后可在画面内滚轮自由缩放、鼠标左键拖拽查看细节，再次点击即刻恢复自适应上下翻页',
        ],
      },
      {
        category: '优化',
        items: [
          '笔记本默认封皮全面换新为 5 款高清国家风光美图（中国桂林山水、美国优胜美地、日本富士山樱、瑞士阿尔卑斯、挪威静谧峡湾）',
          'AI 设置拉取模型后默认全不勾选并提供一键全选切换；任务槽位精简为主对话、深度推理、多模态视觉三槽（缺省自动跟随主对话），同时清理多余提示小字与输入区冗余状态栏',
          '思维导图生成改由 AI 依据来源自主规划合理分支数，切换标签页后自动保留展开状态与缩放平移位置，并突出节点正文、弱化下方引用角标',
        ],
      },
    ],
  },
  {
    version: 'v1.0.2',
    date: '2026-12-25',
    headline: '分时段暖心问候语润色与应用内自动更新演练版本',
    briefHighlights: [
      '润色早、午、晚三个时段的部分日常问候语，语气温润自然',
      '用于验证应用内自动检查更新、静默下载、覆盖重启与 5 版本一键回退体验',
    ],
    sections: [
      {
        category: '优化',
        items: [
          '润色早、午、晚各时段的部分互动问候语，陪伴阅读更自然舒心',
        ],
      },
    ],
  },
  {
    version: 'v1.0.1',
    date: '2026-12-25',
    headline: '应用目录全闭环存储、系统托盘关闭选择与免限流更新检查',
    briefHighlights: [
      '全部笔记本数据与更新缓存默认收敛至应用安装目录内，告别散落 C 盘用户目录',
      '点击右上角关闭按钮支持选择「缩小到系统托盘」或「完全关闭程序」，并可勾选记住选择',
      '修复检查更新偶发 HTTP 403 限流报错及大厅卡片「打开所在文件夹」失效问题',
    ],
    sections: [
      {
        category: '新增',
        items: [
          '新增 Windows 系统托盘常驻能力与关闭确认弹窗，支持选择「缩小到系统托盘」或「完全关闭程序」并记住默认偏好（可在应用设置中随时修改）',
        ],
      },
      {
        category: '优化',
        items: [
          '整理程序目录结构，笔记本数据、更新缓存与运行组件统一收归应用目录内独立存放，不再散落写入 C 盘用户目录',
          '精简内置运行库冗余依赖，进一步优化安装包与本地占用体积',
        ],
      },
      {
        category: '修复',
        items: [
          '将版本检查升级至桌面原生双通道（ETag 零配额缓存 + 网页通道免限流回退），彻底解决共享网络下检查更新提示 HTTP 403 的问题',
          '修复打包安装后在笔记本大厅点击「打开所在文件夹」无法唤起资源管理器及实时监听工作区目录的相对路径解析问题',
        ],
      },
    ],
  },
  {
    version: 'v1.0.0',
    date: '2026-12-25',
    headline: '正式发布独立 Windows 安装包与应用内一键更新',
    briefHighlights: [
      '推出免 Python / 免 Rust 环境的独立 Windows 安装包，支持自定义安装目录与桌面快捷方式',
      '支持应用内后台静默下载更新、SHA-256 校验、静默覆盖重启与 5 版本一键回退',
      '内置独立卸载程序，并确保更新或重装期间用户笔记与密钥安全不丢失',
    ],
    sections: [
      {
        category: '新增',
        items: [
          '发布独立 Windows NSIS 中文安装程序，免配置运行环境，支持自由选择安装目录、可选桌面快捷方式与内置卸载程序',
          '接入桌面端原生后台静默下载、完整性校验、5 版本本地缓存回退与自动覆盖更新重启引擎',
        ],
      },
      {
        category: '优化',
        items: [
          '桌面主程序内置托管本地引擎进程，无黑框静默启动、关闭主窗口即时释放资源零残留',
          '用户笔记与系统凭据密钥同程序目录解耦存储，更新覆盖与重装均安全无损',
        ],
      },
    ],
  },
  {
    version: 'v0.4.1',
    date: '2026-12-25',
    headline: '独立安装包打包前基线版本定稿',
    briefHighlights: [
      '完成源码态全栈功能与后端 10 项安全稳定性基线封版',
      '同步新手引导大画幅实景图与 GitHub 文档展示',
      '准备进入独立 Windows 安装包与应用内静默更新打包阶段',
    ],
    sections: [
      {
        category: '优化',
        items: [
          '锁定打包前全栈版本基线，确保前后端与桌面壳版本号完全一致',
        ],
      },
    ],
  },
  {
    version: 'v0.4.0',
    date: '2026-12-25',
    headline: '新手引导精简、笔记 PDF 导出极速瘦身与后端安全稳定性加固',
    briefHighlights: [
      '精简实景图文新手引导卡片，界面更聚焦清爽',
      '笔记导出 PDF 启用字体子集压缩，单页体积缩小至原来的 1/500',
      '全面加固后端文件安全、编码兼容与异常保护，运行更稳健',
    ],
    sections: [
      {
        category: '优化',
        items: [
          '精简新手引导卡片底部冗余小标签，突出实景界面预览与核心说明',
          '笔记导出 PDF 自动执行中文字体子集化与压缩，显著减小导出文件体积',
          '增强中文文档编码兼容，支持顺畅读取常见编码格式的 Markdown 文件',
        ],
      },
      {
        category: '修复',
        items: [
          '加固笔记保存、导出与重命名安全校验，杜绝误写非笔记文件或异常中断',
          '加固模型接口域名切换时的密钥保护及工作区切换回滚机制，避免异常状态残留',
          '优化 PPT 后台转换与流式问答容错，遇异常时优雅提示不卡死',
        ],
      },
    ],
  },
  {
    version: 'v0.3.3',
    date: '2026-12-25',
    headline: '图文新手引导、更新日志提醒与更纯净的笔记体验',
    briefHighlights: [
      '全新图文新手引导，直观了解笔记、AI 设置与 Studio 学习工具',
      '版本更新后右下角常驻提醒卡片，支持随时查看完整更新日志',
      '修复粘贴图片多出空行、空标签页返回大厅重置及界面路径残留',
    ],
    sections: [
      {
        category: '新增',
        items: [
          '首次打开应用弹出图文新手引导，搭配真实界面预览，支持左右动态切换、跳过及在应用设置中随时重看',
          '应用更新后首次进入右下角展示常驻更新卡片，点击「了解详细」即可浏览完整更新日志',
        ],
      },
      {
        category: '优化',
        items: [
          '全面清理界面提示与弹窗中的文件路径文字，呈现更简洁清爽的文件与笔记名称',
          '记忆每本笔记本关闭全部标签页后的空画布状态，回到大厅再进入不再强制重开旧标签',
        ],
      },
      {
        category: '修复',
        items: [
          '修复在笔记中粘贴图片后图片上方多出空白行的问题，图文排版更紧凑自然',
        ],
      },
    ],
  },
  {
    version: 'v0.3.1',
    date: '2026-12-25',
    headline: '笔记目录一键批量删除与图片双击编辑优化',
    briefHighlights: [
      '左侧笔记目录新增垃圾桶批量删除模式，多选资料与笔记一键清理',
      '笔记图片默认纯图呈现，双击切换纯文本编辑、点击空白即刻恢复纯图',
    ],
    sections: [
      {
        category: '新增',
        items: [
          '左侧笔记目录顶栏新增垃圾桶按钮，可一次勾选多份资料、笔记与图片批量移入回收站',
        ],
      },
      {
        category: '优化',
        items: [
          '粘贴图片紧贴当前光标插入，不再前后强插空行',
          '双击图片仅显示引用文字方便微调，点击任意空白处或切走焦点立即切回纯图预览',
        ],
      },
    ],
  },
  {
    version: 'v0.3.0',
    date: '2026-12-25',
    headline: '纯炭黑深色模式、独立图片预览器与任意多窗口分屏',
    briefHighlights: [
      '全新纯炭黑深色护眼主题，夜间阅读更柔和舒适',
      '支持直接点击左侧图片附件打开独立看图器（缩放、平移、旋转）',
      '支持任意多窗口紧凑分屏与更顺手的标签页拖拽排序',
    ],
    sections: [
      {
        category: '新增',
        items: [
          '内置独立图片预览器，支持滚轮缩放、拖拽平移、90° 旋转与一键自适应窗口',
          '图片文件配备专属 3D 图像图标，左侧目录一眼区分图片与笔记',
        ],
      },
      {
        category: '优化',
        items: [
          '深色模式升级为纯正中性炭黑配色，笔记标题恢复自然墨黑/纯白文字',
          '优化多窗口分屏缝隙与标签拖拽体验，关闭最后一个标签页后展示清晰的选文引导',
        ],
      },
    ],
  },
  {
    version: 'v0.2.0',
    date: '2026-12-25',
    headline: '现代浮岛布局、所见即所得笔记与聚焦学习三大 Studio',
    briefHighlights: [
      '全新圆角浮岛工作台布局，阅读与写作层次更清晰',
      '笔记阅读与编辑合二为一，支持直接粘贴截图并一键导出图文 PDF',
      'Studio 聚焦概念知识卡、AI 问答自测与层级思维导图三大复习工具',
    ],
    sections: [
      {
        category: '新增',
        items: [
          '阅读与编辑合一的实时预览笔记体验，支持粘贴图片自动归档与右键导出图文 PDF',
          '笔记支持自定义右键快捷菜单，文档标签页支持多窗口分屏对照',
        ],
      },
      {
        category: '优化',
        items: [
          '全面升级为现代岛屿式圆角布局，视觉更轻盈透气',
          'Studio 聚焦学习与复习场景，精简保留概念知识卡、问答自测与层级思维导图',
        ],
      },
    ],
  },
];

function normalizeVer(v: string): string {
  return v.trim().replace(/^v/i, '');
}

/**
 * Merges live GitHub Release notes (if fetched for a newer/matching release)
 * on top of built-in curated release history without duplicates.
 */
export function buildMergedReleaseNotes(
  remoteRelease?: ReleaseUpdateInfo | null
): ReleaseNoteEntry[] {
  const base = [...APP_RELEASE_NOTES];
  if (!remoteRelease || !remoteRelease.notes.trim()) {
    return base;
  }
  const remoteNorm = normalizeVer(remoteRelease.version || remoteRelease.tagName);
  const existingIdx = base.findIndex((entry) => normalizeVer(entry.version) === remoteNorm);
  const parsedLines = remoteRelease.notes
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((line) => line.length > 0 && !/^sha256\s*:/i.test(line));

  if (parsedLines.length === 0) return base;

  const remoteEntry: ReleaseNoteEntry = {
    version: remoteRelease.tagName.startsWith('v')
      ? remoteRelease.tagName
      : `v${remoteRelease.version}`,
    date: remoteRelease.publishedAt ? remoteRelease.publishedAt.slice(0, 10) : '最新版本',
    headline: remoteRelease.name || `版本 ${remoteRelease.tagName} 更新说明`,
    briefHighlights: parsedLines.slice(0, 3),
    sections: [
      {
        category: '新增',
        items: parsedLines,
      },
    ],
  };

  if (existingIdx >= 0) {
    // Keep curated structured entry if current version already has rich local notes
    return base;
  }
  return [remoteEntry, ...base];
}

export function getCurrentReleaseEntry(
  remoteRelease?: ReleaseUpdateInfo | null
): ReleaseNoteEntry {
  const list = buildMergedReleaseNotes(remoteRelease);
  const curNorm = normalizeVer(APP_DISPLAY_VERSION);
  return list.find((e) => normalizeVer(e.version) === curNorm) || list[0];
}

export function shouldShowOnboardingOnLaunch(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDING_COMPLETED_KEY) !== 'true';
  } catch {
    return false;
  }
}

export function markOnboardingCompleted(): void {
  try {
    window.localStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
    if (!window.localStorage.getItem(LAST_SEEN_VERSION_KEY)) {
      window.localStorage.setItem(LAST_SEEN_VERSION_KEY, APP_DISPLAY_VERSION);
    }
  } catch {
    // Ignore storage failures
  }
}

/**
 * Returns true ONLY when the user has previously used an older version
 * (so fresh first-time installs show Onboarding Guide instead of What's New).
 */
export function shouldShowWhatsNewAfterUpdate(
  currentVersion: string = APP_DISPLAY_VERSION
): boolean {
  try {
    const onboardingDone = window.localStorage.getItem(ONBOARDING_COMPLETED_KEY) === 'true';
    const lastSeen = window.localStorage.getItem(LAST_SEEN_VERSION_KEY);
    if (!onboardingDone || !lastSeen) return false;
    return normalizeVer(lastSeen) !== normalizeVer(currentVersion);
  } catch {
    return false;
  }
}

export function markVersionSeen(currentVersion: string = APP_DISPLAY_VERSION): void {
  try {
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, currentVersion);
  } catch {
    // Ignore storage failures
  }
}

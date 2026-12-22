// Localized labels for Skill metadata. Tool discovery uses literal catalog fields.
const vocabulary = {
  issue: ['议题', '工单', '问题', 'issues'], docs: ['文档', 'doc', '开发文档', '手册', '指南', 'manual', 'reference', 'document', 'documents', 'documentation'],
  file: ['文件', 'files'], thread: ['会话', '历史记录', '对话', '聊天', 'conversation', 'chat', 'threads'],
  command: ['命令', '指令', '终端', 'commands', 'terminal', 'shell', 'cli'], directory: ['目录', '文件夹', 'folder', 'directories'],
  code: ['代码', '源码', '源代码', '调用点', '调用处', '用到', 'sourcecode', 'codebase', 'usages'],
  repo: ['仓库', 'repository', 'repositories'], skill: ['技能', '技巧', 'skills'], plugin: ['插件', 'plugins'],
  account: ['账号', '账户'], text: ['文本', '文字'], history: ['历史'], branch: ['分支', 'branches'], pull: ['合并请求', '拉取请求', 'pr', 'prs'],
  page: ['页面', 'pages'], note: ['笔记', 'notes'], commit: ['提交', 'commits'], comment: ['评论', '留言', 'comments'],
  release: ['发布记录', '版本发布', '发行版', 'releases'], status: ['状态'], diff: ['差异', '变更'], user: ['用户', '成员', 'users', 'member', 'members'],
  preview: ['预览'], artifact: ['成品', '产物', '交付物'], image: ['图片', '图像'], frontend: ['前端'],
  backend: ['后端'], design: ['设计'], test: ['测试', 'testing'], build: ['构建'],
};
const terms = new Map(Object.entries(vocabulary).flatMap(([word, aliases]) => aliases.map(alias => [alias, word] as const)));
const chineseWords = [...terms.keys()].filter(key => /\p{Script=Han}/u.test(key)).sort((a, b) => b.length - a.length);
const chinese = new RegExp(chineseWords.join('|'), 'gu');

export function capabilityTerms(text: string): string[] {
  const chunks = text.normalize('NFKC')
    .replace(/\bpull[\s_-]+requests?\b/giu, 'pull')
    .replace(/([a-z])([A-Z])/gu, '$1 $2').toLowerCase()
    .replace(chinese, ' $& ').match(/[a-z0-9]+|\p{Script=Han}+|[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(chunks.map(chunk => terms.get(chunk) ?? chunk))];
}

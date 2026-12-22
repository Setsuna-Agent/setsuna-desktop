// Match user vocabulary at query time. These aliases never enlarge the provider prompt.
const vocabulary = {
  search: ['搜索', '查询', '搜', '查', '找', '翻', '查找', '查一下', '查阅', '检索', '搜寻', '定位', '哪里', '在哪', 'where', '筛选', '筛出', '过滤', 'find', 'lookup', 'query', 'locate', 'grep', 'filter'],
  readonly: ['只读'], read: ['读', '看', '读取', '查看', '看看', '阅读', '显示', '获取', '打开', 'fetch', 'get', 'view', 'show', 'inspect'],
  list: ['列', '列出', '列举', '罗列', '列表', '清单', '有哪些'], edit: ['改', '修改', '编辑', '更改', '更新', '改写', '替换', 'patch', 'update', 'modify', 'change', 'replace'],
  create: ['创建', '新建', '新增', '添加', 'add', 'post'], delete: ['删除', '移除', '关闭', 'remove'], write: ['写入', '保存', 'save'],
  exec: ['执行', '运行', 'execute', 'run'], cancel: ['取消', '停止', 'stop'],
  local: ['本地', '本机', '工作区', '工作目录', '当前项目', '当前工程', '当前仓库', '本项目', '本仓库', 'workspace', 'locally'],
  issue: ['议题', '工单', '问题', 'issues'], docs: ['文档', 'doc', '开发文档', '手册', '指南', 'manual', 'reference', 'document', 'documents', 'documentation'],
  file: ['文件', 'files'], thread: ['会话', '历史记录', '对话', '聊天', 'conversation', 'chat', 'threads'],
  command: ['命令', '指令', '终端', 'commands', 'terminal', 'shell', 'cli'], directory: ['目录', '文件夹', 'folder', 'directories'],
  code: ['代码', '源码', '源代码', '调用点', '调用处', '用到', 'sourcecode', 'codebase', 'usages'], merge: ['合并'],
  repo: ['仓库', 'repository', 'repositories'], skill: ['技能', '技巧', 'skills'], plugin: ['插件', 'plugins'],
  account: ['账号', '账户'], text: ['文本', '文字'], history: ['历史'], branch: ['分支', 'branches'], pull: ['合并请求', '拉取请求', 'pr', 'prs'],
  page: ['页面', 'pages'], note: ['笔记', 'notes'], commit: ['提交', 'commits'], comment: ['评论', '留言', 'comments'], reply: ['回复', '答复', 'respond', 'replies'],
  release: ['发布记录', '版本发布', '发行版', 'releases'], status: ['状态'], diff: ['差异', '变更'], append: ['追加'], user: ['用户', '成员', 'users', 'member', 'members'],
  preview: ['预览'], artifact: ['成品', '产物', '交付物'], image: ['图片', '图像'], frontend: ['前端'],
  backend: ['后端'], design: ['设计'], test: ['测试', 'testing'], build: ['构建'], deploy: ['部署'],
};
const terms = new Map(Object.entries(vocabulary).flatMap(([word, aliases]) => aliases.map(alias => [alias, word] as const)));
const chineseWords = [...terms.keys()].filter(key => /\p{Script=Han}/u.test(key)).sort((a, b) => b.length - a.length);
const chinese = new RegExp(chineseWords.join('|'), 'gu');

export function capabilityTerms(text: string): string[] {
  const chunks = text.normalize('NFKC')
    .replace(/\blook\s+(?:up|through|for)\b/giu, 'search')
    .replace(/\bopen\s+(?:(?:a|an)\s+)?new\b/giu, 'create')
    .replace(/\bread[- ]only\b/giu, 'readonly')
    .replace(/\bpull[\s_-]+requests?\b/giu, 'pull')
    .replace(/([a-z])([A-Z])/gu, '$1 $2').toLowerCase()
    .replace(chinese, ' $& ').match(/[a-z0-9]+|\p{Script=Han}+|[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(chunks.map(chunk => terms.get(chunk) ?? chunk))];
}

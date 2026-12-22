// Match user vocabulary at query time. These aliases never enlarge the provider prompt.
const vocabulary = {
  search: ['搜索', '查询', '搜', '查找', '查一下', '查阅', '检索', '搜寻', 'find', 'lookup', 'query'],
  readonly: ['只读'], read: ['读取', '查看', '获取', '打开', 'fetch', 'get', 'view'],
  list: ['列出', '列举', '列表'], edit: ['修改', '编辑', '更改', 'patch', 'update'],
  create: ['创建', '新建', '新增', 'add'], delete: ['删除', '移除', '关闭', 'remove'], write: ['写入', '保存'],
  exec: ['执行', '运行', 'execute', 'run'], cancel: ['取消', '停止', 'stop'],
  issue: ['议题', '工单', '问题', 'issues'], docs: ['文档', 'doc', '开发文档', 'document', 'documents', 'documentation'],
  file: ['文件', 'files'], thread: ['会话', '历史记录', '对话', '聊天', 'conversation', 'chat', 'threads'],
  command: ['命令', '指令', 'commands'], directory: ['目录', '文件夹', 'folder', 'directories'], code: ['代码', '源码', 'sourcecode'],
  repo: ['仓库', 'repository', 'repositories'], skill: ['技能', '技巧', 'skills'], plugin: ['插件', 'plugins'],
  account: ['账号', '账户'], text: ['文本', '文字'], history: ['历史'], branch: ['分支'], pull: ['合并请求', '拉取请求'],
  preview: ['预览'], artifact: ['成品', '产物', '交付物'], image: ['图片', '图像'], frontend: ['前端'],
  backend: ['后端'], design: ['设计'], test: ['测试', 'testing'], build: ['构建'], deploy: ['部署'],
};
const terms = new Map(Object.entries(vocabulary).flatMap(([word, aliases]) => aliases.map(alias => [alias, word] as const)));
const chineseWords = [...terms.keys()].filter(key => /\p{Script=Han}/u.test(key)).sort((a, b) => b.length - a.length);
const chinese = new RegExp(chineseWords.join('|'), 'gu');

export function capabilityTerms(text: string): string[] {
  const chunks = text.normalize('NFKC').replace(/([a-z])([A-Z])/gu, '$1 $2').toLowerCase()
    .replace(chinese, ' $& ').match(/[a-z0-9]+|[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(chunks.map(chunk => terms.get(chunk) ?? chunk))];
}

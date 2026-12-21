const RUNTIME_READ_ONLY_TOOL_NAMES = new Set([
  'read_thread',
  'chat_design', // The host limits this tool to listing and opening in read-only turns.
  'design_inspect',
  'design_diff',
  'design_measure_text',
  'design_preview',
  'design_crop_image',
  'design_resources',
  'design_prototype',
  'read_runtime_api',
  'list_directory',
  'find_files',
  'search_text',
  'read_file',
  'artifact_preview',
  'read_skill',
  'list_skills',
  // Restricted direct Git execution when the host cannot sandbox a review shell.
  'git_inspect',
  // Core marks these turns readOnly; the PC host enforces a sandbox without writes.
  'exec_command',
  'run_shell_command',
  'read_shell_process',
  'workspace_list_directory',
  'workspace_search_text',
  'workspace_read_file',
]);

/** Shared allow-list for turn modes that Core executes without write access. */
export function isRuntimeReadOnlyTool(name: string): boolean {
  return RUNTIME_READ_ONLY_TOOL_NAMES.has(name);
}
